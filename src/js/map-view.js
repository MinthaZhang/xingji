/* 行迹 · 地图视图：高德底图 + 自绘区划/足迹/路线图层 */
(function () {
  'use strict';
  const XJ = window.XJ;
  const U = XJ.util;
  const G = XJ.Geo;
  const C = XJ.CONFIG;

  const FONT_SANS = '"Noto Sans SC","PingFang SC","Microsoft YaHei","Segoe UI",sans-serif';
  const FONT_SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif';
  const PLAN_COLOR = '#245A66';
  const PLAN_END_COLOR = '#B75A38';
  const LABEL_PAD = 4;
  const TAG_MAX = 72;

  function flatFromPath(path) {
    if (!Array.isArray(path) || !path.length) return new Float64Array(0);
    const out = new Float64Array(path.length * 2);
    let n = 0;
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      if (!p || p.length < 2) continue;
      const lng = Number(p[0]), lat = Number(p[1]);
      if (!isFinite(lng) || !isFinite(lat)) continue;
      out[n++] = G.lngToWx(lng);
      out[n++] = G.latToWy(lat);
    }
    return out.slice(0, n);
  }

  function bboxOfFlat(flat) {
    if (!flat || flat.length < 2) return [0, 0, 0, 0];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i], y = flat[i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return [minX, minY, maxX, maxY];
  }

  function clipName(s, max) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (s.length > max) s = s.slice(0, max - 1) + '…';
    return s;
  }

  function anchorAt(path, t) {
    if (!path || !path.length) return null;
    const idx = Math.min(path.length - 1, Math.max(0, Math.round((path.length - 1) * t)));
    return path[idx];
  }

  /** 屏幕像素点到折线的距离是否在阈值内（带包围盒快速剔除） */
  function hitFlat(flat, bbox, px, py, view, threshold) {
    if (!flat || flat.length < 4) return false;
    const S = view.S;
    const bx = (bbox[0] - view.cxw) * S + view.w / 2;
    const by = (bbox[1] - view.cyw) * S + view.h / 2;
    const bw = (bbox[2] - bbox[0]) * S;
    const bh = (bbox[3] - bbox[1]) * S;
    if (px < bx - threshold || px > bx + bw + threshold || py < by - threshold || py > by + bh + threshold) return false;
    const ox = view.w / 2 - view.cxw * S;
    const oy = view.h / 2 - view.cyw * S;
    const thr2 = threshold * threshold;
    let x0 = flat[0] * S + ox, y0 = flat[1] * S + oy;
    for (let i = 2; i < flat.length; i += 2) {
      const x1 = flat[i] * S + ox, y1 = flat[i + 1] * S + oy;
      if (px >= Math.min(x0, x1) - threshold && px <= Math.max(x0, x1) + threshold &&
          py >= Math.min(y0, y1) - threshold && py <= Math.max(y0, y1) + threshold) {
        const dx = x1 - x0, dy = y1 - y0;
        const len2 = dx * dx + dy * dy;
        let t = len2 > 0 ? ((px - x0) * dx + (py - y0) * dy) / len2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - (x0 + t * dx), qy = py - (y0 + t * dy);
        if (qx * qx + qy * qy <= thr2) return true;
      }
      x0 = x1; y0 = y1;
    }
    return false;
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function noop() {}

  class MapView {
    constructor(opts) {
      this.stage = opts.stage || (opts.container && opts.container.parentElement);
      this.container = opts.container;
      this.geo = opts.geo;
      this.store = opts.store;
      this.routes = opts.routes || (this.geo && this.geo.routes) || [];
      this.handlers = Object.assign({
        onHover: noop,
        onCountyClick: noop,
        onCountyFocus: noop,
        onRouteClick: noop,
        onBlankClick: noop,
        onPlanClick: noop,
        onReady: noop,
        onFail: noop
      }, opts.handlers || {});

      this.map = null;
      this.canvas = null;
      this.ctx = null;
      this.customLayer = null;
      this.roadNet = null;
      this._view = null;
      this._ready = false;
      this._failed = false;
      this._isDragging = false;
      this._raf = 0;
      this._focusTimer = null;
      this._resizeObs = null;
      this.hover = null;
      this.focus = null;
      this.activeRoute = null;
      this.plan = null;

      this._curated = [];
      this._curatedById = {};
      this._curatedWalks = {};
      this._savedPlanned = [];
      this._savedById = {};
      this._labelProvinces = [];
      this._labelPrefectures = [];
      this._featuresKey = null;

      this._buildCurated();
      this._rebuildSaved();
      this._buildProvinceLabels();
      this._buildPrefectureLabels();
      this._computeChinaBBox();
      this._unsub = this.store.on((evt) => this._onStore(evt));
    }

    /* ---------------- 数据缓存 ---------------- */

    _buildCurated() {
      this._curated = [];
      this._curatedById = {};
      (this.routes || []).forEach((route) => {
        const flat = flatFromPath(route.path);
        if (flat.length < 4) return;
        const item = { route: route, flat: flat, bbox: bboxOfFlat(flat) };
        this._curated.push(item);
        this._curatedById[route.id] = item;
      });
    }

    _rebuildSaved() {
      this._curatedWalks = {};
      this._savedPlanned = [];
      this._savedById = {};
      const list = (this.store && this.store.state && this.store.state.routes) || [];
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (!entry) continue;
        if (entry.kind === 'curated') {
          if (this._curatedById[entry.refId]) this._curatedWalks[entry.refId] = entry;
        } else {
          const flat = flatFromPath(entry.path);
          if (flat.length < 4) continue;
          const item = { entry: entry, flat: flat, bbox: bboxOfFlat(flat) };
          this._savedPlanned.push(item);
          this._savedById[entry.id] = item;
        }
      }
    }

    _buildProvinceLabels() {
      const list = [];
      (this.geo.provinces || []).forEach((p) => {
        const b = p.bbox;
        const area = Math.max(0, (b[2] - b[0]) * (b[3] - b[1]));
        list.push({
          feature: p,
          adcode: p.adcode,
          name: p.name,
          short: p.short || p.name,
          wx: p.wx, wy: p.wy, bbox: b,
          area: area
        });
      });
      list.sort((a, b) => b.area - a.area);
      this._labelProvinces = list;
    }

    _buildPrefectureLabels() {
      const list = [];
      (this.geo.prefectures || []).forEach((f) => {
        // 直辖市 / 特别行政区 / 台湾：地级与省级同名，避免重复标注
        if (this.geo.provByAdcode && this.geo.provByAdcode[f.adcode]) return;
        list.push({
          feature: f, adcode: f.adcode, name: f.name,
          wx: f.wx, wy: f.wy, bbox: f.bbox,
          area: Math.max(0, (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
        });
      });
      list.sort((a, b) => b.area - a.area);
      this._labelPrefectures = list;
    }

    _computeChinaBBox() {
      let b = [Infinity, Infinity, -Infinity, -Infinity];
      (this.geo.provinces || []).forEach((p) => {
        const q = p.bbox;
        if (q[0] < b[0]) b[0] = q[0];
        if (q[1] < b[1]) b[1] = q[1];
        if (q[2] > b[2]) b[2] = q[2];
        if (q[3] > b[3]) b[3] = q[3];
      });
      if (!isFinite(b[0])) b = G.pathBBox([[73.5, 18.2], [134.8, 53.6]]);
      this._chinaBBox = b;
    }

    /* ---------------- 生命周期 ---------------- */

    init() {
      if (this._ready || this._failed) return;
      if (!window.AMap || !window.AMap.Map || !window.AMap.CustomLayer) {
        this._fail('高德地图脚本未能加载');
        return;
      }
      try {
        const self = this;
        const map = new window.AMap.Map(this.container, {
          viewMode: '2D',
          zoom: 5,
          center: C.homeCenter,
          resizeEnable: true,
          zooms: [Math.min(3, C.minZoom), 19],
          features: ['bg', 'road', 'building', 'point'],
          mapStyle: 'amap://styles/normal',
          dragEnable: true,
          wheelEnable: true,
          zoomEnable: true,
          jogEnable: false,
          animateEnable: true,
          doubleClickZoom: false,
          keyboardEnable: true
        });
        this.map = map;

        if (window.AMap.TileLayer && window.AMap.TileLayer.RoadNet) {
          try {
            this.roadNet = new window.AMap.TileLayer.RoadNet({
              zIndex: 20, opacity: 0.95, zooms: [3, 20], detectRetina: true
            });
            this.roadNet.setMap(map);
          } catch (e) {
            console.warn('[map-view] RoadNet 不可用', e);
            this.roadNet = null;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.className = 'xingji-overlay';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.pointerEvents = 'none';
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.customLayer = new window.AMap.CustomLayer(canvas, { zIndex: 90, zooms: [1, 20] });
        this.customLayer.render = function () { self._render(); };
        this.customLayer.setMap(map);

        map.on('complete', function () { self._afterReady(); });
        map.on('movestart', function () { self._isDragging = true; self._clearHover(); });
        map.on('moveend', function () { self._isDragging = false; self._afterMove(); });
        map.on('zoomstart', function () { self._clearHover(); });
        map.on('zoomend', function () { self._afterMove(); });
        map.on('mousemove', function (e) { self._onMouseMove(e); });
        map.on('mouseout', function () { self._clearHover(); });
        map.on('click', function (e) { self._onClick(e); });
        map.on('dblclick', function (e) { self._onDblClick(e); });
        map.on('resize', function () { self.requestRender(); });

        if (window.ResizeObserver) {
          this._resizeObs = new ResizeObserver(function () { self.requestRender(); });
          this._resizeObs.observe(this.stage);
        } else {
          window.addEventListener('resize', this._onWinResize = function () { self.requestRender(); });
        }

        this._applyBasePrefs();
        this._ready = true;
        this.handlers.onReady();
        this.goHome(true);
        requestAnimationFrame(function () { self._render(); });
      } catch (err) {
        console.error('[map-view] 初始化失败', err);
        this._fail('高德地图初始化失败');
      }
    }

    _fail(message) {
      if (this._failed) return;
      this._failed = true;
      try { this.handlers.onFail(message || '地图暂时不可用'); } catch (e) { /* ignore */ }
    }

    _afterReady() { this.requestRender(); }

    _afterMove() {
      this._clearHover();
      this.requestRender();
    }

    destroy() {
      if (this._unsub) this._unsub();
      if (this._raf) cancelAnimationFrame(this._raf);
      if (this._focusTimer) clearTimeout(this._focusTimer);
      if (this._resizeObs) this._resizeObs.disconnect();
      if (this._onWinResize) window.removeEventListener('resize', this._onWinResize);
      if (this.map && this.map.destroy) {
        try { this.map.destroy(); } catch (e) { /* ignore */ }
      }
      this.map = null;
    }

    isReady() { return !!(this._ready && this.map && !this._failed); }
    isFailed() { return !!this._failed; }

    /* ---------------- 仓库事件 ---------------- */

    _onStore(evt) {
      if (!evt || evt.type !== 'change') return;
      if (evt.action === 'pref') {
        this._applyBasePrefs();
      } else {
        this._rebuildSaved();
        if (evt.action === 'reset' || evt.action === 'import') this.plan = null;
        this._validateActive();
      }
      this._clearHover();
      this.requestRender();
    }

    _validateActive() {
      const a = this.activeRoute;
      if (!a) return;
      if (a.kind === 'curated' && !this._curatedById[a.id]) this.activeRoute = null;
      else if (a.kind === 'saved' && !this._savedById[a.id]) this.activeRoute = null;
    }

    _applyBasePrefs() {
      if (!this.map) return;
      this._featuresKey = null;
      this._syncBaseFeatures();
      const p = this.store.state.prefs;
      if (this.roadNet) {
        try { if (p.roads) this.roadNet.show(); else this.roadNet.hide(); } catch (e) { /* ignore */ }
      }
      this.requestRender();
    }

    /**
     * 底图标注分级显示：低倍时用自绘省 / 市名（与高德省级标注不重复），
     * 放大到 7 级后再交给高德原生标注（城市、区县、高速 / 国道编号牌）。
     */
    _syncBaseFeatures() {
      if (!this.map) return;
      const p = this.store.state.prefs;
      const zoom = Number(this.map.getZoom()) || 0;
      const features = ['bg'];
      if (p.roads) features.push('road', 'building');
      if (p.baselabels && zoom >= 7) features.push('point');
      const key = features.join(',');
      if (key === this._featuresKey) return;
      this._featuresKey = key;
      try { this.map.setFeatures(features); } catch (e) { console.warn('[map-view] setFeatures', e); }
    }

    /* ---------------- 对外操作 ---------------- */

    setActiveRoute(active) {
      this.activeRoute = active || null;
      this._validateActive();
      this.requestRender();
    }

    setPlan(plan) {
      if (!plan || !Array.isArray(plan.path) || plan.path.length < 2) {
        this.plan = null;
        this.requestRender();
        return;
      }
      const flat = flatFromPath(plan.path);
      this.plan = Object.assign({}, plan, { flat: flat, bbox: bboxOfFlat(flat) });
      this.requestRender();
    }

    clearPlan() {
      if (!this.plan) return;
      this.plan = null;
      this.requestRender();
    }

    _size() {
      let w = this.stage ? this.stage.clientWidth : 0;
      let h = this.stage ? this.stage.clientHeight : 0;
      if ((!w || !h) && this.map && this.map.getSize) {
        const s = this.map.getSize();
        w = w || (s.getWidth ? s.getWidth() : s.width) || 0;
        h = h || (s.getHeight ? s.getHeight() : s.height) || 0;
      }
      if (!w || !h) {
        w = w || window.innerWidth || 1024;
        h = h || Math.max(360, window.innerHeight - 200);
      }
      return { width: w, height: h };
    }

    _drawerCover() {
      const drawer = window.XJ && window.XJ.Drawer;
      if (!drawer || !drawer.enabled) return 0;
      if (typeof drawer.fitCover === 'function') return Math.max(0, Number(drawer.fitCover()) || 0);
      return 0;
    }

    _padForFit() {
      const width = this._size().width;
      if (width < 700) return { top: 76, right: 58, bottom: 62 + this._drawerCover(), left: 40 };
      return { top: 92, right: 72, bottom: 92, left: 72 };
    }

    _setView(center, zoom, immediate) {
      if (!this.map) return;
      const z = U.clamp(Number(zoom), C.minZoom, C.maxZoom);
      const c = [Number(center[0]), Number(center[1])];
      this.map.setZoomAndCenter(z, c, !!immediate);
      this.requestRender();
    }

    goHome(immediate) {
      if (!this.map) return;
      const size = this._size();
      const width = size.width;
      const pad = width < 700
        ? { top: 72, right: 14, bottom: 34 + this._drawerCover(), left: 14 }
        : { top: 86, right: 40, bottom: 58, left: 40 };
      const fit = G.fitBBox(this._chinaBBox, size.width, size.height, pad, {
        minZoom: Math.min(3, C.minZoom), maxZoom: 5.25
      });
      this._setView(fit.center, fit.zoom, !!immediate);
    }

    zoomBy(delta) {
      if (!this.map) return;
      const center = this.map.getCenter();
      this._setView([center.getLng(), center.getLat()], this.map.getZoom() + delta, false);
    }

    fitFeature(feature, opts) {
      if (!this.map || !feature || !feature.bbox) return;
      const o = opts || {};
      const size = this._size();
      const pad = typeof o.padding === 'number'
        ? o.padding
        : (o.padding || this._padForFit());
      const fit = G.fitBBox(feature.bbox, size.width, size.height, pad, {
        minZoom: o.minZoom != null ? o.minZoom : 5.4,
        maxZoom: o.maxZoom != null ? o.maxZoom : 11.2
      });
      this._setView(fit.center, fit.zoom, !!o.immediate);
    }

    fitLngLatPath(path, opts) {
      if (!this.map || !Array.isArray(path) || path.length < 2) return;
      const o = opts || {};
      const size = this._size();
      const pad = o.padding != null ? o.padding : this._padForFit();
      const fit = G.fitBBox(G.pathBBox(path), size.width, size.height, pad, {
        minZoom: o.minZoom != null ? o.minZoom : 4.2,
        maxZoom: o.maxZoom != null ? o.maxZoom : 10.5
      });
      this._setView(fit.center, fit.zoom, !!o.immediate);
    }

    flashFeature(feature, duration) {
      if (!feature) return;
      const ms = duration || 2600;
      this.focus = { feature: feature, until: Date.now() + ms };
      if (this._focusTimer) clearTimeout(this._focusTimer);
      this._focusTimer = setTimeout(() => {
        this.focus = null;
        this._focusTimer = null;
        this.requestRender();
      }, ms + 40);
      this.requestRender();
    }

    focusFeature(feature, opts) {
      if (!feature) return;
      const o = opts || {};
      if (o.fit !== false) this.fitFeature(feature, o);
      this.flashFeature(feature, o.duration || 2600);
    }

    /** 把地图上的选中路线滚到可见范围（如搜索选中路线） */
    fitActiveRoute() {
      const a = this._resolveActive();
      if (!a || !this.map) return;
      const item = a.kind === 'curated' ? this._curatedById[a.id] : this._savedById[a.id];
      if (!item) return;
      const path = a.kind === 'curated' ? item.route.path : item.entry.path;
      this.fitLngLatPath(path, { maxZoom: 9.6 });
    }

    _resolveActive() {
      const a = this.activeRoute;
      if (!a) return null;
      if (a.kind === 'curated' && this._curatedById[a.id]) return a;
      if (a.kind === 'saved' && this._savedById[a.id]) return a;
      return null;
    }

    /* ---------------- 屏幕投影与渲染 ---------------- */

    requestRender() {
      if (this._raf || !this.map) return;
      const self = this;
      this._raf = requestAnimationFrame(function () {
        self._raf = 0;
        self._render();
      });
    }

    _bboxVisible(bbox, view, margin) {
      const m = margin || 0;
      const S = view.S;
      const x0 = (bbox[0] - view.cxw) * S + view.w / 2;
      const x1 = (bbox[2] - view.cxw) * S + view.w / 2;
      const y0 = (bbox[1] - view.cyw) * S + view.h / 2;
      const y1 = (bbox[3] - view.cyw) * S + view.h / 2;
      return x1 >= -m && x0 <= view.w + m && y1 >= -m && y0 <= view.h + m;
    }

    _traceFeature(ctx, f, view) {
      const rings = f.rings;
      const S = view.S;
      const ox = view.w / 2 - view.cxw * S;
      const oy = view.h / 2 - view.cyw * S;
      for (let r = 0; r < rings.length; r++) {
        const ring = rings[r];
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i] * S + ox;
          const y = ring[i + 1] * S + oy;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
    }

    _strokeFeatures(ctx, view, list, color, width) {
      const S = view.S;
      const ox = view.w / 2 - view.cxw * S;
      const oy = view.h / 2 - view.cyw * S;
      ctx.save();
      ctx.beginPath();
      for (let k = 0; k < list.length; k++) {
        const f = list[k];
        if (!this._bboxVisible(f.bbox, view, 2)) continue;
        const rings = f.rings;
        for (let r = 0; r < rings.length; r++) {
          const ring = rings[r];
          for (let i = 0; i < ring.length; i += 2) {
            const x = ring[i] * S + ox;
            const y = ring[i + 1] * S + oy;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
        }
      }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.restore();
    }

    _render() {
      if (!this.map || !this.ctx) return;
      try {
        const size = this._size();
        const w = size.width, h = size.height;
        if (w < 2 || h < 2) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
        if (this.canvas.width !== cw || this.canvas.height !== ch) {
          this.canvas.width = cw;
          this.canvas.height = ch;
          this.canvas.style.width = w + 'px';
          this.canvas.style.height = h + 'px';
        }
        const ctx = this.ctx;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const zoom = this.map.getZoom();
        const S = Math.pow(2, zoom);
        const center = this.map.getCenter();
        const view = {
          w: w, h: h, zoom: zoom, S: S,
          cxw: G.lngToWx(center.getLng()),
          cyw: G.latToWy(center.getLat())
        };
        this._view = view;

        const prefs = this.store.state.prefs;
        const visited = this.store.state.visited;
        const cities = this.store.state.cities || {};
        this._syncBaseFeatures();
        const hoverScope = this.hover && this.hover.type === 'county' ? this.hover.scope : null;
        const hoverAd = this.hover && this.hover.type === 'county' && hoverScope === 'county' && this.hover.feature
          ? this.hover.feature.adcode : null;
        const hoverPref = this.hover && this.hover.type === 'county' && hoverScope === 'city' && this.hover.prefFeature
          ? this.hover.prefFeature : null;

        const layout = this._layoutLabels(ctx, view, prefs, visited);

        this._drawFills(ctx, view, visited, hoverAd, cities, hoverPref);
        this._drawBoundaries(ctx, view, prefs);
        if (this.hover && this.hover.type === 'county' && this.hover.feature) {
          const f = hoverPref || this.hover.feature;
          const color = this.hover.visited ? 'rgba(143,63,34,.95)' : 'rgba(47,110,103,.95)';
          this._strokeFeature(ctx, view, f, color, 1.8);
        }
        this._drawFocus(ctx, view);
        if (prefs.routes) this._drawRoutes(ctx, view);
        this._drawLabels(ctx, view, layout, prefs, visited);
      } catch (err) {
        console.error('[map-view] 渲染失败', err);
      }
    }

    _strokeFeature(ctx, view, f, color, width) {
      ctx.save();
      ctx.beginPath();
      this._traceFeature(ctx, f, view);
      ctx.lineJoin = 'round';
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.restore();
    }

    _drawFills(ctx, view, visited, hoverAd, cities, hoverPref) {
      const prefs = cities || {};
      // 整市打卡：按地级市边界整块填色
      if (hoverPref && !prefs[hoverPref.adcode]) {
        if (this._bboxVisible(hoverPref.bbox, view, 4)) {
          ctx.beginPath();
          this._traceFeature(ctx, hoverPref, view);
          ctx.fillStyle = 'rgba(47,110,103,0.16)';
          ctx.fill('evenodd');
        }
      }
      Object.keys(prefs).forEach(function (p) {
        const pf = this.geo.prefByAdcode[p];
        if (!pf) return;
        if (!this._bboxVisible(pf.bbox, view, 4)) return;
        const isHover = !!hoverPref && hoverPref.adcode === p;
        ctx.beginPath();
        this._traceFeature(ctx, pf, view);
        ctx.fillStyle = isHover ? 'rgba(183,90,56,0.58)' : 'rgba(183,90,56,0.34)';
        ctx.fill('evenodd');
      }, this);
      const counties = this.geo.counties;
      for (let i = 0; i < counties.length; i++) {
        const f = counties[i];
        const isVisited = !!visited[f.adcode];
        const isHover = f.adcode === hoverAd;
        if (!isVisited && !isHover) continue;
        if (!this._bboxVisible(f.bbox, view, 4)) continue;
        ctx.beginPath();
        this._traceFeature(ctx, f, view);
        if (isVisited) ctx.fillStyle = isHover ? 'rgba(183,90,56,0.58)' : 'rgba(183,90,56,0.34)';
        else ctx.fillStyle = 'rgba(47,110,103,0.16)';
        ctx.fill('evenodd');
      }
    }

    _drawBoundaries(ctx, view, prefs) {
      if (!prefs.boundaries) return;
      const zoom = view.zoom;
      this._strokeFeatures(ctx, view, this.geo.provinces,
        'rgba(42,48,40,' + (zoom < 6.5 ? 0.58 : 0.48) + ')', zoom < 7 ? 1.25 : 1.6);
      if (zoom >= 5.2) {
        const alpha = zoom < 6.5 ? 0.26 : zoom < 8.5 ? 0.34 : 0.38;
        this._strokeFeatures(ctx, view, this.geo.prefectures,
          'rgba(66,72,60,' + alpha + ')', zoom < 7 ? 0.75 : 1);
      }
      if (zoom >= 6.6) {
        const alpha = zoom < 8.4 ? 0.34 : 0.46;
        this._strokeFeatures(ctx, view, this.geo.counties,
          'rgba(78,80,68,' + alpha + ')', zoom < 8.4 ? 0.7 : 0.95);
      }
    }

    _drawFocus(ctx, view) {
      if (!this.focus) return;
      if (Date.now() > this.focus.until) {
        this.focus = null;
        return;
      }
      const f = this.focus.feature;
      if (!f || !f.rings || !this._bboxVisible(f.bbox, view, 8)) return;
      ctx.save();
      ctx.beginPath();
      this._traceFeature(ctx, f, view);
      ctx.fillStyle = 'rgba(183,90,56,0.17)';
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(143,63,34,0.95)';
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    _drawFlatLine(ctx, view, flat, color, width, alpha, halo, casing) {
      const S = view.S;
      const ox = view.w / 2 - view.cxw * S;
      const oy = view.h / 2 - view.cyw * S;
      const trace = function () {
        ctx.beginPath();
        ctx.moveTo(flat[0] * S + ox, flat[1] * S + oy);
        for (let i = 2; i < flat.length; i += 2) ctx.lineTo(flat[i] * S + ox, flat[i + 1] * S + oy);
      };
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.globalAlpha = alpha;
      if (halo) {
        trace();
        ctx.strokeStyle = U.hexToRgba(color, 0.2);
        ctx.lineWidth = width + 9;
        ctx.stroke();
      }
      if (casing) {
        trace();
        ctx.strokeStyle = 'rgba(255,252,244,0.92)';
        ctx.lineWidth = width + 2.6;
        ctx.stroke();
      }
      trace();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.restore();
    }

    _drawRoutes(ctx, view) {
      const active = this._resolveActive();
      const activeSavedId = active && active.kind === 'saved' ? active.id : null;
      const activeCuratedId = active && active.kind === 'curated' ? active.id : null;

      for (let i = 0; i < this._savedPlanned.length; i++) {
        const item = this._savedPlanned[i];
        if (item.entry.id === activeSavedId) continue;
        if (!this._bboxVisible(item.bbox, view, 10)) continue;
        this._drawFlatLine(ctx, view, item.flat, item.entry.color || PLAN_COLOR, 2.7, 0.62, false, true);
      }

      for (let i = 0; i < this._curated.length; i++) {
        const item = this._curated[i];
        const id = item.route.id;
        if (id === activeCuratedId) continue;
        if (!this._bboxVisible(item.bbox, view, 10)) continue;
        const saved = !!this._curatedWalks[id];
        this._drawFlatLine(ctx, view, item.flat, item.route.color || '#B75A38',
          saved ? 3.0 : 2.2, saved ? 0.74 : 0.48, false, true);
      }

      if (active) {
        const item = active.kind === 'curated' ? this._curatedById[active.id] : this._savedById[active.id];
        if (item && this._bboxVisible(item.bbox, view, 12)) {
          const color = active.kind === 'curated'
            ? (item.route.color || '#B75A38')
            : (item.entry.color || PLAN_COLOR);
          this._drawFlatLine(ctx, view, item.flat, color, 4.8, 1, true, true);
        }
      }

      if (this.plan && this._bboxVisible(this.plan.bbox, view, 14)) {
        this._drawFlatLine(ctx, view, this.plan.flat, PLAN_COLOR, 4.3, 1, true, true);
      }
    }

    /* ---------------- 注记布局 ---------------- */

    _layoutLabels(ctx, view, prefs, visited) {
      const zoom = view.zoom;
      const rects = [];
      const commands = [];
      const tagged = new Set();
      const S = view.S;

      const overlaps = function (rect, pad) {
        const p = pad == null ? LABEL_PAD : pad;
        for (let i = 0; i < rects.length; i++) {
          if (U.intersects(rect, rects[i], p)) return true;
        }
        return false;
      };
      const inView = function (x, y, margin) {
        return x >= margin && x <= view.w - margin && y >= margin && y <= view.h - margin;
      };
      const placeRect = function (candidates, w, h) {
        for (let i = 0; i < candidates.length; i++) {
          const x = candidates[i][0], y = candidates[i][1];
          if (x < 6 || y < 6 || x + w > view.w - 6 || y + h > view.h - 6) continue;
          const rect = { x: x, y: y, w: w, h: h };
          if (overlaps(rect, LABEL_PAD)) continue;
          return rect;
        }
        return null;
      };

      /* 1. 规划路线的起终点标记与名称（最优先） */
      if (prefs.routes && this.plan) {
        const path = this.plan.path;
        const endpoints = [
          { label: '起', name: this.plan.originName || '起点', color: PLAN_COLOR, pt: path[0] },
          { label: '终', name: this.plan.destName || '终点', color: PLAN_END_COLOR, pt: path[path.length - 1] }
        ];
        for (let i = 0; i < endpoints.length; i++) {
          const ep = endpoints[i];
          if (!ep.pt) continue;
          const x = (G.lngToWx(ep.pt[0]) - view.cxw) * S + view.w / 2;
          const y = (G.latToWy(ep.pt[1]) - view.cyw) * S + view.h / 2;
          if (!inView(x, y, 10)) continue;
          const pinRect = { x: x - 13, y: y - 13, w: 26, h: 26 };
          commands.push({ layer: 4, type: 'pin', x: x, y: y, label: ep.label, color: ep.color });
          rects.push(pinRect);
          const name = clipName(ep.name, 12);
          if (!name) continue;
          const font = '600 11.5px ' + FONT_SANS;
          ctx.font = font;
          const w = ctx.measureText(name).width + 20;
          const h = 24;
          const rect = placeRect([
            [x + 17, y - h / 2], [x - 17 - w, y - h / 2],
            [x - w / 2, y - 17 - h], [x - w / 2, y + 17]
          ], w, h);
          if (!rect) continue;
          rects.push(rect);
          commands.push({
            layer: 4, type: 'pill', x: rect.x, y: rect.y, w: w, h: h, text: name, font: font,
            bg: 'rgba(255,252,244,0.97)', fg: '#243229', border: U.hexToRgba(ep.color, 0.5)
          });
        }
      }

      const active = prefs.routes ? this._resolveActive() : null;

      /* 2. 当前选中路线的名称牌 */
      if (active) {
        const item = active.kind === 'curated' ? this._curatedById[active.id] : this._savedById[active.id];
        if (item) {
          const title = active.kind === 'curated' ? item.route.title : item.entry.title;
          const color = active.kind === 'curated'
            ? (item.route.color || '#B75A38')
            : (item.entry.color || PLAN_COLOR);
          const font = '600 12px ' + FONT_SANS;
          ctx.font = font;
          const text = clipName(title, 16);
          const w = ctx.measureText(text).width + 26;
          const h = 26;
          const path = active.kind === 'curated' ? item.route.path : item.entry.path;
          const ts = [0.5, 0.35, 0.65, 0.2, 0.8, 0.12, 0.88];
          let placed = false;
          for (let i = 0; i < ts.length && !placed; i++) {
            const a = anchorAt(path, ts[i]);
            if (!a) continue;
            const x = (G.lngToWx(a[0]) - view.cxw) * S + view.w / 2;
            const y = (G.latToWy(a[1]) - view.cyw) * S + view.h / 2;
            if (!inView(x, y, 8)) continue;
            const rect = placeRect([
              [x - w / 2, y - 38], [x - w / 2, y + 16],
              [x + 14, y - h / 2], [x - w - 14, y - h / 2]
            ], w, h);
            if (!rect) continue;
            rects.push(rect);
            commands.push({
              layer: 3, type: 'pill', x: rect.x, y: rect.y, w: w, h: h, text: text, font: font,
              bg: color, fg: '#FFFDF7', border: 'rgba(255,253,247,0.34)'
            });
            placed = true;
          }
        }
      }

      /* 3. 已走过精选路线的印章徽标 */
      if (prefs.routes) {
        for (let i = 0; i < this._curated.length; i++) {
          const item = this._curated[i];
          if (!this._curatedWalks[item.route.id]) continue;
          if (active && active.kind === 'curated' && active.id === item.route.id) continue;
          const mid = U.pathMidpoint(item.route.path);
          if (!mid) continue;
          const x = (G.lngToWx(mid.lng) - view.cxw) * S + view.w / 2;
          const y = (G.latToWy(mid.lat) - view.cyw) * S + view.h / 2;
          if (!inView(x, y, 12)) continue;
          const rect = { x: x - 10, y: y - 10, w: 20, h: 20 };
          if (overlaps(rect, 2)) continue;
          rects.push(rect);
          commands.push({ layer: 3, type: 'badge', x: x, y: y, color: item.route.color || '#B75A38' });
        }
      }

      /* 4. 已点亮区县的标签（按最近点亮优先） */
      if (prefs.labels && zoom >= 5.4 && zoom < 9.3) {
        const list = [];
        const keys = Object.keys(visited);
        for (let i = 0; i < keys.length; i++) {
          const ad = keys[i];
          const f = this.geo.countyByAdcode[ad];
          if (f) list.push([ad, f, visited[ad] || 0, false]);
        }
        const cityKeys = Object.keys(this.store.state.cities || {});
        for (let i = 0; i < cityKeys.length; i++) {
          const p = cityKeys[i];
          const pf = this.geo.prefByAdcode[p];
          if (pf) list.push(['city:' + p, pf, (this.store.state.cities[p]) || 0, true]);
        }
        list.sort(function (a, b) { return b[2] - a[2]; });
        const font = '600 11px ' + FONT_SANS;
        ctx.font = font;
        const h = 21;
        let count = 0;
        for (let i = 0; i < list.length && count < TAG_MAX; i++) {
          const ad = list[i][0], f = list[i][1], isCity = !!list[i][3];
          if (!this._bboxVisible(f.bbox, view, 6)) continue;
          const x = (f.wx - view.cxw) * S + view.w / 2;
          const y = (f.wy - view.cyw) * S + view.h / 2;
          if (!inView(x, y, 12)) continue;
          const baseText = f.short || f.name;
          if (!baseText) continue;
          const text = isCity ? baseText + ' · 全域' : baseText;
          const w = ctx.measureText(text).width + 24;
          const rect = { x: x - w / 2, y: y - h / 2, w: w, h: h };
          if (overlaps(rect, 3)) continue;
          rects.push(rect);
          tagged.add(ad);
          count++;
          commands.push({
            layer: 2, type: 'tag', x: rect.x, y: rect.y, w: w, h: h, text: text, adcode: ad, font: font
          });
        }
      }

      /* 5. 地级市名称（只在底图原生标注隐藏的低倍区间出现） */
      if (prefs.labels && zoom >= 5.4 && zoom < 7.05) {
        const size = zoom < 6.2 ? 11 : 11.5;
        const font = '500 ' + size + 'px ' + FONT_SANS;
        ctx.font = font;
        const alpha = zoom < 6.2 ? 0.58 : 0.66;
        for (let i = 0; i < this._labelPrefectures.length; i++) {
          const f = this._labelPrefectures[i];
          if (!this._bboxVisible(f.bbox, view, 26)) continue;
          const x = (f.wx - view.cxw) * S + view.w / 2;
          const y = (f.wy - view.cyw) * S + view.h / 2;
          if (!inView(x, y, 16)) continue;
          const text = f.name;
          if (!text) continue;
          const w = ctx.measureText(text).width + 8;
          const h = size + 6;
          const rect = { x: x - w / 2, y: y - h / 2, w: w, h: h };
          if (overlaps(rect, 6)) continue;
          rects.push(rect);
          commands.push({ layer: 1.5, type: 'pref', x: x, y: y, text: text, size: size, alpha: alpha });
        }
      }

      /* 6. 省级名称（低调，避开所有前景标签） */
      if (prefs.labels) {
        const size = zoom < 6.2 ? 13.5 : zoom < 8 ? 12 : zoom < 10 ? 11 : 11.5;
        const font = '600 ' + size + 'px ' + FONT_SERIF;
        const spacing = zoom < 6.2 ? '2px' : '1px';
        const alpha = zoom < 6.2 ? 0.55 : zoom < 8 ? 0.42 : zoom < 10 ? 0.34 : 0.3;
        ctx.save();
        ctx.font = font;
        if ('letterSpacing' in ctx) ctx.letterSpacing = spacing;
        for (let i = 0; i < this._labelProvinces.length; i++) {
          const p = this._labelProvinces[i];
          if (!this._bboxVisible(p.bbox, view, 30)) continue;
          const x = (p.wx - view.cxw) * S + view.w / 2;
          const y = (p.wy - view.cyw) * S + view.h / 2;
          if (!inView(x, y, 22)) continue;
          const text = p.short || p.name;
          if (!text) continue;
          const w = ctx.measureText(text).width + 14;
          const h = size + 8;
          const rect = { x: x - w / 2, y: y - h / 2, w: w, h: h };
          if (overlaps(rect, 5)) continue;
          rects.push(rect);
          commands.push({ layer: 1, type: 'prov', x: x, y: y, text: text, size: size, alpha: alpha });
        }
        ctx.restore();
      }

      commands.sort(function (a, b) { return a.layer - b.layer; });
      return { commands: commands, tagged: tagged, rects: rects };
    }

    _drawLabels(ctx, view, layout, prefs, visited) {
      const zoom = view.zoom;
      /* 未获得标签的已点亮区县用圆点兜底 */
      if (prefs.labels && zoom >= 6.2 && zoom < 9.3) {
        const S = view.S;
        ctx.save();
        const keys = Object.keys(visited);
        for (let i = 0; i < keys.length; i++) {
          const ad = keys[i];
          if (layout.tagged.has(ad)) continue;
          const f = this.geo.countyByAdcode[ad];
          if (!f) continue;
          if (!this._bboxVisible(f.bbox, view, 0)) continue;
          const x = (f.wx - view.cxw) * S + view.w / 2;
          const y = (f.wy - view.cyw) * S + view.h / 2;
          if (x < 4 || y < 4 || x > view.w - 4 || y > view.h - 4) continue;
          ctx.beginPath();
          ctx.arc(x, y, 2.4, 0, Math.PI * 2);
          ctx.fillStyle = '#B75A38';
          ctx.fill();
          ctx.lineWidth = 1.3;
          ctx.strokeStyle = 'rgba(255,252,244,0.92)';
          ctx.stroke();
        }
        const cityKeys = Object.keys(this.store.state.cities || {});
        for (let i = 0; i < cityKeys.length; i++) {
          const p = cityKeys[i];
          if (layout.tagged.has('city:' + p)) continue;
          const pf = this.geo.prefByAdcode[p];
          if (!pf) continue;
          if (!this._bboxVisible(pf.bbox, view, 0)) continue;
          const x = (pf.wx - view.cxw) * S + view.w / 2;
          const y = (pf.wy - view.cyw) * S + view.h / 2;
          if (x < 4 || y < 4 || x > view.w - 4 || y > view.h - 4) continue;
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fillStyle = '#B75A38';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = 'rgba(255,252,244,0.92)';
          ctx.stroke();
        }
        ctx.restore();
      }

      const cmds = layout.commands;
      for (let i = 0; i < cmds.length; i++) {
        const cmd = cmds[i];
        if (cmd.type === 'prov') {
          ctx.save();
          ctx.font = '600 ' + cmd.size + 'px ' + FONT_SERIF;
          if ('letterSpacing' in ctx) ctx.letterSpacing = zoom < 6.2 ? '2px' : '1px';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = 'rgba(255,252,244,0.72)';
          ctx.strokeText(cmd.text, cmd.x, cmd.y);
          ctx.fillStyle = 'rgba(44,54,44,' + cmd.alpha + ')';
          ctx.fillText(cmd.text, cmd.x, cmd.y);
          ctx.restore();
        } else if (cmd.type === 'pref') {
          ctx.save();
          ctx.font = '500 ' + cmd.size + 'px ' + FONT_SANS;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(252,250,244,0.78)';
          ctx.strokeText(cmd.text, cmd.x, cmd.y);
          ctx.fillStyle = 'rgba(48,56,46,' + cmd.alpha + ')';
          ctx.fillText(cmd.text, cmd.x, cmd.y + 0.5);
          ctx.restore();
        } else if (cmd.type === 'tag') {
          ctx.save();
          roundRect(ctx, cmd.x, cmd.y, cmd.w, cmd.h, cmd.h / 2);
          ctx.fillStyle = 'rgba(255,252,244,0.95)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(183,90,56,0.42)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cmd.x + 11, cmd.y + cmd.h / 2, 2.6, 0, Math.PI * 2);
          ctx.fillStyle = '#B75A38';
          ctx.fill();
          ctx.font = cmd.font;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#7D3B20';
          ctx.fillText(cmd.text, cmd.x + 17, cmd.y + cmd.h / 2 + 0.5);
          ctx.restore();
        } else if (cmd.type === 'pill') {
          ctx.save();
          roundRect(ctx, cmd.x, cmd.y, cmd.w, cmd.h, cmd.h / 2);
          ctx.fillStyle = cmd.bg;
          ctx.fill();
          if (cmd.border) {
            ctx.strokeStyle = cmd.border;
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
          ctx.font = cmd.font;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = cmd.fg || '#FFFDF7';
          ctx.fillText(cmd.text, cmd.x + cmd.w / 2, cmd.y + cmd.h / 2 + 0.5);
          ctx.restore();
        } else if (cmd.type === 'badge') {
          ctx.save();
          ctx.beginPath();
          ctx.arc(cmd.x, cmd.y, 9.5, 0, Math.PI * 2);
          ctx.fillStyle = cmd.color;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = 'rgba(255,252,244,0.92)';
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cmd.x - 3.8, cmd.y + 0.2);
          ctx.lineTo(cmd.x - 1.0, cmd.y + 3.0);
          ctx.lineTo(cmd.x + 4.2, cmd.y - 3.2);
          ctx.strokeStyle = '#FFFDF7';
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke();
          ctx.restore();
        } else if (cmd.type === 'pin') {
          ctx.save();
          ctx.beginPath();
          ctx.arc(cmd.x, cmd.y, 11.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,252,244,0.98)';
          ctx.fill();
          ctx.lineWidth = 2.4;
          ctx.strokeStyle = cmd.color;
          ctx.stroke();
          ctx.font = '600 10.5px ' + FONT_SANS;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = cmd.color;
          ctx.fillText(cmd.label, cmd.x, cmd.y + 0.5);
          ctx.restore();
        }
      }
    }

    /* ---------------- 交互命中 ---------------- */

    _eventPoint(e) {
      if (e && e.pixel) return { x: e.pixel.x, y: e.pixel.y };
      if (e && e.lnglat && this.map && this.map.lngLatToContainer) {
        const p = this.map.lngLatToContainer(e.lnglat);
        if (p) return { x: p.x, y: p.y };
      }
      return null;
    }

    _eventLngLat(e) {
      if (!e || !e.lnglat) return null;
      const ll = e.lnglat;
      const lng = ll.getLng ? ll.getLng() : ll.lng;
      const lat = ll.getLat ? ll.getLat() : ll.lat;
      if (!isFinite(lng) || !isFinite(lat)) return null;
      return { lng: lng, lat: lat };
    }

    _hitRouteAt(px, py) {
      if (!this._view || !this.store.state.prefs.routes) return null;
      const view = this._view;
      const test = function (flat, bbox) { return hitFlat(flat, bbox, px, py, view, 7); };
      if (this.plan && test(this.plan.flat, this.plan.bbox)) {
        return { type: 'plan', key: 'plan', plan: this.plan };
      }
      const active = this._resolveActive();
      if (active) {
        if (active.kind === 'curated') {
          const item = this._curatedById[active.id];
          if (item && test(item.flat, item.bbox)) {
            return {
              type: 'curated', key: 'curated:' + item.route.id,
              route: item.route, saved: !!this._curatedWalks[item.route.id]
            };
          }
        } else if (active.kind === 'saved') {
          const item = this._savedById[active.id];
          if (item && test(item.flat, item.bbox)) {
            return { type: 'saved', key: 'saved:' + item.entry.id, entry: item.entry };
          }
        }
      }
      for (let i = 0; i < this._curated.length; i++) {
        const item = this._curated[i];
        if (test(item.flat, item.bbox)) {
          const r = item.route;
          return {
            type: 'curated', key: 'curated:' + r.id,
            route: r, saved: !!this._curatedWalks[r.id]
          };
        }
      }
      for (let i = 0; i < this._savedPlanned.length; i++) {
        const item = this._savedPlanned[i];
        if (test(item.flat, item.bbox)) {
          return { type: 'saved', key: 'saved:' + item.entry.id, entry: item.entry };
        }
      }
      return null;
    }

    _hitAt(lng, lat, px, py) {
      const route = this._hitRouteAt(px, py);
      if (route) return route;
      const f = this.geo.countyAt(G.lngToWx(lng), G.latToWy(lat));
      if (!f) return null;
      const ad = f.adcode;
      const realPref = this.geo.prefByAdcode[f.pref] ? f.pref : null;
      const scope = realPref && this.store.effectiveMode(realPref) === 'city' ? 'city' : 'county';
      if (scope === 'city') {
        const prefFeature = this.geo.prefByAdcode[realPref];
        const ts = this.store.state.cities[realPref] || null;
        return {
          type: 'county', key: 'city:' + realPref, scope: 'city', feature: f,
          pref: realPref, prefFeature: prefFeature, prefName: prefFeature.name,
          countyName: f.name,
          visited: !!ts, visitedAt: ts,
          pinned: this.store.state.visited[ad] || null
        };
      }
      return {
        type: 'county', key: 'county:' + ad, scope: 'county', feature: f,
        pref: realPref || f.pref, countyName: f.name,
        visited: !!this.store.state.visited[ad],
        visitedAt: this.store.state.visited[ad] || null
      };
    }

    _onMouseMove(e) {
      if (this._isDragging || !this._view || !this.map) return;
      if (e && e.originEvent && e.originEvent.buttons && e.originEvent.buttons > 0) return;
      const p = this._eventPoint(e);
      const ll = this._eventLngLat(e);
      if (!p || !ll) return;
      const info = this._hitAt(ll.lng, ll.lat, p.x, p.y);
      if (!info) {
        if (this.hover) this._clearHover();
        else this._setCursor('');
        return;
      }
      this.hover = Object.assign({ x: p.x, y: p.y }, info);
      this._setCursor('pointer');
      this.handlers.onHover(Object.assign({ x: p.x, y: p.y }, info));
    }

    _setCursor(cursor) {
      if (this.container) this.container.style.cursor = cursor || '';
    }

    _clearHover() {
      if (!this.hover) return;
      this.hover = null;
      this._setCursor('');
      this.handlers.onHover(null);
    }

    _onClick(e) {
      if (!this._view || !this.map) return;
      if (e && e.originEvent && e.originEvent.buttons === 2) return;
      const p = this._eventPoint(e);
      const ll = this._eventLngLat(e);
      if (!p || !ll) return;
      const route = this._hitRouteAt(p.x, p.y);
      if (route) {
        if (route.type === 'plan') this.handlers.onPlanClick(route.plan);
        else if (route.type === 'curated') {
          this.handlers.onRouteClick({ kind: 'curated', routeId: route.route.id, route: route.route });
        } else {
          this.handlers.onRouteClick({ kind: 'saved', entryId: route.entry.id, entry: route.entry });
        }
        return;
      }
      const f = this.geo.countyAt(G.lngToWx(ll.lng), G.latToWy(ll.lat));
      if (f) this.handlers.onCountyClick(f);
      else this.handlers.onBlankClick();
    }

    _onDblClick(e) {
      if (!this._view || !this.map) return;
      const p = this._eventPoint(e);
      const ll = this._eventLngLat(e);
      if (!p || !ll) return;
      const route = this._hitRouteAt(p.x, p.y);
      if (route) return;
      const f = this.geo.countyAt(G.lngToWx(ll.lng), G.latToWy(ll.lat));
      if (f) {
        this.focusFeature(f, { maxZoom: 11.2 });
        this.handlers.onCountyFocus(f);
      } else {
        this._setView([ll.lng, ll.lat], this.map.getZoom() + 1, false);
      }
    }
  }

  XJ.MapView = MapView;
})();
