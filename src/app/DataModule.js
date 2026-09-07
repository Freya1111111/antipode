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

  /** 城市名搜索（子串匹配 + 中文别名，最多 8 条）
   *  背景：NE 数据源无中文名，中文输入原先必然落空 → 内置中文别名表（英文名均已对照 data.js 实测） */
  const ZH_ALIAS = {
    '北京': 'Beijing', '上海': 'Shanghai', '广州': 'Guangzhou', '深圳': 'Shenzhen', '天津': 'Tianjin',
    '重庆': 'Chongqing', '成都': 'Chengdu', '杭州': 'Hangzhou', '武汉': 'Wuhan', '西安': 'Xian',
    '南京': 'Nanjing', '苏州': 'Suzhou', '香港': 'Hong Kong', '澳门': 'Macau', '台北': 'Taipei',
    '高雄': 'Kaohsiung', '哈尔滨': 'Harbin', '长春': 'Changchun', '沈阳': 'Shenyeng', '大连': 'Dalian',
    '青岛': 'Qingdao', '济南': 'Jinan', '郑州': 'Zhengzhou', '合肥': 'Hefei', '福州': 'Fuzhou',
    '厦门': 'Xiamen', '长沙': 'Changsha', '南昌': 'Nanchang', '南宁': 'Nanning', '贵阳': 'Guiyang',
    '昆明': 'Kunming', '拉萨': 'Lhasa', '兰州': 'Lanzhou', '银川': 'Yinchuan', '西宁': 'Xining',
    '呼和浩特': 'Hohhot', '石家庄': 'Shijiazhuang', '太原': 'Taiyuan', '宁波': 'Ningbo', '无锡': 'Wuxi',
    '东京': 'Tokyo', '首尔': 'Seoul', '平壤': 'Pyongyang', '乌兰巴托': 'Ulaanbaatar', '河内': 'Hanoi',
    '金边': 'Phnom Penh', '万象': 'Vientiane', '曼谷': 'Bangkok', '仰光': 'Yangon', '吉隆坡': 'Kuala Lumpur',
    '新加坡': 'Singapore', '雅加达': 'Jakarta', '马尼拉': 'Manila', '新德里': 'New Delhi', '孟买': 'Mumbai',
    '加尔各答': 'Kolkata', '达卡': 'Dhaka', '卡拉奇': 'Karachi', '科伦坡': 'Colombo', '加德满都': 'Kathmandu',
    '德黑兰': 'Tehran', '巴格达': 'Baghdad', '利雅得': 'Riyadh', '迪拜': 'Dubai', '伊斯坦布尔': 'Istanbul',
    '纽约': 'New York', '洛杉矶': 'Los Angeles', '旧金山': 'San Francisco', '芝加哥': 'Chicago',
    '多伦多': 'Toronto', '温哥华': 'Vancouver', '墨西哥城': 'Mexico City', '哈瓦那': 'Havana',
    '伦敦': 'London', '巴黎': 'Paris', '柏林': 'Berlin', '罗马': 'Rome', '马德里': 'Madrid',
    '巴塞罗那': 'Barcelona', '阿姆斯特丹': 'Amsterdam', '苏黎世': 'Zürich', '日内瓦': 'Geneva',
    '维也纳': 'Vienna', '布拉格': 'Prague', '雅典': 'Athens', '里斯本': 'Lisbon', '都柏林': 'Dublin',
    '米兰': 'Milan', '慕尼黑': 'Munich', '法兰克福': 'Frankfurt', '曼彻斯特': 'Manchester',
    '爱丁堡': 'Edinburgh', '斯德哥尔摩': 'Stockholm', '奥斯陆': 'Oslo', '赫尔辛基': 'Helsinki',
    '华沙': 'Warsaw', '布达佩斯': 'Budapest', '基辅': 'Kyiv', '布加勒斯特': 'Bucharest', '莫斯科': 'Moscow',
    '开罗': 'Cairo', '开普敦': 'Cape Town', '约翰内斯堡': 'Johannesburg', '内罗毕': 'Nairobi',
    '拉各斯': 'Lagos', '悉尼': 'Sydney', '墨尔本': 'Melbourne', '奥克兰': 'Auckland',
    '惠灵顿': 'Wellington', '布宜诺斯艾利斯': 'Buenos Aires', '圣保罗': 'São Paulo',
    '里约热内卢': 'Rio de Janeiro', '利马': 'Lima', '圣地亚哥': 'Santiago',
  };
  function searchCities(q) {
    const s = String(q || '').trim().toLowerCase();
    if (!s) return [];
    const out = [];
    const seen = new Set();
    const push = (c, zh) => {
      if (seen.has(c.n) || out.length >= 8) return;
      seen.add(c.n);
      out.push({ name: zh || c.n, country: c.c, lat: c.la, lon: c.lo, pop: c.p });
    };
    // 中文别名命中 → 显示中文名
    for (const key in ZH_ALIAS) {
      if (key.includes(s) || s.includes(key)) {
        const c = cities.find((x) => x.n === ZH_ALIAS[key]);
        if (c) push(c, key);
      }
    }
    // 英文子串匹配
    for (const c of cities) {
      if (c.n.toLowerCase().includes(s)) push(c);
    }
    return out;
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
