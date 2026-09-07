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
  // v2：中文别名表上线后旧缓存全是英文名/缺熔断语义，升版本让旧缓存整体失效（2026-09-07）
  const CACHE_KEY = 'antipode:geocode:v2';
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

  // ---------- Nominatim 熔断器（国内网络下该域名常被重置，ERR_CONNECTION_CLOSED） ----------
  // 连续失败 ≥2 次 → 本会话内跳过所有 Nominatim 请求（搜索/反查均走离线降级）；
  // 成功一次即复位。避免每次搜索都空耗请求 + 控制台刷屏。
  const NOMI_FAIL_LIMIT = 2;
  let nomiFailCount = 0;
  let nomiDisabled = false;

  function nominatimJSON(url) {
    if (nomiDisabled) return Promise.reject(new Error('nominatim 熔断中（本会话跳过在线增强）'));
    return fetchJSON(url).then(
      (data) => { nomiFailCount = 0; return data; },
      (e) => {
        nomiFailCount += 1;
        if (nomiFailCount >= NOMI_FAIL_LIMIT) {
          nomiDisabled = true;
          console.warn('[antipode] Nominatim 连续失败，本会话已停用在线地名增强（离线功能不受影响）');
        }
        throw e;
      }
    );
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

  // ---------- 2. 我的位置（浏览器定位失败时回退到网络 IP 多源粗略定位） ----------
  const IP_TIMEOUT = 6000;
  const IP_ACCURACY_GOOD = 20000; // 多源一致（互相 <120km）→ 较高可信（仍为城市级）
  const IP_ACCURACY_POOR = 60000; // 单源/多源分歧 → 仅城市级、仅供参考
  const IP_CLUSTER_KM = 120;      // 判定为「同一位置」的聚类半径

  function geoDistanceKm(a, b) {
    // Haversine，半径 6371km
    const R = 6371, toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
    const s = Math.sin(dLat / 2) ** 2
            + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  // IP 多源定位：https 优先；http 源在 https 页面会被 Mixed-Content 拦截，故仅在 http 场景启用
  function ipProviders() {
    return [
      {
        name: 'ipwho.is',
        getURL: () => 'https://ipwho.is/',
        pick: (j) => j && j.success !== false && isFinite(j.latitude) && isFinite(j.longitude)
          ? { lat: +j.latitude, lon: +j.longitude, city: j.city, ip: j.ip || '', isV6: String(j.ip || '').includes(':') }
          : null,
      },
      {
        name: 'ipinfo.io',
        getURL: () => 'https://ipinfo.io/json',
        pick: (j) => j && j.loc && /^[\-\d.,]+$/.test(j.loc)
          ? (() => { const [la, lo] = j.loc.split(',').map(Number);
              if (isFinite(la) && isFinite(lo) && la >= -90 && la <= 90 && lo >= -180 && lo <= 180) {
                return { lat: la, lon: lo, city: j.city, ip: j.ip || '', isV6: String(j.ip || '').includes(':') };
              }
              return null; })()
          : null,
      },
      {
        // 免费版仅支持 http（https 会触发 Mixed-Content），仅 http 页面使用，作为额外交叉校验
        name: 'ip-api.com',
        getURL: () => (location.protocol === 'https:' ? null : 'http://ip-api.com/json/?fields=status,country,regionName,city,lat,lon,isp,query,timezone'),
        pick: (j) => j && j.status === 'success' && isFinite(j.lat) && isFinite(j.lon)
          ? { lat: +j.lat, lon: +j.lon, city: j.city, ip: j.query || '', isV6: String(j.query || '').includes(':') }
          : null,
      },
      {
        name: 'ip.sb',
        getURL: () => 'https://api.ip.sb/geoip',
        pick: (j) => j && isFinite(j.latitude) && isFinite(j.longitude)
          ? { lat: +j.latitude, lon: +j.longitude, city: j.city, ip: j.ip || '', isV6: String(j.ip || '').includes(':') }
          : null,
      },
    ];
  }

  async function ipFetch(provider) {
    const url = provider.getURL();
    if (!url) return null;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), IP_TIMEOUT);
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!resp.ok) return null;
      const j = await resp.json();
      const p = provider.pick(j);
      if (p && p.lat >= -90 && p.lat <= 90 && p.lon >= -180 && p.lon <= 180) return { ...p, name: provider.name };
      return null;
    } catch (e) { return null; }
  }

  // 多源聚类合并：排除 IPv6（IPv6 地理定位通常极差），优先取彼此接近的簇；无一致簇时用中位数并标低可信
  function mergeIps(points) {
    const noV6 = points.filter((p) => !p.isV6);
    const pool = noV6.length ? noV6 : points;
    if (!pool.length) return null;

    let best = null, bestN = 0;
    for (const p of pool) {
      const group = pool.filter((q) => geoDistanceKm(p, q) <= IP_CLUSTER_KM);
      if (group.length > bestN) { bestN = group.length; best = group; }
    }
    if (best && bestN >= 2) {
      const lat = best.reduce((s, q) => s + q.lat, 0) / bestN;
      const lon = best.reduce((s, q) => s + q.lon, 0) / bestN;
      return { lat, lon, confidence: Math.min(1, bestN / pool.length + 0.1), sources: bestN, accuracy: IP_ACCURACY_GOOD };
    }

    // 无一致簇（移动网络 IP 常被各库判到不同城市）→ 用中位数，标注低可信，引导用户点击地图微调
    const lats = pool.map((p) => p.lat).sort((a, b) => a - b);
    const lons = pool.map((p) => p.lon).sort((a, b) => a - b);
    const mid = (arr) => arr[Math.floor(arr.length / 2)];
    return { lat: mid(lats), lon: mid(lons), confidence: 0.25, sources: pool.length, accuracy: IP_ACCURACY_POOR };
  }

  async function ipLocate() {
    const results = await Promise.all(ipProviders().map(ipFetch));
    const points = results.filter(Boolean);
    if (!points.length) return null;
    const m = mergeIps(points);
    if (!m) return null;
    const high = m.confidence >= 0.5;
    return {
      lat: m.lat, lon: m.lon,
      accuracy: m.accuracy, source: 'IP',
      confidence: m.confidence, sources: m.sources,
      note: high
        ? `网络定位（${m.sources} 个源一致，城市级）`
        : `网络定位（仅城市级，多源分歧·点击地图微调）`,
    };
  }

  // 基于 watchPosition 收敛：等待精度最好的一次（GPS/基站/Wi-Fi 混合），避免一次粗读数直接命中
  function getBetterPosition() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({ unsupported: true });
      let best = null, done = false, watchId = null, code = null;
      const finish = (r) => { if (done) return; done = true; if (watchId !== null) navigator.geolocation.clearWatch(watchId); resolve(r); };
      const timer = setTimeout(() => finish(best || { code: code || 3 }), 9000); // 总超时 9s
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const c = pos.coords;
          if (!isFinite(c.latitude) || !isFinite(c.longitude)) return;
          const acc = isFinite(c.accuracy) ? c.accuracy : Infinity;
          if (!best || acc < best.accuracy) best = { lat: c.latitude, lon: c.longitude, accuracy: acc };
          if (best.accuracy <= 100) finish(best); // 精度足够立即收束
        },
        (err) => { code = err && err.code; clearTimeout(timer); finish(best || { code: code || 2 }); },
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 0 }
      );
    });
  }

  async function fromBrowser() {
    // 1) 浏览器/系统定位（最准，GPS/基站/Wi-Fi 混合），失败则降级
    const g = await getBetterPosition();
    if (g && isFinite(g.lat)) return { ...g, source: 'GPS' };
    // 2) 网络 IP 多源粗略定位（城市级）兜底
    const ip = await ipLocate();
    if (ip) return ip;
    // 3) 都失败 → 明确错误
    const msg = (g && g.code) ? {
      1: '定位被拒绝：请在浏览器地址栏允许位置权限',
      2: '定位失败：无法获取当前位置（桌面端常因无 GPS 或系统定位未开启）',
      3: '定位超时，请重试',
    }[g.code] : '当前浏览器不支持定位';
    return { error: msg || '定位失败' };
  }

  // ---------- 3. 地名搜索（内置 + 在线增强） ----------
  async function searchPlaces(q) {
    const query = normQuery(q);
    if (!query) return [];
    const key = `search:${query}`;
    const cached = cacheGet(key);
    if (cached) return cached;

    const local = D().searchCities(query); // 内置（离线可用）
    // 在线增强仅在本地结果不足时尝试（本地已足够 → 不空耗请求；熔断后直接跳过）
    if (nomiDisabled || local.length >= 5) return local.slice(0, 8);
    let online = [];
    try {
      const url = `${GEO_API}/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
      const rows = await nominatimJSON(url);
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
      const r = await nominatimJSON(url);
      if (r && r.display_name) name = r.display_name;
    } catch (e) { /* 在线失败/熔断 → 降级 */ }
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
