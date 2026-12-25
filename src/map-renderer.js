import {
  toLayerLatLng,
  haversineMeters,
  formatLegMeta,
  createGeoProjector,
} from './core/geo-engine.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function escapeHtml(raw) {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function niceScaleMeters(targetMeters) {
  const steps = [500, 1000, 2000, 5000, 10000, 20000, 30000, 50000, 80000, 100000];
  for (const s of steps) {
    if (s >= targetMeters) return s;
  }
  return 100000;
}

function formatScaleLabel(meters) {
  return meters >= 1000 ? `${meters / 1000} km` : `${meters} m`;
}

function sampleArcLatLngs(p1, p2, bend = 0.12, samples = 22) {
  const lat1 = p1[0];
  const lng1 = p1[1];
  const lat2 = p2[0];
  const lng2 = p2[1];
  const midLat = (lat1 + lat2) / 2;
  const midLng = (lng1 + lng2) / 2;
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  const ctrlLat = midLat - dLng * bend;
  const ctrlLng = midLng + dLat * bend;

  const out = [];
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const inv = 1 - t;
    const lat = inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2;
    const lng = inv * inv * lng1 + 2 * inv * t * ctrlLng + t * t * lng2;
    out.push([lat, lng]);
  }
  return out;
}

function getWcColor(item) {
  if (item.isBase) return '#059669';
  if (item.group === 'north') return '#f97316';
  if (item.group === 'east') return '#0284c7';
  if (item.group === 'south') return '#10b981';
  return '#0284c7';
}

function getEsColor(item) {
  if (item.group === 'boao_wn') return '#0284c7';
  if (item.group === 'ls_sanya') return '#f43f5e';
  if (item.group === 'rainforest') return '#16a34a';
  return '#0ea5e9';
}

// 离线 SVG 节点标签偏移，保证零重叠
const WC_LABEL_OFFSET = {
  1: { dx: -16, dy: -6, anchor: 'end' },
  2: { dx: -16, dy: 14, anchor: 'end' },
  3: { dx: 16, dy: -12, anchor: 'start' },
  4: { dx: 16, dy: 8, anchor: 'start' },
  5: { dx: 16, dy: 18, anchor: 'start' },
  6: { dx: 16, dy: -10, anchor: 'start' },
  7: { dx: 16, dy: 14, anchor: 'start' },
  8: { dx: -16, dy: -14, anchor: 'end' },
  9: { dx: -16, dy: 6, anchor: 'end' },
  10: { dx: 16, dy: -8, anchor: 'start' },
  11: { dx: 16, dy: 10, anchor: 'start' },
  12: { dx: -16, dy: 16, anchor: 'end' },
};

const ES_LABEL_OFFSET = {
  1: { dx: 16, dy: -8, anchor: 'start' },
  2: { dx: 16, dy: 12, anchor: 'start' },
  3: { dx: -16, dy: -6, anchor: 'end' },
  4: { dx: 16, dy: -6, anchor: 'start' },
  5: { dx: 16, dy: 14, anchor: 'start' },
  6: { dx: 16, dy: -6, anchor: 'start' },
  7: { dx: 18, dy: 4, anchor: 'start' },
  8: { dx: -16, dy: 20, anchor: 'end' },
  9: { dx: -16, dy: -14, anchor: 'end' },
  10: { dx: -16, dy: 16, anchor: 'end' },
  11: { dx: 0, dy: 26, anchor: 'middle' },
  12: { dx: 16, dy: 16, anchor: 'start' },
  13: { dx: -16, dy: -10, anchor: 'end' },
  14: { dx: -16, dy: -12, anchor: 'end' },
};

const OV_ARC_CONFIG = [
  { bend: -0.15, color: '#10b981', short: '🚄 18分到文昌' },
  { bend: 0.22, color: '#6366f1', short: '🚄 24分赴海口跨年' },
  { bend: -0.16, color: '#0284c7', short: '🚄 18分琼海博鳌' },
  { bend: -0.16, color: '#0ea5e9', short: '🚄 45分万宁海岸' },
  { bend: -0.14, color: '#f43f5e', short: '☀️ 跨牛岭→陵水' },
  { bend: -0.16, color: '#e11d48', short: '🚄 25分三亚暖冬' },
  { bend: 0.14, color: '#16a34a', short: '🌿 进保亭/五指山' },
  { bend: -0.18, color: '#f97316', short: '🌅 西线儋州盐田' },
  { bend: -0.16, color: '#ea580c', short: '🌇 棋子湾正西日落' },
  { bend: -0.16, color: '#8b5cf6', short: '☕ 福山→回美兰返程' },
];

export const BASE_MODE_META = {
  amap_road: { label: '高德街道', coordTag: 'GCJ-02 实测纠偏' },
  amap_sat: { label: '卫星实景', coordTag: 'GCJ-02 实测纠偏' },
  svg: { label: '离线详图', coordTag: 'WGS-84 等比例矢量' },
  osm: { label: 'OSM 备用', coordTag: 'WGS-84 原始坐标' },
};

export class TripMapController {
  constructor(options) {
    this.kind = options.kind; // 'wc' | 'es' | 'ov'
    this.stageWrapEl = options.stageWrapEl;
    this.leafletEl = options.leafletEl;
    this.svgStageEl = options.svgStageEl;
    this.statusEl = options.statusEl;
    this.items = options.items || [];
    this.extraPois = options.extraPois || [];
    this.polygon = options.polygon || null;
    this.onSelect = options.onSelect || (() => {});
    this.onToast = options.onToast || (() => {});

    this.mode = options.initialMode || 'amap_road';
    this.activeIdx = 0;
    this.filter = 'all';
    this.showExtraPois = true;
    this.svgZoom = 1;

    this.map = null;
    this.baseGroup = null;
    this.routeGroup = null;
    this.poiGroup = null;
    this.markerGroup = null;
    this.userGroup = null;

    this.userGeo = null;
    this.tileLoadedCount = 0;
    this.tileErrorCount = 0;
    this.hasFittedOnce = false;

    this.renderOfflineSvg();
    this.applyContainerModeClass();
  }

  getLayerCoordMode() {
    return this.mode === 'osm' ? 'osm' : 'amap_road';
  }

  applyContainerModeClass() {
    if (!this.stageWrapEl) return;
    this.stageWrapEl.classList.toggle('is-svg-mode', this.mode === 'svg');
  }

  setStatusBanner(html, showFallbackBtn = false) {
    if (!this.statusEl) return;
    if (!html) {
      this.statusEl.hidden = true;
      this.statusEl.innerHTML = '';
      return;
    }
    this.statusEl.hidden = false;
    this.statusEl.innerHTML = `
      <span>${html}</span>
      ${showFallbackBtn ? '<button type="button" class="status-switch-btn" data-switch-svg="1">切到离线详图</button>' : ''}
    `;
    const btn = this.statusEl.querySelector('[data-switch-svg]');
    if (btn) {
      btn.addEventListener('click', () => {
        this.setBaseMode('svg', { emitUiSync: true });
      });
    }
  }

  ensureInit() {
    if (this.mode === 'svg') return false;
    if (!this.leafletEl || this.leafletEl.offsetWidth === 0) return false;
    if (typeof window === 'undefined' || !window.L) {
      this.setStatusBanner('⚠️ 地图引擎未就绪，已准备等比例离线详图', true);
      return false;
    }

    if (!this.map) {
      const L = window.L;
      this.map = L.map(this.leafletEl, {
        zoomControl: false,
        attributionControl: true,
        preferCanvas: false,
        tapTolerance: 20,
      });

      this.map.attributionControl.setPrefix('');
      L.control.scale({ imperial: false, metric: true, position: 'bottomleft' }).addTo(this.map);

      this.baseGroup = L.layerGroup().addTo(this.map);
      this.routeGroup = L.layerGroup().addTo(this.map);
      this.poiGroup = L.layerGroup().addTo(this.map);
      this.markerGroup = L.layerGroup().addTo(this.map);
      this.userGroup = L.layerGroup().addTo(this.map);

      this.mountBaseTiles();
      this.renderLeafletOverlays();
      this.fitAll(false);
      this.hasFittedOnce = true;
    }
    return true;
  }

  mountBaseTiles() {
    if (!this.map || !this.baseGroup) return;
    const L = window.L;
    this.baseGroup.clearLayers();
    this.tileLoadedCount = 0;
    this.tileErrorCount = 0;
    this.setStatusBanner('');

    const bindTileEvents = (layer) => {
      layer.on('tileload', () => {
        this.tileLoadedCount += 1;
        if (this.tileLoadedCount >= 1 && this.statusEl && !this.statusEl.hidden) {
          this.setStatusBanner('');
        }
      });
      layer.on('tileerror', () => {
        this.tileErrorCount += 1;
        if (this.tileLoadedCount === 0 && this.tileErrorCount >= 3 && this.mode !== 'svg') {
          this.setStatusBanner(
            '📡 当前网络较弱暂未加载在线瓦片，路线与点位依然精确完整',
            true,
          );
        }
      });
    };

    if (this.mode === 'amap_road') {
      const road = L.tileLayer(
        'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=2&style=8&x={x}&y={y}&z={z}',
        {
          subdomains: '1234',
          maxZoom: 18,
          maxNativeZoom: 18,
          crossOrigin: false,
          attribution: '高德街道 · GCJ-02',
        },
      );
      bindTileEvents(road);
      road.addTo(this.baseGroup);
    } else if (this.mode === 'amap_sat') {
      const sat = L.tileLayer(
        'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
        {
          subdomains: '1234',
          maxZoom: 18,
          maxNativeZoom: 18,
          attribution: '高德卫星 · GCJ-02',
        },
      );
      const labels = L.tileLayer(
        'https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}',
        {
          subdomains: '1234',
          maxZoom: 18,
          maxNativeZoom: 18,
          opacity: 0.92,
        },
      );
      bindTileEvents(sat);
      sat.addTo(this.baseGroup);
      labels.addTo(this.baseGroup);
    } else if (this.mode === 'osm') {
      const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap · WGS-84',
      });
      bindTileEvents(osm);
      osm.addTo(this.baseGroup);
    }
  }

  refreshLayout(shouldFit = false) {
    this.applyContainerModeClass();
    if (this.mode === 'svg') {
      this.renderOfflineSvg();
      return;
    }
    const ready = this.ensureInit();
    if (!ready || !this.map) return;

    const doResize = () => {
      if (!this.map) return;
      this.map.invalidateSize({ animate: false });
      if (shouldFit || !this.hasFittedOnce) {
        this.fitAll(false);
        this.hasFittedOnce = true;
      }
    };
    requestAnimationFrame(doResize);
    window.setTimeout(doResize, 140);
  }

  setBaseMode(nextMode, opts = {}) {
    if (!BASE_MODE_META[nextMode]) return;
    const prevCoord = this.getLayerCoordMode();
    this.mode = nextMode;
    this.applyContainerModeClass();

    if (nextMode === 'svg') {
      this.setStatusBanner('');
      this.renderOfflineSvg();
    } else {
      const wasInit = Boolean(this.map);
      const ok = this.ensureInit();
      if (ok && wasInit) {
        this.mountBaseTiles();
        if (prevCoord !== this.getLayerCoordMode()) {
          this.renderLeafletOverlays();
          this.renderUserMarker();
        }
        requestAnimationFrame(() => {
          if (this.map) this.map.invalidateSize({ animate: false });
        });
      }
    }

    if (opts.emitUiSync && typeof this.onModeChange === 'function') {
      this.onModeChange(nextMode);
    }
  }

  setActiveIndex(idx, { fly = false } = {}) {
    const safeIdx = Math.max(0, Math.min(this.items.length - 1, idx));
    this.activeIdx = safeIdx;
    this.renderLeafletOverlays();
    this.renderOfflineSvg();
    if (fly && this.mode !== 'svg' && this.map) {
      this.flyToStep(safeIdx);
    }
  }

  setFilter(nextFilter) {
    this.filter = nextFilter || 'all';
    this.renderLeafletOverlays();
    this.renderOfflineSvg();
    if (this.mode !== 'svg' && this.map) {
      this.fitFiltered();
    }
  }

  setShowExtraPois(flag) {
    this.showExtraPois = Boolean(flag);
    this.renderLeafletOverlays();
    this.renderOfflineSvg();
  }

  isStepDimmed(item) {
    if (this.kind === 'ov' || this.filter === 'all') return false;
    if (this.kind === 'wc' && item.isBase) return false;
    return item.group !== this.filter;
  }

  flyToStep(idx) {
    if (!this.map || this.mode === 'svg') return;
    const item = this.items[idx];
    if (!item) return;
    const pt = toLayerLatLng(item.lat, item.lng, this.getLayerCoordMode());
    const targetZoom =
      this.kind === 'wc'
        ? Math.max(this.map.getZoom(), 11)
        : this.kind === 'es'
          ? Math.max(this.map.getZoom(), 10)
          : 9;
    this.map.flyTo(pt, targetZoom, { duration: 0.45, easeLinearity: 0.35 });
  }

  fitAll(animate = true) {
    if (this.mode === 'svg') {
      this.svgZoom = 1;
      this.applySvgZoom();
      return;
    }
    if (!this.map || !window.L) return;
    const coordMode = this.getLayerCoordMode();
    const pts = this.items.map((it) => toLayerLatLng(it.lat, it.lng, coordMode));
    if (pts.length === 0) return;
    const bounds = window.L.latLngBounds(pts);
    const pad = [46, 46];
    const maxZoom = this.kind === 'wc' ? 11 : this.kind === 'es' ? 10 : 9;
    this.map.fitBounds(bounds, { padding: pad, maxZoom, animate });
  }

  fitFiltered() {
    if (!this.map || !window.L || this.kind === 'ov') return;
    if (this.filter === 'all') {
      this.fitAll(true);
      return;
    }
    const coordMode = this.getLayerCoordMode();
    const matched = this.items
      .filter((it) => (this.kind === 'wc' && it.isBase) || it.group === this.filter)
      .map((it) => toLayerLatLng(it.lat, it.lng, coordMode));
    if (matched.length >= 2) {
      this.map.fitBounds(window.L.latLngBounds(matched), { padding: [52, 52], maxZoom: 12, animate: true });
    }
  }

  zoomIn() {
    if (this.mode === 'svg') {
      this.svgZoom = Math.min(2.3, Number((this.svgZoom + 0.25).toFixed(2)));
      this.applySvgZoom();
      return;
    }
    if (this.map) this.map.zoomIn();
  }

  zoomOut() {
    if (this.mode === 'svg') {
      this.svgZoom = Math.max(1, Number((this.svgZoom - 0.25).toFixed(2)));
      this.applySvgZoom();
      return;
    }
    if (this.map) this.map.zoomOut();
  }

  applySvgZoom() {
    if (!this.svgStageEl) return;
    this.svgStageEl.style.width = `${Math.round(this.svgZoom * 100)}%`;
  }

  locateUser() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      this.onToast('当前浏览器不支持 GPS 定位，可直接点右侧「高德地图导航」');
      return;
    }
    this.onToast('📍 正在获取你的 GPS 实时位置…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.userGeo = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.min(1200, Math.round(pos.coords.accuracy || 40)),
        };
        this.renderUserMarker();
        const cur = this.items[this.activeIdx];
        let distNote = '';
        if (cur) {
          const d = haversineMeters(this.userGeo.lat, this.userGeo.lng, cur.lat, cur.lng);
          distNote = d >= 1000 ? `，距当前点位约 ${(d / 1000).toFixed(1)} km` : `，距当前点位约 ${d} 米`;
        }
        if (this.mode !== 'svg' && this.map) {
          const pt = toLayerLatLng(this.userGeo.lat, this.userGeo.lng, this.getLayerCoordMode());
          this.map.flyTo(pt, 12, { duration: 0.55 });
        }
        this.onToast(`✅ 定位成功（精度 ±${this.userGeo.accuracy}m）${distNote}`);
      },
      (err) => {
        if (err && err.code === 1) {
          this.onToast('未授权定位权限，请在手机浏览器允许定位，或直接点「高德导航」');
        } else {
          this.onToast('暂未获取到 GPS 信号（室内常见），可到室外重试或点「高德导航」');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  }

  renderUserMarker() {
    if (!this.map || !this.userGroup || !window.L) return;
    const L = window.L;
    this.userGroup.clearLayers();
    if (!this.userGeo) return;
    const pt = toLayerLatLng(this.userGeo.lat, this.userGeo.lng, this.getLayerCoordMode());
    L.circle(pt, {
      radius: this.userGeo.accuracy,
      color: '#2563eb',
      weight: 1.5,
      fillColor: '#60a5fa',
      fillOpacity: 0.18,
      interactive: false,
    }).addTo(this.userGroup);
    L.marker(pt, {
      zIndexOffset: 900,
      icon: L.divIcon({
        className: 'gps-dot-wrap',
        html: '<span class="gps-dot-pulse"></span><span class="gps-dot-core"></span>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
    })
      .bindPopup('<strong>📍 你们的实时位置</strong><br><small>已自动做高德火星坐标纠偏</small>')
      .addTo(this.userGroup);
  }

  renderLeafletOverlays() {
    if (!this.map || !window.L) return;
    const L = window.L;
    const coordMode = this.getLayerCoordMode();

    this.routeGroup.clearLayers();
    this.poiGroup.clearLayers();
    this.markerGroup.clearLayers();

    const byId = (id) => this.items.find((it) => it.id === id);
    const ptOf = (it) => toLayerLatLng(it.lat, it.lng, coordMode);

    // 1. 路线折线 / 气候分界线
    if (this.kind === 'wc') {
      const drawWcLine = (ids, color, groupKey, dashed) => {
        const pts = ids.map(byId).filter(Boolean).map(ptOf);
        const isMuted = this.filter !== 'all' && this.filter !== groupKey;
        L.polyline(pts, {
          color,
          weight: isMuted ? 2.5 : 4.2,
          opacity: isMuted ? 0.18 : 0.82,
          dashArray: dashed ? '10 7' : undefined,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(this.routeGroup);
      };
      // 城区椰乡线：文昌站(1)->文南老街(2)->孔庙(3)->春光(4)->东郊椰林(5)->高隆湾(6)
      drawWcLine([1, 2, 3, 4, 5, 6], '#10b981', 'south', false);
      // 东角航天山海线：文昌站(1)->铜鼓岭(7)->石头公园(8)->淇水湾(9)->航天发射场(10)
      drawWcLine([1, 7, 8, 9, 10], '#0284c7', 'east', true);
      // 北段风车公路线：文昌站(1)->铺前老街(11)->木兰湾(12)
      drawWcLine([1, 11, 12], '#f97316', 'north', true);
    } else if (this.kind === 'es') {
      // 绘制牛岭南北气候分界虚线（北纬 ~18.58°）
      const niulingLeft = toLayerLatLng(18.58, 109.75, coordMode);
      const niulingRight = toLayerLatLng(18.58, 110.32, coordMode);
      L.polyline([niulingLeft, niulingRight], {
        color: '#f59e0b',
        weight: 2.5,
        dashArray: '8 6',
        opacity: 0.85,
        interactive: false,
      }).addTo(this.routeGroup);

      L.marker(toLayerLatLng(18.58, 110.22, coordMode), {
        interactive: false,
        icon: L.divIcon({
          className: 'leg-pill-wrap',
          html: '<div class="leg-pill" style="border-color:#f59e0b;color:#b45309;background:#fffbeb;">☀️ 牛岭分界线：往南秒入 25–28℃ 暖夏</div>',
          iconSize: [0, 0],
        }),
      }).addTo(this.routeGroup);

      const drawEsGroup = (ids, color, groupKey) => {
        const pts = ids.map(byId).filter(Boolean).map(ptOf);
        const isMuted = this.filter !== 'all' && this.filter !== groupKey;
        L.polyline(pts, {
          color,
          weight: isMuted ? 2.5 : 4.2,
          opacity: isMuted ? 0.18 : 0.82,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(this.routeGroup);
      };
      drawEsGroup([1, 2, 3, 4, 5], '#0284c7', 'boao_wn');
      drawEsGroup([5, 6, 7, 8, 9, 10, 11, 12], '#f43f5e', 'ls_sanya');
      drawEsGroup([12, 13, 14], '#16a34a', 'rainforest');
    } else if (this.kind === 'ov') {
      for (let i = 0; i < this.items.length; i += 1) {
        const cur = this.items[i];
        const next = this.items[(i + 1) % this.items.length];
        const cfg = OV_ARC_CONFIG[i] || { bend: 0.12, color: '#0284c7', short: '' };
        const isAct = i === this.activeIdx;
        const arc = sampleArcLatLngs(ptOf(cur), ptOf(next), cfg.bend, 24);

        L.polyline(arc, {
          color: cfg.color,
          weight: isAct ? 5.2 : 3.4,
          opacity: isAct ? 0.96 : 0.68,
          dashArray: cur.nextMode === 'train' ? '10 6' : isAct ? '12 6' : undefined,
          className: isAct ? 'leaflet-dash-flow' : '',
          interactive: false,
        }).addTo(this.routeGroup);

        if (isAct || i % 2 === 0) {
          const mid = arc[Math.floor(arc.length / 2)];
          L.marker(mid, {
            interactive: false,
            icon: L.divIcon({
              className: 'leg-pill-wrap',
              html: `<div class="leg-pill${isAct ? ' is-active' : ''}" style="border-color:${cfg.color};">${escapeHtml(cfg.short)}</div>`,
              iconSize: [0, 0],
            }),
          }).addTo(this.routeGroup);
        }
      }
    }

    // 2. 当前活跃点 -> 下一点动态高亮连线（wc / es）
    if (this.kind === 'wc' || this.kind === 'es') {
      const cur = this.items[this.activeIdx];
      const next = this.items[this.activeIdx + 1];
      if (cur && next && cur.nextMode) {
        const p1 = ptOf(cur);
        const p2 = ptOf(next);
        L.polyline([p1, p2], {
          color: '#ffffff',
          weight: 8,
          opacity: 0.85,
          interactive: false,
        }).addTo(this.routeGroup);
        L.polyline([p1, p2], {
          color: '#e11d48',
          weight: 4.5,
          opacity: 0.96,
          dashArray: '10 8',
          className: 'leaflet-dash-flow',
          interactive: false,
        }).addTo(this.routeGroup);

        const meta = formatLegMeta(cur, next, cur.nextMode);
        if (meta) {
          const mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
          L.marker(mid, {
            interactive: false,
            zIndexOffset: 300,
            icon: L.divIcon({
              className: 'leg-pill-wrap',
              html: `<div class="leg-pill is-active">${escapeHtml(meta.text)}</div>`,
              iconSize: [0, 0],
            }),
          }).addTo(this.routeGroup);
        }
      }
    }

    // 3. 辅助参考 POI
    if (this.showExtraPois && this.extraPois.length > 0) {
      for (const poi of this.extraPois) {
        const isWarn = poi.icon === '⚠️' || poi.icon === '🚀';
        const pt = toLayerLatLng(poi.lat, poi.lng, coordMode);
        L.marker(pt, {
          zIndexOffset: isWarn ? 260 : 120,
          icon: L.divIcon({
            className: 'poi-pin-wrap',
            html: `<div class="poi-pin${isWarn ? ' poi-warn' : ''}"><span>${escapeHtml(poi.icon)}</span><span class="poi-text">${escapeHtml(poi.label)}</span></div>`,
            iconSize: [0, 0],
          }),
        })
          .bindPopup(
            `<div class="map-popup"><strong>${escapeHtml(poi.icon)} ${escapeHtml(poi.label)}</strong><p>${escapeHtml(poi.desc)}</p></div>`,
          )
          .addTo(this.poiGroup);
      }
    }

    // 4. 主步骤自定义编号标记
    this.items.forEach((item, idx) => {
      const isAct = idx === this.activeIdx;
      const isDim = this.isStepDimmed(item);
      const pt = ptOf(item);

      if (this.kind === 'ov') {
        const cleanLabel = item.shortName || item.name.replace(/（.*?）/g, '').replace(/\(.*?\)/g, '');
        const html = `
          <div class="ov-pin${isAct ? ' is-active' : ''}" style="--pin-color:${escapeHtml(item.color)}">
            ${isAct ? '<span class="pin-pulse"></span>' : ''}
            <span class="ov-pin-badge">${escapeHtml(item.code)}</span>
            <span class="ov-pin-emoji">${escapeHtml(item.emoji)}</span>
            <span class="ov-pin-label">${escapeHtml(cleanLabel)}</span>
          </div>
        `;
        const marker = L.marker(pt, {
          zIndexOffset: isAct ? 700 : 400 + idx,
          icon: L.divIcon({
            className: 'custom-pin-root',
            html,
            iconSize: [0, 0],
          }),
        });
        marker.on('click', () => this.onSelect(idx));
        marker.addTo(this.markerGroup);
        return;
      }

      const color = this.kind === 'wc' ? getWcColor(item) : getEsColor(item);
      const label = item.shortName || item.title;
      const numText = item.isBase ? '🏠' : String(item.id);
      const html = `
        <div class="step-pin${isAct ? ' is-active' : ''}${isDim ? ' is-dimmed' : ''}${item.isBase ? ' is-base' : ''}" style="--pin-color:${escapeHtml(color)}">
          ${isAct ? '<span class="pin-pulse"></span>' : ''}
          <span class="step-pin-num">${escapeHtml(numText)}</span>
          <span class="step-pin-name">${escapeHtml(label)}</span>
        </div>
      `;
      const marker = L.marker(pt, {
        zIndexOffset: isAct ? 700 : item.isBase ? 560 : isDim ? 100 : 400 + idx,
        icon: L.divIcon({
          className: 'custom-pin-root',
          html,
          iconSize: [0, 0],
        }),
      });
      marker.on('click', () => this.onSelect(idx));
      marker.addTo(this.markerGroup);
    });
  }

  /**
   * 离线等比例真实经纬度矢量 SVG 详图（弱网可用 + 打印 PDF 清晰不空白）
   */
  renderOfflineSvg() {
    if (!this.svgStageEl) return;

    const W = 920;
    const H = this.kind === 'ov' ? 580 : 600;
    const pad = 74;

    const allPts = this.items.map((it) => ({ lat: it.lat, lng: it.lng }));
    if (this.polygon && this.kind === 'ov') {
      for (const [lat, lng] of this.polygon) {
        allPts.push({ lat, lng });
      }
    }
    if (this.showExtraPois) {
      for (const poi of this.extraPois) {
        allPts.push({ lat: poi.lat, lng: poi.lng });
      }
    }

    const { project, metersPerPx } = createGeoProjector(allPts, W, H, pad);
    const scaleMeters = niceScaleMeters(metersPerPx * 110);
    const scalePx = Math.max(42, Math.min(180, Math.round(scaleMeters / metersPerPx)));

    const parts = [];
    parts.push(`<svg viewBox="0 0 ${W} ${H}" xmlns="${SVG_NS}" class="offline-geo-svg" role="img" aria-label="海南等比例真实坐标离线地图">`);
    parts.push(`
      <defs>
        <linearGradient id="seaGrad-${this.kind}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#dbeafe"/>
          <stop offset="55%" stop-color="#bae6fd"/>
          <stop offset="100%" stop-color="#7dd3fc"/>
        </linearGradient>
        <linearGradient id="landGrad-${this.kind}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fefce8"/>
          <stop offset="50%" stop-color="#dcfce7"/>
          <stop offset="100%" stop-color="#bbf7d0"/>
        </linearGradient>
        <pattern id="gridPat-${this.kind}" width="48" height="48" patternUnits="userSpaceOnUse">
          <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#0284c7" stroke-opacity="0.08" stroke-width="1"/>
        </pattern>
      </defs>
    `);

    parts.push(`<rect width="${W}" height="${H}" rx="16" fill="url(#seaGrad-${this.kind})"/>`);
    parts.push(`<rect width="${W}" height="${H}" rx="16" fill="url(#gridPat-${this.kind})"/>`);

    // 海南岛真实轮廓（总览图与分区图底图参考）
    if (this.polygon) {
      const polyPts = this.polygon
        .map(([lat, lng]) => {
          const p = project(lat, lng);
          return `${p.x},${p.y}`;
        })
        .join(' ');
      parts.push(`<polygon points="${polyPts}" fill="#67e8f9" fill-opacity="0.38" stroke="#38bdf8" stroke-width="14" stroke-linejoin="round"/>`);
      parts.push(`<polygon points="${polyPts}" fill="url(#landGrad-${this.kind})" stroke="#16a34a" stroke-width="2.4" stroke-linejoin="round"/>`);
    }

    // 标题角标与气候分界提示
    if (this.kind === 'wc') {
      parts.push(`
        <g transform="translate(128, 50)" pointer-events="none">
          <rect x="-106" y="-20" width="212" height="40" rx="12" fill="#ffffff" fill-opacity="0.94" stroke="#10b981" stroke-width="1.5"/>
          <text x="0" y="-2" text-anchor="middle" font-size="11" font-weight="800" fill="#047857">🏠 文昌大本营 · 3条放射日游线</text>
          <text x="0" y="13" text-anchor="middle" font-size="9.8" font-weight="700" fill="#475569">北段风车 · 东角航天山海 · 南段椰林</text>
        </g>
      `);
    } else if (this.kind === 'es') {
      const nl1 = project(18.58, 109.2);
      const nl2 = project(18.58, 110.45);
      parts.push(`<line x1="${nl1.x}" y1="${nl1.y}" x2="${nl2.x}" y2="${nl2.y}" stroke="#f59e0b" stroke-width="2.4" stroke-dasharray="8 6"/>`);
      parts.push(`
        <g transform="translate(${nl1.x + 128}, ${nl1.y - 14})" pointer-events="none">
          <rect x="-118" y="-11" width="236" height="22" rx="11" fill="#fffbeb" stroke="#f59e0b" stroke-width="1.3"/>
          <text x="0" y="3.5" text-anchor="middle" font-size="9.8" font-weight="800" fill="#b45309">☀️ 牛岭南北分界线：往南秒入 25–28℃ 暖夏</text>
        </g>
      `);
    } else if (this.kind === 'ov') {
      const nl1 = project(18.58, 108.65);
      const nl2 = project(18.58, 110.45);
      parts.push(`<line x1="${nl1.x}" y1="${nl1.y}" x2="${nl2.x}" y2="${nl2.y}" stroke="#f59e0b" stroke-width="2" stroke-dasharray="6 5" stroke-opacity="0.8"/>`);
      parts.push(`
        <g transform="translate(148, 50)" pointer-events="none">
          <rect x="-126" y="-20" width="252" height="40" rx="12" fill="#ffffff" fill-opacity="0.94" stroke="#0284c7" stroke-width="1.5"/>
          <text x="0" y="-2" text-anchor="middle" font-size="11" font-weight="800" fill="#0369a1">🌴 海南21天全岛闭环（主住文昌）</text>
          <text x="0" y="13" text-anchor="middle" font-size="9.8" font-weight="700" fill="#475569">文昌驻守 + 轻装南下6天 + 轻装西线3天</text>
        </g>
      `);
    }

    // 路线折线
    const byId = (id) => this.items.find((it) => it.id === id);
    if (this.kind === 'wc') {
      const drawPath = (ids, color, groupKey, dashed) => {
        const d = ids
          .map(byId)
          .filter(Boolean)
          .map((it, i) => {
            const p = project(it.lat, it.lng);
            return `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`;
          })
          .join(' ');
        const muted = this.filter !== 'all' && this.filter !== groupKey;
        parts.push(
          `<path d="${d}" fill="none" stroke="${color}" stroke-width="${muted ? 2.4 : 3.8}" stroke-opacity="${muted ? 0.18 : 0.85}" ${dashed ? 'stroke-dasharray="9 6"' : ''} stroke-linecap="round" stroke-linejoin="round"/>`,
        );
      };
      drawPath([1, 2, 3, 4, 5, 6], '#10b981', 'south', false);
      drawPath([1, 7, 8, 9, 10], '#0284c7', 'east', true);
      drawPath([1, 11, 12], '#f97316', 'north', true);
    } else if (this.kind === 'es') {
      const drawPath = (ids, color, groupKey) => {
        const d = ids
          .map(byId)
          .filter(Boolean)
          .map((it, i) => {
            const p = project(it.lat, it.lng);
            return `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`;
          })
          .join(' ');
        const muted = this.filter !== 'all' && this.filter !== groupKey;
        parts.push(
          `<path d="${d}" fill="none" stroke="${color}" stroke-width="${muted ? 2.4 : 3.8}" stroke-opacity="${muted ? 0.18 : 0.85}" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
      };
      drawPath([1, 2, 3, 4, 5], '#0284c7', 'boao_wn');
      drawPath([5, 6, 7, 8, 9, 10, 11, 12], '#f43f5e', 'ls_sanya');
      drawPath([12, 13, 14], '#16a34a', 'rainforest');
    } else if (this.kind === 'ov') {
      for (let i = 0; i < this.items.length; i += 1) {
        const cur = this.items[i];
        const next = this.items[(i + 1) % this.items.length];
        const cfg = OV_ARC_CONFIG[i] || { bend: 0.12, color: '#0284c7', short: '' };
        const isAct = i === this.activeIdx;
        const arc = sampleArcLatLngs([cur.lat, cur.lng], [next.lat, next.lng], cfg.bend, 22);
        const d = arc
          .map(([lat, lng], k) => {
            const p = project(lat, lng);
            return `${k === 0 ? 'M' : 'L'}${p.x} ${p.y}`;
          })
          .join(' ');
        parts.push(
          `<path d="${d}" fill="none" stroke="${cfg.color}" stroke-width="${isAct ? 5 : 3.2}" stroke-opacity="${isAct ? 0.96 : 0.68}" ${cur.nextMode === 'train' || isAct ? 'stroke-dasharray="9 6"' : ''} class="${isAct ? 'route-path-active' : ''}" stroke-linecap="round"/>`,
        );
      }
    }

    // 当前活跃连线（wc / es）
    if (this.kind === 'wc' || this.kind === 'es') {
      const cur = this.items[this.activeIdx];
      const next = this.items[this.activeIdx + 1];
      if (cur && next && cur.nextMode) {
        const p1 = project(cur.lat, cur.lng);
        const p2 = project(next.lat, next.lng);
        parts.push(`<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="#ffffff" stroke-width="7.5" stroke-opacity="0.9" stroke-linecap="round"/>`);
        parts.push(`<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="#e11d48" stroke-width="4.2" class="route-path-active" stroke-linecap="round"/>`);
      }
    }

    // 交互节点圆点
    const labelLayer = [];
    this.items.forEach((item, idx) => {
      const p = project(item.lat, item.lng);
      const isAct = idx === this.activeIdx;
      const isDim = this.isStepDimmed(item);

      if (this.kind === 'ov') {
        parts.push(`
          <g class="map-node${isAct ? ' is-active' : ''}" data-svg-idx="${idx}" transform="translate(${p.x}, ${p.y})">
            <g class="node-inner">
              ${isAct ? `<circle class="pulse-ring" r="22" fill="none" stroke="${escapeHtml(item.color)}" stroke-width="3.2"/>` : ''}
              <circle r="${isAct ? 17 : 14}" fill="#ffffff" stroke="${escapeHtml(item.color)}" stroke-width="3"/>
              <text x="0" y="4.8" text-anchor="middle" font-size="12" font-weight="900" fill="${escapeHtml(item.color)}" pointer-events="none">${escapeHtml(item.code)}</text>
            </g>
          </g>
        `);
        const cleanName = item.shortName || item.name;
        const dy = item.svgDy ?? -24;
        const dx = item.svgDx ?? 0;
        const lw = Math.max(76, cleanName.length * 10 + 24);
        labelLayer.push(`
          <g transform="translate(${p.x + dx}, ${p.y + dy})" pointer-events="none">
            <rect x="${-lw / 2}" y="-11" width="${lw}" height="21" rx="7" fill="${isAct ? '#0f172a' : '#ffffff'}" fill-opacity="0.94" stroke="${escapeHtml(item.color)}" stroke-width="1.3"/>
            <text x="0" y="3.5" text-anchor="middle" font-size="9.6" font-weight="800" fill="${isAct ? '#ffffff' : '#0f172a'}">${escapeHtml(item.code)}·${escapeHtml(cleanName)}</text>
          </g>
        `);
        return;
      }

      const color = this.kind === 'wc' ? getWcColor(item) : getEsColor(item);
      const numText = item.isBase ? '🏠' : String(item.id);
      parts.push(`
        <g class="map-node${isAct ? ' is-active' : ''}${isDim ? ' is-dimmed' : ''}" data-svg-idx="${idx}" transform="translate(${p.x}, ${p.y})">
          <g class="node-inner">
            ${isAct ? '<circle class="pulse-ring" r="21" fill="none" stroke="#e11d48" stroke-width="3.5"/>' : ''}
            <circle r="${isAct ? 15 : item.isBase ? 14 : 12}" fill="${isAct ? '#e11d48' : escapeHtml(color)}" stroke="#ffffff" stroke-width="2.5"/>
            <text x="0" y="${item.isBase ? 4.5 : 4}" text-anchor="middle" font-size="${isAct ? 11.8 : 10.6}" font-weight="900" fill="#ffffff" pointer-events="none">${escapeHtml(numText)}</text>
          </g>
        </g>
      `);

      const offMap = this.kind === 'wc' ? WC_LABEL_OFFSET : ES_LABEL_OFFSET;
      const off = offMap[item.id] || { dx: 0, dy: -22, anchor: 'middle' };
      const label = item.shortName || '';
      const pillW = Math.max(58, label.length * 10 + 14);
      const pillX =
        off.anchor === 'start'
          ? p.x + off.dx
          : off.anchor === 'end'
            ? p.x + off.dx - pillW
            : p.x + off.dx - pillW / 2;
      const pillY = p.y + off.dy - 10;
      labelLayer.push(`
        <g pointer-events="none" opacity="${isDim ? '0.26' : '1'}">
          <rect x="${pillX}" y="${pillY}" width="${pillW}" height="18.5" rx="6" fill="${isAct ? '#0f172a' : item.isBase ? '#ecfdf5' : '#ffffff'}" fill-opacity="0.94" stroke="${isAct ? '#e11d48' : item.isBase ? '#10b981' : '#cbd5e1'}" stroke-width="1.2"/>
          <text x="${pillX + pillW / 2}" y="${pillY + 12.6}" text-anchor="middle" font-size="9.3" font-weight="800" fill="${isAct ? '#ffffff' : item.isBase ? '#047857' : '#0f172a'}">${escapeHtml(label)}</text>
        </g>
      `);
    });

    parts.push(...labelLayer);

    // 指北针
    parts.push(`
      <g transform="translate(${W - 44}, 50)" pointer-events="none">
        <circle r="21" fill="#ffffff" fill-opacity="0.92" stroke="#94a3b8" stroke-width="1.4"/>
        <polygon points="0,-14 -5,2 0,-1 5,2" fill="#e11d48"/>
        <polygon points="0,14 -5,2 0,-1 5,2" fill="#94a3b8"/>
        <text x="0" y="-16" text-anchor="middle" font-size="8.5" font-weight="900" fill="#0f172a">N</text>
      </g>
    `);

    // 真实计算比例尺
    parts.push(`
      <g transform="translate(26, ${H - 28})" pointer-events="none">
        <rect x="-8" y="-14" width="${scalePx + 66}" height="28" rx="8" fill="#ffffff" fill-opacity="0.92" stroke="#cbd5e1" stroke-width="1.1"/>
        <path d="M0 4 L0 8 L${scalePx} 8 L${scalePx} 4" fill="none" stroke="#0f172a" stroke-width="2.2"/>
        <text x="${scalePx / 2}" y="1" text-anchor="middle" font-size="9.5" font-weight="800" fill="#0f172a">${escapeHtml(formatScaleLabel(scaleMeters))}</text>
        <text x="${scalePx + 10}" y="4" font-size="8.8" font-weight="700" fill="#64748b">实测比例</text>
      </g>
    `);

    parts.push('</svg>');
    this.svgStageEl.innerHTML = parts.join('');
    this.applySvgZoom();

    this.svgStageEl.querySelectorAll('[data-svg-idx]').forEach((node) => {
      node.addEventListener('click', () => {
        const idx = Number(node.getAttribute('data-svg-idx'));
        if (Number.isInteger(idx)) {
          this.onSelect(idx);
        }
      });
    });
  }
}
