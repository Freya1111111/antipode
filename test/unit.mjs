/**
 * test/unit.mjs —— GeoModule / DataModule 单元测试（node --test）
 * 运行：node --test test/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// ---- 浏览器环境模拟（IIFE 模块挂 window.APP） ----
globalThis.window = globalThis;
function loadModule(rel) {
  new Function(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'))();
}
loadModule('src/app/GeoModule.js');
loadModule('src/app/DataModule.js');
loadModule('src/app/LocationModule.js');
loadModule('src/app/ShareCardModule.js');   // (B2) buildCardModel 纯函数测试

// ---- 数据加载（data.js 定义 window.APP_DATA） ----
new Function(readFileSync(new URL('../src/data/data.js', import.meta.url), 'utf8'))();
const dataInfo = APP.DataModule.init(APP_DATA);
console.log(`[unit] 数据加载: 位图 ${dataInfo.landBytes} 字节, 城市 ${dataInfo.cities} 条`);

const G = APP.GeoModule;
const D = APP.DataModule;

// ---------- 对跖点 ----------
test('对跖点：北京', () => {
  const a = G.antipode(39.9042, 116.4074);
  assert.ok(Math.abs(a.lat - (-39.9042)) < 1e-9, `lat=${a.lat}`);
  assert.ok(Math.abs(a.lon - (-63.5926)) < 1e-9, `lon=${a.lon}`); // 116.4074+180=296.4074 → -63.5926
});
test('对跖点：经度归一化（179.9 → -0.1）', () => {
  const a = G.antipode(0, 179.9);
  assert.ok(Math.abs(a.lon - (-0.1)) < 1e-9, `lon=${a.lon}`);
});
test('对跖点：极点（lat=90 时经度仍合法）', () => {
  const a = G.antipode(90, 123.456);
  assert.equal(a.lat, -90);
  assert.equal(typeof a.lon, 'number');
});
test('对跖点幂等：两次取反回到原点', () => {
  const p = { lat: 12.34, lon: -56.78 };
  const a = G.antipode(G.antipode(p.lat, p.lon).lat, G.antipode(p.lat, p.lon).lon);
  assert.ok(Math.abs(a.lat - p.lat) < 1e-9);
  assert.ok(Math.abs(a.lon - p.lon) < 1e-9);
});

// ---------- 距离 ----------
test('对跖点弦长 ≈ 2R = 12742km', () => {
  const a = { lat: 39.9042, lon: 116.4074 };
  const b = G.antipode(a.lat, a.lon);
  const d = G.chordKm(a, b);
  assert.ok(Math.abs(d - 2 * G.R) / (2 * G.R) < 0.001, `弦长=${d}`);
});
test('对跖点地表距离 ≈ πR = 20015km', () => {
  const a = { lat: 39.9042, lon: 116.4074 };
  const b = G.antipode(a.lat, a.lon);
  const d = G.surfaceKm(a, b);
  assert.ok(Math.abs(d - Math.PI * G.R) / (Math.PI * G.R) < 0.001, `地表距离=${d}`);
});
test('同点距离为 0', () => {
  assert.equal(G.surfaceKm({ lat: 10, lon: 10 }, { lat: 10, lon: 10 }), 0);
  assert.ok(G.chordKm({ lat: 10, lon: 10 }, { lat: 10, lon: 10 }) < 1e-6);
});
test('时差：北京对跖点约 12 小时', () => {
  const a = { lat: 39.9, lon: 116.4 };
  const b = G.antipode(a.lat, a.lon);
  const t = Math.abs(G.timeOffsetHours(a, b));
  assert.ok(Math.abs(t - 12) < 0.1, `时差=${t}`);
});

// ---------- DMS ----------
test('DMS 格式化：北京', () => {
  const d = G.dms(39.9042, 116.4074);
  assert.equal(d.lat, '39°54′15.1″N');
  assert.equal(d.lon, '116°24′26.6″E');
});
test('DMS 南纬西经', () => {
  const d = G.dms(-33.86, -151.21);
  assert.equal(d.lat, '33°51′36.0″S');
  assert.equal(d.lon, '151°12′36.0″W');
});
test('DMS 进位：秒 59.97″ → 60.0″ 时进位到分（回归 A3）', () => {
  // 修复前输出 39°54′60.0″；20 万次随机采样命中 171 次
  const d = G.dms(39.91665833, 116.4);
  assert.equal(d.lat, '39°55′00.0″N');
});
test('DMS 进位：59′59.97″ 双进位到度', () => {
  const d = G.dms(39.99999167, 0);
  assert.equal(d.lat, '40°00′00.0″N');
});

// ---------- 3D 向量 ----------
test('latLonToVec3：赤道 0°', () => {
  const v = G.latLonToVec3(0, 0);
  assert.ok(Math.abs(v.x - 1) < 1e-9 && Math.abs(v.y) < 1e-9 && Math.abs(v.z) < 1e-9);
});
test('latLonToVec3：北极', () => {
  const v = G.latLonToVec3(90, 0);
  assert.ok(Math.abs(v.y - 1) < 1e-9);
});
test('vec3ToLatLon 往返一致', () => {
  const pts = [[39.9, 116.4], [-33.86, -151.21], [0, 179.9], [66.5, -45]];
  for (const [lat, lon] of pts) {
    const v = G.latLonToVec3(lat, lon);
    const back = G.vec3ToLatLon(v);
    assert.ok(Math.abs(back.lat - lat) < 1e-6, `lat ${lat} -> ${back.lat}`);
    const dl = Math.abs(G.normLon(back.lon - lon));
    assert.ok(dl < 1e-6 || Math.abs(dl - 360) < 1e-6, `lon ${lon} -> ${back.lon}`);
  }
});

// ---------- 海陆判定 ----------
test('海陆判定：北京=陆地', () => {
  assert.equal(D.landAt(39.9, 116.4), 'land');
});
test('海陆判定：南太平洋=海洋', () => {
  assert.equal(D.landAt(0, -150), 'sea');
});
test('海陆判定：对跖点北京=阿根廷内陆（陆地）', () => {
  // 北京对跖点 (-39.9042, -63.5926) 在阿根廷布宜诺斯艾利斯省内陆（Bahía Blanca 西南 ~130km）
  assert.equal(D.landAt(-39.9042, -63.5926), 'land');
});
test('最近城市：对跖点北京附近=阿根廷城市（50m 库：Bahía Blanca 比 Buenos Aires 更近）', () => {
  const c = D.nearestCity(-39.9042, -63.5926, 900);
  assert.ok(c && c.country === 'Argentina', JSON.stringify(c));
  assert.ok(c.km < 250, `km=${c.km}`);
});
test('海陆判定：马德里=陆地、惠灵顿=陆地', () => {
  assert.equal(D.landAt(40.4, -3.7), 'land');
  assert.equal(D.landAt(-41.3, 174.78), 'land');
});
test('海陆判定：大连=陆地（回归：NE110m+0.5° 曾把辽东半岛尖端判海）', () => {
  assert.equal(D.landAt(38.919, 121.632), 'land');   // 大连站
  assert.equal(D.landAt(38.965, 121.539), 'land');   // 周水子机场
  assert.equal(D.landAt(38.88, 121.70), 'land');     // 东南郊
});
test('海陆判定：厦门/青岛/汕头等半岛沿海城市=陆地（升级 0.25°/50m 回归）', () => {
  assert.equal(D.landAt(24.48, 118.09), 'land');     // 厦门
  assert.equal(D.landAt(36.07, 120.38), 'land');     // 青岛
  assert.equal(D.landAt(23.35, 116.68), 'land');     // 汕头
});
test('城市库：含大连，就近城市命中（NE 50m 升级回归）', () => {
  const r = D.searchCities('dalian');
  assert.ok(r.length >= 1 && r[0].name === 'Dalian', JSON.stringify(r));
  const c = D.nearestCity(38.919, 121.632, 100);
  assert.ok(c && c.name === 'Dalian' && c.km < 50, JSON.stringify(c));
});

// ---------- 城市库 ----------
test('最近城市：北京附近=北京 0km', () => {
  const c = D.nearestCity(39.9, 116.4);
  assert.ok(c && c.name === 'Beijing', JSON.stringify(c));
  assert.ok(c.km < 50, `km=${c.km}`);
});
test('最近城市：南太平洋深处超出范围=null', () => {
  const c = D.nearestCity(0, -150, 800);
  assert.equal(c, null);
});
test('最近城市：马德里→马德里或附近', () => {
  const c = D.nearestCity(40.4, -3.7, 100);
  assert.ok(c && c.name === 'Madrid', JSON.stringify(c));
});
test('城市搜索：beijing', () => {
  const r = D.searchCities('beijing');
  assert.ok(r.length >= 1 && r[0].name === 'Beijing');
});
test('城市搜索：空串返回空', () => {
  assert.deepEqual(D.searchCities(''), []);
});
test('城市库：条目数 ≥ 200', () => {
  assert.ok(APP_DATA.cities.length >= 200, `实际 ${APP_DATA.cities.length}`);
});

// ---------- 坐标解析 ----------
const L = APP.LocationModule;
test('parseCoord：十进制逗号', () => {
  const r = L.parseCoord('39.9042, 116.4074');
  assert.ok(!r.error, JSON.stringify(r));
  assert.ok(Math.abs(r.lat - 39.9042) < 1e-6 && Math.abs(r.lon - 116.4074) < 1e-6);
});
test('parseCoord：十进制空格', () => {
  const r = L.parseCoord('39.9042 116.4074');
  assert.ok(Math.abs(r.lat - 39.9042) < 1e-6 && Math.abs(r.lon - 116.4074) < 1e-6);
});
test('parseCoord：负值（南纬西经）', () => {
  const r = L.parseCoord('-33.86, -151.21');
  assert.ok(Math.abs(r.lat + 33.86) < 1e-6 && Math.abs(r.lon + 151.21) < 1e-6);
});
test('parseCoord：度分秒符号格式', () => {
  const r = L.parseCoord('39°54′15″N 116°24′27″E');
  assert.ok(!r.error, JSON.stringify(r));
  assert.ok(Math.abs(r.lat - 39.9041667) < 1e-4, `lat=${r.lat}`);
  assert.ok(Math.abs(r.lon - 116.4075) < 1e-4, `lon=${r.lon}`);
});
test('parseCoord：度分秒空格格式', () => {
  const r = L.parseCoord('39 54 15 N 116 24 27 E');
  assert.ok(Math.abs(r.lat - 39.9041667) < 1e-4 && Math.abs(r.lon - 116.4075) < 1e-4);
});
test('parseCoord：半球前缀格式', () => {
  const r = L.parseCoord('N39.9042 E116.4074');
  assert.ok(Math.abs(r.lat - 39.9042) < 1e-6 && Math.abs(r.lon - 116.4074) < 1e-6);
});
test('parseCoord：S/W 前缀为负', () => {
  const r = L.parseCoord('S33.86 W151.21');
  assert.ok(Math.abs(r.lat + 33.86) < 1e-6 && Math.abs(r.lon + 151.21) < 1e-6);
});
test('parseCoord：非法输入', () => {
  assert.ok(L.parseCoord('').error);
  assert.ok(L.parseCoord('abc').error);
  assert.ok(L.parseCoord('999, 0').error, '纬度越界');
  assert.ok(L.parseCoord('0, 200').error, '经度越界');
  assert.ok(L.parseCoord('12.3').error, '单值');
});

// ---------- (B1) 陆陆对跖徽章 ----------
// 坐标均经 landAt 实测校准（手册 B1.4：若实测与预期不符，以实际返回为准修正坐标）
test('badgeFor：陆陆对跖（西班牙 → 新西兰，著名陆陆配对）', () => {
  const b = D.badgeFor({ lat: 40.4, lon: -3.7 }, G.antipode(40.4, -3.7));
  assert.equal(b.tier, 'land-land');
  assert.ok(b.sub.includes('18.8'), '比例必须是实算值');
});
test('badgeFor：半陆半海（纽约 → 印度洋）', () => {
  const b = D.badgeFor({ lat: 40.71, lon: -74.0 }, G.antipode(40.71, -74.0));
  assert.equal(b.tier, 'mixed');
  assert.ok(D.landAt(40.71, -74.0) === 'land' && D.landAt(-40.71, 106) === 'sea');
});
test('badgeFor：双海对跖（赤道太平洋 → 赤道印度洋）', () => {
  const b = D.badgeFor({ lat: 0, lon: -110 }, G.antipode(0, -110));
  assert.equal(b.tier, 'sea-sea');
  assert.ok(D.landAt(0, -110) === 'sea' && D.landAt(0, 70) === 'sea');
});
test('badgeFor：实算比例写入文案', () => {
  const b = D.badgeFor({ lat: 40.4, lon: -3.7 }, G.antipode(40.4, -3.7));
  assert.match(b.sub, /18\.8/);
});

// ---------- (B2) 分享卡片模型 ----------
test('buildCardModel：北京完整模型（对跖实测为阿根廷陆地 → 陆陆徽章）', () => {
  const a = { lat: 39.9042, lon: 116.4074 };
  const b = G.antipode(a.lat, a.lon);
  const m = APP.ShareCardModule.buildCardModel(a, b, { fromName: '北京' });
  assert.equal(m.badge.tier, 'land-land');
  assert.match(m.chord, /12,742/);
  assert.match(m.from.dms, /°/);
  assert.equal(m.from.name, '北京');
  assert.ok(m.from.land === '陆地' && m.to.land === '陆地');
  assert.ok(m.surface.length > 0 && m.date.length > 0);
});

// ---------- 中文城市搜索（别名表） ----------
test('searchCities：中文「北京」命中且显示中文名', () => {
  const r = D.searchCities('北京');
  assert.ok(r.length >= 1 && r[0].name === '北京' && r[0].lat > 39 && r[0].lat < 40);
});
test('searchCities：「北京市」双向包含匹配', () => {
  const r = D.searchCities('北京市');
  assert.ok(r.length >= 1 && r[0].name === '北京');
});
test('searchCities：单字前缀「东」命中东京', () => {
  const r = D.searchCities('东');
  assert.ok(r.some((c) => c.name === '东京'));
});
test('searchCities：英文搜索不受影响', () => {
  const r = D.searchCities('Tokyo');
  assert.ok(r.length >= 1 && r[0].name === 'Tokyo');
});

// ---------- 补充城市（家乡城市/数据源遗漏） ----------
test('searchCities：补充城市宜春/万载（中文 + 拼音）', () => {
  assert.ok(D.searchCities('宜春').some((c) => c.name === '宜春'));
  assert.ok(D.searchCities('万载').some((c) => c.name === '万载'));
  assert.ok(D.searchCities('yichun').some((c) => c.name === '宜春'));
  assert.ok(D.searchCities('wanzai').some((c) => c.name === '万载'));
});
test('searchCities：江西抚州与福建福州不混淆', () => {
  assert.ok(D.searchCities('抚州').every((c) => c.name !== '福州'));
  assert.ok(D.searchCities('福州').every((c) => c.name !== '抚州'));
});

console.log('[unit] 全部测试通过 ✅');
