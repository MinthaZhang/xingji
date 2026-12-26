/* 行迹 · 高德路线规划封装
 * 依赖：XJ.util、XJ.CONFIG、window.AMap（Driving / Walking / Riding / AutoComplete）
 * 说明：高德的搜索接口只接受「关键字数组」形式的起终点（实测传 LngLat 数组会直接报错），
 *      因此这里统一上送 { keyword, city }，路径几何从结果 steps[].path 中提取。
 */
(function () {
  'use strict';
  const XJ = window.XJ;
  const U = XJ.util;
  const C = XJ.CONFIG;

  const MODES = {
    driving: { label: '驾车', ctor: 'Driving' },
    walking: { label: '步行', ctor: 'Walking' },
    riding: { label: '骑行', ctor: 'Riding' }
  };
  const POLICIES = { 0: '用时最短', 1: '少收费', 2: '距离最短' };
  const STATUS_TEXT = {
    no_data: '高德没有找到合适的路线，换一个地点或调整途经点试试。',
    timeout: '路线规划超时了，请稍后再试。',
    overflow: '路线太长或途经点过多，请减少后再试。',
    error: '路线规划失败，请检查起终点是否准确，或稍后再试。'
  };

  function asLngLat(loc) {
    if (!loc) return null;
    let lng, lat;
    if (Array.isArray(loc)) { lng = loc[0]; lat = loc[1]; }
    else if (typeof loc.getLng === 'function') { lng = loc.getLng(); lat = loc.getLat(); }
    else { lng = loc.lng != null ? loc.lng : loc.L; lat = loc.lat != null ? loc.lat : loc.k; }
    lng = Number(lng); lat = Number(lat);
    if (!isFinite(lng) || !isFinite(lat)) return null;
    return { lng: lng, lat: lat };
  }

  function extractPath(route) {
    const out = [];
    // 驾车 / 步行结果在 steps 里；高德骑行结果在 rides 里
    const steps = (route && (route.steps || route.rides)) || [];
    for (let i = 0; i < steps.length; i++) {
      const stepPath = steps[i].path || [];
      for (let j = 0; j < stepPath.length; j++) {
        const p = asLngLat(stepPath[j]);
        if (!p) continue;
        if (out.length) {
          const last = out[out.length - 1];
          if (Math.abs(last[0] - p.lng) < 1e-7 && Math.abs(last[1] - p.lat) < 1e-7) continue;
        }
        out.push([p.lng, p.lat]);
      }
    }
    // 个别路线 steps 缺失时兜底尝试 route.points
    if (out.length < 2 && route && Array.isArray(route.points)) {
      for (let k = 0; k < route.points.length; k++) {
        const p = asLngLat(route.points[k]);
        if (p) out.push([p.lng, p.lat]);
      }
    }
    return out;
  }

  function displayName(place) {
    if (!place) return '';
    const n = place.name || place.keyword || place.text || '';
    return String(n).trim();
  }

  class Planner {
    constructor(geo) {
      this.geo = geo;
      this._auto = null;
      this._tipSeq = 0;
      this._busy = false;
      this._lastInput = null;
    }

    available() {
      return typeof window.AMap !== 'undefined' && typeof window.AMap.Driving === 'function';
    }

    availableModes() {
      const out = {};
      const A = window.AMap;
      Object.keys(MODES).forEach(function (m) {
        out[m] = !!(A && typeof A[MODES[m].ctor] === 'function');
      });
      return out;
    }

    /* 本地（离线）建议：区县与地级市中心 */
    localTips(keyword) {
      const q = String(keyword || '').trim();
      if (!q || !this.geo) return [];
      const geo = this.geo;
      const res = geo.search(q);
      const out = [];
      function provName(f) {
        const p = geo.provByAdcode && geo.provByAdcode[f.prov];
        return p ? p.name : '';
      }
      (res.prefectures || []).forEach(function (f) {
        out.push({
          name: f.name,
          keyword: f.name,
          district: provName(f),
          lng: f.cx,
          lat: f.cy,
          adcode: f.adcode,
          source: 'local',
          kind: 'pref'
        });
      });
      (res.counties || []).forEach(function (f) {
        const pref = geo.prefByAdcode && geo.prefByAdcode[f.pref];
        const prov = provName(f);
        const prefName = pref && pref.adcode !== f.prov ? pref.name : '';
        const full = (prov || '') + (prefName || '') + f.name;
        out.push({
          name: f.name,
          keyword: full || f.name,
          district: [prov, prefName].filter(Boolean).join(' '),
          lng: f.cx,
          lat: f.cy,
          adcode: f.adcode,
          source: 'local',
          kind: 'county'
        });
      });
      return out.slice(0, 7);
    }

    /* 联想建议（高德优先，失败时回退本地） */
    tips(keyword, callback) {
      const q = String(keyword || '').trim();
      const self = this;
      const seq = ++this._tipSeq;
      const done = function (tips) {
        if (seq !== self._tipSeq) return;
        if (typeof callback === 'function') callback(tips);
      };
      if (!q) { done([]); return; }

      const A = window.AMap;
      if (!A || typeof A.AutoComplete !== 'function') {
        done(this.localTips(q));
        return;
      }
      try {
        if (!this._auto) this._auto = new A.AutoComplete({});
        this._auto.search(q, (status, result) => {
          if (seq !== this._tipSeq) return;
          const local = this.localTips(q);
          const amapTips = [];
          if (status === 'complete' && result && Array.isArray(result.tips)) {
            for (let i = 0; i < result.tips.length && amapTips.length < 7; i++) {
              const t = result.tips[i];
              if (!t || !t.name) continue;
              const p = asLngLat(t.location);
              if (!p) continue;
              amapTips.push({
                name: t.name,
                keyword: t.name,
                district: t.district || t.address || '',
                lng: p.lng,
                lat: p.lat,
                adcode: t.adcode || '',
                source: 'amap',
                kind: 'poi'
              });
            }
          }
          // 直接输入「成都」「重庆」这类行政区名时，优先把市/县本级排在前面，
          // 避免高德建议把「成都东站」等 POI 顶到第一位。
          const lead = local.filter(function (t) {
            return (t.kind === 'pref' || t.kind === 'county') && t.name.indexOf(q) === 0;
          }).slice(0, 2);
          const out = [];
          const seen = {};
          function add(t) {
            if (!t || !t.name || out.length >= 7) return;
            const key = t.kind + '|' + t.name;
            if (seen[key]) return;
            seen[key] = 1;
            out.push(t);
          }
          lead.forEach(add);
          amapTips.forEach(add);
          if (!out.length) local.forEach(add);
          done(out);
        });
      } catch (e) {
        done(this.localTips(q));
      }
    }

    /* 路线规划：resolve({ mode, policy, origin, dest, vias }, onUpdate?) */
    plan(input, onUpdate) {
      return new Promise((resolve, reject) => {
        input = input || {};
        const mode = MODES[input.mode] ? input.mode : 'driving';
        const policy = mode === 'driving' ? (POLICIES[input.policy] !== undefined ? Number(input.policy) : 0) : 0;
        const viasIn = mode === 'driving' && Array.isArray(input.vias) ? input.vias.slice(0, C.maxVias) : [];
        const origin = input.origin;
        const dest = input.dest;
        const originName = displayName(origin);
        const destName = displayName(dest);
        const viaNames = viasIn.map(displayName);

        if (!originName) { reject(new Error('请填写起点')); return; }
        if (!destName) { reject(new Error('请填写终点')); return; }
        for (let i = 0; i < viaNames.length; i++) {
          if (!viaNames[i]) { reject(new Error('请填写第 ' + (i + 1) + ' 个途经点，或把它移除')); return; }
        }
        if (this._busy) { reject(new Error('正在规划这条路线，请稍候…')); return; }

        const A = window.AMap;
        const modeInfo = MODES[mode];
        if (!A || typeof A[modeInfo.ctor] !== 'function') {
          reject(new Error('高德' + modeInfo.label + '服务尚未加载，请检查网络后重试。'));
          return;
        }

        function toPoint(place) {
          const keyword = String((place && (place.keyword || place.name)) || '').trim() || displayName(place);
          const p = { keyword: keyword };
          if (place && place.city) p.city = String(place.city);
          else if (place && place.source === 'local' && place.district) p.city = String(place.district).split(' ')[0];
          return p;
        }
        const points = [toPoint(origin)]
          .concat(viasIn.map(toPoint))
          .concat([toPoint(dest)]);

        const options = { hideMarkers: true, map: null, autoFitView: false, isOutline: true };
        if (mode === 'driving') options.policy = policy;

        let service;
        try {
          service = new A[modeInfo.ctor](options);
        } catch (e) {
          reject(new Error('无法启动高德' + modeInfo.label + '规划服务，请刷新页面重试。'));
          return;
        }

        this._busy = true;
        this._lastInput = { mode: mode, policy: policy, points: points };
        if (typeof onUpdate === 'function') onUpdate({ stage: 'planning' });

        const finish = (err, value) => {
          this._busy = false;
          if (typeof onUpdate === 'function') onUpdate({ stage: 'done' });
          if (err) reject(err); else resolve(value);
        };

        try {
          service.search(points, (status, result) => {
            if (status !== 'complete') {
              const info = result && (result.info || result.message);
              let msg = STATUS_TEXT[status] || STATUS_TEXT.error;
              if (info && /NO_DATA|NO_RESULT/i.test(String(info))) msg = STATUS_TEXT.no_data;
              if (info && /OVER_MAX|OVERFLOW/i.test(String(info))) msg = STATUS_TEXT.overflow;
              finish(new Error(msg));
              return;
            }
            const routes = result && result.routes;
            if (!routes || !routes.length) { finish(new Error(STATUS_TEXT.no_data)); return; }
            const route = routes[0];
            let path = extractPath(route);
            if (path.length < 2) { finish(new Error('没有取到可用的路线轨迹，请换一个地点试试。')); return; }

            // 抽稀，保留足以复现道路走向的节点；保存到本地时体积可控
            const tolerance = mode === 'driving' ? 0.00035 : 0.00012;
            path = U.simplifyPath(path, tolerance);
            if (path.length > 60000) {
              const step = Math.ceil(path.length / 60000);
              const shortened = [];
              for (let k = 0; k < path.length; k += step) shortened.push(path[k]);
              const tail = path[path.length - 1];
              const last = shortened[shortened.length - 1];
              if (!last || last[0] !== tail[0] || last[1] !== tail[1]) shortened.push(tail);
              path = shortened;
            }

            const distanceKm = Math.max(0, Number(route.distance) || 0) / 1000;
            const durationSec = Math.max(0, Number(route.time != null ? route.time : route.duration) || 0);
            const first = path[0];
            const last = path[path.length - 1];
            const plan = {
              mode: mode,
              modeLabel: modeInfo.label,
              policy: policy,
              policyLabel: POLICIES[policy] || '',
              originName: originName,
              destName: destName,
              origin: { name: originName, lng: first[0], lat: first[1] },
              dest: { name: destName, lng: last[0], lat: last[1] },
              vias: viaNames,
              path: path,
              distanceKm: distanceKm,
              durationSec: durationSec,
              title: [originName].concat(viaNames).concat([destName]).join(' → '),
              rawPointCount: extractPath(route).length
            };
            finish(null, plan);
          });
        } catch (e) {
          finish(new Error(STATUS_TEXT.error));
        }
      });
    }

    cancelMessage() {
      this._busy = false;
    }
  }

  Planner.MODES = MODES;
  Planner.POLICIES = POLICIES;
  XJ.Planner = Planner;
})();
