/* 行迹 · 本地数据仓库（localStorage，可撤销，可导入导出） */
(function () {
  'use strict';
  const XJ = window.XJ;
  const U = XJ.util;
  const C = XJ.CONFIG;
  const MODES = ['driving', 'walking', 'riding'];
  const DEFAULT_PREFS = {
    boundaries: true,
    labels: true,
    routes: true,
    roads: true,
    baselabels: true,
    hintDismissed: false,
    checkinMode: 'city'
  };

  function freshState() {
    return { visited: {}, cities: {}, cityModes: {}, routes: [], prefs: Object.assign({}, DEFAULT_PREFS) };
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function sanitizePrefs(raw, base) {
    const out = Object.assign({}, base || DEFAULT_PREFS);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      Object.keys(DEFAULT_PREFS).forEach(function (k) {
        if (k === 'checkinMode') {
          if (raw[k] === 'city' || raw[k] === 'county') out[k] = raw[k];
        } else if (typeof raw[k] === 'boolean') {
          out[k] = raw[k];
        }
      });
    }
    return out;
  }

  function sanitizePlace(p) {
    if (!p || typeof p !== 'object') return null;
    const lng = Number(p.lng), lat = Number(p.lat);
    if (!isFinite(lng) || !isFinite(lat)) return null;
    return { name: String(p.name || '').slice(0, 80), lng: lng, lat: lat };
  }

  class Store {
    constructor(geo) {
      this.geo = geo;
      this.storageKey = C.storageKey;
      this.listeners = [];
      this.history = [];
      this.storageAvailable = true;
      this.curated = {};
      (geo.routes || []).forEach(function (r) { this.curated[r.id] = r; }, this);
      this.state = freshState();
      this._load();
    }

    on(fn) {
      const self = this;
      this.listeners.push(fn);
      return function () {
        const i = self.listeners.indexOf(fn);
        if (i !== -1) self.listeners.splice(i, 1);
      };
    }

    _emit(type, detail) {
      const evt = Object.assign({ type: type }, detail || {});
      this.listeners.slice().forEach(function (fn) {
        try { fn(evt); } catch (err) { console.error('[store listener]', err); }
      });
    }

    _write() {
      try {
        const payload = { app: C.appName, version: C.version, savedAt: Date.now(), data: this.state };
        localStorage.setItem(this.storageKey, JSON.stringify(payload));
        this.storageAvailable = true;
        return true;
      } catch (err) {
        this.storageAvailable = false;
        const quota = err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
        this._emit('storage-error', { message: quota ? '浏览器存储空间不足，这次改动没有被保存' : '浏览器禁用了本地存储，这次改动刷新后不会保留' });
        return false;
      }
    }

    _sanitize(input, basePrefs) {
      const inObj = input && typeof input === 'object' ? input : {};
      const visited = {};
      if (inObj.visited && typeof inObj.visited === 'object' && !Array.isArray(inObj.visited)) {
        Object.keys(inObj.visited).forEach(function (k) {
          if (!this.geo.countyByAdcode[k]) return;
          const v = inObj.visited[k];
          if (typeof v === 'number' && isFinite(v) && v > 0) visited[k] = v;
          else if (v === true) visited[k] = Date.now();
        }, this);
      }
      const routes = [];
      const seenIds = {};
      let totalPoints = 0;
      const self = this;
      const rawRoutes = Array.isArray(inObj.routes) ? inObj.routes : [];
      rawRoutes.forEach(function (r) {
        if (!r || typeof r !== 'object') return;
        let kind = r.kind === 'curated' ? 'curated' : 'planned';
        let id = typeof r.id === 'string' && r.id ? r.id.slice(0, 80) : U.uid('route');
        if (seenIds[id]) id = U.uid('route');
        const createdAt = Number(r.createdAt) > 0 && isFinite(Number(r.createdAt)) ? Number(r.createdAt) : Date.now();

        if (kind === 'curated') {
          const cr = self.curated[r.refId];
          if (!cr) return;
          if (routes.some(function (x) { return x.kind === 'curated' && x.refId === cr.id; })) return;
          seenIds[id] = true;
          routes.push({
            id: id, kind: 'curated', refId: cr.id, title: cr.title, mode: 'driving',
            distanceKm: cr.distance, durationSec: (cr.duration_min || 0) * 60,
            originName: cr.start, destName: cr.end, color: cr.color, createdAt: createdAt
          });
          return;
        }

        if (!Array.isArray(r.path)) return;
        const path = [];
        for (let i = 0; i < r.path.length; i++) {
          const p = r.path[i];
          if (!Array.isArray(p) || p.length < 2) continue;
          const lng = Number(p[0]), lat = Number(p[1]);
          if (!isFinite(lng) || !isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) continue;
          path.push([lng, lat]);
        }
        if (path.length < 2) return;
        if (totalPoints + path.length > 80000) return; // 保护本地存储
        totalPoints += path.length;
        seenIds[id] = true;
        const title = String(r.title || '').trim().slice(0, 60) || '未命名路线';
        const mode = MODES.indexOf(r.mode) !== -1 ? r.mode : 'driving';
        routes.push({
          id: id, kind: 'planned', refId: null, title: title, mode: mode,
          distanceKm: Number(r.distanceKm) > 0 ? Number(r.distanceKm) : 0,
          durationSec: Number(r.durationSec) > 0 ? Number(r.durationSec) : 0,
          origin: sanitizePlace(r.origin), dest: sanitizePlace(r.dest),
          vias: Array.isArray(r.vias) ? r.vias.map(function (v) { return String(v).slice(0, 60); }).slice(0, 8) : [],
          path: path, color: r.color || '#2E6E67', createdAt: createdAt
        });
      });

      const prefs = sanitizePrefs(inObj.prefs, basePrefs || DEFAULT_PREFS);
      const cities = {};
      const cityModes = {};
      const prefBy = this.geo.prefByAdcode || {};
      const prefCounties = this.geo.prefCounties || {};
      const hasCitiesField = !!(inObj.cities && typeof inObj.cities === 'object' && !Array.isArray(inObj.cities));

      if (hasCitiesField) {
        Object.keys(inObj.cities).forEach(function (k) {
          if (!prefBy[k] || !(prefCounties[k] && prefCounties[k].length)) return;
          const v = inObj.cities[k];
          if (typeof v === 'number' && isFinite(v) && v > 0) cities[k] = v;
          else if (v === true) cities[k] = Date.now();
        }, this);
      }
      if (inObj.cityModes && typeof inObj.cityModes === 'object' && !Array.isArray(inObj.cityModes)) {
        Object.keys(inObj.cityModes).forEach(function (k) {
          if (!prefBy[k]) return;
          const v = inObj.cityModes[k];
          if (v === 'city' || v === 'county') cityModes[k] = v;
        }, this);
      }

      // 旧版备份（没有 cities 字段）：保留原有区县粒度，迁移为这些城市的单独设置
      if (!hasCitiesField && Object.keys(visited).length) {
        Object.keys(visited).forEach(function (k) {
          const f = this.geo.countyByAdcode[k];
          if (!f) return;
          const pref = f.pref;
          if (!prefBy[pref] || !(prefCounties[pref] && prefCounties[pref].length)) return;
          if (!cityModes[pref]) cityModes[pref] = 'county';
        }, this);
      }

      // 归一化：每个市只能以「整市」或「区县」其中一种形态保存
      Object.keys(prefBy).forEach(function (pref) {
        const counties = prefCounties[pref] || [];
        if (!counties.length) { delete cities[pref]; return; }
        const mode = cityModes[pref] || prefs.checkinMode;
        if (mode === 'city') {
          let ts = cities[pref] || 0;
          counties.forEach(function (c) {
            if (visited[c.adcode] && visited[c.adcode] > ts) ts = visited[c.adcode];
          });
          if (ts > 0) {
            cities[pref] = ts;
            counties.forEach(function (c) { delete visited[c.adcode]; });
          }
        } else if (cities[pref]) {
          const ts = cities[pref];
          delete cities[pref];
          counties.forEach(function (c) {
            if (!visited[c.adcode] || visited[c.adcode] < ts) visited[c.adcode] = ts;
          });
        }
      });

      return {
        visited: visited,
        cities: cities,
        cityModes: cityModes,
        routes: routes,
        prefs: prefs
      };
    }

    _load() {
      let parsed = null;
      try {
        const raw = localStorage.getItem(this.storageKey);
        if (raw) parsed = JSON.parse(raw);
      } catch (err) {
        this.storageAvailable = false;
      }
      if (!parsed) return;
      try {
        const data = parsed && parsed.data ? parsed.data : parsed;
        this.state = this._sanitize(data, DEFAULT_PREFS);
      } catch (err) {
        console.warn('[store] 本地数据损坏，已忽略', err);
        this.state = freshState();
      }
    }

    _snapshot() {
      return {
        visited: Object.assign({}, this.state.visited),
        cities: Object.assign({}, this.state.cities),
        cityModes: Object.assign({}, this.state.cityModes),
        checkinMode: this.state.prefs.checkinMode,
        routes: clone(this.state.routes)
      };
    }

    _pushHistory() {
      this.history.push(this._snapshot());
      if (this.history.length > 30) this.history.shift();
    }

    canUndo() { return this.history.length > 0; }

    undo() {
      if (!this.history.length) return false;
      const snap = this.history.pop();
      this.state.visited = snap.visited || {};
      this.state.cities = snap.cities || {};
      this.state.cityModes = snap.cityModes || {};
      if (snap.checkinMode === 'city' || snap.checkinMode === 'county') {
        this.state.prefs.checkinMode = snap.checkinMode;
      }
      this.state.routes = snap.routes || [];
      this._write();
      this._emit('change', { action: 'undo' });
      return true;
    }

    // ---------- 打卡粒度与打卡 ----------
    _prefOfCounty(adcode) {
      const f = this.geo.countyByAdcode[String(adcode)];
      if (!f) return null;
      return this.geo.prefByAdcode[f.pref] ? f.pref : null;
    }

    /** 某个地级市当前的有效粒度：city = 全市整体，county = 细化到区县 */
    effectiveMode(pref) {
      const p = String(pref);
      if (!this.geo.prefByAdcode[p]) return 'county';
      const override = this.state.cityModes[p];
      if (override === 'city' || override === 'county') return override;
      return this.state.prefs.checkinMode === 'county' ? 'county' : 'city';
    }

    modeForCounty(adcode) {
      const pref = this._prefOfCounty(adcode);
      return pref ? this.effectiveMode(pref) : 'county';
    }

    isCityVisited(pref) { return !!this.state.cities[String(pref)]; }
    isCountyVisited(adcode) { return !!this.state.visited[String(adcode)]; }

    _countiesOf(pref) { return this.geo.prefCounties[String(pref)] || []; }

    /** 按当前粒度打卡 / 取消：市级模式整市切换，区县模式单县切换 */
    toggleCheckin(adcode) {
      const f = this.geo.countyByAdcode[String(adcode)];
      if (!f) return null;
      const pref = this._prefOfCounty(f.adcode);
      if (pref && this.effectiveMode(pref) === 'city') {
        this._pushHistory();
        let added;
        if (this.state.cities[pref]) { delete this.state.cities[pref]; added = false; }
        else { this.state.cities[pref] = Date.now(); added = true; }
        // 整市与区县粒度互斥：整市打卡后不再保留该市的区县记录
        const counties = this._countiesOf(pref);
        for (let i = 0; i < counties.length; i++) delete this.state.visited[counties[i].adcode];
        this._write();
        this._emit('change', { action: 'city-toggle', adcode: pref, countyAdcode: f.adcode, added: added });
        return { scope: 'city', added: added, pref: pref, adcode: pref, countyAdcode: f.adcode };
      }
      this._pushHistory();
      let added;
      if (this.state.visited[f.adcode]) { delete this.state.visited[f.adcode]; added = false; }
      else { this.state.visited[f.adcode] = Date.now(); added = true; }
      if (pref) delete this.state.cities[pref];
      this._write();
      this._emit('change', { action: 'county-toggle', adcode: f.adcode, added: added });
      return { scope: 'county', added: added, pref: pref, adcode: f.adcode };
    }

    // 兼容旧调用：返回是否已点亮
    toggleCounty(adcode) {
      const result = this.toggleCheckin(adcode);
      return result ? result.added : null;
    }

    setCounty(adcode, visited) {
      const f = this.geo.countyByAdcode[String(adcode)];
      if (!f) return false;
      const pref = this._prefOfCounty(f.adcode);
      if (pref && this.effectiveMode(pref) === 'city') {
        const has = !!this.state.cities[pref];
        if (has === !!visited) return false;
        this.toggleCheckin(f.adcode);
        return true;
      }
      const has = !!this.state.visited[f.adcode];
      if (has === !!visited) return false;
      this.toggleCheckin(f.adcode);
      return true;
    }

    setCity(pref, visited) {
      const p = String(pref);
      if (!this.geo.prefByAdcode[p]) return false;
      const has = !!this.state.cities[p];
      if (has === !!visited) return false;
      this._pushHistory();
      if (visited) {
        this.state.cities[p] = Date.now();
        const counties = this._countiesOf(p);
        for (let i = 0; i < counties.length; i++) delete this.state.visited[counties[i].adcode];
      } else {
        delete this.state.cities[p];
      }
      this._write();
      this._emit('change', { action: visited ? 'city-toggle' : 'city-remove', adcode: p, added: !!visited });
      return true;
    }

    /** 单独设置某个市的粒度；mode 为 null 表示跟随全局默认 */
    setUnitMode(pref, mode) {
      const p = String(pref);
      if (!this.geo.prefByAdcode[p]) return null;
      const counties = this._countiesOf(p);
      if (!counties.length) return null;
      if (mode !== null && mode !== undefined && mode !== 'city' && mode !== 'county') return null;
      const oldMode = this.effectiveMode(p);
      this._pushHistory();
      if (mode === null || mode === undefined) delete this.state.cityModes[p];
      else this.state.cityModes[p] = mode;
      const nextMode = this.effectiveMode(p);
      if (nextMode !== oldMode) {
        if (nextMode === 'city') {
          // 区县 → 整市：把已点亮的区县收起为整市记录
          let ts = this.state.cities[p] || 0;
          for (let i = 0; i < counties.length; i++) {
            const ad = counties[i].adcode;
            if (this.state.visited[ad]) {
              if (!ts || this.state.visited[ad] > ts) ts = this.state.visited[ad];
              delete this.state.visited[ad];
            }
          }
          if (ts) this.state.cities[p] = ts;
        } else if (this.state.cities[p]) {
          // 整市 → 区县：已有整市记录展开为全部区县，可再逐个取消
          const ts = this.state.cities[p];
          delete this.state.cities[p];
          for (let i = 0; i < counties.length; i++) {
            if (!this.state.visited[counties[i].adcode]) this.state.visited[counties[i].adcode] = ts;
          }
        }
      }
      this._write();
      this._emit('change', { action: 'granularity', pref: p, mode: nextMode });
      return { mode: nextMode, changed: nextMode !== oldMode, override: !!this.state.cityModes[p] };
    }

    /** 切换全局默认粒度；没有单独设置过的城市会跟随切换 */
    setDefaultCityMode(mode) {
      if (mode !== 'city' && mode !== 'county') return false;
      if (this.state.prefs.checkinMode === mode) return false;
      this._pushHistory();
      this.state.prefs.checkinMode = mode;
      Object.keys(this.geo.prefByAdcode).forEach(function (p) {
        if (this.state.cityModes[p]) return; // 已单独设置的城市保持自己的粒度
        const counties = this._countiesOf(p);
        if (!counties.length) return;
        if (mode === 'city') {
          let ts = this.state.cities[p] || 0;
          let touched = false;
          for (let i = 0; i < counties.length; i++) {
            const ad = counties[i].adcode;
            if (this.state.visited[ad]) {
              touched = true;
              if (!ts || this.state.visited[ad] > ts) ts = this.state.visited[ad];
              delete this.state.visited[ad];
            }
          }
          if (touched && ts) this.state.cities[p] = ts;
        } else if (this.state.cities[p]) {
          const ts = this.state.cities[p];
          delete this.state.cities[p];
          for (let i = 0; i < counties.length; i++) {
            if (!this.state.visited[counties[i].adcode]) this.state.visited[counties[i].adcode] = ts;
          }
        }
      }, this);
      this._write();
      this._emit('change', { action: 'granularity', mode: mode });
      return true;
    }

    /** 清除所有城市的单独粒度设置，恢复为跟随全局默认（一次撤销） */
    resetUnitModes() {
      const keys = Object.keys(this.state.cityModes || {});
      if (!keys.length) return false;
      const old = Object.assign({}, this.state.cityModes);
      const defaultMode = this.state.prefs.checkinMode === 'county' ? 'county' : 'city';
      this._pushHistory();
      this.state.cityModes = {};
      keys.forEach(function (p) {
        const counties = this._countiesOf(p);
        if (!counties.length || !old[p] || old[p] === defaultMode) return;
        if (defaultMode === 'city') {
          let ts = this.state.cities[p] || 0;
          let touched = false;
          counties.forEach(function (c) {
            if (this.state.visited[c.adcode]) {
              touched = true;
              if (!ts || this.state.visited[c.adcode] > ts) ts = this.state.visited[c.adcode];
              delete this.state.visited[c.adcode];
            }
          }, this);
          if (touched && ts) this.state.cities[p] = ts;
        } else if (this.state.cities[p]) {
          const ts = this.state.cities[p];
          delete this.state.cities[p];
          counties.forEach(function (c) {
            if (!this.state.visited[c.adcode]) this.state.visited[c.adcode] = ts;
          }, this);
        }
      }, this);
      this._write();
      this._emit('change', { action: 'granularity' });
      return true;
    }

    getVisited() { return this.state.visited; }
    getCities() { return this.state.cities; }

    // ---------- 路线 ----------
    getCuratedEntry(routeId) {
      for (let i = 0; i < this.state.routes.length; i++) {
        const r = this.state.routes[i];
        if (r.kind === 'curated' && r.refId === routeId) return r;
      }
      return null;
    }

    markCurated(routeId) {
      const cr = this.curated[routeId];
      if (!cr) return null;
      const existing = this.getCuratedEntry(routeId);
      if (existing) return { added: false, entry: existing };
      this._pushHistory();
      const entry = {
        id: U.uid('cur'), kind: 'curated', refId: routeId, title: cr.title, mode: 'driving',
        distanceKm: cr.distance, durationSec: (cr.duration_min || 0) * 60,
        originName: cr.start, destName: cr.end, color: cr.color, createdAt: Date.now()
      };
      this.state.routes.push(entry);
      this._write();
      this._emit('change', { action: 'route-mark', id: routeId, entry: entry });
      return { added: true, entry: entry };
    }

    unmarkCurated(routeId) {
      const i = this.state.routes.findIndex(function (r) { return r.kind === 'curated' && r.refId === routeId; });
      if (i === -1) return null;
      this._pushHistory();
      const removed = this.state.routes.splice(i, 1)[0];
      this._write();
      this._emit('change', { action: 'route-unmark', id: routeId, entry: removed });
      return removed;
    }

    toggleCurated(routeId) {
      const existing = this.getCuratedEntry(routeId);
      if (existing) { this.unmarkCurated(routeId); return { added: false }; }
      return this.markCurated(routeId);
    }

    addPlanned(payload) {
      if (!payload || !Array.isArray(payload.path) || payload.path.length < 2) return null;
      this._pushHistory();
      const entry = {
        id: U.uid('route'), kind: 'planned', refId: null,
        title: String(payload.title || '').trim().slice(0, 60) || '未命名路线',
        mode: MODES.indexOf(payload.mode) !== -1 ? payload.mode : 'driving',
        distanceKm: Number(payload.distanceKm) || 0,
        durationSec: Number(payload.durationSec) || 0,
        origin: sanitizePlace(payload.origin),
        dest: sanitizePlace(payload.dest),
        vias: Array.isArray(payload.vias) ? payload.vias.slice(0, 8) : [],
        path: payload.path.map(function (p) { return [p[0], p[1]]; }),
        color: '#2E6E67',
        createdAt: Date.now()
      };
      this.state.routes.push(entry);
      this._write();
      this._emit('change', { action: 'route-add', id: entry.id, entry: entry });
      return entry;
    }

    removeRoute(entryId) {
      const i = this.state.routes.findIndex(function (r) { return r.id === entryId; });
      if (i === -1) return null;
      this._pushHistory();
      const removed = this.state.routes.splice(i, 1)[0];
      this._write();
      this._emit('change', { action: 'route-remove', id: entryId, entry: removed });
      return removed;
    }

    getRoute(entryId) {
      return this.state.routes.find(function (r) { return r.id === entryId; }) || null;
    }

    // ---------- 偏好 ----------
    setPref(key, value) {
      if (!(key in this.state.prefs)) return;
      if (key === 'checkinMode') { this.setDefaultCityMode(value); return; }
      if (this.state.prefs[key] === value) return;
      this.state.prefs[key] = value;
      this._write();
      this._emit('change', { action: 'pref', key: key, value: value });
    }

    // ---------- 全部数据 ----------
    resetAll() {
      this._pushHistory();
      const prefs = this.state.prefs;
      const cityModes = Object.assign({}, this.state.cityModes);
      this.state = freshState();
      this.state.prefs = prefs;
      this.state.cityModes = cityModes;
      this._write();
      this._emit('change', { action: 'reset' });
    }

    exportState() {
      return {
        app: C.appName, version: C.version,
        exportedAt: new Date().toISOString(),
        data: clone(this.state)
      };
    }

    importState(raw) {
      if (!raw || typeof raw !== 'object') throw new Error('文件内容不是有效的备份');
      const obj = raw.data && typeof raw.data === 'object' ? raw.data : raw;
      if (!obj.visited || typeof obj.visited !== 'object' || Array.isArray(obj.visited) || !Array.isArray(obj.routes)) {
        throw new Error('备份文件缺少足迹或路线数据');
      }
      const next = this._sanitize(obj, this.state.prefs);
      this._pushHistory();
      this.state = next;
      this._write();
      const summary = this.getSummary();
      this._emit('change', { action: 'import', summary: summary });
      return summary;
    }

    getSummary() {
      const visited = this.state.visited || {};
      const cities = this.state.cities || {};
      const geo = this.geo;
      const countyKeys = Object.keys(visited);
      const cityKeys = Object.keys(cities).filter(function (p) { return !!geo.prefByAdcode[p]; });
      const citySet = {};
      const provSet = {};
      let covered = 0;
      cityKeys.forEach(function (p) {
        const pf = geo.prefByAdcode[p];
        citySet[p] = true;
        if (pf && pf.prov) provSet[pf.prov] = true;
        covered += (geo.prefCounties[p] || []).length;
      });
      countyKeys.forEach(function (k) {
        const f = geo.countyByAdcode[k];
        if (!f) return;
        if (f.prov) provSet[f.prov] = true;
        if (geo.prefByAdcode[f.pref]) citySet[f.pref] = true;
        if (!cities[f.pref]) covered++;
      });
      const total = geo.totalCounties || 2875;
      const totalCities = geo.totalCities || (geo.prefectures ? geo.prefectures.length : 340);
      const totalProv = geo.totalProvinces || 34;
      const countyCount = countyKeys.length;
      return {
        cityCount: Object.keys(citySet).length,
        countyCount: countyCount,
        provinceCount: Object.keys(provSet).length,
        routeCount: this.state.routes.length,
        totalCities: totalCities,
        totalCounties: total,
        totalProvinces: totalProv,
        coveredCounties: covered,
        percent: total ? Math.min(100, covered / total * 100) : 0
      };
    }
  }

  XJ.Store = Store;
  XJ.DEFAULT_PREFS = DEFAULT_PREFS;
})();
