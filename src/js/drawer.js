/* 行迹 · 移动端底部抽屉：向上滑全屏，向下滑缩到最底
 * 只在 <= 640px 生效；桌面与平板的双栏 / 上下布局保持不变。
 */
(function () {
  'use strict';

  const XJ = (window.XJ = window.XJ || {});
  const sheet = document.getElementById('sidebar');
  const handle = document.getElementById('sheet-handle');
  const root = document.documentElement;
  const fallback = {
    enabled: false,
    state: 'peek',
    visibleHeight: function () { return 0; },
    coverHeight: function () { return 0; },
    fitCover: function () { return 0; },
    snap: function () {},
    cycle: function () {},
    refresh: function () {}
  };
  if (!sheet || !handle) {
    XJ.Drawer = fallback;
    return;
  }

  const mq = window.matchMedia ? window.matchMedia('(max-width: 640px)') : null;
  const ZONE_SELECTOR = '.sheet-handle, .brand, .stats, .tabs';
  const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, label, [role="button"], [contenteditable="true"]';
  const STATES = ['collapsed', 'peek', 'full'];

  let enabled = false;
  let state = 'peek';
  let height = window.innerHeight || 800;
  let heights = { collapsed: 80, peek: 350, full: 800 };
  let visible = 350;
  let drag = null;
  let instantTimer = 0;
  let resizeRaf = 0;

  function isMobile() {
    return mq ? mq.matches : window.innerWidth <= 640;
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  /* 三个停靠高度：最底（只露出把手和品牌）、半开（默认）、全屏 */
  function computeHeights() {
    height = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 800);

    const brand = sheet.querySelector('.brand');
    let headerBottom = 64;
    if (brand) {
      const sr = sheet.getBoundingClientRect();
      const br = brand.getBoundingClientRect();
      headerBottom = Math.max(0, br.bottom - sr.top);
    }
    const collapsed = Math.min(height, Math.max(64, Math.ceil(headerBottom + 12)));

    let peek = Math.max(Math.round(height * 0.42), Math.min(320, Math.round(height * 0.46)));
    peek = Math.min(height, Math.max(peek, collapsed + 80));
    heights = { collapsed: collapsed, peek: peek, full: height };
  }

  function setVars(v) {
    visible = v;
    root.style.setProperty('--sheet-visible', Math.round(v) + 'px');
    root.style.setProperty('--sheet-height', Math.round(height) + 'px');
  }

  function paintSheet() {
    setVars(heights[state] || heights.peek);
    sheet.style.transform = 'translate3d(0,' + Math.round(height - visible) + 'px,0)';
    root.dataset.sheet = state;
    handle.setAttribute('aria-expanded', state === 'full' ? 'true' : 'false');
    handle.setAttribute('aria-label', state === 'full' ? '收起面板' : (state === 'collapsed' ? '展开面板' : '展开到全屏'));
  }

  function paintLive(v) {
    setVars(v);
    sheet.style.transform = 'translate3d(0,' + Math.round(height - v) + 'px,0)';
    root.dataset.sheet = 'dragging';
  }

  function instant() {
    root.classList.add('sheet-instant');
    clearTimeout(instantTimer);
    instantTimer = setTimeout(function () { root.classList.remove('sheet-instant'); }, 80);
  }

  function apply(animate) {
    if (!enabled) return;
    if (!animate) instant();
    paintSheet();
  }

  function setState(next) {
    if (!enabled || !heights[next]) return;
    state = next;
    paintSheet();
  }

  function enable() {
    if (enabled) return;
    enabled = true;
    state = 'peek';
    root.classList.add('sheet-enabled');
    computeHeights();
    apply(false);
  }

  function disable() {
    enabled = false;
    if (drag) {
      const id = drag.pointerId;
      drag = null;
      try { sheet.releasePointerCapture(id); } catch (err) { /* 忽略 */ }
    }
    root.classList.remove('sheet-enabled', 'sheet-dragging', 'sheet-instant');
    delete root.dataset.sheet;
    root.style.removeProperty('--sheet-visible');
    root.style.removeProperty('--sheet-height');
    sheet.style.transform = '';
    handle.setAttribute('aria-expanded', 'false');
    handle.setAttribute('aria-label', '展开面板');
  }

  function refresh() {
    const mobile = isMobile();
    if (!mobile) {
      if (enabled) disable();
      return;
    }
    if (!enabled) {
      enable();
      return;
    }
    computeHeights();
    if (drag) {
      drag.startVisible = clamp(drag.startVisible, heights.collapsed, heights.full);
      paintLive(clamp(visible, heights.collapsed, heights.full));
      return;
    }
    if (!heights[state]) state = 'peek';
    apply(false);
  }

  function scheduleRefresh() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = 0;
      refresh();
    });
  }

  /* 轻点把手 / 品牌：收起 → 半开 → 全屏 → 半开 */
  function cycle() {
    if (!enabled) return;
    if (state === 'collapsed') setState('peek');
    else if (state === 'peek') setState('full');
    else setState('peek');
  }

  function zoneOf(target) {
    if (!target || !target.closest) return null;
    if (target.closest('.layers-pop')) return null;
    const zone = target.closest(ZONE_SELECTOR);
    if (!zone) return null;
    const interactive = target.closest(INTERACTIVE_SELECTOR);
    if (interactive && !interactive.closest('.sheet-handle')) return null;
    if (zone.classList.contains('sheet-handle')) return 'handle';
    if (zone.classList.contains('brand')) return 'brand';
    return 'body';
  }

  function onPointerDown(e) {
    if (!enabled || drag) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const zone = zoneOf(e.target);
    if (!zone) return;

    const now = performance.now();
    drag = {
      pointerId: e.pointerId,
      zone: zone,
      startY: e.clientY,
      startVisible: visible,
      startT: now,
      lastY: e.clientY,
      moved: 0,
      samples: [{ t: now, v: visible }]
    };
    root.classList.add('sheet-dragging');
    try { if (sheet.setPointerCapture) sheet.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const now = performance.now();
    const raw = drag.startVisible + (drag.startY - e.clientY);
    const v = clamp(raw, heights.collapsed, heights.full);
    drag.moved = Math.max(drag.moved, Math.abs(e.clientY - drag.startY));
    drag.lastY = e.clientY;

    const samples = drag.samples;
    if (!samples.length || now - samples[samples.length - 1].t >= 16) {
      samples.push({ t: now, v: v });
      if (samples.length > 10) samples.shift();
    }
    paintLive(v);
    if (e.cancelable) e.preventDefault();
  }

  function velocity() {
    if (!drag) return 0;
    const now = performance.now();
    const all = drag.samples.concat([{ t: now, v: visible }]);
    const recent = all.filter(function (s) { return now - s.t <= 160; });
    const use = recent.length >= 2 ? recent : all.slice(-2);
    if (use.length < 2) return 0;
    const first = use[0];
    const last = use[use.length - 1];
    const dt = last.t - first.t;
    if (dt <= 8) return 0;
    return clamp((last.v - first.v) / dt, -3.5, 3.5);
  }

  function settle(v, vel) {
    const projected = clamp(v + vel * 130, heights.collapsed, heights.full);
    let target = 'peek';
    let best = Infinity;
    STATES.forEach(function (name) {
      const diff = Math.abs(projected - heights[name]);
      if (diff < best) {
        best = diff;
        target = name;
      }
    });
    setState(target);
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    const now = performance.now();
    const moved = Math.max(d.moved, Math.abs((e.clientY || d.lastY) - d.startY));
    const vel = moved >= 6 ? velocity() : 0;
    drag = null;

    root.classList.remove('sheet-dragging');
    try { if (sheet.releasePointerCapture) sheet.releasePointerCapture(d.pointerId); } catch (err) { /* 忽略 */ }

    if (moved < 6) {
      if (d.zone === 'handle' || d.zone === 'brand') cycle();
      else paintSheet();
      return;
    }
    if (now - d.startT < 20) { paintSheet(); return; }
    settle(visible, vel);
    if (e.cancelable) e.preventDefault();
  }

  function onPointerCancel(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    root.classList.remove('sheet-dragging');
    try { if (sheet.releasePointerCapture) sheet.releasePointerCapture(d.pointerId); } catch (err) { /* 忽略 */ }
    settle(visible, 0);
  }

  /* 收起时品牌栏仍露出：点数据按钮时先把卡片拉到半开，避免弹出层被裁掉 */
  const dataBtn = document.getElementById('btn-data');
  if (dataBtn) {
    dataBtn.addEventListener('click', function () {
      if (enabled && state === 'collapsed') setState('peek');
    });
  }

  /* 半开时点功能标签：直接拉成全屏，免得内容藏在卡片下方 */
  const tabs = sheet.querySelector('.tabs');
  if (tabs) {
    tabs.addEventListener('click', function (e) {
      const btn = e.target && e.target.closest ? e.target.closest('.tab') : null;
      if (btn && enabled && state === 'peek') setState('full');
    });
  }

  /* 键盘与读屏：把手可聚焦，Enter / 空格走 click（detail === 0） */
  handle.addEventListener('click', function (e) {
    if (e.detail === 0) cycle();
  });
  handle.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (state === 'collapsed') setState('peek');
      else if (state === 'peek') setState('full');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (state === 'full') setState('peek');
      else if (state === 'peek') setState('collapsed');
    }
  });

  sheet.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerUp, { passive: false });
  window.addEventListener('pointercancel', onPointerCancel, { passive: false });
  window.addEventListener('resize', scheduleRefresh);
  window.addEventListener('orientationchange', scheduleRefresh);
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', scheduleRefresh);
    else if (mq.addListener) mq.addListener(scheduleRefresh);
  }
  window.addEventListener('blur', function () {
    if (drag) {
      const id = drag.pointerId;
      drag = null;
      root.classList.remove('sheet-dragging');
      try { sheet.releasePointerCapture(id); } catch (err) { /* 忽略 */ }
      settle(visible, 0);
    }
  });

  refresh();

  XJ.Drawer = {
    get enabled() { return enabled; },
    get state() { return state; },
    get heights() { return { collapsed: heights.collapsed, peek: heights.peek, full: heights.full }; },
    visibleHeight: function () { return enabled ? visible : 0; },
    coverHeight: function () { return enabled ? visible : 0; },
    fitCover: function () { return enabled ? Math.min(visible, heights.peek) : 0; },
    snap: function (next) { setState(next); },
    cycle: cycle,
    refresh: refresh
  };
})();
