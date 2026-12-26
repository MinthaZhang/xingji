/* 行迹 · 应用装配：数据、地图、路线、足迹、搜索、规划与本地备份
 * 依赖：XJ.（util / CONFIG / Geo / Store / MapView / Planner / UI）、window.ATLAS_DATA、window.XINGJI_ROUTES
 */
(function () {
  'use strict';

  const XJ = window.XJ;
  if (!XJ) return;
  const U = XJ.util;
  const C = XJ.CONFIG;
  const UI = XJ.UI;
  const $ = function (id) { return document.getElementById(id); };

  const MODE_LABEL = { driving: '驾车', walking: '步行', riding: '骑行' };

  function boot() {
    const data = window.ATLAS_DATA;
    const routes = Array.isArray(window.XINGJI_ROUTES) ? window.XINGJI_ROUTES : [];
    if (!data || !XJ.Geo || !XJ.Store || !XJ.MapView || !XJ.Planner || !UI) {
      const fb = $('map-fallback');
      if (fb) fb.hidden = false;
      return;
    }

    const geo = XJ.Geo.build(data, routes);
    const store = new XJ.Store(geo);
    const planner = new XJ.Planner(geo);

    const els = {
      stage: $('map-stage'),
      map: $('map'),
      tip: $('map-tip'),
      fallback: $('map-fallback'),
      reloadMap: $('btn-reload-map'),
      hint: $('map-hint'),
      hintClose: $('hint-close'),
      toasts: $('toasts'),
      modalRoot: $('modal-root'),
      acMenu: $('ac-menu'),

      tabScroll: $('tab-scroll'),
      tabButtons: Array.prototype.slice.call(document.querySelectorAll('.tab')),
      tabPanels: Array.prototype.slice.call(document.querySelectorAll('.tab-panel')),

      statRoutes: $('stat-routes'),

      routeFilter: $('route-filter'),
      routeList: $('route-list'),

      footprints: $('footprints'),

      searchWrap: $('search-wrap'),
      searchInput: $('search-input'),
      searchClear: $('search-clear'),
      searchResults: $('search-results'),

      btnData: $('btn-data'),
      dataPop: $('data-pop'),
      btnExport: $('btn-export'),
      btnImport: $('btn-import'),
      btnReset: $('btn-reset'),
      importFile: $('import-file'),

      btnLayers: $('btn-layers'),
      layersPop: $('layers-pop'),
      layerBoxes: Array.prototype.slice.call(document.querySelectorAll('[data-layer]')),
      grainBtns: Array.prototype.slice.call(document.querySelectorAll('[data-grain]')),
      grainBtn: $('btn-city-grain'),
      grainBadge: $('grain-badge'),

      zoomIn: $('btn-zoom-in'),
      zoomOut: $('btn-zoom-out'),
      home: $('btn-home'),

      planForm: $('plan-form'),
      plOrigin: $('pl-origin'),
      plDest: $('pl-dest'),
      plVias: $('pl-vias'),
      plPolicyWrap: $('pl-policy-wrap'),
      plNote: $('pl-note'),
      plError: $('pl-error'),
      plSubmit: $('pl-submit'),
      plSubmitText: document.querySelector('#pl-submit .pl-submit-text'),
      plSpinner: document.querySelector('#pl-submit .spinner'),
      plSwap: $('pl-swap'),
      plAddVia: $('pl-add-via'),
      planResult: $('plan-result'),
      planResultPanel: $('panel-planner')
    };

    const app = {
      geo: geo,
      store: store,
      planner: planner,
      map: null,
      activeRoute: null,
      activeTab: 'routes',
      routeFilter: 'all',
      plan: null,
      planEntryId: null,
      hover: null,
      grainOpen: false,
      _grainPrevFocus: null
    };
    window.__XINGJI = app; // 调试 / 自动化验收入口

    /* ============================================================
     * 地图
     * ============================================================ */
    const map = new XJ.MapView({
      stage: els.stage,
      container: els.map,
      geo: geo,
      store: store,
      routes: routes,
      handlers: {
        onHover: function (info) {
          app.hover = info;
          if (info) UI.showTip(els.tip, els.stage, info, geo, store);
          else UI.hideTip(els.tip);
        },
        onCountyClick: function (feature) {
          toggleCounty(feature);
        },
        onCountyFocus: function () { /* 双击放大由 MapView 处理 */ },
        onRouteClick: function (info) {
          if (!info) return;
          if (info.kind === 'curated') {
            activateRoute({ kind: 'curated', id: info.routeId }, { tab: 'routes' });
          } else if (info.kind === 'saved') {
            activateRoute({ kind: 'saved', id: info.entryId }, { tab: 'footprints' });
          }
        },
        onBlankClick: function () {
          closeSearch();
          closePops();
        },
        onPlanClick: function () {
          switchTab('planner');
          renderPlanResult();
          revealPlanResult();
        },
        onReady: function () {
          if (els.fallback) els.fallback.hidden = true;
        },
        onFail: function () {
          if (els.fallback) els.fallback.hidden = false;
        }
      }
    });
    app.map = map;
    map.init();

    if (els.reloadMap) {
      els.reloadMap.addEventListener('click', function () { window.location.reload(); });
    }

    /* ============================================================
     * 小工具
     * ============================================================ */
    function findRoute(routeId) {
      const list = geo.routes || [];
      for (let i = 0; i < list.length; i++) if (list[i].id === routeId) return list[i];
      return null;
    }

    function countyName(adcode) {
      const f = geo.countyByAdcode[String(adcode)];
      return f ? f.name : '这个区县';
    }

    function refreshRoutes() {
      UI.renderRoutes(geo, store, { filter: app.routeFilter, active: app.activeRoute });
    }

    function refreshFootprints() {
      UI.renderFootprints(geo, store, app.activeRoute);
    }

    function refreshAll() {
      UI.renderStats(store.getSummary());
      refreshRoutes();
      refreshFootprints();
      syncGrainUI();
      if (app.grainOpen) refreshGrainRows();
    }

    function validateActive() {
      const a = app.activeRoute;
      if (!a) return;
      if (a.kind === 'curated') {
        if (!findRoute(a.id)) { app.activeRoute = null; }
      } else if (a.kind === 'saved') {
        if (!store.getRoute(a.id)) { app.activeRoute = null; }
      } else {
        app.activeRoute = null;
      }
    }

    function activateRoute(active, opts) {
      const o = opts || {};
      // 选中路线时清掉上一次的规划预览（已保存的行程会留在足迹里）
      if (app.plan) {
        app.plan = null;
        app.planEntryId = null;
        map.clearPlan();
        renderPlanResult();
      }
      app.activeRoute = active || null;
      map.setActiveRoute(app.activeRoute);

      if (o.tab) {
        if (app.activeTab !== o.tab) switchTab(o.tab);
      } else if (app.activeRoute) {
        const tab = app.activeRoute.kind === 'curated' ? 'routes' : 'footprints';
        if (app.activeTab !== tab) switchTab(tab);
      }

      // 在「已走过」筛选下选中一条未标记的精选路线时，自动切回全部，保证卡片可见
      if (app.activeRoute && app.activeRoute.kind === 'curated' && app.routeFilter === 'walked' && !store.getCuratedEntry(app.activeRoute.id)) {
        setRouteFilter('all');
      } else {
        refreshAll();
      }

      if (app.activeRoute) map.fitActiveRoute();
      if (o.scroll !== false && app.activeRoute) {
        requestAnimationFrame(function () {
          const card = els.tabScroll.querySelector('.route-card.is-active, .fp-route.is-active');
          if (card && card.scrollIntoView) {
            try { card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
          }
        });
      }
    }

    /* ============================================================
     * 标签页
     * ============================================================ */
    function switchTab(name, opts) {
      if (!['routes', 'planner', 'footprints'].includes(name)) name = 'routes';
      app.activeTab = name;
      els.tabButtons.forEach(function (btn) {
        const on = btn.getAttribute('data-tab') === name;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
        btn.tabIndex = on ? 0 : -1;
      });
      els.tabPanels.forEach(function (panel) {
        const on = panel.getAttribute('data-panel') === name;
        panel.classList.toggle('is-active', on);
        panel.hidden = !on;
      });
      if (els.tabScroll) els.tabScroll.scrollTop = 0;
      closeSearch();
      closePops();
      if (name === 'planner') renderPlanResult();
      if (opts && opts.focusTab) {
        const btn = els.tabButtons.find(function (b) { return b.getAttribute('data-tab') === name; });
        if (btn) btn.focus();
      }
    }

    els.tabButtons.forEach(function (btn, idx) {
      btn.addEventListener('click', function () { switchTab(btn.getAttribute('data-tab')); });
      btn.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const n = els.tabButtons.length;
        let ni = idx;
        if (e.key === 'ArrowRight') ni = (idx + 1) % n;
        else if (e.key === 'ArrowLeft') ni = (idx - 1 + n) % n;
        else if (e.key === 'Home') ni = 0;
        else ni = n - 1;
        switchTab(els.tabButtons[ni].getAttribute('data-tab'), { focusTab: true });
      });
    });

    /* ============================================================
     * 区县打卡
     * ============================================================ */
    function toggleCounty(feature) {
      if (!feature) return;
      let result;
      try {
        result = store.toggleCheckin(feature.adcode);
      } catch (err) {
        console.error('[toggleCounty]', err);
        return;
      }
      if (!result) return;
      const isCity = result.scope === 'city';
      const pf = isCity ? geo.prefByAdcode[result.pref] : null;
      const name = isCity && pf ? pf.name : feature.name;
      const flashFeature = isCity && pf ? pf : feature;
      const suffix = isCity ? '（按市整体）' : '';
      if (result.added) {
        map.flashFeature(flashFeature, 1500);
        UI.toast('已点亮：' + name + suffix, {
          actionLabel: '撤销',
          onAction: function () { store.undo(); },
          duration: 3200
        });
      } else {
        UI.toast('已取消打卡：' + name + suffix, {
          actionLabel: '撤销',
          onAction: function () { store.undo(); },
          duration: 3200
        });
      }
    }

    function focusCounty(adcode) {
      const f = geo.countyByAdcode[String(adcode)];
      if (!f) return;
      map.focusFeature(f, { maxZoom: 11.2 });
    }

    function focusCity(pref) {
      const pf = geo.prefByAdcode[String(pref)];
      if (!pf) return;
      map.focusFeature(pf, { maxZoom: 9.2 });
    }

    /* ============================================================
     * 精选路线
     * ============================================================ */
    function setRouteFilter(filter) {
      app.routeFilter = filter === 'walked' ? 'walked' : 'all';
      if (els.routeFilter) {
        els.routeFilter.querySelectorAll('.chip').forEach(function (chip) {
          const on = chip.getAttribute('data-filter') === app.routeFilter;
          chip.classList.toggle('is-active', on);
          chip.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
      refreshRoutes();
    }

    function toggleCuratedWalk(routeId) {
      const route = findRoute(routeId);
      if (!route) return;
      const existing = store.getCuratedEntry(routeId);
      if (existing) {
        const removed = store.unmarkCurated(routeId);
        if (removed) {
          UI.toast('已取消走过：' + route.title, {
            actionLabel: '撤销',
            onAction: function () { store.undo(); },
            duration: 3200
          });
        }
      } else {
        const res = store.markCurated(routeId);
        if (res && res.added) {
          UI.toast('已标记走过：' + route.title, {
            actionLabel: '撤销',
            onAction: function () { store.undo(); },
            duration: 3200
          });
        }
      }
    }

    if (els.routeFilter) {
      els.routeFilter.addEventListener('click', function (e) {
        const chip = e.target.closest('[data-filter]');
        if (!chip) return;
        setRouteFilter(chip.getAttribute('data-filter'));
      });
    }

    if (els.routeList) {
      els.routeList.addEventListener('click', function (e) {
        const mark = e.target.closest('[data-route-mark]');
        if (mark) {
          e.stopPropagation();
          toggleCuratedWalk(mark.getAttribute('data-route-mark'));
          return;
        }
        const emptyAll = e.target.closest('[data-route-filter="all"]');
        if (emptyAll) { setRouteFilter('all'); return; }
        const card = e.target.closest('.route-card');
        if (card) {
          const id = card.getAttribute('data-route-id');
          activateRoute({ kind: 'curated', id: id }, { tab: 'routes' });
        }
      });
      els.routeList.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target.closest('button')) return;
        const card = e.target.closest('.route-card');
        if (!card) return;
        e.preventDefault();
        activateRoute({ kind: 'curated', id: card.getAttribute('data-route-id') }, { tab: 'routes' });
      });
    }

    /* ============================================================
     * 我的足迹
     * ============================================================ */
    function selectEntry(entryId) {
      const entry = store.getRoute(entryId);
      if (!entry) return;
      if (entry.kind === 'curated') {
        activateRoute({ kind: 'curated', id: entry.refId }, { tab: 'footprints' });
      } else {
        activateRoute({ kind: 'saved', id: entry.id }, { tab: 'footprints' });
      }
    }

    async function deleteRouteFlow(entryId) {
      const entry = store.getRoute(entryId);
      if (!entry) return;
      const ok = await UI.confirm({
        title: '删除这条路线记录？',
        message: '「' + entry.title + '」会从「我的足迹」里移除，地图上的这条标记也会一起消失。',
        confirmText: '删除',
        cancelText: '取消',
        danger: true
      });
      if (!ok) return;
      const removed = store.removeRoute(entryId);
      if (removed) {
        UI.toast('已删除路线：' + removed.title, {
          actionLabel: '撤销',
          onAction: function () { store.undo(); },
          duration: 4200
        });
      }
    }

    async function confirmReset() {
      closePops();
      const ok = await UI.confirm({
        title: '清空全部记录？',
        message: '已点亮的城市与区县、走过的路线和保存的行程都会被清空。清空后仍可在提示里点「撤销」恢复一次。',
        confirmText: '清空全部',
        cancelText: '再想想',
        danger: true
      });
      if (!ok) return;
      store.resetAll();
      UI.toast('已清空全部记录', {
        actionLabel: '撤销',
        onAction: function () { store.undo(); },
        duration: 5000
      });
    }

    if (els.footprints) {
      els.footprints.addEventListener('click', function (e) {
        const del = e.target.closest('[data-fp-delete]');
        if (del) {
          e.stopPropagation();
          deleteRouteFlow(del.getAttribute('data-fp-delete'));
          return;
        }
        const row = e.target.closest('[data-fp-route]');
        if (row) {
          selectEntry(row.getAttribute('data-fp-route'));
          return;
        }
        const removeCity = e.target.closest('[data-fp-remove-city]');
        if (removeCity) {
          const p = removeCity.getAttribute('data-fp-remove-city');
          const pf = geo.prefByAdcode[p];
          const name = pf ? pf.name : '这座城市';
          if (store.setCity(p, false)) {
            UI.toast('已取消打卡：' + name + '（按市整体）', {
              actionLabel: '撤销',
              onAction: function () { store.undo(); },
              duration: 3200
            });
          }
          return;
        }
        const focusCityBtn = e.target.closest('[data-fp-city]');
        if (focusCityBtn) { focusCity(focusCityBtn.getAttribute('data-fp-city')); return; }
        const removeCounty = e.target.closest('[data-fp-remove]');
        if (removeCounty) {
          const ad = removeCounty.getAttribute('data-fp-remove');
          const name = countyName(ad);
          if (store.setCounty(ad, false)) {
            UI.toast('已取消打卡：' + name, {
              actionLabel: '撤销',
              onAction: function () { store.undo(); },
              duration: 3200
            });
          }
          return;
        }
        const focus = e.target.closest('[data-fp-county]');
        if (focus) { focusCounty(focus.getAttribute('data-fp-county')); return; }
        const clearAll = e.target.closest('[data-clear-all]');
        if (clearAll) { confirmReset(); return; }
        const link = e.target.closest('[data-tab-link]');
        if (link) { switchTab(link.getAttribute('data-tab-link')); return; }
      });

      els.footprints.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target.closest('button')) return;
        const row = e.target.closest('[data-fp-route]');
        if (!row) return;
        e.preventDefault();
        selectEntry(row.getAttribute('data-fp-route'));
      });
    }

    /* ============================================================
     * 地图顶部搜索
     * ============================================================ */
    const search = { items: [], index: -1, open: false, timer: 0 };

    function closeSearch() {
      clearTimeout(search.timer);
      search.items = [];
      search.index = -1;
      search.open = false;
      if (els.searchResults) {
        els.searchResults.hidden = true;
        els.searchResults.innerHTML = '';
      }
      if (els.searchInput) {
        els.searchInput.setAttribute('aria-expanded', 'false');
        els.searchInput.removeAttribute('aria-activedescendant');
      }
    }

    function runSearch(value) {
      const q = String(value == null ? (els.searchInput ? els.searchInput.value : '') : value).trim();
      if (!q) { closeSearch(); return; }
      const res = geo.search(q);
      const built = UI.searchHtmlFrom(res);
      search.items = built.items;
      search.index = -1;
      if (els.searchResults) {
        els.searchResults.innerHTML = built.html;
        els.searchResults.hidden = false;
        els.searchResults.scrollTop = 0;
        search.open = true;
      }
      if (els.searchInput) {
        els.searchInput.setAttribute('aria-expanded', 'true');
        els.searchInput.removeAttribute('aria-activedescendant');
      }
      if (els.searchClear) els.searchClear.hidden = !(els.searchInput && els.searchInput.value);
    }

    function setSearchIndex(index) {
      const n = search.items.length;
      if (!n) return;
      search.index = ((index % n) + n) % n;
      UI.setSearchActive(els.searchResults, search.index);
      const active = els.searchResults.querySelector('.sr-item.is-active');
      if (active && active.scrollIntoView) {
        try { active.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
      }
    }

    function chooseSearchItem(item) {
      if (!item) return;
      const gitem = item.item;
      const ref = gitem.ref;
      closeSearch();
      if (els.searchInput) els.searchInput.value = gitem.name || '';
      if (els.searchClear) els.searchClear.hidden = !(els.searchInput && els.searchInput.value);
      if (item.kind === 'route') {
        activateRoute({ kind: 'curated', id: ref.id }, { tab: 'routes' });
      } else if (item.kind === 'county') {
        map.focusFeature(ref, { maxZoom: 11.2 });
      } else if (item.kind === 'prefecture') {
        map.focusFeature(ref, { maxZoom: 9.4 });
      }
    }

    function onSearchInput() {
      if (!els.searchInput) return;
      const v = els.searchInput.value;
      if (els.searchClear) els.searchClear.hidden = !v;
      clearTimeout(search.timer);
      if (!v.trim()) { closeSearch(); return; }
      search.timer = setTimeout(function () { runSearch(v); }, 60);
    }

    if (els.searchInput) {
      els.searchInput.addEventListener('input', onSearchInput);
      els.searchInput.addEventListener('focus', function () {
        if (els.searchInput.value.trim() && !search.open) {
          clearTimeout(search.timer);
          runSearch(els.searchInput.value);
        }
      });
      els.searchInput.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          clearTimeout(search.timer);
          if (!search.open) runSearch(els.searchInput.value);
          if (search.items.length) setSearchIndex(search.index < 0 ? 0 : search.index + 1);
        } else if (e.key === 'ArrowUp') {
          if (search.open && search.items.length) {
            e.preventDefault();
            setSearchIndex(search.index < 0 ? search.items.length - 1 : search.index - 1);
          }
        } else if (e.key === 'Enter') {
          clearTimeout(search.timer);
          if (!search.open) runSearch(els.searchInput.value);
          if (search.open && search.items.length) {
            e.preventDefault();
            chooseSearchItem(search.items[search.index >= 0 ? search.index : 0]);
          }
        } else if (e.key === 'Escape') {
          if (search.open) {
            e.preventDefault();
            closeSearch();
          } else if (els.searchInput.value) {
            e.preventDefault();
            els.searchInput.value = '';
            if (els.searchClear) els.searchClear.hidden = true;
            closeSearch();
          }
        } else if (e.key === 'Tab') {
          closeSearch();
        }
      });
      els.searchInput.addEventListener('blur', function () {
        setTimeout(function () {
          if (!els.searchWrap.contains(document.activeElement)) closeSearch();
        }, 100);
      });
    }

    if (els.searchClear) {
      els.searchClear.addEventListener('click', function () {
        if (els.searchInput) {
          els.searchInput.value = '';
          els.searchInput.focus();
        }
        els.searchClear.hidden = true;
        closeSearch();
      });
    }

    if (els.searchResults) {
      els.searchResults.addEventListener('click', function (e) {
        const btn = e.target.closest('[data-sr-index]');
        if (!btn) return;
        const idx = Number(btn.getAttribute('data-sr-index'));
        if (isFinite(idx)) chooseSearchItem(search.items[idx]);
      });
    }

    /* ============================================================
     * 浮层：图层 / 数据备份
     * ============================================================ */
    function setPop(which, open) {
      if (which === 'data') {
        if (els.dataPop) els.dataPop.hidden = !open;
        if (els.btnData) els.btnData.setAttribute('aria-expanded', open ? 'true' : 'false');
      } else if (which === 'layers') {
        if (els.layersPop) els.layersPop.hidden = !open;
        if (els.btnLayers) els.btnLayers.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
    }

    function closePops() {
      setPop('data', false);
      setPop('layers', false);
    }

    function togglePop(which) {
      const pop = which === 'data' ? els.dataPop : els.layersPop;
      const willOpen = !!(pop && pop.hidden);
      if (willOpen) setPop(which === 'data' ? 'layers' : 'data', false);
      setPop(which, willOpen);
    }

    if (els.btnData) {
      els.btnData.addEventListener('click', function (e) {
        e.stopPropagation();
        togglePop('data');
      });
    }
    if (els.btnLayers) {
      els.btnLayers.addEventListener('click', function (e) {
        e.stopPropagation();
        togglePop('layers');
      });
    }
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#data-pop') && !e.target.closest('#btn-data')) setPop('data', false);
      if (!e.target.closest('#layers-pop') && !e.target.closest('#btn-layers')) setPop('layers', false);
      if (els.searchWrap && !els.searchWrap.contains(e.target)) closeSearch();
    });

    // 图层偏好
    function syncPrefsUI() {
      const prefs = store.state.prefs;
      els.layerBoxes.forEach(function (cb) {
        const key = cb.getAttribute('data-layer');
        if (key in prefs) cb.checked = !!prefs[key];
      });
      syncGrainUI();
    }

    els.layerBoxes.forEach(function (cb) {
      cb.addEventListener('change', function () {
        const key = cb.getAttribute('data-layer');
        store.setPref(key, cb.checked);
      });
    });

    // 打卡粒度（全局默认 + 各市单独设置）
    function syncGrainUI() {
      const mode = store.state.prefs.checkinMode === 'county' ? 'county' : 'city';
      els.grainBtns.forEach(function (btn) {
        const on = btn.getAttribute('data-grain') === mode;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      let n = 0;
      const overrides = store.state.cityModes || {};
      Object.keys(overrides).forEach(function (k) {
        if (overrides[k] === 'city' || overrides[k] === 'county') n++;
      });
      if (els.grainBadge) {
        els.grainBadge.hidden = !n;
        els.grainBadge.textContent = String(n);
      }
    }

    function refreshGrainRows() {
      if (!app.grainOpen) return;
      const list = $('cg-list');
      if (!list) return;
      const input = $('cg-search');
      const q = input ? input.value : '';
      list.innerHTML = UI.cityGrainRowsHtml(geo, store, q);
      const countEl = $('cg-count');
      const rows = list.querySelectorAll('.cg-row').length;
      if (countEl) {
        countEl.textContent = q.trim() ? ('找到 ' + rows + ' 个城市') : ('共 ' + (geo.prefList || []).length + ' 个地级行政区');
      }
      const overrides = (geo.prefList || []).filter(function (p) { return !!store.state.cityModes[p.adcode]; }).length;
      const ov = $('cg-overrides');
      if (ov) ov.textContent = overrides ? overrides + ' 个已单独设置' : '全部跟随默认';
      const resetAll = els.modalRoot ? els.modalRoot.querySelector('[data-cg-reset-all]') : null;
      if (resetAll) resetAll.disabled = !overrides;
    }

    function closeGrainModal(restoreFocus) {
      if (!app.grainOpen) return;
      app.grainOpen = false;
      if (els.modalRoot) {
        const veil = els.modalRoot.querySelector('[data-cg-modal]');
        if (veil && veil.parentNode) veil.parentNode.removeChild(veil);
      }
      const prev = app._grainPrevFocus;
      app._grainPrevFocus = null;
      if (restoreFocus !== false && prev && document.contains(prev) && typeof prev.focus === 'function') {
        try { prev.focus(); } catch (e) { /* ignore */ }
      }
    }

    function openGrainModal() {
      if (!els.modalRoot) return;
      if (app.grainOpen) { refreshGrainRows(); return; }
      closeSearch();
      closePops();
      closeAc();
      app._grainPrevFocus = document.activeElement;
      els.modalRoot.innerHTML = UI.cityGrainModalHtml(geo, store);
      app.grainOpen = true;
      setTimeout(function () {
        const input = $('cg-search');
        if (input && app.grainOpen) input.focus();
      }, 0);
    }

    els.grainBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const mode = btn.getAttribute('data-grain') === 'county' ? 'county' : 'city';
        if (store.setDefaultCityMode(mode)) {
          UI.toast('打卡粒度已切换为「' + (mode === 'city' ? '按市整体' : '细化到区县') + '」', {
            actionLabel: '撤销',
            onAction: function () { store.undo(); },
            duration: 3600
          });
        }
      });
    });
    if (els.grainBtn) els.grainBtn.addEventListener('click', function () { openGrainModal(); });

    if (els.modalRoot) {
      els.modalRoot.addEventListener('click', function (e) {
        if (!app.grainOpen) return;
        if (e.target.closest('[data-cg-close]')) { closeGrainModal(); return; }
        if (e.target.classList && e.target.classList.contains('modal-veil') && e.target.hasAttribute('data-cg-modal')) {
          closeGrainModal();
          return;
        }
        const modeBtn = e.target.closest('[data-cg-mode]');
        if (modeBtn) {
          const pref = modeBtn.getAttribute('data-cg-pref');
          const mode = modeBtn.getAttribute('data-cg-mode');
          const res = store.setUnitMode(pref, mode);
          if (res) refreshGrainRows();
          if (res && res.changed) {
            const pf = geo.prefByAdcode[pref];
            UI.toast('「' + (pf ? pf.name : '这座城市') + '」改为' + (res.mode === 'city' ? '按市整体打卡' : '细化到区县打卡'), { duration: 2400 });
          }
          return;
        }
        const follow = e.target.closest('[data-cg-follow]');
        if (follow) {
          const res = store.setUnitMode(follow.getAttribute('data-cg-follow'), null);
          if (res) refreshGrainRows();
          return;
        }
        if (e.target.closest('[data-cg-reset-all]')) {
          if (store.resetUnitModes()) {
            refreshGrainRows();
            UI.toast('所有城市已恢复为跟随全局默认', {
              actionLabel: '撤销', onAction: function () { store.undo(); }, duration: 3200
            });
          }
          return;
        }
      });
      els.modalRoot.addEventListener('input', function (e) {
        if (app.grainOpen && e.target && e.target.id === 'cg-search') refreshGrainRows();
      });
    }

    // 导出 / 导入 / 清空
    function exportBackup() {
      const payload = store.exportState();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const now = new Date();
      const stamp = now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
      const a = document.createElement('a');
      a.href = url;
      a.download = '行迹-足迹备份-' + stamp + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      setPop('data', false);
      UI.toast('备份已导出');
    }

    if (els.btnExport) {
      els.btnExport.addEventListener('click', function () { exportBackup(); });
    }
    if (els.btnImport) {
      els.btnImport.addEventListener('click', function () {
        setPop('data', false);
        if (!els.importFile) return;
        els.importFile.value = '';
        els.importFile.click();
      });
    }
    if (els.importFile) {
      els.importFile.addEventListener('change', async function () {
        const file = this.files && this.files[0];
        this.value = '';
        if (!file) return;
        if (file.size > 8 * 1024 * 1024) {
          UI.toast('备份文件太大了，请确认选择了正确的文件。', { duration: 4000 });
          return;
        }
        let text;
        try {
          text = await file.text();
        } catch (err) {
          UI.toast('无法读取这个文件，请再试一次。');
          return;
        }
        let raw;
        try {
          raw = JSON.parse(text);
        } catch (err) {
          UI.toast('文件内容不是有效的 JSON 备份。', { duration: 4000 });
          return;
        }
        try {
          if (app.grainOpen) closeGrainModal(false);
          const summary = store.importState(raw);
          UI.toast('已导入 ' + (summary.cityCount || 0) + ' 个城市、' + summary.countyCount + ' 个区县、' + summary.routeCount + ' 条路线', {
            actionLabel: '撤销',
            onAction: function () { store.undo(); },
            duration: 5200
          });
        } catch (err) {
          UI.toast(err && err.message ? err.message : '导入失败，请检查备份文件。', { duration: 4200 });
        }
      });
    }
    if (els.btnReset) {
      els.btnReset.addEventListener('click', function () { closePops(); confirmReset(); });
    }

    // 首次提示
    function updateHint() {
      if (!els.hint) return;
      const sum = store.getSummary();
      const show = !store.state.prefs.hintDismissed && sum.cityCount === 0 && sum.countyCount === 0 && sum.routeCount === 0;
      els.hint.hidden = !show;
    }
    if (els.hintClose) {
      els.hintClose.addEventListener('click', function () {
        store.setPref('hintDismissed', true);
      });
    }

    /* ============================================================
     * 地图操作
     * ============================================================ */
    if (els.zoomIn) els.zoomIn.addEventListener('click', function () { map.zoomBy(1); });
    if (els.zoomOut) els.zoomOut.addEventListener('click', function () { map.zoomBy(-1); });
    if (els.home) els.home.addEventListener('click', function () { map.goHome(false); });

    /* ============================================================
     * 路线规划
     * ============================================================ */
    const planState = {
      mode: 'driving',
      policy: 0,
      busy: false,
      origin: { input: els.plOrigin, place: null },
      dest: { input: els.plDest, place: null },
      vias: []
    };

    function fieldValue(field) {
      const v = field && field.input ? field.input.value.trim() : '';
      return v;
    }

    function fieldToPlace(field) {
      const value = fieldValue(field);
      if (!value) return null;
      const p = field.place;
      if (p && p.name === value) {
        return {
          name: p.name,
          keyword: p.keyword || p.name,
          district: p.district || '',
          lng: p.lng,
          lat: p.lat,
          adcode: p.adcode || '',
          source: p.source || 'amap',
          kind: p.kind || 'poi'
        };
      }
      return { name: value, keyword: value, source: 'typed' };
    }

    function setPlanError(message) {
      if (!els.plError) return;
      els.plError.textContent = message || '';
      els.plError.hidden = !message;
    }

    function setPlanBusy(busy) {
      planState.busy = !!busy;
      if (!els.plSubmit) return;
      els.plSubmit.disabled = !!busy;
      els.plSubmit.setAttribute('aria-busy', busy ? 'true' : 'false');
      if (els.plSubmitText) els.plSubmitText.textContent = busy ? '正在规划…' : '开始规划';
      if (els.plSpinner) els.plSpinner.hidden = !busy;
    }

    function renderPlanResult() {
      if (!els.planResult) return;
      if (!app.plan) {
        els.planResult.hidden = true;
        els.planResult.innerHTML = '';
        return;
      }
      const saved = !!(app.planEntryId && store.getRoute(app.planEntryId));
      els.planResult.hidden = false;
      els.planResult.innerHTML = UI.planResultHtml(app.plan, { saved: saved });
    }

    function revealPlanResult() {
      if (!els.planResult || els.planResult.hidden) return;
      requestAnimationFrame(function () {
        if (els.planResult.scrollIntoView) {
          try { els.planResult.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
        }
      });
    }

    function clearPlan(opts) {
      if (!app.plan) return;
      const saved = !!(app.planEntryId && store.getRoute(app.planEntryId));
      app.plan = null;
      app.planEntryId = null;
      map.clearPlan();
      renderPlanResult();
      if (!opts || !opts.quiet) {
        UI.toast(saved ? '已清除预览，行程仍保存在我的足迹' : '已清除路线预览');
      }
    }

    // ---- 地点联想菜单 ----
    const acState = { field: null, tips: [], index: -1, timer: 0, seq: 0 };

    function closeAc() {
      clearTimeout(acState.timer);
      acState.field = null;
      acState.tips = [];
      acState.index = -1;
      acState.seq++;
      if (els.acMenu) {
        els.acMenu.hidden = true;
        els.acMenu.innerHTML = '';
      }
      document.querySelectorAll('.pl-input').forEach(function (inp) {
        inp.setAttribute('aria-expanded', 'false');
        inp.removeAttribute('aria-activedescendant');
      });
    }

    function renderAc(field, tips) {
      if (!els.acMenu) return;
      acState.field = field;
      acState.tips = tips || [];
      acState.index = -1;
      els.acMenu.innerHTML = UI.acHtml(acState.tips);
      els.acMenu.hidden = false;
      UI.positionAcMenu(els.acMenu, field.input);
      UI.setAcActive(els.acMenu, -1);
      field.input.setAttribute('aria-expanded', 'true');
    }

    function requestAc(field, immediate) {
      clearTimeout(acState.timer);
      const q = fieldValue(field);
      if (!q) { closeAc(); return; }
      const seq = ++acState.seq;
      acState.timer = setTimeout(function () {
        if (seq !== acState.seq) return;
        planner.tips(q, function (tips) {
          if (seq !== acState.seq) return;
          if (!field.input || !document.body.contains(field.input)) return;
          if (fieldValue(field) !== q) return;
          renderAc(field, tips || []);
        });
      }, immediate ? 0 : 150);
    }

    function chooseAc(index) {
      const tip = acState.tips[index];
      const field = acState.field;
      if (!tip || !field) return;
      field.place = tip;
      field.input.value = tip.name;
      closeAc();
      setPlanError('');
      try { field.input.focus(); } catch (e) { /* ignore */ }
    }

    function onFieldKeydown(e, field) {
      const open = !!(els.acMenu && !els.acMenu.hidden && acState.field === field);
      if (e.key === 'ArrowDown') {
        if (!open) {
          e.preventDefault();
          requestAc(field, true);
          return;
        }
        e.preventDefault();
        if (!acState.tips.length) return;
        acState.index = acState.index < 0 ? 0 : (acState.index + 1) % acState.tips.length;
        UI.setAcActive(els.acMenu, acState.index);
      } else if (e.key === 'ArrowUp') {
        if (!open) return;
        e.preventDefault();
        if (!acState.tips.length) return;
        acState.index = acState.index <= 0 ? acState.tips.length - 1 : acState.index - 1;
        UI.setAcActive(els.acMenu, acState.index);
      } else if (e.key === 'Enter') {
        if (open && acState.index >= 0 && acState.tips[acState.index]) {
          e.preventDefault();
          chooseAc(acState.index);
        } else if (open) {
          // 菜单打开但还没有高亮项时，交给表单提交
          closeAc();
        }
      } else if (e.key === 'Escape') {
        if (open) {
          e.preventDefault();
          closeAc();
        } else if (fieldValue(field)) {
          e.preventDefault();
          field.place = null;
          field.input.value = '';
          setPlanError('');
        }
      } else if (e.key === 'Tab') {
        closeAc();
      }
    }

    function bindField(field) {
      if (!field || !field.input) return;
      field.input.dispatchEvent; // no-op: keep field object intact for closures
      field.input.addEventListener('input', function () {
        field.place = null;
        setPlanError('');
        requestAc(field, false);
      });
      field.input.addEventListener('focus', function () {
        if (fieldValue(field) && !field.place) requestAc(field, false);
      });
      field.input.addEventListener('keydown', function (e) { onFieldKeydown(e, field); });
      field.input.addEventListener('blur', function () {
        setTimeout(function () {
          if (document.activeElement !== field.input) {
            // 只有当焦点没有落到联想法则菜单里时才收起
            if (!els.acMenu || !els.acMenu.contains(document.activeElement)) {
              if (acState.field === field) closeAc();
            }
          }
        }, 130);
      });
    }

    if (els.acMenu) {
      els.acMenu.addEventListener('mousedown', function (e) { e.preventDefault(); });
      els.acMenu.addEventListener('click', function (e) {
        const item = e.target.closest('[data-ac-index]');
        if (!item) return;
        const idx = Number(item.getAttribute('data-ac-index'));
        if (isFinite(idx)) chooseAc(idx);
      });
    }

    // ---- 途经点 ----
    function updateViaLabels() {
      planState.vias.forEach(function (item, i) {
        const n = i + 1;
        item.field.input.placeholder = '途经点 ' + n;
        item.field.input.setAttribute('aria-label', '途经点 ' + n);
        const rm = item.row.querySelector('.via-remove');
        if (rm) rm.setAttribute('aria-label', '移除途经点 ' + n);
      });
    }

    function updateViaAvailability() {
      const driving = planState.mode === 'driving';
      const canAdd = driving && planState.vias.length < C.maxVias;
      if (els.plAddVia) {
        els.plAddVia.disabled = !canAdd;
        els.plAddVia.title = !driving ? '途经点仅驾车可用' : (planState.vias.length >= C.maxVias ? '最多 ' + C.maxVias + ' 个途经点' : '');
      }
      if (els.plVias) els.plVias.classList.toggle('is-disabled', !driving);
      planState.vias.forEach(function (item) {
        const input = item.field.input;
        const rm = item.row.querySelector('.via-remove');
        if (input) input.disabled = !driving;
        if (rm) rm.disabled = !driving;
      });
    }

    function addVia(initial) {
      const init = initial || {};
      if (!els.plVias) return null;
      if (planState.vias.length >= C.maxVias) return null;
      if (planState.mode !== 'driving' && !(initial && initial.force)) return null;
      const row = document.createElement('div');
      row.className = 'pl-via';
      row.innerHTML =
        '<span class="via-tag">途</span>' +
        '<div class="pl-field">' +
          '<input class="pl-input" type="text" placeholder="途经点" aria-label="途经点" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-controls="ac-menu" aria-expanded="false">' +
        '</div>' +
        '<button type="button" class="via-remove" aria-label="移除途经点" title="移除途经点">' +
          U.icon('close') +
        '</button>';
      const input = row.querySelector('input');
      const field = { input: input, place: init.place || null };
      if (init.value) input.value = init.value;
      bindField(field);
      const item = { field: field, row: row };
      planState.vias.push(item);
      els.plVias.appendChild(row);
      const rm = row.querySelector('.via-remove');
      if (rm) {
        rm.addEventListener('click', function () { removeVia(item); });
      }
      updateViaLabels();
      updateViaAvailability();
      if (init.focus) {
        try { input.focus(); } catch (e) { /* ignore */ }
      }
      return item;
    }

    function removeVia(item) {
      const idx = planState.vias.indexOf(item);
      if (idx === -1) return;
      if (acState.field === item.field) closeAc();
      planState.vias.splice(idx, 1);
      if (item.row && item.row.parentNode) item.row.parentNode.removeChild(item.row);
      updateViaLabels();
      updateViaAvailability();
      setPlanError('');
    }

    function setMode(mode) {
      if (!MODE_LABEL[mode]) return;
      const modes = planner.availableModes ? planner.availableModes() : null;
      if (modes && !modes[mode]) return;
      planState.mode = mode;
      document.querySelectorAll('.mode-btn').forEach(function (btn) {
        const on = btn.getAttribute('data-mode') === mode;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      if (els.plPolicyWrap) els.plPolicyWrap.hidden = mode !== 'driving';
      if (els.plNote) {
        els.plNote.textContent = mode === 'driving'
          ? '最多可添加 3 个途经点，路线偏好仅驾车可用。'
          : '途经点与路线偏好仅驾车可用。';
      }
      updateViaAvailability();
      setPlanError('');
      if (mode !== 'driving') closeAc();
    }

    function setPolicy(policy) {
      const p = String(policy);
      if (p !== '0' && p !== '1' && p !== '2') return;
      planState.policy = Number(p);
      if (els.plPolicyWrap) {
        els.plPolicyWrap.querySelectorAll('[data-policy]').forEach(function (chip) {
          const on = chip.getAttribute('data-policy') === p;
          chip.classList.toggle('is-active', on);
          chip.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
      setPlanError('');
    }

    function updatePlannerAvailability() {
      const modes = planner.availableModes ? planner.availableModes() : { driving: planner.available ? planner.available() : false, walking: false, riding: false };
      let any = false;
      document.querySelectorAll('.mode-btn').forEach(function (btn) {
        const m = btn.getAttribute('data-mode');
        const ok = !!modes[m];
        if (ok) any = true;
        btn.disabled = !ok;
        btn.title = ok ? '' : '高德' + (MODE_LABEL[m] || '') + '服务未加载';
      });
      if (els.plSubmit) {
        els.plSubmit.disabled = !any && !planState.busy;
        els.plSubmit.title = any ? '' : '高德路线规划服务尚未加载';
      }
      return any;
    }

    function swapEndpoints() {
      if (planState.busy) return;
      const o = planState.origin;
      const d = planState.dest;
      const ov = o.input.value;
      const op = o.place;
      const dv = d.input.value;
      const dp = d.place;
      const viaSnap = planState.vias.map(function (item) {
        return { value: item.field.input.value, place: item.field.place };
      });
      closeAc();
      o.input.value = dv;
      o.place = dp;
      d.input.value = ov;
      d.place = op;
      // 反转途经点顺序，路径才是同一段旅程的相反方向
      viaSnap.reverse();
      planState.vias.forEach(function (item) {
        if (item.row && item.row.parentNode) item.row.parentNode.removeChild(item.row);
      });
      planState.vias = [];
      viaSnap.forEach(function (snap) {
        addVia({ value: snap.value, place: snap.place, force: true });
      });
      updateViaLabels();
      updateViaAvailability();
      setPlanError('');
    }

    // 绑定起终点
    bindField(planState.origin);
    bindField(planState.dest);

    document.querySelectorAll('.mode-btn').forEach(function (btn) {
      btn.setAttribute('aria-pressed', btn.classList.contains('is-active') ? 'true' : 'false');
      btn.addEventListener('click', function () {
        if (btn.disabled) return;
        setMode(btn.getAttribute('data-mode'));
      });
    });

    if (els.plPolicyWrap) {
      els.plPolicyWrap.addEventListener('click', function (e) {
        const chip = e.target.closest('[data-policy]');
        if (!chip) return;
        setPolicy(chip.getAttribute('data-policy'));
      });
      els.plPolicyWrap.querySelectorAll('[data-policy]').forEach(function (chip) {
        chip.setAttribute('aria-pressed', chip.classList.contains('is-active') ? 'true' : 'false');
      });
    }

    if (els.plSwap) els.plSwap.addEventListener('click', swapEndpoints);
    if (els.plAddVia) {
      els.plAddVia.addEventListener('click', function () {
        if (planState.mode !== 'driving' || planState.vias.length >= C.maxVias) return;
        closeAc();
        addVia({ focus: true });
      });
    }

    if (els.planForm) {
      els.planForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (planState.busy) return;
        const origin = fieldToPlace(planState.origin);
        const dest = fieldToPlace(planState.dest);
        if (!origin) {
          clearPlan({ quiet: true });
          setPlanError('请填写起点');
          try { planState.origin.input.focus(); } catch (err) { /* ignore */ }
          return;
        }
        if (!dest) {
          clearPlan({ quiet: true });
          setPlanError('请填写终点');
          try { planState.dest.input.focus(); } catch (err) { /* ignore */ }
          return;
        }
        const vias = [];
        if (planState.mode === 'driving') {
          for (let i = 0; i < planState.vias.length; i++) {
            const f = planState.vias[i].field;
            if (!fieldValue(f)) continue; // 空途经点忽略
            vias.push(fieldToPlace(f));
          }
        }
        closeAc();
        setPlanError('');
        setPlanBusy(true);
        try {
          const plan = await planner.plan({
            mode: planState.mode,
            policy: planState.policy,
            origin: origin,
            dest: dest,
            vias: vias
          });
          app.plan = plan;
          app.planEntryId = null;
          app.activeRoute = null;
          map.setActiveRoute(null);
          map.setPlan(plan);
          map.fitLngLatPath(plan.path, { maxZoom: 11 });
          refreshAll();
          renderPlanResult();
          revealPlanResult();
          UI.toast('路线规划完成', { duration: 2200 });
        } catch (err) {
          clearPlan({ quiet: true });
          setPlanError(err && err.message ? err.message : '路线规划失败，请稍后再试');
        } finally {
          setPlanBusy(false);
        }
      });
    }

    if (els.planResult) {
      els.planResult.addEventListener('click', function (e) {
        const btn = e.target.closest('[data-plan-act]');
        if (!btn) return;
        const act = btn.getAttribute('data-plan-act');
        if (act === 'save') {
          if (!app.plan || planState.busy) return;
          if (app.planEntryId && store.getRoute(app.planEntryId)) { renderPlanResult(); return; }
          const p = app.plan;
          const entry = store.addPlanned({
            title: p.title || (p.originName + ' → ' + p.destName),
            mode: p.mode,
            distanceKm: p.distanceKm,
            durationSec: p.durationSec,
            origin: p.origin,
            dest: p.dest,
            vias: p.vias || [],
            path: p.path
          });
          if (entry) {
            app.planEntryId = entry.id;
            renderPlanResult();
            UI.toast('已保存到「我的足迹」', {
              actionLabel: '查看',
              onAction: function () { switchTab('footprints'); },
              duration: 3600
            });
          }
        } else if (act === 'clear') {
          clearPlan();
        }
      });
    }

    // 规划面板提示之外的小细节
    // 初始化默认模式 / 偏好按钮状态
    setMode('driving');
    setPolicy(0);

    /* ============================================================
     * 仓库事件与启动
     * ============================================================ */
    store.on(function (evt) {
      if (!evt) return;
      if (evt.type === 'storage-error') {
        UI.toast(evt.message, { duration: 5200 });
        return;
      }
      if (evt.type !== 'change') return;

      if (evt.action === 'pref') {
        syncPrefsUI();
        updateHint();
        return;
      }

      if (evt.action === 'reset' || evt.action === 'import') {
        app.activeRoute = null;
        map.setActiveRoute(null);
        app.plan = null;
        app.planEntryId = null;
        map.clearPlan();
        renderPlanResult();
      } else {
        // 被删除 / 取消标记的路线如果正被选中，需要同步放下地图上的高亮
        const a = app.activeRoute;
        const removedCurated = (evt.action === 'route-unmark' && a && a.kind === 'curated' && a.id === evt.id) ||
          (evt.action === 'route-remove' && evt.entry && evt.entry.kind === 'curated' && a && a.kind === 'curated' && a.id === evt.entry.refId);
        const removedSaved = evt.action === 'route-remove' && a && a.kind === 'saved' && a.id === evt.id;
        if (removedCurated || removedSaved) {
          app.activeRoute = null;
          map.setActiveRoute(null);
        }
        if (evt.action === 'route-remove' && app.planEntryId && evt.id === app.planEntryId) {
          // 删除的是当前预览所保存的那条行程：预览一并收起
          app.plan = null;
          app.planEntryId = null;
          map.clearPlan();
          renderPlanResult();
        }
      }

      validateActive();
      if (evt.action === 'undo') UI.toast('已撤销上一步');
      refreshAll();
      updateHint();
      if (app.plan || evt.action === 'route-remove' || evt.action === 'undo') renderPlanResult();
    });

    // 全局键盘
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (els.searchInput) {
          els.searchInput.focus();
          els.searchInput.select();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        const t = e.target;
        const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
        if (typing) return; // 输入框里保留浏览器自带的文字撤销
        if (store.canUndo()) {
          e.preventDefault();
          store.undo();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (app.grainOpen) { e.preventDefault(); closeGrainModal(); return; }
        if (els.acMenu && !els.acMenu.hidden) { closeAc(); return; }
        if (search.open) { closeSearch(); return; }
        if ((els.dataPop && !els.dataPop.hidden) || (els.layersPop && !els.layersPop.hidden)) closePops();
      }
    });

    window.addEventListener('resize', function () {
      closeAc();
    });
    document.addEventListener('scroll', function (e) {
      if (els.acMenu && !els.acMenu.hidden) {
        if (e.target && e.target.closest && e.target.closest('#ac-menu')) return;
        closeAc();
      }
    }, true);

    // 初始化界面状态
    syncPrefsUI();
    setRouteFilter('all');
    switchTab('routes');
    refreshAll();
    updateHint();
    renderPlanResult();
    updatePlannerAvailability();

    // 把启动过程中的地图异常也接住
    if (!map.isReady() && map.isFailed && map.isFailed()) {
      if (els.fallback) els.fallback.hidden = false;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
