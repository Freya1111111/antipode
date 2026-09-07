/**
 * DataModule —— 内置数据加载与查询
 *   - 海陆位图（0.25° 分辨率，位编码，LSB-first；NE 50m 派生）
 *   - 城市库（NE 50m populated places 派生，约 1250 城）
 * 依赖：APP.GeoModule（surfaceKm）
 */
window.APP = window.APP || {};
APP.DataModule = (function () {
  'use strict';

  const RES = 0.25;
  const COLS = 1440;
  const ROWS = 720;

  let landmask = null;   // Uint8Array，位图字节
  let cities = [];       // [{n,c,la,lo,p}]

  /** base64 → 二进制字符串（浏览器 atob / node Buffer 兼容） */
  function b64ToBinary(b64) {
    if (typeof atob === 'function') return atob(b64);
    return Buffer.from(b64, 'base64').toString('binary');
  }

  /** 初始化（data = window.APP_DATA） */
  function init(data) {
    const bin = b64ToBinary(data.landmaskB64);
    landmask = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) landmask[i] = bin.charCodeAt(i);
    cities = data.cities || [];
    return { landBytes: landmask.length, cities: cities.length };
  }

  /** 海陆判定：'land' | 'sea' */
  function landAt(lat, lon) {
    if (!landmask) return 'sea';
    const col = Math.max(0, Math.min(COLS - 1, Math.floor((lon + 180) / RES)));
    const row = Math.max(0, Math.min(ROWS - 1, Math.floor((lat + 90) / RES)));
    const bit = row * COLS + col;
    return (landmask[bit >> 3] >> (bit & 7)) & 1 ? 'land' : 'sea';
  }

  /** 最近城市（球面距离），maxKm 内无城市返回 null */
  function nearestCity(lat, lon, maxKm) {
    const limit = maxKm || 800;
    let best = null;
    for (const c of cities) {
      const d = APP.GeoModule.surfaceKm({ lat, lon }, { lat: c.la, lon: c.lo });
      if (d <= limit && (!best || d < best.km)) {
        best = { name: c.n, country: c.c, km: Math.round(d) };
      }
    }
    return best;
  }

  /** 城市名搜索（子串匹配，最多 8 条） */
  function searchCities(q) {
    const s = String(q || '').trim().toLowerCase();
    if (!s) return [];
    return cities
      .filter((c) => c.n.toLowerCase().includes(s))
      .slice(0, 8)
      .map((c) => ({ name: c.n, country: c.c, lat: c.la, lon: c.lo, pop: c.p }));
  }

  /** 按人口取前 n 个大城市（3D 城市节点用） */
  function topCities(n) {
    const limit = n || 14;
    return [...cities]
      .sort((a, b) => (b.p || 0) - (a.p || 0))
      .slice(0, limit)
      .map((c) => ({ name: c.n, country: c.c, lat: c.la, lon: c.lo, pop: c.p }));
  }

  // (B1) 陆陆对跖徽章：文案中的比例为 tools/compute-landland.mjs 对 0.25° 位图的实算值（18.82%），
  // 措辞口径 = "陆地面积中其对面也是陆地的比例"（手册 D5），勿改回估算值。
  const LANDLAND_PCT = '18.8';
  function badgeFor(a, b) {
    const la = landAt(a.lat, a.lon), lb = landAt(b.lat, b.lon);
    if (la === 'land' && lb === 'land') {
      return { tier: 'land-land', emoji: '🏆', title: '陆陆对跖 · 天选之点', sub: `全球陆地中仅约 ${LANDLAND_PCT}% 有此配置` };
    }
    if (la === 'land' || lb === 'land') {
      return { tier: 'mixed', emoji: '🥈', title: '半陆半海', sub: '一半安家，一半游泳' };
    }
    return { tier: 'sea-sea', emoji: '🌊', title: '双海对跖', sub: '纯潜水局，挖到头也是海' };
  }

  return { init, landAt, nearestCity, searchCities, topCities, badgeFor, RES, COLS, ROWS };
})();
