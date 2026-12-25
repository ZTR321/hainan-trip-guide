import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

import {
  wgs84ToGcj02,
  toLayerLatLng,
  haversineMeters,
  formatLegMeta,
  buildAmapNavUrl,
  buildAmapSearchUrl,
  createGeoProjector,
  computeChecklistStats,
  filterDaysByPhase,
} from '../src/core/geo-engine.js';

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
} from '../src/data/trip-data.js';

test('wgs84ToGcj02 对海南坐标执行精确火星纠偏，对海外与非法输入安全兜底', () => {
  // 文昌站
  const lat = 19.625207;
  const lng = 110.745001;
  const [gLat, gLng] = wgs84ToGcj02(lat, lng);
  const shiftM = haversineMeters(lat, lng, gLat, gLng);
  assert.ok(shiftM >= 200 && shiftM <= 900, `期望海南偏移在 200~900m，实际 ${shiftM}m`);
  assert.ok(gLng > lng, '海南 GCJ-02 经度应大于 WGS-84');

  // 海外不偏移
  assert.deepEqual(wgs84ToGcj02(35.6812, 139.7671), [35.6812, 139.7671]);

  // 非法输入安全兜底
  for (const bad of [undefined, 'abc', NaN, Infinity]) {
    const [bLat, bLng] = wgs84ToGcj02(bad, bad);
    assert.ok(Number.isFinite(bLat) && Number.isFinite(bLng));
    assert.deepEqual([bLat, bLng], [0, 0]);
  }
});

test('toLayerLatLng 按底图自动切换 WGS-84 与 GCJ-02', () => {
  const raw = [19.944257, 110.459287];
  assert.deepEqual(toLayerLatLng(raw[0], raw[1], 'osm'), raw);
  assert.deepEqual(toLayerLatLng(raw[0], raw[1], 'svg'), raw);
  const amap = toLayerLatLng(raw[0], raw[1], 'amap_road');
  const sat = toLayerLatLng(raw[0], raw[1], 'amap_sat');
  assert.deepEqual(amap, sat);
  assert.notDeepEqual(amap, raw);
});

test('全部海南坐标点均落在海南岛真实合法经纬度范围内', () => {
  const checkBounds = (pt, label) => {
    assert.ok(
      pt.lat >= 18.1 && pt.lat <= 20.25 && pt.lng >= 108.5 && pt.lng <= 111.2,
      `${label} 坐标异常: (${pt.lat}, ${pt.lng})`,
    );
  };

  for (const s of WC_STEPS) checkBounds(s, `WC:${s.shortName}`);
  for (const p of WC_EXTRA_POIS) checkBounds(p, `WC_POI:${p.label}`);
  for (const s of ES_STEPS) checkBounds(s, `ES:${s.shortName}`);
  for (const p of ES_EXTRA_POIS) checkBounds(p, `ES_POI:${p.label}`);
  for (const h of OV_HUBS) checkBounds(h, `OV:${h.shortName}`);
  for (const p of OV_EXTRA_POIS) checkBounds(p, `OV_POI:${p.label}`);

  assert.ok(HAINAN_COASTLINE.length >= 20, '海南海岸线轮廓点应不少于20个');
});

test('关键海南地理拓扑与距离关系符合真实地理', () => {
  // 美兰机场 (A) <-> 文昌站 (B) 直线约 40~52km
  const meilan = OV_HUBS[0];
  const wenchang = OV_HUBS[1];
  const dMeilanWc = haversineMeters(meilan.lat, meilan.lng, wenchang.lat, wenchang.lng);
  assert.ok(dMeilanWc >= 38000 && dMeilanWc <= 55000, `美兰至文昌直线距离 ${dMeilanWc}m`);

  // 木兰湾应在文昌站正北偏西/东北（纬度最高，海南最北端 > 20.1°）
  const mulan = WC_STEPS[11];
  assert.ok(mulan.lat > 20.1 && mulan.lat > wenchang.lat, '木兰湾应在海南最北端');

  // 南山海上观音与三亚市区应在牛岭(18.58°N)以南，万宁应在牛岭以北
  const nanshan = ES_STEPS[8];
  const xinglong = ES_STEPS[2];
  assert.ok(nanshan.lat < 18.58, '南山应在牛岭以南');
  assert.ok(xinglong.lat > 18.58, '兴隆应在牛岭以北');

  // 西线棋子湾应位于全岛西岸（经度 < 109.0°）
  const qiziwan = OV_HUBS[9];
  assert.ok(qiziwan.lng < 109.0, '棋子湾应位于海南西海岸');

  // 交通模式文案正确
  assert.equal(formatLegMeta(null, wenchang, 'train'), null);
  assert.match(formatLegMeta(meilan, wenchang, 'train').text, /高铁/);
  assert.match(formatLegMeta(WC_STEPS[1], WC_STEPS[2], 'walk').text, /慢步/);
  assert.match(formatLegMeta(WC_STEPS[6], WC_STEPS[7], 'car').text, /车程/);
});

test('buildAmapNavUrl 与 buildAmapSearchUrl 生成正确高德调起 URI', () => {
  const [gLat, gLng] = wgs84ToGcj02(19.63405, 110.998476);
  const url = buildAmapNavUrl(19.63405, 110.998476, '文昌淇水湾');
  assert.ok(url.startsWith('https://uri.amap.com/marker?'));
  assert.ok(url.includes(`position=${gLng},${gLat}`));
  assert.ok(url.includes('coordinate=gaode'));

  const sUrl = buildAmapSearchUrl('春光椰子王国', '文昌');
  assert.ok(sUrl.startsWith('https://uri.amap.com/search?'));
  assert.ok(sUrl.includes(`keyword=${encodeURIComponent('春光椰子王国')}`));
  assert.ok(sUrl.includes(`city=${encodeURIComponent('文昌')}`));
});

test('createGeoProjector 保持正确方位且比例尺合法', () => {
  const { project, metersPerPx } = createGeoProjector(OV_HUBS, 920, 580, 74);
  assert.ok(metersPerPx > 0 && Number.isFinite(metersPerPx));
  // 海口(C)在三亚(G)正北（y 更小），文昌(B)在棋子湾(J)以东（x 更大）
  const pHaikou = project(OV_HUBS[2].lat, OV_HUBS[2].lng);
  const pSanya = project(OV_HUBS[6].lat, OV_HUBS[6].lng);
  const pWenchang = project(OV_HUBS[1].lat, OV_HUBS[1].lng);
  const pQiziwan = project(OV_HUBS[9].lat, OV_HUBS[9].lng);
  assert.ok(pHaikou.y < pSanya.y, '海口投影应位于三亚上方');
  assert.ok(pWenchang.x > pQiziwan.x, '文昌投影应位于棋子湾右侧');
});

test('21天时间轴数据完整、阶段筛选准确且所有地图跳转索引零越界', () => {
  assert.equal(DAYS_DATA.length, 21, '应精确覆盖 21 天行程（12/26–1/15）');
  assert.equal(filterDaysByPhase(DAYS_DATA, 'all').length, 21);
  assert.equal(filterDaysByPhase(DAYS_DATA, 'p1').length, 5);
  assert.equal(filterDaysByPhase(DAYS_DATA, 'p2').length, 3);
  assert.equal(filterDaysByPhase(DAYS_DATA, 'p3').length, 6);
  assert.equal(filterDaysByPhase(DAYS_DATA, 'p4').length, 2);
  assert.equal(filterDaysByPhase(DAYS_DATA, 'p5').length, 3);
  assert.equal(filterDaysByPhase(DAYS_DATA, 'p6').length, 2);
  assert.deepEqual(filterDaysByPhase(null, 'p1'), []);

  const lenMap = {
    wenchang: WC_STEPS.length,
    east_south: ES_STEPS.length,
    overview: OV_HUBS.length,
  };

  for (const day of DAYS_DATA) {
    for (const item of day.items || []) {
      for (const j of item.jumps || []) {
        assert.ok(j.tab in lenMap, `${day.id} 未知跳转 tab: ${j.tab}`);
        assert.ok(
          Number.isInteger(j.idx) && j.idx >= 0 && j.idx < lenMap[j.tab],
          `${day.id} 跳转索引越界: ${j.tab}[${j.idx}] (长度 ${lenMap[j.tab]})`,
        );
      }
    }
  }
});

test('清单统计、美食与高铁数据完整，且 HTML 关键 DOM 契约全匹配', () => {
  const emptyStats = computeChecklistStats(CHECKLIST_DATA, {});
  assert.equal(emptyStats.total, 22);
  assert.equal(emptyStats.done, 0);
  assert.equal(emptyStats.pct, 0);

  const partial = computeChecklistStats(CHECKLIST_DATA, { doc_id: true, clo_wind: true });
  assert.equal(partial.done, 2);
  assert.equal(partial.pct, Math.round((2 / 22) * 100));

  assert.ok(FOOD_LIST.length >= 9);
  assert.ok(TRAIN_TABLE.length >= 8);

  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const id of [
    'mainTabs',
    'timelineList',
    'phaseFilterBar',
    'leaflet-wc',
    'svg-stage-wc',
    'leaflet-es',
    'svg-stage-es',
    'leaflet-ov',
    'svg-stage-ov',
    'trainTable',
    'foodGrid',
    'checklistContainer',
    'checkBadge',
    'btnJumpBase',
    'btnJumpMulan',
    'btnJumpSpace',
    'btnJumpNanshan',
    'btnJumpSpring',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少必需 DOM id="${id}"`);
  }
});
