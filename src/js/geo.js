/* 行迹 · 地理索引：世界坐标投影、区划点选、搜索与视野计算 */
(function () {
  'use strict';
  const XJ = window.XJ;
  const WORLD = 256;
  const PI = Math.PI;
  const MAX_LAT = 85.05112878;

  function lngToWx(lng) { return (lng + 180) / 360 * WORLD; }
  function latToWy(lat) {
    const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
    const s = Math.sin(clamped * PI / 180);
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * PI)) * WORLD;
  }
  function wxToLng(wx) { return wx / WORLD * 360 - 180; }
  function wyToLat(wy) {
    const n = PI - 2 * PI * wy / WORLD;
    return 180 / PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  function normPad(pad) {
    if (typeof pad === 'number') return { top: pad, right: pad, bottom: pad, left: pad };
    return {
      top: (pad && pad.top) || 0,
      right: (pad && pad.right) || 0,
      bottom: (pad && pad.bottom) || 0,
      left: (pad && pad.left) || 0
    };
  }

  function buildFeature(f, extra) {
    const geom = f.geometry;
    const props = f.properties || {};
    const rawRings = [];
    if (geom) {
      if (geom.type === 'Polygon') {
        (geom.coordinates || []).forEach(function (r) { rawRings.push(r); });
      } else if (geom.type === 'MultiPolygon') {
        (geom.coordinates || []).forEach(function (poly) {
          (poly || []).forEach(function (r) { rawRings.push(r); });
        });
      }
    }
    const rings = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let r = 0; r < rawRings.length; r++) {
      const src = rawRings[r];
      if (!src || src.length < 4) continue;
      const ring = new Float64Array(src.length * 2);
      for (let i = 0; i < src.length; i++) {
        const lng = src[i][0], lat = src[i][1];
        const x = lngToWx(lng), y = latToWy(lat);
        ring[i * 2] = x;
        ring[i * 2 + 1] = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      rings.push(ring);
    }
    if (!rings.length) return null;
    const meta = extra && extra.meta;
    let cx = props.cx, cy = props.cy;
    if (meta) {
      if (meta.centroid) { cx = meta.centroid[0]; cy = meta.centroid[1]; }
      else if (meta.cx != null) { cx = meta.cx; cy = meta.cy; }
    }
    if (cx == null || cy == null) {
      cx = wxToLng((minX + maxX) / 2);
      cy = wyToLat((minY + maxY) / 2);
    }
    const adcode = String(props.adcode != null ? props.adcode : (meta && meta.adcode) || '');
    return {
      adcode: adcode,
      name: props.name || (meta && meta.name) || '',
      short: props.short || (meta && meta.short) || props.name || '',
      prov: String(props.prov != null ? props.prov : (meta && meta.prov) || ''),
      pref: String(props.pref != null ? props.pref : (meta && meta.pref) || ''),
      kind: meta && meta.kind,
      cx: cx, cy: cy,
      wx: lngToWx(cx), wy: latToWy(cy),
      rings: rings,
      bbox: [minX, minY, maxX, maxY],
      meta: meta || null,
      extra: extra || null
    };
  }

  function pointInFeature(f, wx, wy) {
    const b = f.bbox;
    if (wx < b[0] || wx > b[2] || wy < b[1] || wy > b[3]) return false;
    let inside = false;
    const rings = f.rings;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      let j = ring.length - 2;
      for (let i = 0; i < ring.length; i += 2) {
        const xi = ring[i], yi = ring[i + 1];
        const xj = ring[j], yj = ring[j + 1];
        if (((yi > wy) !== (yj > wy)) && (wx < (xj - xi) * (wy - yi) / (yj - yi) + xi)) inside = !inside;
        j = i;
      }
    }
    return inside;
  }

  function build(data, routes) {
    const counties = [];
    const countyByAdcode = {};
    const geoCounties = (data.geo && data.geo.counties && data.geo.counties.features) || [];
    geoCounties.forEach(function (f) {
      const adcode = String(f.properties.adcode);
      const meta = data.counties[adcode] || null;
      const feat = buildFeature(f, { meta: meta });
      if (!feat) return;
      feat.adcode = adcode;
      if (!feat.kind && meta) feat.kind = meta.kind;
      counties.push(feat);
      countyByAdcode[adcode] = feat;
    });

    const prefectures = [];
    const prefByAdcode = {};
    const geoPrefs = (data.geo && data.geo.prefectures && data.geo.prefectures.features) || [];
    geoPrefs.forEach(function (f) {
      const adcode = String(f.properties.adcode);
      const meta = data.prefectures[adcode] || null;
      if (meta && meta.virtual) return;
      const feat = buildFeature(f, { meta: meta });
      if (!feat) return;
      feat.adcode = adcode;
      prefectures.push(feat);
      prefByAdcode[adcode] = feat;
    });

    // 每个真实地级市下的区县（用于「按市整体打卡」的整市填充、覆盖统计与粒度切换）
    const prefCounties = {};
    Object.keys(prefByAdcode).forEach(function (p) { prefCounties[p] = []; });
    const directCounties = [];
    counties.forEach(function (c) {
      if (prefCounties[c.pref]) prefCounties[c.pref].push(c);
      else directCounties.push(c);
    });
    const prefList = prefectures.map(function (f) {
      const pm = data.prefectures[f.adcode] || {};
      const pv = data.provinces[f.prov] || {};
      const list = prefCounties[f.adcode] || [];
      return {
        adcode: f.adcode,
        name: f.name,
        short: pm.short || f.short || f.name,
        prov: f.prov,
        provName: pv.name || '',
        provShort: pv.short || '',
        counties: list.length,
        ref: f,
        hay: XJ.util.normalizeText(f.name + ' ' + (pm.short || f.short || '') + ' ' + (pv.name || '') + ' ' + (pv.short || '')),
        key: XJ.util.normalizeText(f.name + ' ' + (pm.short || f.short || ''))
      };
    }).filter(function (x) { return x.counties > 0; });

    const provinces = [];
    const provByAdcode = {};
    const geoProvs = (data.geo && data.geo.provinces && data.geo.provinces.features) || [];
    geoProvs.forEach(function (f) {
      const adcode = String(f.properties.adcode);
      const meta = data.provinces[adcode] || null;
      const feat = buildFeature(f, { meta: meta });
      if (!feat) return;
      feat.adcode = adcode;
      provinces.push(feat);
      provByAdcode[adcode] = feat;
    });

    const provList = [];
    Object.keys(data.provinces || {}).forEach(function (k) {
      const m = data.provinces[k];
      provList.push({
        adcode: String(m.adcode),
        name: m.name,
        short: m.short,
        hay: XJ.util.normalizeText(m.name + ' ' + m.short),
        key: XJ.util.normalizeText(m.name + ' ' + m.short)
      });
    });

    const countyIndex = counties.map(function (f) {
      const meta = f.meta || {};
      const provMeta = data.provinces[f.prov];
      const prefMeta = data.prefectures[f.pref];
      const provShort = provMeta ? provMeta.short : '';
      const prefShort = prefMeta ? prefMeta.short : '';
      const secondary = prefShort && prefShort !== provShort ? provShort + ' · ' + prefShort : provShort;
      return {
        type: 'county',
        ref: f,
        adcode: f.adcode,
        name: f.name,
        short: f.short,
        secondary: secondary,
        hay: XJ.util.normalizeText(f.name + ' ' + f.short + ' ' + provShort + ' ' + prefShort + ' ' + (meta.kind || '')),
        key: XJ.util.normalizeText(f.name + ' ' + f.short)
      };
    });

    const prefIndex = prefectures.map(function (f) {
      const provMeta = data.provinces[f.prov];
      const prefMeta = data.prefectures[f.adcode];
      const realName = (prefMeta && prefMeta.name) || f.name;
      const realShort = (prefMeta && prefMeta.short) || f.short;
      return {
        type: 'prefecture',
        ref: f,
        adcode: f.adcode,
        name: realName,
        secondary: provMeta ? provMeta.name : '',
        hay: XJ.util.normalizeText(realName + ' ' + realShort + ' ' + (provMeta ? provMeta.name + ' ' + provMeta.short : '')),
        key: XJ.util.normalizeText(realName + ' ' + realShort)
      };
    });

    const routeIndex = (routes || []).map(function (r) {
      return {
        type: 'route',
        ref: r,
        name: r.title,
        secondary: (r.eyebrow || '') + ' · ' + r.start + ' → ' + r.end,
        color: r.color,
        hay: XJ.util.normalizeText([r.title, r.eyebrow, r.badge, r.start, r.end, (r.waypoints || []).map(function (w) { return w.name; }).join(' ')].join(' ')),
        key: XJ.util.normalizeText(r.title + ' ' + (r.badge || ''))
      };
    });

    function scoreItem(item, tokens, q) {
      for (let i = 0; i < tokens.length; i++) {
        if (item.hay.indexOf(tokens[i]) === -1) return Infinity;
      }
      if (item.key === q) return 0;
      if (item.key.indexOf(q) === 0) return 1;
      if (item.hay.indexOf(q) === 0) return 2;
      if (item.key.indexOf(q) !== -1) return 3;
      return 4;
    }

    function search(query) {
      const q = XJ.util.normalizeText(query);
      const tokens = q.split(' ').filter(Boolean);
      if (!tokens.length) return { counties: [], prefectures: [], routes: [], provinces: [] };
      function run(list, limit) {
        const out = [];
        for (let i = 0; i < list.length; i++) {
          const s = scoreItem(list[i], tokens, q);
          if (s !== Infinity) out.push({ item: list[i], score: s });
        }
        out.sort(function (a, b) {
          if (a.score !== b.score) return a.score - b.score;
          const an = a.item.name || a.item.ref.title || '', bn = b.item.name || b.item.ref.title || '';
          if (an.length !== bn.length) return an.length - bn.length;
          return a.item.adcode ? String(a.item.adcode).localeCompare(String(b.item.adcode)) : 0;
        });
        return out.slice(0, limit).map(function (x) { return x.item; });
      }
      return {
        counties: run(countyIndex, 6),
        prefectures: run(prefIndex, 3),
        routes: run(routeIndex, 2),
        provinces: []
      };
    }

    return {
      data: data,
      routes: routes || [],
      counties: counties,
      countyByAdcode: countyByAdcode,
      prefectures: prefectures,
      prefByAdcode: prefByAdcode,
      prefCounties: prefCounties,
      directCounties: directCounties,
      prefList: prefList,
      provinces: provinces,
      provByAdcode: provByAdcode,
      provList: provList,
      countyIndex: countyIndex,
      prefIndex: prefIndex,
      routeIndex: routeIndex,
      totalCounties: counties.length,
      totalCities: prefectures.length,
      totalProvinces: provList.length,
      search: search,
      countyAt: function (wx, wy) {
        for (let i = 0; i < counties.length; i++) {
          if (pointInFeature(counties[i], wx, wy)) return counties[i];
        }
        return null;
      },
      pointInFeature: pointInFeature
    };
  }

  /** 计算视野：返回 AMap 可用的中心点与缩放 */
  function fitBBox(bbox, width, height, pad, opts) {
    const p = normPad(pad);
    const minZ = opts && opts.minZoom != null ? opts.minZoom : XJ.CONFIG.minZoom;
    const maxZ = opts && opts.maxZoom != null ? opts.maxZoom : XJ.CONFIG.maxZoom;
    const availW = Math.max(40, width - p.left - p.right);
    const availH = Math.max(40, height - p.top - p.bottom);
    const bw = Math.max(1e-9, bbox[2] - bbox[0]);
    const bh = Math.max(1e-9, bbox[3] - bbox[1]);
    let z = Math.min(Math.log2(availW / bw), Math.log2(availH / bh));
    z = Math.max(minZ, Math.min(maxZ, z));
    const S = Math.pow(2, z);
    const offX = (p.left - p.right) / 2;
    const offY = (p.top - p.bottom) / 2;
    const cx = (bbox[0] + bbox[2]) / 2 - offX / S;
    const cy = (bbox[1] + bbox[3]) / 2 - offY / S;
    return { center: [wxToLng(cx), wyToLat(cy)], zoom: z };
  }

  /** 经纬度路径包围盒（世界坐标 z0） */
  function pathBBox(path) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < path.length; i++) {
      const pt = path[i];
      const x = lngToWx(pt[0]), y = latToWy(pt[1]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return [minX, minY, maxX, maxY];
  }

  XJ.Geo = {
    WORLD, lngToWx, latToWy, wxToLng, wyToLat, build, fitBBox, pathBBox, pointInFeature,
    lngLatToWorld: function (lng, lat) { return [lngToWx(lng), latToWy(lat)]; },
    worldToLngLat: function (wx, wy) { return [wxToLng(wx), wyToLat(wy)]; }
  };
})();
