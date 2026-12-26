/* 行迹 · 界面渲染：统计、路线卡、足迹、搜索、提示、票券、轻提示与弹窗 */
(function () {
  'use strict';
  const XJ = window.XJ;
  const U = XJ.util;
  const esc = U.esc;
  const icon = U.icon;

  const MODE_LABEL = { driving: '驾车', walking: '步行', riding: '骑行' };
  const MODE_ICON = { driving: 'car', walking: 'walk', riding: 'bike' };

  function $(id) { return document.getElementById(id); }

  /** 精选路线的 days 字段自带「天」时不要重复追加（例如「12–15 天」） */
  function daysText(days) {
    const v = String(days == null ? '' : days).trim();
    if (!v) return '';
    return /天$/.test(v) ? v : v + ' 天';
  }

  function pctText(p) {
    const n = Math.max(0, Math.min(100, Number(p) || 0));
    if (n > 0 && n < 0.1) return '<0.1';
    const s = n.toFixed(2).replace(/\.?0+$/, '');
    return s || '0';
  }

  /* ---------------- 统计 ---------------- */
  function renderStats(summary) {
    const c = $('stat-counties');
    const p = $('stat-provinces');
    const r = $('stat-routes');
    const city = $('stat-cities');
    if (city) city.textContent = Number(summary.cityCount || 0).toLocaleString('en-US');
    if (c) c.textContent = Number(summary.countyCount || 0).toLocaleString('en-US');
    if (p) p.textContent = String(summary.provinceCount || 0);
    if (r) r.textContent = String(summary.routeCount || 0);
    const ct = $('stat-cities-total');
    const nt = $('stat-counties-total');
    const pt = $('stat-provinces-total');
    if (ct) ct.textContent = '/ ' + Number(summary.totalCities || 340).toLocaleString('en-US');
    if (nt) nt.textContent = '/ ' + Number(summary.totalCounties || 2875).toLocaleString('en-US');
    if (pt) pt.textContent = '/' + Number(summary.totalProvinces || 34);
    const bar = $('stat-progress-bar');
    const wrap = $('stat-progress');
    const label = $('stat-progress-text');
    const percent = Math.max(0, Math.min(100, Number(summary.percent) || 0));
    if (bar) {
      bar.style.width = percent > 0 ? Math.max(percent, 0.8) + '%' : '0%';
    }
    if (wrap) wrap.setAttribute('aria-valuenow', percent.toFixed(1));
    if (label) label.textContent = '中国足迹 ' + pctText(percent) + '%';
  }

  /* ---------------- 精选路线 ---------------- */
  function routeCard(route, saved, active) {
    const rc = route.color || '#b75a38';
    const isActive = !!(active && active.kind === 'curated' && active.id === route.id);
    const highlights = (route.highlights || []).map(function (h) {
      return '<span>' + esc(h) + '</span>';
    }).join('');
    const meta = [];
    meta.push('<span><b>' + esc(U.kmNumber(route.distance)) + '</b> km</span>');
    if (route.days) meta.push('<span><b>' + esc(daysText(route.days)) + '</b></span>');
    if (route.season) meta.push('<span>' + esc(route.season) + '</span>');
    return (
      '<article class="route-card' + (saved ? ' has-seal' : '') + (isActive ? ' is-active' : '') + '"' +
      ' style="--rc:' + esc(rc) + '" data-route-id="' + esc(route.id) + '" tabindex="0" role="button"' +
      ' aria-pressed="' + (isActive ? 'true' : 'false') + '" aria-label="路线：' + esc(route.title) + '">' +
        (saved ? '<span class="route-seal">' + icon('check') + '已走过</span>' : '') +
        '<div class="rc-top">' +
          (route.no ? '<span class="rc-no">' + esc(route.no) + '</span>' : '') +
          '<span class="rc-eyebrow">' + esc(route.eyebrow || '') + '</span>' +
          (route.badge ? '<span class="rc-badge">' + esc(route.badge) + '</span>' : '') +
        '</div>' +
        '<h3 class="rc-title">' + esc(route.title) + '</h3>' +
        (route.desc ? '<p class="rc-desc">' + esc(route.desc) + '</p>' : '') +
        (highlights ? '<div class="rc-tags">' + highlights + '</div>' : '') +
        '<div class="rc-meta">' + meta.join('') + '</div>' +
        '<div class="rc-foot">' +
          '<div class="rc-ends">' +
            '<i class="end-dot"></i><span class="end-name">' + esc(route.start) + '</span>' +
            '<i class="end-line"></i><span class="end-name">' + esc(route.end) + '</span>' +
          '</div>' +
          '<button type="button" class="route-mark' + (saved ? ' is-walked' : '') + '"' +
            ' data-route-mark="' + esc(route.id) + '" aria-pressed="' + (saved ? 'true' : 'false') + '"' +
            ' aria-label="' + (saved ? '取消走过' : '标记走过') + '：' + esc(route.title) + '">' +
            icon(saved ? 'check' : 'flag') +
            '<span>' + (saved ? '已走过' : '走过') + '</span>' +
          '</button>' +
        '</div>' +
      '</article>'
    );
  }

  function renderRoutes(geo, store, opts) {
    const box = $('route-list');
    if (!box) return;
    const o = opts || {};
    const filter = o.filter === 'walked' ? 'walked' : 'all';
    const routes = geo.routes || [];
    let list = routes;
    if (filter === 'walked') list = routes.filter(function (r) { return !!store.getCuratedEntry(r.id); });
    if (!list.length) {
      if (filter === 'walked') {
        box.innerHTML =
          '<div class="empty">' +
            '<div class="empty-ico">' + icon('flag') + '</div>' +
            '<h3>还没有走过的路线</h3>' +
            '<p>在路线卡片上点「走过」，或在「路线规划」里规划一段旅程，保存后就会出现在这里。</p>' +
            '<div class="empty-actions"><button type="button" class="btn-ghost" data-route-filter="all">看看全部路线</button></div>' +
          '</div>';
      } else {
        box.innerHTML =
          '<div class="empty"><div class="empty-ico">' + icon('flag') + '</div>' +
          '<h3>路线还没有准备好</h3><p>刷新页面后再试试。</p></div>';
      }
      return;
    }
    box.innerHTML = list.map(function (r) {
      return routeCard(r, !!store.getCuratedEntry(r.id), o.active);
    }).join('');
  }

  /* ---------------- 我的足迹 ---------------- */
  function footprintsHtml(geo, store, active) {
    const entries = (store.state.routes || []).slice().sort(function (a, b) {
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    const visited = store.getVisited();
    const cities = store.getCities ? store.getCities() : (store.state.cities || {});
    const curatedById = {};
    (geo.routes || []).forEach(function (r) { curatedById[r.id] = r; });

    const groups = {};
    function pushItem(prov, item) {
      if (!groups[prov]) groups[prov] = [];
      groups[prov].push(item);
    }
    Object.keys(visited).forEach(function (ad) {
      const f = geo.countyByAdcode[ad];
      if (!f) return;
      const prov = f.prov || f.meta && f.meta.prov || '';
      pushItem(prov, { kind: 'county', ref: f });
    });
    const cityKeys = Object.keys(cities).filter(function (p) { return !!geo.prefByAdcode[p]; });
    cityKeys.forEach(function (p) {
      const pf = geo.prefByAdcode[p];
      if (!pf) return;
      pushItem(pf.prov || '', {
        kind: 'city', ref: pf,
        counties: ((geo.prefCounties || {})[p] || []).length,
        ts: cities[p] || 0
      });
    });
    const provKeys = Object.keys(groups);
    const visitedCount = Object.keys(visited).length;
    const cityCount = cityKeys.length;

    if (!entries.length && !visitedCount && !cityCount) {
      return (
        '<div class="empty">' +
          '<div class="empty-ico">' + icon('pin') + '</div>' +
          '<h3>还是一片空白</h3>' +
          '<p>在地图上点击你到过的城市或区县，点亮第一颗坐标；也可以先选一条精选路线，让地图替你记住。</p>' +
          '<div class="empty-actions">' +
            '<button type="button" class="btn-ghost" data-tab-link="routes">' + icon('compass') + '看看精选路线</button>' +
            '<button type="button" class="btn-ghost" data-tab-link="planner">' + icon('flag') + '规划一段旅程</button>' +
          '</div>' +
        '</div>'
      );
    }

    let html = '';

    if (entries.length) {
      html +=
        '<section class="fp-section">' +
          '<div class="fp-head"><h3>走过的路线</h3><span>' + entries.length + ' 条</span></div>' +
          entries.map(function (entry) {
            const isCurated = entry.kind === 'curated';
            const route = isCurated ? curatedById[entry.refId] : null;
            const rc = (route && route.color) || entry.color || '#b75a38';
            const isActive = !!(active && (
              (active.kind === 'saved' && active.id === entry.id) ||
              (isCurated && active.kind === 'curated' && active.id === entry.refId)
            ));
            let mode = entry.mode;
            if (isCurated) mode = 'driving';
            const modeIcon = icon(MODE_ICON[mode] || 'flag');
            const sub = [];
            if (isCurated) {
              sub.push('精选路线');
              if (entry.distanceKm) sub.push(U.fmtKm(entry.distanceKm));
              if (route && route.days) sub.push(daysText(route.days));
            } else {
              sub.push(MODE_LABEL[mode] || '行程');
              sub.push(U.fmtKm(entry.distanceKm));
              if (entry.durationSec) sub.push(U.fmtDuration(entry.durationSec));
            }
            return (
              '<div class="fp-route' + (isActive ? ' is-active' : '') + '" style="--rc:' + esc(rc) + '"' +
                ' data-fp-route="' + esc(entry.id) + '" data-kind="' + esc(entry.kind) + '" tabindex="0" role="button"' +
                ' aria-label="查看路线：' + esc(entry.title) + '">' +
                '<span class="fp-route-mark">' + modeIcon + '</span>' +
                '<div class="fp-route-main">' +
                  '<div class="fp-route-title">' + esc(entry.title) + '</div>' +
                  '<div class="fp-route-sub">' + esc(sub.join(' · ')) + '</div>' +
                '</div>' +
                '<div class="fp-route-acts">' +
                  '<button type="button" class="fp-icon fp-del" data-fp-delete="' + esc(entry.id) + '"' +
                    ' aria-label="删除路线：' + esc(entry.title) + '" title="删除路线">' + icon('trash') + '</button>' +
                '</div>' +
              '</div>'
            );
          }).join('') +
        '</section>';
    }

    if (visitedCount || cityCount) {
      provKeys.sort(function (a, b) { return String(a).localeCompare(String(b)); });
      const summaryBits = [];
      if (cityCount) summaryBits.push(cityCount + ' 个城市');
      if (visitedCount) summaryBits.push(visitedCount + ' 个区县');
      summaryBits.push(provKeys.length + ' 个省级行政区');
      html +=
        '<section class="fp-section">' +
          '<div class="fp-head"><h3>点亮的地方</h3><span>' + summaryBits.join(' · ') + '</span></div>' +
          provKeys.map(function (prov) {
            const meta = geo.data && geo.data.provinces ? geo.data.provinces[prov] : null;
            const provName = (meta && meta.name) || prov || '其他';
            const list = groups[prov].slice().sort(function (a, b) {
              if (a.kind !== b.kind) return a.kind === 'city' ? -1 : 1;
              const aa = a.ref.adcode;
              const bb = b.ref.adcode;
              return String(aa).localeCompare(String(bb));
            });
            return (
              '<div class="fp-province">' +
                '<div class="fp-province-head"><b>' + esc(provName) + '</b><span>' + list.length + ' 个</span></div>' +
                '<div class="fp-chips">' +
                  list.map(function (item) {
                    const f = item.ref;
                    const title = f.name;
                    if (item.kind === 'city') {
                      return (
                        '<span class="fp-chip is-city">' +
                          '<button type="button" class="fp-chip-main" data-fp-city="' + esc(f.adcode) + '"' +
                            ' title="在地图上查看 ' + esc(title) + '（按市整体打卡）">' +
                            '<i class="chip-dot"></i>' + esc(f.name) +
                            '<em class="fp-chip-tag">全域</em>' +
                          '</button>' +
                          '<button type="button" class="fp-chip-x" data-fp-remove-city="' + esc(f.adcode) + '"' +
                            ' aria-label="取消打卡 ' + esc(title) + '" title="取消打卡（整个城市）">' + icon('close') + '</button>' +
                        '</span>'
                      );
                    }
                    return (
                      '<span class="fp-chip">' +
                        '<button type="button" class="fp-chip-main" data-fp-county="' + esc(f.adcode) + '"' +
                          ' title="在地图上查看 ' + esc(title) + '">' +
                          '<i class="chip-dot"></i>' + esc(f.name) +
                        '</button>' +
                        '<button type="button" class="fp-chip-x" data-fp-remove="' + esc(f.adcode) + '"' +
                          ' aria-label="取消打卡 ' + esc(title) + '" title="取消打卡">' + icon('close') + '</button>' +
                      '</span>'
                    );
                  }).join('') +
                '</div>' +
              '</div>'
            );
          }).join('') +
        '</section>';
    }

    html +=
      '<div class="fp-foot">' +
        '<span class="fp-foot-note">所有足迹只保存在这台设备的浏览器里。</span>' +
        '<button type="button" class="fp-danger-link" data-clear-all>清空全部记录</button>' +
      '</div>';

    return html;
  }

  function renderFootprints(geo, store, active) {
    const box = $('footprints');
    if (box) box.innerHTML = footprintsHtml(geo, store, active);
  }

  /* ---------------- 搜索 ---------------- */
  function flattenSearch(res) {
    const items = [];
    const groups = [];
    (res.counties || []).forEach(function (it) { items.push({ kind: 'county', item: it }); });
    if (items.length) groups.push({ label: '区县', kind: 'county', count: items.length });
    const startPref = items.length;
    (res.prefectures || []).forEach(function (it) { items.push({ kind: 'prefecture', item: it }); });
    if (items.length > startPref) groups.push({ label: '城市', kind: 'prefecture', count: items.length - startPref });
    const startRoute = items.length;
    (res.routes || []).forEach(function (it) { items.push({ kind: 'route', item: it }); });
    if (items.length > startRoute) groups.push({ label: '路线', kind: 'route', count: items.length - startRoute });
    return { items: items, groups: groups };
  }

  function searchHtmlFrom(res) {
    const flat = flattenSearch(res);
    if (!flat.items.length) {
      return {
        items: flat.items,
        html: '<p class="sr-empty">没有找到匹配的区县、城市或路线。<br>试试更短的关键词，比如「婺源」「大理」。</p>'
      };
    }
    let idx = 0;
    const html = flat.groups.map(function (g) {
      const rows = [];
      for (let k = 0; k < g.count; k++) {
        const entry = flat.items[idx];
        const it = entry.item;
        const i = idx;
        idx++;
        let badge = '区县';
        let badgeClass = '';
        let secondary = it.secondary || '';
        let data = '';
        if (entry.kind === 'prefecture') {
          badge = '城市';
          badgeClass = ' sr-city';
          data = ' data-sr-kind="prefecture" data-sr-adcode="' + esc(it.adcode) + '"';
        } else if (entry.kind === 'route') {
          badge = '路线';
          badgeClass = ' sr-route';
          secondary = it.secondary || '';
          data = ' data-sr-kind="route" data-sr-route-id="' + esc(it.ref.id) + '"';
        } else {
          data = ' data-sr-kind="county" data-sr-adcode="' + esc(it.adcode) + '"';
        }
        rows.push(
          '<button type="button" class="sr-item" id="sr-opt-' + i + '" role="option" aria-selected="false"' +
            ' data-sr-index="' + i + '"' + data + '>' +
            '<span class="sr-badge' + badgeClass + '"' +
              (entry.kind === 'route' ? ' style="--rc:' + esc(it.color || '#2f6e67') + '"' : '') + '>' + badge + '</span>' +
            '<span class="sr-text"><b>' + esc(it.name) + '</b>' +
              (secondary ? '<small>' + esc(secondary) + '</small>' : '') +
            '</span>' +
            '<span class="sr-go">查看' + icon('arrow-right') + '</span>' +
          '</button>'
        );
      }
      return '<div class="sr-group">' +
        '<div class="sr-group-label">' + esc(g.label) + ' · ' + g.count + '</div>' + rows.join('') +
      '</div>';
    }).join('');
    return { items: flat.items, html: html };
  }

  function setSearchActive(container, index) {
    if (!container) return;
    const nodes = container.querySelectorAll('.sr-item');
    let activeId = '';
    nodes.forEach(function (el) {
      const i = Number(el.getAttribute('data-sr-index'));
      const on = i === index;
      el.classList.toggle('is-active', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) activeId = el.id;
    });
    const input = $('search-input');
    if (input) {
      if (activeId) input.setAttribute('aria-activedescendant', activeId);
      else input.removeAttribute('aria-activedescendant');
    }
  }

  /* ---------------- 自动补全菜单 ---------------- */
  function acHtml(tips) {
    if (!tips || !tips.length) {
      return '<p class="ac-empty">没有找到地点。试试输入城市或景区名称，例如「西安」「九寨沟」。</p>';
    }
    const source = tips[0] && tips[0].source === 'local' ? '本地地点建议' : '高德地点建议';
    return '<div class="ac-head">' + source + ' · ↑↓ 选择，回车确认</div>' +
      tips.map(function (t, i) {
        return (
          '<button type="button" class="ac-item" id="ac-opt-' + i + '" data-ac-index="' + i + '" role="option">' +
            '<span class="ac-ico">' + icon('pin') + '</span>' +
            '<span class="ac-text"><b>' + esc(t.name) + '</b>' +
              (t.district ? '<small>' + esc(t.district) + '</small>' : '') +
            '</span>' +
          '</button>'
        );
      }).join('');
  }

  function positionAcMenu(menu, input) {
    if (!menu || !input) return;
    const r = input.getBoundingClientRect();
    const pad = 14;
    const width = Math.min(340, Math.max(210, r.width));
    let left = r.left;
    if (left + width > window.innerWidth - pad) left = window.innerWidth - pad - width;
    if (left < pad) left = pad;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    let top = r.bottom + 6;
    let maxH = 248;
    if (below < 140 && above > below) {
      maxH = Math.min(248, above);
      /* 先显示再量高度 */
      menu.style.maxHeight = maxH + 'px';
      top = r.top - 6 - menu.offsetHeight;
    } else {
      menu.style.maxHeight = Math.min(248, Math.max(80, below)) + 'px';
    }
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(Math.max(8, top)) + 'px';
    menu.style.width = Math.round(width) + 'px';
  }

  function setAcActive(menu, index) {
    if (!menu) return;
    const nodes = menu.querySelectorAll('.ac-item');
    nodes.forEach(function (el) {
      el.classList.toggle('is-active', Number(el.getAttribute('data-ac-index')) === index);
    });
  }

  /* ---------------- 地图悬停提示 ---------------- */
  function tipHtml(info, geo, store) {
    if (!info) return '';
    if (info.type === 'county') {
      const f = info.feature;
      if (info.scope === 'city' && info.prefFeature) {
        const pf = info.prefFeature;
        const pv = geo.data && geo.data.provinces ? geo.data.provinces[pf.prov] : null;
        const provName = (pv && pv.name) || '';
        const count = ((geo.prefCounties || {})[pf.adcode] || []).length;
        const visitedAt = info.visitedAt || (store.state.cities && store.state.cities[pf.adcode]);
        const sub = [provName, '全域 ' + count + ' 个区县'].filter(Boolean).join(' · ');
        const state = visitedAt
          ? '<div class="tip-state is-walked">' + icon('check') + '已点亮（按市整体）· ' + esc(U.fmtDate(visitedAt)) + '</div>'
          : '<div class="tip-state"><i class="tip-dot"></i>点击点亮整座城市</div>';
        return (
          '<div class="tip-kicker">市级打卡</div>' +
          '<div class="tip-title">' + esc(pf.name) + '</div>' +
          (sub ? '<div class="tip-sub">' + esc(sub) + '</div>' : '') +
          state
        );
      }
      const provMeta = geo.data && geo.data.provinces ? geo.data.provinces[f.prov] : null;
      const prefMeta = geo.data && geo.data.prefectures ? geo.data.prefectures[f.pref] : null;
      const provName = (provMeta && provMeta.name) || '';
      let prefName = (prefMeta && prefMeta.name) || '';
      if (prefName && /^(省|自治区)直辖县级行政区划$/.test(prefName)) prefName = '';
      if (prefName === provName) prefName = '';
      const sub = [provName, prefName].filter(Boolean).join(' · ');
      const visitedAt = store.state.visited[f.adcode];
      const state = visitedAt
        ? '<div class="tip-state is-walked">' + icon('check') + '已点亮 · ' + esc(U.fmtDate(visitedAt)) + '</div>'
        : '<div class="tip-state"><i class="tip-dot"></i>点击点亮这个区县</div>';
      return (
        '<div class="tip-kicker">区县级打卡</div>' +
        '<div class="tip-title">' + esc(f.name) + '</div>' +
        (sub ? '<div class="tip-sub">' + esc(sub) + '</div>' : '') +
        state
      );
    }
    if (info.type === 'curated') {
      const r = info.route;
      return (
        '<div class="tip-kicker">精选路线</div>' +
        '<div class="tip-title">' + esc(r.title) + '</div>' +
        '<div class="tip-sub">' + esc(U.fmtKm(r.distance) + (r.days ? ' · ' + daysText(r.days) : '') + (r.season ? ' · ' + r.season : '')) + '</div>' +
        (info.saved
          ? '<div class="tip-state is-walked">' + icon('check') + '已走过这条路线</div>'
          : '<div class="tip-state"><i class="tip-dot"></i>点击选中这条路线</div>')
      );
    }
    if (info.type === 'saved') {
      const e = info.entry;
      return (
        '<div class="tip-kicker">我的行程</div>' +
        '<div class="tip-title">' + esc(e.title) + '</div>' +
        '<div class="tip-sub">' + esc((MODE_LABEL[e.mode] || '行程') + ' · ' + U.fmtKm(e.distanceKm) + ' · ' + U.fmtDuration(e.durationSec)) + '</div>' +
        '<div class="tip-state"><i class="tip-dot"></i>点击选中这条行程</div>'
      );
    }
    if (info.type === 'plan') {
      const p = info.plan;
      return (
        '<div class="tip-kicker">路线预览</div>' +
        '<div class="tip-title">' + esc((p.originName || '') + ' → ' + (p.destName || '')) + '</div>' +
        '<div class="tip-sub">' + esc((p.modeLabel || '') + ' · ' + U.fmtKm(p.distanceKm) + ' · ' + U.fmtDuration(p.durationSec)) + '</div>' +
        '<div class="tip-state"><i class="tip-dot"></i>点击查看规划结果</div>'
      );
    }
    return '';
  }

  function showTip(tipEl, stage, info, geo, store) {
    if (!tipEl) return;
    if (!info) { tipEl.hidden = true; return; }
    const html = tipHtml(info, geo, store);
    if (!html) { tipEl.hidden = true; return; }
    tipEl.innerHTML = html;
    tipEl.hidden = false;
    const sw = stage ? stage.clientWidth : window.innerWidth;
    const sh = stage ? stage.clientHeight : window.innerHeight;
    const tw = tipEl.offsetWidth || 220;
    const th = tipEl.offsetHeight || 90;
    const pad = 8;
    let left = info.x + 18;
    let top = info.y - th - 14;
    if (left + tw > sw - pad) left = info.x - tw - 18;
    if (left < pad) left = pad;
    if (left + tw > sw - pad) left = Math.max(pad, sw - tw - pad);
    if (top < pad) top = Math.min(sh - th - pad, info.y + 20);
    if (top + th > sh - pad) top = Math.max(pad, sh - th - pad);
    tipEl.style.left = Math.round(left) + 'px';
    tipEl.style.top = Math.round(top) + 'px';
  }

  function hideTip(tipEl) {
    if (tipEl) tipEl.hidden = true;
  }

  /* ---------------- 规划结果票券 ---------------- */
  function navUrl(plan) {
    if (!plan || !plan.origin || !plan.dest) return '';
    const mode = plan.mode === 'walking' ? 'walk' : plan.mode === 'riding' ? 'ride' : 'car';
    const from = plan.origin.lng + ',' + plan.origin.lat + ',' + encodeURIComponent(plan.origin.name);
    const to = plan.dest.lng + ',' + plan.dest.lat + ',' + encodeURIComponent(plan.dest.name);
    return 'https://uri.amap.com/navigation?from=' + encodeURIComponent(from) +
      '&to=' + encodeURIComponent(to) + '&mode=' + mode +
      '&policy=' + (mode === 'car' ? '0' : '') +
      '&src=xingji&coordinate=gaode&callnative=0';
  }

  function planResultHtml(plan, opts) {
    const o = opts || {};
    const dur = U.durationParts(plan.durationSec);
    const names = [plan.originName].concat(plan.vias || []).concat([plan.destName]);
    const routeText = names.map(function (n) { return '<span>' + esc(n) + '</span>'; }).join('<span class="pr-arrow">→</span>');
    const url = navUrl(plan);
    const modeIcon = icon(MODE_ICON[plan.mode] || 'car');
    return (
      '<div class="pr-head">' +
        '<span class="pr-kicker">' + modeIcon + '高德' + esc(plan.modeLabel || MODE_LABEL[plan.mode] || '路线') +
          (plan.mode === 'driving' && plan.policyLabel ? ' · ' + esc(plan.policyLabel) : '') + '</span>' +
        (o.saved ? '<span class="pr-saved">' + icon('check') + '已存入我的足迹</span>' : '') +
      '</div>' +
      '<div class="pr-main">' +
        '<div class="pr-stat"><b>' + esc(U.kmNumber(plan.distanceKm)) + '</b><span>公里</span></div>' +
        '<div class="pr-stat"><b>' + esc(dur.value) + '</b><span>' + esc(dur.unit) + '</span></div>' +
      '</div>' +
      '<p class="pr-route">' + routeText + '</p>' +
      '<div class="pr-actions">' +
        (o.saved
          ? '<button type="button" class="pr-btn" data-plan-act="clear">' + icon('close') + '清除预览</button>'
          : '<button type="button" class="pr-btn pr-primary" data-plan-act="save">' + icon('check') + '保存到我的足迹</button>' +
            '<button type="button" class="pr-btn" data-plan-act="clear">' + icon('close') + '清除预览</button>') +
      '</div>' +
      '<div class="pr-extra">' +
        (url ? '<a class="pr-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' +
          icon('external') + '在高德地图中导航</a>' : '<span></span>') +
        '<span class="pr-clear">数据来自高德地图，仅供行程参考</span>' +
      '</div>'
    );
  }

  /* ---------------- Toast ---------------- */
  function toast(message, opts) {
    const o = opts || {};
    const box = $('toasts');
    if (!box) return function () {};
    const nodes = box.querySelectorAll('.toast:not(.is-leaving)');
    if (nodes.length >= 3) dismissToast(nodes[0]);
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    const msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = String(message == null ? '' : message);
    el.appendChild(msg);
    let timer = 0;
    function dismiss() {
      if (!el.parentNode) return;
      if (timer) { clearTimeout(timer); timer = 0; }
      el.classList.add('is-leaving');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }
    if (o.actionLabel && typeof o.onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = o.actionLabel;
      btn.addEventListener('click', function () {
        dismiss();
        o.onAction();
      });
      el.appendChild(btn);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', '关闭提示');
    close.innerHTML = icon('close');
    close.addEventListener('click', dismiss);
    el.appendChild(close);
    box.appendChild(el);
    const ms = o.duration != null ? o.duration : (o.actionLabel ? 4200 : 2800);
    timer = setTimeout(dismiss, ms);
    return dismiss;
  }

  function dismissToast(el) {
    if (!el || !el.parentNode) return;
    el.classList.add('is-leaving');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
  }

  /* ---------------- 确认弹窗 ---------------- */
  let activeModal = null;

  function confirm(opts) {
    const o = opts || {};
    return new Promise(function (resolve) {
      const root = $('modal-root');
      if (!root) { resolve(false); return; }
      if (activeModal) activeModal.close(false);
      const prevFocus = document.activeElement;
      const veil = document.createElement('div');
      veil.className = 'modal-veil';
      const card = document.createElement('div');
      card.className = 'modal-card';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      const h = document.createElement('h3');
      h.textContent = o.title || '确认操作';
      const p = document.createElement('p');
      p.textContent = o.message || '';
      const actions = document.createElement('div');
      actions.className = 'modal-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn-ghost';
      cancel.textContent = o.cancelText || '再想想';
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = o.danger ? 'btn-danger' : 'btn-primary';
      ok.textContent = o.confirmText || '确定';
      actions.appendChild(cancel);
      actions.appendChild(ok);
      card.appendChild(h);
      if (p.textContent) card.appendChild(p);
      card.appendChild(actions);
      veil.appendChild(card);
      root.innerHTML = '';
      root.appendChild(veil);

      let done = false;
      function close(result) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        if (veil.parentNode) veil.parentNode.removeChild(veil);
        if (activeModal && activeModal.close === close) activeModal = null;
        if (prevFocus && typeof prevFocus.focus === 'function') {
          try { prevFocus.focus(); } catch (e) { /* ignore */ }
        }
        resolve(!!result);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); close(false); }
        else if (e.key === 'Enter') {
          const t = e.target;
          if (t && (t.tagName === 'BUTTON' || t.tagName === 'A' || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
          e.preventDefault(); close(true);
        } else if (e.key === 'Tab') {
          const focusable = [cancel, ok];
          const i = focusable.indexOf(document.activeElement);
          e.preventDefault();
          const next = e.shiftKey ? (i <= 0 ? focusable.length - 1 : i - 1) : (i === -1 || i === focusable.length - 1 ? 0 : i + 1);
          focusable[next].focus();
        }
      }
      cancel.addEventListener('click', function () { close(false); });
      ok.addEventListener('click', function () { close(true); });
      veil.addEventListener('click', function (e) { if (e.target === veil) close(false); });
      document.addEventListener('keydown', onKey, true);
      activeModal = { close: close };
      setTimeout(function () { ok.focus(); }, 0);
    });
  }

  /* ---------------- 各市打卡粒度设置 ---------------- */
  function cityGrainRowsHtml(geo, store, query) {
    const q = U.normalizeText(String(query || ''));
    const tokens = q.split(' ').filter(Boolean);
    const list = (geo.prefList || []).filter(function (p) {
      for (let i = 0; i < tokens.length; i++) {
        if (p.hay.indexOf(tokens[i]) === -1) return false;
      }
      return true;
    });
    if (!list.length) return '<div class="cg-empty">没有找到匹配的城市</div>';
    return list.map(function (p) {
      const mode = store.effectiveMode(p.adcode);
      const override = store.state.cityModes && store.state.cityModes[p.adcode];
      return (
        '<div class="cg-row" data-cg-row="' + esc(p.adcode) + '">' +
          '<div class="cg-info">' +
            '<b>' + esc(p.name) + '</b>' +
            '<small>' + esc(p.provShort || p.provName) + ' · ' + p.counties + ' 个区县' +
              (override ? ' · 已单独设置' : ' · 跟随默认') + '</small>' +
          '</div>' +
          '<div class="cg-opts" role="group" aria-label="' + esc(p.name) + '打卡粒度">' +
            '<button type="button" class="cg-btn' + (mode === 'city' ? ' is-active' : '') + '"' +
              ' data-cg-mode="city" data-cg-pref="' + esc(p.adcode) + '" aria-pressed="' + (mode === 'city') + '">整体</button>' +
            '<button type="button" class="cg-btn' + (mode === 'county' ? ' is-active' : '') + '"' +
              ' data-cg-mode="county" data-cg-pref="' + esc(p.adcode) + '" aria-pressed="' + (mode === 'county') + '">区县</button>' +
          '</div>' +
          (override
            ? '<button type="button" class="cg-follow" data-cg-follow="' + esc(p.adcode) + '" title="恢复为跟随全局默认">跟随默认</button>'
            : '<span class="cg-follow is-placeholder">默认</span>') +
        '</div>'
      );
    }).join('');
  }

  function cityGrainModalHtml(geo, store) {
    const prefList = geo.prefList || [];
    const overrideCount = prefList.filter(function (p) { return !!store.state.cityModes[p.adcode]; }).length;
    const globalCity = store.state.prefs.checkinMode !== 'county';
    return (
      '<div class="modal-veil cg-veil" data-cg-modal>' +
        '<div class="modal-card cg-card" role="dialog" aria-modal="true" aria-labelledby="cg-title">' +
          '<div class="cg-head">' +
            '<div>' +
              '<h3 id="cg-title">各市打卡粒度</h3>' +
              '<p class="cg-desc">默认全部跟随「' + (globalCity ? '按市整体' : '细化到区县') + '」。单独改过的城市会一直保持，直到点「跟随默认」。</p>' +
            '</div>' +
            '<button type="button" class="cg-x" data-cg-close aria-label="关闭">' + icon('close') + '</button>' +
          '</div>' +
          '<div class="cg-search"><input type="search" id="cg-search" placeholder="搜索城市，例如 杭州、阿坝、克拉玛依" autocomplete="off" aria-label="搜索城市"></div>' +
          '<div class="cg-meta"><span id="cg-count">共 ' + prefList.length + ' 个城市 / 地区</span>' +
            '<span id="cg-overrides">' + (overrideCount ? overrideCount + ' 个已单独设置' : '全部跟随默认') + '</span></div>' +
          '<div class="cg-list" id="cg-list">' + cityGrainRowsHtml(geo, store, '') + '</div>' +
          '<div class="cg-foot">' +
            '<button type="button" class="btn-ghost" data-cg-reset-all' + (overrideCount ? '' : ' disabled') + '>全部跟随默认</button>' +
            '<button type="button" class="btn-primary" data-cg-close>完成</button>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  XJ.UI = {
    renderStats, renderRoutes, footprintsHtml, renderFootprints,
    searchHtmlFrom, setSearchActive, acHtml, positionAcMenu, setAcActive,
    tipHtml, showTip, hideTip, planResultHtml, navUrl,
    toast, confirm, cityGrainRowsHtml, cityGrainModalHtml
  };
})();
