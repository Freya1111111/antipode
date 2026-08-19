/**
 * main —— 应用装配入口
 * 顺序：three.min.js → leaflet.js → data.js → GeoModule → DataModule → LocationModule → Render3D → Render2D → UIModule → main
 */
(function () {
  'use strict';

  const LS_KEY = 'antipode:lastPos';
  const DEFAULT_POS = { lat: 39.9042, lon: 116.4074 };

  const dataInfo = APP.DataModule.init(window.APP_DATA);
  console.log(`[antipode] 数据就绪：位图 ${dataInfo.landBytes} 字节，城市 ${dataInfo.cities} 条`);

  // ---------- 渲染器选择：WebGL 优先，失败降级 2D ----------
  const container = document.getElementById('gl');
  let renderer;
  if (APP.Render3D.detectWebGL()) {
    renderer = APP.Render3D;
    APP.Render3D.init(container);
  } else {
    renderer = APP.Render2D;
    APP.Render2D.init(container);
    document.getElementById('degraded-banner').classList.add('show');
    console.warn('[antipode] WebGL 不可用，已降级为 2D 地图模式');
  }

  // 动画进行中收到新定位 → 立即中断（方案书 §5.3：动画不阻塞交互）
  const interruptAnim = () => {
    if (APP.AnimModule && APP.AnimModule.isActive()) APP.AnimModule.abort();
  };

  // 点选 → 定位（不转向视角）
  renderer.state.onPick = (lat, lon) => {
    interruptAnim();
    renderer.setLocation(lat, lon, { orient: false });
  };

  // 定位统一入口（搜索/坐标/我的位置）→ 转向视角
  APP.UIModule.bind(renderer.state, {
    onLocate: (lat, lon, label) => {
      interruptAnim();
      window.__lastPlace = label || null;
      renderer.setLocation(lat, lon, { orient: true });
      remember(lat, lon);
    },
  });

  // ---------- 初始位置：URL 参数 > localStorage > 默认北京 ----------
  const params = new URLSearchParams(location.search);
  const qLat = parseFloat(params.get('lat'));
  const qLon = parseFloat(params.get('lon'));
  const hasQuery = isFinite(qLat) && isFinite(qLon)
    && qLat >= -90 && qLat <= 90 && qLon >= -180 && qLon <= 180;

  let start = null;
  if (hasQuery) {
    start = { lat: qLat, lon: qLon };
    console.log('[antipode] 初始定位：来自 URL 参数');
  } else {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY));
      if (saved && isFinite(saved.lat) && isFinite(saved.lon)) start = saved;
    } catch (e) { /* localStorage 不可用 → 默认 */ }
    if (!start) { start = DEFAULT_POS; console.log('[antipode] 初始定位：默认北京'); }
    else console.log('[antipode] 初始定位：来自上次记录');
  }

  renderer.setLocation(start.lat, start.lon, { orient: true });
  remember(start.lat, start.lon);

  // ---------- 穿心动画（F08/F13，仅 3D 模式；2D 降级下置灰） ----------
  const animBtn = document.getElementById('anim-btn');
  if (renderer === APP.Render3D && APP.AnimModule) {
    APP.AnimModule.bindControls();
    animBtn.addEventListener('click', () => {
      const p = window.__currentPos || start;
      APP.AnimModule.play(p, APP.GeoModule.antipode(p.lat, p.lon));
    });
  } else {
    animBtn.disabled = true;
    animBtn.textContent = '🚀 穿心动画（2D 模式不可用）';
  }

  // ---------- 位置记忆 ----------
  function remember(lat, lon) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ lat, lon, t: Date.now() }));
    } catch (e) { /* 隐私模式等：静默 */ }
  }

  // ---------- 分享链接（分享当前起点，对方打开即见对跖点） ----------
  APP.UIModule.onShare = () => {
    const p = window.__currentPos || start;
    const base = location.href.split('?')[0]; // 兼容 file://
    return `${base}?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`;
  };
})();
