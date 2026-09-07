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

  /** 补充城市：NE 数据源遗漏、但定位/徽章场景常见的城市（坐标为城市中心近似值；py = 拼音搜索键） */
  const EXTRA_CITIES = [
    { n: '宜春', py: 'yichun', c: '中国', la: 27.7955, lo: 114.3836, p: 500 },
    { n: '万载', py: 'wanzai', c: '中国', la: 27.8238, lo: 114.4455, p: 100 },
    { n: '上饶', py: 'shangrao', c: '中国', la: 28.4551, lo: 117.9433, p: 600 },
    { n: '抚州', py: 'fuzhou-jx', c: '中国', la: 27.9821, lo: 116.3582, p: 500 },
    { n: '吉安', py: 'jian', c: '中国', la: 27.1138, lo: 114.9863, p: 400 },
    { n: '赣州', py: 'ganzhou', c: '中国', la: 25.8309, lo: 114.9351, p: 800 },
    { n: '景德镇', py: 'jingdezhen', c: '中国', la: 29.2688, lo: 117.1795, p: 600 },
    { n: '九江', py: 'jiujiang', c: '中国', la: 29.7052, lo: 116.0007, p: 800 },
    { n: '新余', py: 'xinyu', c: '中国', la: 27.8175, lo: 114.9175, p: 400 },
    { n: '鹰潭', py: 'yingtan', c: '中国', la: 28.2600, lo: 117.0694, p: 300 },
    { n: '佛山', py: 'foshan', c: '中国', la: 23.0219, lo: 113.1219, p: 900 },
    { n: '珠海', py: 'zhuhai', c: '中国', la: 22.2710, lo: 113.5767, p: 800 },
    { n: '海口', py: 'haikou', c: '中国', la: 20.0442, lo: 110.3417, p: 900 },
  ];

  /** 初始化（data = window.APP_DATA） */
  function init(data) {
    const bin = b64ToBinary(data.landmaskB64);
    landmask = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) landmask[i] = bin.charCodeAt(i);
    cities = (data.cities || []).concat(EXTRA_CITIES);   // 合并补充城市（含中文名，可直接命中中文搜索）
    // 预计算小写英文名，避免搜索时每次全表 toLowerCase
    for (const c of cities) c._nl = (c.py || c.n).toLowerCase();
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
  // ===== 中国：数据中全部 96 城全覆盖 =====
  '厦门': 'Xiamen', '南充': 'Nanchong', '内江': 'Neijiang', '南阳': 'Nanyang', '介休': 'Jinxi',
  '烟台': 'Yantai', '枣庄': 'Zaozhuang', '苏州': 'Suzhou', '徐州': 'Xuzhou', '无锡': 'Wuxi',
  '吉林': 'Jilin', '张掖': 'Zhangye', '武威': 'Wuwei', '敦煌': 'Dunhuang', '天水': 'Tianshui',
  '都兰': 'Dulan', '格尔木': 'Golmud', '榆林': 'Yulin', '百色': 'Bose', '梧州': 'Wuzhou',
  '六盘水': 'Liupanshui', '泉州': 'Quanzhou', '合肥': 'Hefei', '湛江': 'Zhanjiang', '韶关': 'Shaoguan',
  '日喀则': 'Xigaze', '莎车': 'Shache', '伊宁': 'Yining', '阿勒泰': 'Altay', '石嘴山': 'Shizuishan',
  '安康': 'Ankang', '侯马': 'Houma', '岳阳': 'Yueyang', '衡阳': 'Hengyang', '绵阳': 'Mianyang',
  '西昌': 'Xichang', '保山': 'Baoshan', '个旧': 'Gejiu', '石家庄': 'Shijiazhuang', '邯郸': 'Handan',
  '鞍山': 'Anshan', '大连': 'Dalian', '青岛': 'Qingdao', '临沂': 'Linyi', '淮阴': 'Huaiyin',
  '温州': 'Wenzhou', '宁波': 'Ningbo', '通辽': 'Tongliao', '呼和浩特': 'Hohhot', '赤峰': 'Chifeng',
  '乌兰浩特': 'Ulan Hot', '海拉尔': 'Hailar', '佳木斯': 'Jiamusi', '北安': "Bei'an", '大庆': 'Daqing',
  '鸡西': 'Jixi', '嘉峪关': 'Jiayuguan', '西宁': 'Xining', '桂林': 'Guilin', '淮南': 'Huainan',
  '汕头': 'Shantou', '拉萨': 'Lhasa', '哈密': 'Hami', '和田': 'Hotan', '喀什': 'Kashgar',
  '银川': 'Yinchuan', '萍乡': 'Pingxiang', '齐齐哈尔': 'Qiqihar', '深圳': 'Shenzhen', '淄博': 'Zibo',
  '兰州': 'Lanzhou', '南宁': 'Nanning', '贵阳': 'Guiyang', '重庆': 'Chongqing', '福州': 'Fuzhou',
  '广州': 'Guangzhou', '东莞': 'Dongguan', '西安': 'Xian', '太原': 'Taiyuan', '武汉': 'Wuhan',
  '长沙': 'Changsha', '昆明': 'Kunming', '郑州': 'Zhengzhou', '沈阳': 'Shenyeng', '济南': 'Jinan',
  '天津': 'Tianjin', '南昌': 'Nanchang', '南京': 'Nanjing', '杭州': 'Hangzhou', '长春': 'Changchun',
  '包头': 'Baotou', '哈尔滨': 'Harbin', '乌鲁木齐': 'Ürümqi', '成都': 'Chengdu', '北京': 'Beijing',
  '上海': 'Shanghai',
  // ===== 东亚 / 东南亚 =====
   '京都': 'Kyoto', '东京': 'Tokyo', '札幌': 'Sapporo', '福冈': 'Fukuoka',
  '名古屋': 'Nagoya',   '广岛': 'Hiroshima', '那霸': 'Naha',
  '釜山': 'Busan',  '首尔': 'Seoul', '平壤': 'Pyongyang', 
  '符拉迪沃斯托克': 'Vladivostok', '乌兰巴托': 'Ulaanbaatar', '河内': 'Hanoi', '金边': 'Phnom Penh',
  '万象': 'Vientiane', '曼谷': 'Bangkok', '清迈': 'Chiang Mai', '仰光': 'Yangon', '曼德勒': 'Mandalay',
  '吉隆坡': 'Kuala Lumpur', '新加坡': 'Singapore', '雅加达': 'Jakarta', '泗水': 'Surabaya',
  '万隆': 'Bandung', '马尼拉': 'Manila', '帝力': 'Dili', '斯里巴加湾市': 'Bandar Seri Begawan',
  // ===== 南亚 / 中亚 / 西亚 =====
  '新德里': 'New Delhi', '孟买': 'Mumbai', '加尔各答': 'Kolkata', '班加罗尔': 'Bengaluru',
  '金奈': 'Chennai', '海得拉巴': 'Hyderabad', '艾哈迈达巴德': 'Ahmedabad', '勒克瑙': 'Lucknow',
  '斋浦尔': 'Jaipur', '伊斯兰堡': 'Islamabad', '拉合尔': 'Lahore', '卡拉奇': 'Karachi',
  '白沙瓦': 'Peshawar', '达卡': 'Dhaka',  '科伦坡': 'Colombo',
   '加德满都': 'Kathmandu', '廷布': 'Thimphu', '喀布尔': 'Kabul', '坎大哈': 'Kandahar',
  '德黑兰': 'Tehran', '伊斯法罕': 'Isfahan', '巴格达': 'Baghdad', '巴士拉': 'Basra',
  '利雅得': 'Riyadh', '吉达': 'Jeddah', '麦加': 'Makkah', '迪拜': 'Dubai', '阿布扎比': 'Abu Dhabi',
  '多哈': 'Doha', '科威特城': 'Kuwait City', '马斯喀特': 'Muscat', '萨那': 'Sanaa',
  '安卡拉': 'Ankara',  '伊斯坦布尔': 'Istanbul', 
  '耶路撒冷': 'Jerusalem', '特拉维夫': 'Tel Aviv', '安曼': 'Amman', '大马士革': 'Damascus',
  '贝鲁特': 'Beirut', '阿拉木图': 'Almaty', '阿斯塔纳': 'Nur-Sultan', '塔什干': 'Tashkent',
  '撒马尔罕': 'Samarkand', '比什凯克': 'Bishkek', '杜尚别': 'Dushanbe', '阿什哈巴德': 'Ashgabat',
  '巴库': 'Baku', '埃里温': 'Yerevan', '第比利斯': 'Tbilisi',
  // ===== 欧洲 =====
  '伦敦': 'London', '巴黎': 'Paris', '柏林': 'Berlin', '罗马': 'Rome', '马德里': 'Madrid',
  '巴塞罗那': 'Barcelona', '阿姆斯特丹': 'Amsterdam',  '布鲁塞尔': 'Brussels',
   '卢森堡': 'Luxembourg', '苏黎世': 'Zürich', '日内瓦': 'Geneva',
  '伯尔尼': 'Bern',  '维也纳': 'Vienna', '布拉格': 'Prague', '雅典': 'Athens',
  '里斯本': 'Lisbon',  '都柏林': 'Dublin', '米兰': 'Milan', '威尼斯': 'Venice',
  '佛罗伦萨': 'Florence', '那不勒斯': 'Naples', '都灵': 'Turin', '热那亚': 'Genoa',
  '慕尼黑': 'Munich', '法兰克福': 'Frankfurt', '汉堡': 'Hamburg', 
   '德累斯顿': 'Dresden',  
  '曼彻斯特': 'Manchester', '伯明翰': 'Birmingham', '爱丁堡': 'Edinburgh', '格拉斯哥': 'Glasgow',
  '里昂': 'Lyon', '马赛': 'Marseille',  '图卢兹': 'Toulouse', '波尔多': 'Bordeaux',
  '塞维利亚': 'Seville', '瓦伦西亚': 'Valencia', '毕尔巴鄂': 'Bilbao', '斯德哥尔摩': 'Stockholm',
   '奥斯陆': 'Oslo', '卑尔根': 'Bergen', '赫尔辛基': 'Helsinki',
  '哥本哈根': 'København',  '雷克雅未克': 'Reykjavík', '华沙': 'Warsaw',
  '克拉科夫': 'Kraków', '布达佩斯': 'Budapest', '基辅': 'Kyiv', '敖德萨': 'Odessa',
  '明斯克': 'Minsk', '塔林': 'Tallinn', '里加': 'Riga', '维尔纽斯': 'Vilnius',
  '布加勒斯特': 'Bucharest', '索非亚': 'Sofia', '贝尔格莱德': 'Belgrade', '萨格勒布': 'Zagreb',
  '萨拉热窝': 'Sarajevo', '地拉那': 'Tirana', '斯科普里': 'Skopje', '莫斯科': 'Moscow',
  '圣彼得堡': 'St.  Petersburg', '新西伯利亚': 'Novosibirsk', '叶卡捷琳堡': 'Yekaterinburg',
  '伊尔库茨克': 'Irkutsk', '喀山': 'Kazan', '索契': 'Sochi', '海参崴': 'Vladivostok',
  // ===== 非洲 =====
  '开罗': 'Cairo', '亚历山大': 'Alexandria', '喀土穆': 'Khartoum', '亚的斯亚贝巴': 'Addis Ababa',
  '达累斯萨拉姆': 'Dar es Salaam', '内罗毕': 'Nairobi', '坎帕拉': 'Kampala', '基加利': 'Kigali',
  '罗安达': 'Luanda', '拉各斯': 'Lagos', '阿克拉': 'Accra', '阿比让': 'Abidjan', '达喀尔': 'Dakar',
  '卡萨布兰卡': 'Casablanca', '拉巴特': 'Rabat', '突尼斯': 'Tunis', '的黎波里': 'Tripoli',
  '阿尔及尔': 'Algiers', '开普敦': 'Cape Town', '约翰内斯堡': 'Johannesburg', '比勒陀利亚': 'Pretoria',
  '德班': 'Durban', '哈拉雷': 'Harare', '卢萨卡': 'Lusaka', '马普托': 'Maputo',
  '安塔那那利佛': 'Antananarivo',
  // ===== 北美 / 南美 =====
  '纽约': 'New York', '洛杉矶': 'Los Angeles', '旧金山': 'San Francisco', '西雅图': 'Seattle',
  '波士顿': 'Boston', '华盛顿': 'Washington,  D.C.', '迈阿密': 'Miami', '休斯敦': 'Houston',
  '达拉斯': 'Dallas', '凤凰城': 'Phoenix', '丹佛': 'Denver', '拉斯维加斯': 'Las Vegas',
  '底特律': 'Detroit', '费城': 'Philadelphia', '圣迭戈': 'San Diego', '圣何塞': 'San Jose',
  '奥斯汀': 'Austin', '波特兰': 'Portland', '安克雷奇': 'Anchorage', '檀香山': 'Honolulu',
  '多伦多': 'Toronto', '温哥华': 'Vancouver', '渥太华': 'Ottawa', '蒙特利尔': 'Montréal',
  '卡尔加里': 'Calgary', '埃德蒙顿': 'Edmonton', '魁北克': 'Québec',
  '墨西哥城': 'Mexico City', '瓜达拉哈拉': 'Guadalajara', '蒙特雷': 'Monterrey', '坎昆': 'Cancún',
  '哈瓦那': 'Havana', '危地马拉城': 'Guatemala City', '巴拿马城': 'Panama City', '圣何塞城': 'San José',
  '波哥大': 'Bogota', '加拉加斯': 'Caracas', '基多': 'Quito', '库斯科': 'Cusco', '利马': 'Lima',
  '拉巴斯': 'La Paz', '圣克鲁斯': 'Santa Cruz', '亚松森': 'Asunción', '蒙得维的亚': 'Montevideo',
  '布宜诺斯艾利斯': 'Buenos Aires', '门多萨': 'Mendoza', '圣地亚哥': 'Santiago',
  '圣保罗': 'São Paulo', '里约热内卢': 'Rio de Janeiro', '巴西利亚': 'Brasília', '萨尔瓦多': 'Salvador',
  '累西腓': 'Recife', '马瑙斯': 'Manaus',
  // ===== 大洋洲 =====
  '悉尼': 'Sydney', '墨尔本': 'Melbourne', '布里斯班': 'Brisbane', '珀斯': 'Perth',
  '阿德莱德': 'Adelaide', '堪培拉': 'Canberra', '黄金海岸': 'Gold Coast', '奥克兰': 'Auckland',
  '惠灵顿': 'Wellington', '克赖斯特彻奇': 'Christchurch', '苏瓦': 'Suva',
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
      if (c._nl.includes(s) || c.n.includes(s)) push(c);   // 英文/拼音 + 中文名双向匹配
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
