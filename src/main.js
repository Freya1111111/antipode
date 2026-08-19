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
    initAnimControls();
  } else {
    renderer = APP.Render2D;
    APP.Render2D.init(container);
    document.getElementById('degraded-banner').classList.add('show');
    console.warn('[antipode] WebGL 不可用，已降级为 2D 地图模式');
  }

  // 点选 → 定位（不转向视角；动画进行中则中断）
  renderer.state.onPick = (lat, lon) => {
    stopAnimIfRunning();
    renderer.setLocation(lat, lon, { orient: false });
  };

  // 定位统一入口（搜索/坐标/我的位置）→ 转向视角
  APP.UIModule.bind(renderer.state, {
    onLocate: (lat, lon, label) => {
      stopAnimIfRunning();
      window.__lastPlace = label || null;
      renderer.setLocation(lat, lon, { orient: true });
      remember(lat, lon);
    },
  });

  // ---------- 穿心动画控制（仅 3D 模式） ----------
  let animSpeed = 1;
  const animBtns = {};
  function initAnimControls() {
    APP.AnimModule.bind(APP.Render3D);
    animBtns.play = document.getElementById('anim-play');
    animBtns.pause = document.getElementById('anim-pause');
    animBtns.skip = document.getElementById('anim-skip');
    animBtns.speed = document.getElementById('anim-speed');

    APP.AnimModule.onEnd = () => resetAnimBtns();

    animBtns.play.addEventListener('click', () => {
      const p = window.__currentPos;
      if (!p) return;
      const b = APP.GeoModule.antipode(p.lat, p.lon);
      APP.AnimModule.play(p, b);
      animBtns.play.disabled = true;
      animBtns.pause.disabled = false;
      animBtns.skip.disabled = false;
      animBtns.speed.disabled = false;
      animBtns.pause.textContent = '暂停';
    });
    animBtns.pause.addEventListener('click', () => {
      if (APP.AnimModule.getStatus() === 'running') {
        APP.AnimModule.pause();
        animBtns.pause.textContent = '继续';
      } else {
        APP.AnimModule.resume();
        animBtns.pause.textContent = '暂停';
      }
    });
    animBtns.skip.addEventListener('click', () => APP.AnimModule.skip());
    animBtns.speed.addEventListener('click', () => {
      animSpeed = animSpeed === 1 ? 1.5 : animSpeed === 1.5 ? 2 : animSpeed === 2 ? 0.5 : 1;
      APP.AnimModule.setSpeed(animSpeed);
      animBtns.speed.textContent = `速度 ${animSpeed}x`;
    });
  }
  function stopAnimIfRunning() {
    if (APP.AnimModule.getStatus() !== 'idle') {
      APP.AnimModule.stop();
      resetAnimBtns();
    }
  }
  function resetAnimBtns() {
    animBtns.play.disabled = false;
    animBtns.pause.disabled = true;
    animBtns.skip.disabled = true;
    animBtns.speed.disabled = true;
    animBtns.pause.textContent = '暂停';
  }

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
