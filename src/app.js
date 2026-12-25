import {
  wgs84ToGcj02,
  formatLegMeta,
  buildAmapNavUrl,
  buildAmapSearchUrl,
  computeChecklistStats,
  filterDaysByPhase,
} from './core/geo-engine.js';
import {
  HAINAN_COASTLINE,
  WC_STEPS,
  WC_EXTRA_POIS,
  ES_STEPS,
  ES_EXTRA_POIS,
  OV_HUBS,
  OV_EXTRA_POIS,
  DAYS_DATA,
  FOOD_LIST,
  TRAIN_TABLE,
  CHECKLIST_DATA,
} from './data/trip-data.js';
import { TripMapController, BASE_MODE_META } from './map-renderer.js';

const LS_KEY = 'hainan_trip_checklist_2026_v1';

const state = {
  tab: 'timeline',
  phase: 'all',
  dayOptions: {
    day6: 'a',
    day13: 'a',
  },
  wc: { idx: 0, filter: 'all', timer: null },
  es: { idx: 0, filter: 'all', timer: null },
  ov: { idx: 0 },
};

// ============================================================
// TOAST & CLIPBOARD
// ============================================================
let toastTimer = null;
function showToast(msg, durationMs = 2600) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.hidden = true;
  }, durationMs);
}

async function copyText(text, label) {
  const value = String(text || '');
  if (!value) return;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      showToast(`✅ 已复制「${label || value}」，去高德/微信粘贴即可`);
      return;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(`✅ 已复制「${label || value}」`);
  } catch {
    showToast(`搜店词：${value}`);
  }
}

function formatCoordReadout(item, mode) {
  if (item.coordNote) {
    return item.coordNote;
  }
  if (mode === 'osm' || mode === 'svg') {
    return `WGS-84 实测：${item.lat.toFixed(6)}, ${item.lng.toFixed(6)}`;
  }
  const [gLat, gLng] = wgs84ToGcj02(item.lat, item.lng);
  return `GCJ-02 高德坐标：${gLat.toFixed(6)}, ${gLng.toFixed(6)}`;
}

function resolveNavHref(item) {
  if (item.useSearchNav) {
    return buildAmapSearchUrl(item.searchKey || item.shortName || item.name, item.city || '海南');
  }
  return buildAmapNavUrl(item.lat, item.lng, item.searchKey || item.shortName || item.name);
}

// ============================================================
// MAP CONTROLLERS
// ============================================================
const controllers = {};

function syncModeButtons(mapKey, mode) {
  document.querySelectorAll(`.seg-btn[data-map="${mapKey}"]`).forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  const badge = document.getElementById(`${mapKey}-coord-mode`);
  if (badge && BASE_MODE_META[mode]) {
    badge.textContent = BASE_MODE_META[mode].coordTag;
  }
  if (mapKey === 'wc') renderGuideCard('wc');
  if (mapKey === 'es') renderGuideCard('es');
  if (mapKey === 'ov') renderOvDetail();
}

controllers.wc = new TripMapController({
  kind: 'wc',
  stageWrapEl: document.getElementById('wrap-wc'),
  leafletEl: document.getElementById('leaflet-wc'),
  svgStageEl: document.getElementById('svg-stage-wc'),
  statusEl: document.getElementById('status-wc'),
  items: WC_STEPS,
  extraPois: WC_EXTRA_POIS,
  polygon: null,
  initialMode: 'amap_road',
  onSelect: (idx) => {
    stopPlay('wc');
    selectStep('wc', idx, true);
  },
  onToast: showToast,
});
controllers.wc.onModeChange = (mode) => syncModeButtons('wc', mode);

controllers.es = new TripMapController({
  kind: 'es',
  stageWrapEl: document.getElementById('wrap-es'),
  leafletEl: document.getElementById('leaflet-es'),
  svgStageEl: document.getElementById('svg-stage-es'),
  statusEl: document.getElementById('status-es'),
  items: ES_STEPS,
  extraPois: ES_EXTRA_POIS,
  polygon: null,
  initialMode: 'amap_road',
  onSelect: (idx) => {
    stopPlay('es');
    selectStep('es', idx, true);
  },
  onToast: showToast,
});
controllers.es.onModeChange = (mode) => syncModeButtons('es', mode);

controllers.ov = new TripMapController({
  kind: 'ov',
  stageWrapEl: document.getElementById('wrap-ov'),
  leafletEl: document.getElementById('leaflet-ov'),
  svgStageEl: document.getElementById('svg-stage-ov'),
  statusEl: document.getElementById('status-ov'),
  items: OV_HUBS,
  extraPois: OV_EXTRA_POIS,
  polygon: HAINAN_COASTLINE,
  initialMode: 'amap_road',
  onSelect: (idx) => {
    selectOvHub(idx, true);
  },
  onToast: showToast,
});
controllers.ov.onModeChange = (mode) => syncModeButtons('ov', mode);

// ============================================================
// 21-DAY TIMELINE RENDERING
// ============================================================
function renderTimeline() {
  const container = document.getElementById('timelineList');
  if (!container) return;
  container.innerHTML = '';

  const filtered = filterDaysByPhase(DAYS_DATA, state.phase);

  filtered.forEach((day) => {
    const article = document.createElement('article');
    article.className = `day-block${day.cardClass ? ` ${day.cardClass}` : ''}`;
    article.id = `tl-${day.id}`;

    // Header
    const head = document.createElement('div');
    head.className = 'day-block-head';

    const left = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = day.title;
    const sub = document.createElement('p');
    sub.className = 'day-sub';
    sub.textContent = day.subtitle;
    left.append(h3, sub);

    const badges = document.createElement('div');
    badges.className = 'day-badges';
    (day.badges || []).forEach((b) => {
      const span = document.createElement('span');
      span.className = `pill ${b.cls || 'pill-sky'}`;
      span.textContent = b.text;
      badges.appendChild(span);
    });

    head.append(left, badges);
    article.appendChild(head);

    // Transport dual-mode strip
    if (day.transport) {
      const strip = document.createElement('div');
      strip.className = 'transport-strip';
      day.transport.forEach((t) => {
        const span = document.createElement('span');
        span.innerHTML = t;
        strip.appendChild(span);
      });
      article.appendChild(strip);
    }

    // Time items
    (day.items || []).forEach((it) => {
      const row = document.createElement('div');
      row.className = 'tl-item';

      const timeDiv = document.createElement('div');
      timeDiv.className = 'tl-time';
      timeDiv.textContent = it.time;

      const bodyDiv = document.createElement('div');
      bodyDiv.className = 'tl-body';

      const titleRow = document.createElement('div');
      titleRow.className = 'tl-title-row';

      const h4 = document.createElement('h4');
      h4.textContent = it.title;
      titleRow.appendChild(h4);

      if (it.jumps && it.jumps.length > 0) {
        const jg = document.createElement('div');
        jg.className = 'jump-group';
        it.jumps.forEach((j) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'jump-link';
          btn.textContent = j.label;
          btn.addEventListener('click', () => jumpToMapStep(j.tab, j.idx));
          jg.appendChild(btn);
        });
        titleRow.appendChild(jg);
      }

      const p = document.createElement('p');
      p.textContent = it.desc;
      bodyDiv.append(titleRow, p);

      if (it.note) {
        const note = document.createElement('div');
        note.className = 'tl-note';
        note.textContent = it.note;
        bodyDiv.appendChild(note);
      }

      row.append(timeDiv, bodyDiv);
      article.appendChild(row);
    });

    // Optional A/B switcher (e.g. Day 6 NYE, Day 13 Sanya)
    if (day.options && day.options.length > 0) {
      const activeKey = state.dayOptions[day.id] || day.options[0].key;
      const sw = document.createElement('div');
      sw.className = 'option-switcher';

      const box = document.createElement('div');
      box.className = 'option-box';

      const updateOptionBox = (k) => {
        state.dayOptions[day.id] = k;
        sw.querySelectorAll('.option-tab').forEach((b) => {
          b.classList.toggle('active', b.dataset.optKey === k);
        });
        const chosen = day.options.find((o) => o.key === k) || day.options[0];
        box.textContent = chosen.detail;
      };

      day.options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `option-tab${opt.key === activeKey ? ' active' : ''}`;
        btn.dataset.optKey = opt.key;
        btn.textContent = opt.label;
        btn.addEventListener('click', () => updateOptionBox(opt.key));
        sw.appendChild(btn);
      });

      const chosen = day.options.find((o) => o.key === activeKey) || day.options[0];
      box.textContent = chosen.detail;

      article.append(sw, box);
    }

    if (day.momTip) {
      const tip = document.createElement('div');
      tip.className = 'tl-note';
      tip.textContent = day.momTip;
      article.appendChild(tip);
    }

    container.appendChild(article);
  });
}

// ============================================================
// STEP MAPS (WC / ES)
// ============================================================
function getSteps(key) {
  return key === 'wc' ? WC_STEPS : ES_STEPS;
}

function renderStepStrip(key) {
  const steps = getSteps(key);
  const strip = document.getElementById(`${key}-step-strip`);
  if (!strip) return;
  strip.innerHTML = '';

  steps.forEach((step, idx) => {
    const isAct = state[key].idx === idx;
    const isDim =
      state[key].filter !== 'all' &&
      !(key === 'wc' && step.isBase) &&
      step.group !== state[key].filter;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `step-pill${isAct ? ' active' : ''}${isDim ? ' is-dimmed' : ''}${step.isBase ? ' is-base-pill' : ''}`;
    btn.dataset.stepIdx = String(idx);

    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = step.isBase ? '🏠' : String(step.id);

    const label = document.createElement('span');
    label.textContent = step.shortName;

    btn.append(num, label);
    btn.addEventListener('click', () => {
      stopPlay(key);
      selectStep(key, idx, true);
    });
    strip.appendChild(btn);
  });

  const activePill = strip.querySelector('.step-pill.active');
  if (activePill && typeof activePill.scrollIntoView === 'function') {
    activePill.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }
}

function renderGuideCard(key) {
  const steps = getSteps(key);
  const idx = state[key].idx;
  const step = steps[idx];
  if (!step) return;

  const ctrl = controllers[key];
  document.getElementById(`${key}-badge`).textContent = `${step.badge} · ${idx + 1}/${steps.length}`;
  document.getElementById(`${key}-time`).textContent = step.time;
  document.getElementById(`${key}-title`).textContent = step.title;
  document.getElementById(`${key}-gps`).textContent = formatCoordReadout(step, ctrl.mode);
  document.getElementById(`${key}-walk`).textContent = step.walk;
  document.getElementById(`${key}-play`).textContent = step.play;
  document.getElementById(`${key}-tip`).textContent = step.tip;

  const navBtn = document.getElementById(`${key}-nav-btn`);
  navBtn.href = resolveNavHref(step);

  const legBar = document.getElementById(`${key}-next-leg`);
  legBar.innerHTML = '';
  const next = steps[idx + 1];
  if (next && step.nextMode) {
    const meta = formatLegMeta(step, next, step.nextMode);
    const span = document.createElement('span');
    span.textContent = `下一站 → ${next.shortName}（${meta ? meta.text : ''}）`;
    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'next-leg-btn';
    jumpBtn.textContent = '下一站 ▶';
    jumpBtn.addEventListener('click', () => {
      stopPlay(key);
      selectStep(key, idx + 1, true);
    });
    legBar.append(span, jumpBtn);
  } else {
    const doneSpan = document.createElement('span');
    doneSpan.textContent =
      key === 'wc'
        ? '🏁 文昌12站全部解锁！可切换「东线·三亚·雨林」或「全岛闭环」继续看'
        : '🌿 东线+三亚+雨林14站全部解锁！回文昌休整后再探西线正西落日';
    legBar.appendChild(doneSpan);
  }
}

function selectStep(key, idx, fly = false) {
  const steps = getSteps(key);
  const wrapped = ((idx % steps.length) + steps.length) % steps.length;
  state[key].idx = wrapped;
  controllers[key].setActiveIndex(wrapped, { fly });
  renderStepStrip(key);
  renderGuideCard(key);
}

// ============================================================
// AUTO PLAY
// ============================================================
function stopPlay(key) {
  if (state[key].timer) {
    window.clearInterval(state[key].timer);
    state[key].timer = null;
  }
  const btn = document.getElementById(`${key}-play-btn`);
  if (btn) {
    btn.textContent = '▶ 自动演示';
    btn.classList.remove('is-playing');
  }
}

function togglePlay(key) {
  if (state[key].timer) {
    stopPlay(key);
    return;
  }
  const btn = document.getElementById(`${key}-play-btn`);
  if (btn) {
    btn.textContent = '⏸ 暂停演示';
    btn.classList.add('is-playing');
  }
  state[key].timer = window.setInterval(() => {
    selectStep(key, state[key].idx + 1, true);
  }, 3200);
}

// ============================================================
// OVERVIEW HUBS
// ============================================================
function renderOvStrip() {
  const strip = document.getElementById('ov-step-strip');
  if (!strip) return;
  strip.innerHTML = '';
  OV_HUBS.forEach((hub, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `step-pill${state.ov.idx === idx ? ' active' : ''}`;

    const badge = document.createElement('span');
    badge.className = 'num';
    badge.textContent = hub.code;

    const text = document.createElement('span');
    text.textContent = `${hub.emoji} ${hub.shortName}`;

    btn.append(badge, text);
    btn.addEventListener('click', () => selectOvHub(idx, true));
    strip.appendChild(btn);
  });
}

function renderOvDetail() {
  const hub = OV_HUBS[state.ov.idx];
  if (!hub) return;
  const next = OV_HUBS[(state.ov.idx + 1) % OV_HUBS.length];
  document.getElementById('ov-leg-chip').textContent = `下段 ${hub.code}→${next.code}：${hub.legLabel}`;
  document.getElementById('ov-gps').textContent = formatCoordReadout(hub, controllers.ov.mode);
  document.getElementById('ov-detail-text').innerHTML = hub.detail;
  document.getElementById('ov-nav-btn').href = resolveNavHref(hub);
}

function selectOvHub(idx, fly = false) {
  const safe = ((idx % OV_HUBS.length) + OV_HUBS.length) % OV_HUBS.length;
  state.ov.idx = safe;
  controllers.ov.setActiveIndex(safe, { fly });
  renderOvStrip();
  renderOvDetail();
}

// ============================================================
// FOOD, TRAIN TABLE & CHECKLIST
// ============================================================
function renderTrainTable() {
  const tbody = document.querySelector('#trainTable tbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  TRAIN_TABLE.forEach((row) => {
    const tr = document.createElement('tr');
    [row.route, row.duration, row.price, row.days, row.tip].forEach((val, idx) => {
      const td = document.createElement('td');
      td.textContent = val;
      if (idx === 0) td.style.fontWeight = '800';
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

function renderFoodGrid() {
  const grid = document.getElementById('foodGrid');
  if (!grid) return;
  grid.innerHTML = '';
  FOOD_LIST.forEach((f) => {
    const card = document.createElement('div');
    card.className = 'food-card';

    const top = document.createElement('div');
    top.className = 'food-top';
    const reg = document.createElement('span');
    reg.className = 'food-region';
    reg.textContent = f.region;
    const mom = document.createElement('span');
    mom.className = 'food-mom';
    mom.textContent = f.momTag;
    top.append(reg, mom);

    const h4 = document.createElement('h4');
    h4.textContent = f.name;
    const p = document.createElement('p');
    p.textContent = f.desc;

    const actions = document.createElement('div');
    actions.className = 'food-actions';
    const nav = document.createElement('a');
    nav.className = 'jump-link';
    nav.href = buildAmapSearchUrl(f.searchKey, f.city || '海南');
    nav.target = '_blank';
    nav.rel = 'noopener noreferrer';
    nav.textContent = '🧭 高德搜老店';

    const cp = document.createElement('button');
    cp.type = 'button';
    cp.className = 'jump-link jump-link-soft';
    cp.textContent = '📋 复制菜名/关键词';
    cp.addEventListener('click', () => copyText(f.searchKey, f.name));

    actions.append(nav, cp);
    card.append(top, h4, p, actions);
    grid.appendChild(card);
  });
}

function loadChecks() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) || {};
  } catch {
    // ignore storage errors
  }
  return {};
}

function saveChecks(obj) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(obj));
  } catch {
    // ignore storage errors
  }
}

function renderChecklist() {
  const saved = loadChecks();
  const container = document.getElementById('checklistContainer');
  if (!container) return;
  container.innerHTML = '';

  CHECKLIST_DATA.forEach((grp) => {
    const card = document.createElement('div');
    card.className = 'check-group';

    const h3 = document.createElement('h3');
    h3.textContent = grp.group;
    card.appendChild(h3);

    grp.items.forEach((item) => {
      const checked = Boolean(saved[item.id]);
      const label = document.createElement('label');
      label.className = `check-item${checked ? ' done' : ''}`;

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.dataset.checkId = item.id;
      input.addEventListener('change', () => {
        const cur = loadChecks();
        cur[item.id] = input.checked;
        saveChecks(cur);
        renderChecklist();
      });

      const textSpan = document.createElement('span');
      textSpan.className = 'check-text';
      textSpan.textContent = item.text;

      const subSpan = document.createElement('span');
      subSpan.className = 'check-sub';
      subSpan.textContent = item.sub;
      textSpan.appendChild(subSpan);

      label.append(input, textSpan);
      card.appendChild(label);
    });

    container.appendChild(card);
  });

  const stats = computeChecklistStats(CHECKLIST_DATA, saved);
  document.getElementById('checkBar').style.width = `${stats.pct}%`;
  document.getElementById('checkPct').textContent = `${stats.done}/${stats.total} (${stats.pct}%)`;
  document.getElementById('checkBadge').textContent = `${stats.done}/${stats.total}`;
}

// ============================================================
// TABS & DEEP JUMP
// ============================================================
function switchTab(tabId) {
  stopPlay('wc');
  stopPlay('es');
  state.tab = tabId;

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${tabId}`);
  });

  if (tabId === 'wenchang') controllers.wc.refreshLayout(false);
  if (tabId === 'east_south') controllers.es.refreshLayout(false);
  if (tabId === 'overview') controllers.ov.refreshLayout(false);
}

function jumpToMapStep(tabId, idx) {
  switchTab(tabId);
  if (tabId === 'wenchang') {
    const step = WC_STEPS[idx];
    if (step && state.wc.filter !== 'all' && !step.isBase && step.group !== state.wc.filter) {
      state.wc.filter = 'all';
      document.querySelectorAll('[data-wc-filter]').forEach((c) => {
        c.classList.toggle('active', c.dataset.wcFilter === 'all');
      });
      controllers.wc.setFilter('all');
    }
    selectStep('wc', idx, false);
    window.setTimeout(() => controllers.wc.flyToStep(idx), 200);
  } else if (tabId === 'east_south') {
    const step = ES_STEPS[idx];
    if (step && state.es.filter !== 'all' && step.group !== state.es.filter) {
      state.es.filter = 'all';
      document.querySelectorAll('[data-es-filter]').forEach((c) => {
        c.classList.toggle('active', c.dataset.esFilter === 'all');
      });
      controllers.es.setFilter('all');
    }
    selectStep('es', idx, false);
    window.setTimeout(() => controllers.es.flyToStep(idx), 200);
  } else if (tabId === 'overview') {
    selectOvHub(idx, false);
    window.setTimeout(() => controllers.ov.flyToStep(idx), 200);
  }

  const tabsEl = document.getElementById('mainTabs');
  if (tabsEl) {
    tabsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

// ============================================================
// EVENT WIRING
// ============================================================
document.getElementById('btnPrint')?.addEventListener('click', () => window.print());

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// 阶段筛选
document.querySelectorAll('.phase-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.phase = btn.dataset.phase || 'all';
    document.querySelectorAll('.phase-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.phase === state.phase);
    });
    renderTimeline();
  });
});

// 总览下方6张阶段卡快捷跳至时间轴对应阶段
document.querySelectorAll('[data-goto-phase]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const phase = btn.dataset.gotoPhase || 'all';
    state.phase = phase;
    document.querySelectorAll('.phase-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.phase === phase);
    });
    renderTimeline();
    switchTab('timeline');
    document.getElementById('mainTabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
});

// 底图切换
document.querySelectorAll('.seg-btn[data-map]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mapKey = btn.dataset.map;
    const mode = btn.dataset.mode;
    controllers[mapKey]?.setBaseMode(mode);
    syncModeButtons(mapKey, mode);
    showToast(`已切换为「${BASE_MODE_META[mode]?.label || mode}」`);
  });
});

// 缩放
document.querySelectorAll('[data-zoom]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const [mapKey, action] = btn.dataset.zoom.split(':');
    const ctrl = controllers[mapKey];
    if (!ctrl) return;
    if (action === 'in') ctrl.zoomIn();
    else if (action === 'out') ctrl.zoomOut();
    else if (action === 'fit') ctrl.fitAll(true);
  });
});

// GPS定位
document.querySelectorAll('[data-locate]').forEach((btn) => {
  btn.addEventListener('click', () => {
    controllers[btn.dataset.locate]?.locateUser();
  });
});

// 辅助 POI 开关
document.querySelectorAll('[data-poi-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mapKey = btn.dataset.poiToggle;
    const next = !btn.classList.contains('active');
    btn.classList.toggle('active', next);
    btn.setAttribute('aria-pressed', String(next));
    controllers[mapKey]?.setShowExtraPois(next);
  });
});

// 文昌路线筛选
document.querySelectorAll('[data-wc-filter]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const filter = chip.dataset.wcFilter;
    document.querySelectorAll('[data-wc-filter]').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    stopPlay('wc');
    state.wc.filter = filter;
    if (filter !== 'all') {
      const firstIdx = WC_STEPS.findIndex((s) => s.group === filter && !s.isBase);
      if (firstIdx >= 0) state.wc.idx = firstIdx;
    }
    controllers.wc.setActiveIndex(state.wc.idx, { fly: false });
    controllers.wc.setFilter(filter);
    renderStepStrip('wc');
    renderGuideCard('wc');
  });
});

// 东线三亚雨林区域筛选
document.querySelectorAll('[data-es-filter]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const filter = chip.dataset.esFilter;
    document.querySelectorAll('[data-es-filter]').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    stopPlay('es');
    state.es.filter = filter;
    if (filter !== 'all') {
      const firstIdx = ES_STEPS.findIndex((s) => s.group === filter);
      if (firstIdx >= 0) state.es.idx = firstIdx;
    }
    controllers.es.setActiveIndex(state.es.idx, { fly: false });
    controllers.es.setFilter(filter);
    renderStepStrip('es');
    renderGuideCard('es');
  });
});

function resetFilterIfExcluded(key, idx) {
  const steps = getSteps(key);
  const step = steps[idx];
  if (!step || state[key].filter === 'all') return;
  if (key === 'wc' && step.isBase) return;
  if (step.group !== state[key].filter) {
    state[key].filter = 'all';
    document.querySelectorAll(`[data-${key}-filter]`).forEach((c) => {
      c.classList.toggle('active', c.dataset[`${key}Filter`] === 'all');
    });
    controllers[key].setFilter('all');
  }
}

// 快捷定位按钮
document.getElementById('btnJumpBase')?.addEventListener('click', () => {
  stopPlay('wc');
  resetFilterIfExcluded('wc', 0);
  selectStep('wc', 0, true);
  showToast('🏠 已定位到文昌高铁站/大本营枢纽');
});
document.getElementById('btnJumpMulan')?.addEventListener('click', () => {
  stopPlay('wc');
  resetFilterIfExcluded('wc', 11);
  selectStep('wc', 11, true);
  showToast('🌬️ 已定位到文昌最北角·木兰湾灯塔与风车海岸');
});
document.getElementById('btnJumpSpace')?.addEventListener('click', () => {
  stopPlay('wc');
  resetFilterIfExcluded('wc', 8);
  selectStep('wc', 8, true);
  showToast('🚀 已定位到淇水湾免费观火箭黄金海滩');
});
document.getElementById('btnJumpNanshan')?.addEventListener('click', () => {
  stopPlay('es');
  resetFilterIfExcluded('es', 8);
  selectStep('es', 8, true);
  showToast('🙏 已定位到南山文化旅游区·108米海上观音');
});
document.getElementById('btnJumpSpring')?.addEventListener('click', () => {
  stopPlay('es');
  resetFilterIfExcluded('es', 12);
  selectStep('es', 12, true);
  showToast('♨️ 已定位到保亭七仙岭天然雨林温泉');
});

// 上一站 / 自动演示 / 下一站 / 复制搜店词
['wc', 'es'].forEach((key) => {
  document.getElementById(`${key}-prev`)?.addEventListener('click', () => {
    stopPlay(key);
    selectStep(key, state[key].idx - 1, true);
  });
  document.getElementById(`${key}-next`)?.addEventListener('click', () => {
    stopPlay(key);
    selectStep(key, state[key].idx + 1, true);
  });
  document.getElementById(`${key}-play-btn`)?.addEventListener('click', () => togglePlay(key));
  document.getElementById(`${key}-copy-btn`)?.addEventListener('click', () => {
    const step = getSteps(key)[state[key].idx];
    if (step) copyText(step.searchKey || step.shortName, step.searchKey || step.shortName);
  });
});

document.getElementById('ov-copy-btn')?.addEventListener('click', () => {
  const hub = OV_HUBS[state.ov.idx];
  if (hub) copyText(hub.searchKey || hub.name, hub.searchKey || hub.name);
});

document.getElementById('btnResetChecklist')?.addEventListener('click', () => {
  saveChecks({});
  renderChecklist();
  showToast('已重置全部清单勾选');
});

// ============================================================
// INIT
// ============================================================
renderTimeline();
renderStepStrip('wc');
renderGuideCard('wc');
renderStepStrip('es');
renderGuideCard('es');
renderOvStrip();
renderOvDetail();
renderTrainTable();
renderFoodGrid();
renderChecklist();

window.addEventListener('resize', () => {
  if (state.tab === 'wenchang') controllers.wc.refreshLayout(false);
  else if (state.tab === 'east_south') controllers.es.refreshLayout(false);
  else if (state.tab === 'overview') controllers.ov.refreshLayout(false);
});
