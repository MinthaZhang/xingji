/* 行迹 · 核心工具与常量 */
(function () {
  'use strict';
  const XJ = (window.XJ = window.XJ || {});

  XJ.CONFIG = {
    storageKey: 'xingji.atlas.v1',
    appName: 'xingji',
    version: 1,
    homeCenter: [104.4, 35.6],
    homeZoom: 5,
    minZoom: 3,
    maxZoom: 12.4,
    maxVias: 3
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function icon(name, cls) {
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function fmtDate(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate());
  }

  function fmtCnDate(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
  }

  function trimZero(s) {
    return s.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
  }

  /** 公里数展示：<10 保留 1 位小数，其余取整并加千分位 */
  function kmNumber(km) {
    const n = Number(km);
    if (!isFinite(n) || n < 0) return '—';
    if (n < 10) return trimZero(n.toFixed(1));
    return Math.round(n).toLocaleString('en-US');
  }

  function fmtKm(km) {
    const n = Number(km);
    if (!isFinite(n) || n < 0) return '—';
    return kmNumber(n) + ' km';
  }

  /** 秒 → { value, unit }，用于票券式结果展示 */
  function durationParts(sec) {
    const n = Math.max(0, Number(sec) || 0);
    const minutes = Math.round(n / 60);
    if (minutes < 1) return { value: '<1', unit: '分钟' };
    if (minutes < 60) return { value: String(minutes), unit: '分钟' };
    const h = Math.floor(minutes / 60);
    const rem = minutes % 60;
    if (h >= 24) return { value: Math.floor(h / 24) + '天' + (h % 24), unit: '小时' };
    return { value: String(h), unit: rem ? '小时 ' + rem + ' 分' : '小时' };
  }

  function fmtDuration(sec) {
    const p = durationParts(sec);
    return p.unit ? p.value + ' ' + p.unit : p.value;
  }

  function debounce(fn, wait) {
    let t = null;
    return function () {
      const ctx = this, args = arguments;
      clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(ctx, args); }, wait);
    };
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function hexToRgba(hex, alpha) {
    let h = String(hex || '#b75a38').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const num = parseInt(h, 16);
    if (!isFinite(num)) return 'rgba(183,90,56,' + alpha + ')';
    return 'rgba(' + ((num >> 16) & 255) + ',' + ((num >> 8) & 255) + ',' + (num & 255) + ',' + alpha + ')';
  }

  function normalizeText(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /** 用圆心 + 半径快速判断屏幕矩形碰撞；rects 存的是已占位的矩形 */
  function intersects(a, b, pad) {
    const p = pad || 0;
    return !(a.x + a.w + p <= b.x || b.x + b.w + p <= a.x || a.y + a.h + p <= b.y || b.y + b.h + p <= a.y);
  }

  /** 从一组坐标中取中点（按累计屏幕世界距离折半） */
  function pathMidpoint(path) {
    if (!path || !path.length) return null;
    if (path.length === 1) return { lng: path[0][0], lat: path[0][1] };
    let total = 0;
    const lens = [];
    for (let i = 1; i < path.length; i++) {
      const dx = (path[i][0] - path[i - 1][0]) * 0.8;
      const dy = path[i][1] - path[i - 1][1];
      const l = Math.sqrt(dx * dx + dy * dy);
      lens.push(l);
      total += l;
    }
    let acc = 0;
    const half = total / 2;
    for (let i = 0; i < lens.length; i++) {
      if (acc + lens[i] >= half) {
        const t = lens[i] > 0 ? (half - acc) / lens[i] : 0;
        return {
          lng: path[i][0] + (path[i + 1][0] - path[i][0]) * t,
          lat: path[i][1] + (path[i + 1][1] - path[i][1]) * t,
          index: i + 1
        };
      }
      acc += lens[i];
    }
    const last = path[path.length - 1];
    return { lng: last[0], lat: last[1], index: path.length - 1 };
  }

  /**
   * Ramer–Douglas–Peucker 路径抽稀（经纬度空间，约 40–60m 容差即可）
   * 用于保存高德规划路线时减小 localStorage 体积。
   */
  function simplifyPath(points, tolerance) {
    const tol = tolerance == null ? 0.00035 : tolerance;
    if (!Array.isArray(points) || points.length <= 3) return points || [];
    const sqTol = tol * tol;
    const keep = new Uint8Array(points.length);
    keep[0] = keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
      const seg = stack.pop();
      const first = seg[0], last = seg[1];
      const ax = points[first][0], ay = points[first][1];
      const bx = points[last][0], by = points[last][1];
      const dx = bx - ax, dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      let maxDist = -1, maxIdx = -1;
      for (let i = first + 1; i < last; i++) {
        const px = points[i][0] - ax, py = points[i][1] - ay;
        let t = lenSq > 0 ? (px * dx + py * dy) / lenSq : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - t * dx, qy = py - t * dy;
        const d = qx * qx + qy * qy;
        if (d > maxDist) { maxDist = d; maxIdx = i; }
      }
      if (maxDist > sqTol && maxIdx > -1) {
        keep[maxIdx] = 1;
        stack.push([first, maxIdx], [maxIdx, last]);
      }
    }
    const out = [];
    for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
    return out;
  }

  XJ.util = {
    esc, icon, clamp, pad2, fmtDate, fmtCnDate, kmNumber, fmtKm, durationParts, fmtDuration,
    debounce, uid, hexToRgba, normalizeText, intersects, pathMidpoint, simplifyPath, trimZero
  };
})();
