/**
 * LocationModule —— 定位能力
 *   1. parseCoord    坐标解析（十进制 / 度分秒，校验归一化）
 *   2. fromBrowser   浏览器 Geolocation（我的位置）
 *   3. searchPlaces  地名搜索：内置城市库 + Nominatim 在线增强（合并去重）
 *   4. reverseName   反查地名：Nominatim 在线 + 最近城市降级
 * 依赖：APP.DataModule
 */
window.APP = window.APP || {};
APP.LocationModule = (function () {
  'use strict';

  const D = () => APP.DataModule;
  const GEO_API = 'https://nominatim.openstreetmap.org';
  const NOMINATIM_INTERVAL = 1200; // ms，遵守 1 req/s 配额
  const NOMINATIM_TIMEOUT = 8000;  // ms，超时自动降级（AbortController）
  const CACHE_MAX = 100;

  // ---------- 缓存（内存 LRU + localStorage 持久化） ----------
  const CACHE_KEY = 'antipode:geocode';
  let memCache = new Map(); // key -> {t, v}
  let lastReq = 0;

  function loadPersist() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) memCache = new Map(JSON.parse(raw).map(([k, v]) => [k, { t: Date.now(), v }]));
    } catch (e) { memCache = new Map(); } // localStorage 不可用/损坏 → 内存态
  }
  function persist() {
    try {
      const arr = [...memCache.entries()].slice(-CACHE_MAX).map(([k, e]) => [k, e.v]);
      localStorage.setItem(CACHE_KEY, JSON.stringify(arr));
    } catch (e) { /* 容量/隐私模式：静默丢弃，不影响主功能 */ }
  }
  function cacheGet(key) {
    const e = memCache.get(key);
    if (e) { memCache.delete(key); memCache.set(key, e); return e.v; }
    return undefined;
  }
  function cacheSet(key, v) {
    if (memCache.size >= CACHE_MAX) memCache.delete(memCache.keys().next().value);
    memCache.set(key, { t: Date.now(), v });
    persist();
  }

  // ---------- 工具 ----------
  function normQuery(s) {
    // 归一化查询串：小写、去空白、全角转半角
    return String(s || '').trim().toLowerCase()
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/\s+/g, ' ');
  }
  function clampLat(l) { return Math.max(-90, Math.min(90, l)); }
  function normLon(l) { let x = l; while (x > 180) x -= 360; while (x < -180) x += 360; return x; }

  async function fetchJSON(url) {
    const now = Date.now();
    const wait = NOMINATIM_INTERVAL - (now - lastReq);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastReq = Date.now();
    // 超时控制：极端网络下 8s 未响应即中止，走调用方降级路径
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), NOMINATIM_TIMEOUT);
    try {
      // 合规：Nominatim 要求 ≥1 req/s（已节流）；浏览器无法自定义 User-Agent
      //（fetch 禁止覆盖受限头，平台限制），Accept-Language 已按条款设置
      const resp = await fetch(url, {
        headers: { 'Accept-Language': 'zh-CN' },
        signal: ctrl.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- 1. 坐标解析 ----------
  /**
   * 支持格式：
   *   十进制   "39.9042, 116.4074" | "39.9042 116.4074" | "-33.86, -151.21"
   *   度分秒   "39°54′15″N 116°24′27″E" | "39 54 15 N 116 24 27 E" | "N39°54'15\" E116°24'27\""
   * 返回 { lat, lon } 或 { error: '中文提示' }
   */
  function parseCoord(input) {
    const s = String(input || '').trim();
    if (!s) return { error: '请输入坐标' };

    // 度分秒：含 °/度 符号或空格分隔 + N/S/E/W 半球字母
    const SEP = '(?:\\s*[°º度]\\s*|\\s+)';
    const dmsRe = new RegExp(
      '^\\s*([+-]?\\d+(?:\\.\\d+)?)' + SEP +
      '(?:(\\d+(?:\\.\\d+)?)\\s*[\'′分]?\\s*)?' +
      '(?:(\\d+(?:\\.\\d+)?)\\s*["″秒]?\\s*)?' +
      '([NSEWnsew])\\s*[,，;；\\s]+\\s*' +
      '([+-]?\\d+(?:\\.\\d+)?)' + SEP +
      '(?:(\\d+(?:\\.\\d+)?)\\s*[\'′分]?\\s*)?' +
      '(?:(\\d+(?:\\.\\d+)?)\\s*["″秒]?\\s*)?' +
      '([NSEWnsew])\\s*$');
    const dmsMatch = s.match(dmsRe);
    if (dmsMatch) {
      const [, d1, m1 = 0, s1 = 0, h1, d2, m2 = 0, s2 = 0, h2] = dmsMatch;
      let lat = (+d1) + (+m1) / 60 + (+s1) / 3600;
      let lon = (+d2) + (+m2) / 60 + (+s2) / 3600;
      if (h1.toUpperCase() === 'S') lat = -lat;
      if (h2.toUpperCase() === 'W') lon = -lon;
      return valid(lat, lon);
    }

    // 带 N/S/E/W 前缀（如 "N39.9042 E116.4074"）
    const hem = s.match(/^\s*([NSEWnsew])\s*([+-]?\d+(?:\.\d+)?)\s*[,，;；\s]+\s*([NSEWnsew])\s*([+-]?\d+(?:\.\d+)?)\s*$/);
    if (hem) {
      let lat = +hem[2], lon = +hem[4];
      if (hem[1].toUpperCase() === 'S') lat = -lat;
      if (hem[3].toUpperCase() === 'W') lon = -lon;
      return valid(lat, lon);
    }

    // 纯数字对（逗号/空格/分号分隔）
    const pair = s.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*[,，;；\s]+\s*([+-]?\d+(?:\.\d+)?)\s*$/);
    if (pair) {
      return valid(+pair[1], +pair[2]);
    }

    return { error: '无法识别的坐标格式。示例：39.9042, 116.4074 或 39°54′15″N 116°24′27″E' };
  }
  function valid(lat, lon) {
    if (!isFinite(lat) || !isFinite(lon)) return { error: '坐标不是有效数字' };
    if (lat < -90 || lat > 90) return { error: `纬度 ${lat} 超出范围 [-90, 90]` };
    if (lon < -180 || lon > 180) return { error: `经度 ${lon} 超出范围 [-180, 180]` };
    return { lat: clampLat(lat), lon: normLon(lon) };
  }

  // ---------- 2. 我的位置 ----------
  function fromBrowser() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({ error: '当前浏览器不支持定位' });
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy }),
        (err) => {
          const msg = {
            1: '定位被拒绝：请在浏览器地址栏允许位置权限',
            2: '定位失败：无法获取当前位置',
            3: '定位超时，请重试',
          }[err.code] || '定位失败';
          resolve({ error: msg });
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    });
  }

  // ---------- 3. 地名搜索（内置 + 在线增强） ----------
  async function searchPlaces(q) {
    const query = normQuery(q);
    if (!query) return [];
    const key = `search:${query}`;
    const cached = cacheGet(key);
    if (cached) return cached;

    const local = D().searchCities(query); // 内置（离线可用）
    let online = [];
    try {
      const url = `${GEO_API}/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
      const rows = await fetchJSON(url);
      online = rows.map((r) => ({
        place_id: r.place_id,
        name: r.display_name,
        lat: parseFloat(r.lat),
        lon: parseFloat(r.lon),
        online: true,
      }));
    } catch (e) { /* 在线失败 → 纯内置降级 */ }

    // 合并去重：内置在前；在线结果与内置同名（近似）时去重
    const merged = [];
    const seen = new Set();
    for (const c of local) {
      const k = `${c.name}|${c.lat.toFixed(2)}|${c.lon.toFixed(2)}`;
      if (!seen.has(k)) { seen.add(k); merged.push({ name: c.name, sub: c.country, lat: c.lat, lon: c.lon, online: false }); }
    }
    for (const o of online) {
      const k = `${o.name}|${o.lat.toFixed(2)}|${o.lon.toFixed(2)}`;
      if (!seen.has(k) && merged.length < 8) { seen.add(k); merged.push({ name: o.name, sub: '在线地名', lat: o.lat, lon: o.lon, online: true }); }
    }
    if (merged.length) cacheSet(key, merged);
    return merged.slice(0, 8);
  }

  // ---------- 4. 反查地名 ----------
  async function reverseName(lat, lon) {
    const key = `rev:${lat.toFixed(4)},${lon.toFixed(4)}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    let name = null;
    try {
      const url = `${GEO_API}/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`;
      const r = await fetchJSON(url);
      if (r && r.display_name) name = r.display_name;
    } catch (e) { /* 在线失败 → 降级 */ }
    if (!name) {
      const near = D().nearestCity(lat, lon, 500);
      name = near ? `${near.name}附近（${near.country}）` : '（公海/无人区附近无大城市）';
    }
    cacheSet(key, name);
    return name;
  }

  loadPersist();

  return { parseCoord, fromBrowser, searchPlaces, reverseName };
})();
