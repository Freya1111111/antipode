/**
 * main —— 应用装配入口（HUD 指挥台 + 穿心动画）
 * 顺序：three.min.js → leaflet.js → data.js → GeoModule → DataModule → LocationModule → Render3D → Render2D → AnimModule → UIModule → main
 */
(function () {
  'use strict';

  const LS_KEY = 'antipode:lastPos';
  const DEFAULT_POS = { lat: 39.9042, lon: 116.4074 };

  const dataInfo = APP.DataModule.init(window.APP_DATA);
  console.log(`[antipode] 数据就绪：位图 ${dataInfo.landBytes} 字节，城市 ${dataInfo.cities} 条`);

  // ---------- 渲染器：WebGL 优先，失败强制 2D ----------
  const container = document.getElementById('gl');
  const map2d = document.getElementById('map2d');
  const bannerEl = document.getElementById('degraded-banner');
  const recoverBanner = document.getElementById('gl-recover-banner');
  const webglOK = APP.Render3D.detectWebGL();
  let renderer = null;
  let render2dInit = false;
  let mode = '3d';
  let degraded = false;      // (A2) 已永久降级 2D（启动不支持 或 运行期上下文丢失）

  if (webglOK) {
    renderer = APP.Render3D;
    APP.Render3D.init(container);
    // (A2) 运行期 WebGL 上下文丢失 → 8s 恢复窗口 → 超时永久降级 2D（详见 onGlContextLost / degradeTo2D）
    APP.Render3D.state.onGlLost = () => {
      interruptAnim();                        // 穿心动画接管相机中 → 先中断交还
      if (recoverBanner) recoverBanner.classList.add('show');
    };
    APP.Render3D.state.onGlRestored = () => {
      if (recoverBanner) recoverBanner.classList.remove('show');
    };
    APP.Render3D.state.onGlLostFinal = () => {
      degradeTo2D('⚠️ 3D 渲染上下文未能恢复，已切换为 2D 地图模式');
    };
  } else {
    // 启动即不支持 WebGL：直接落 2D（不经 setMode，避免 60ms 定时器重复定位）
    degraded = true;
    mode = '2d';
    initRender2D();
    container.style.display = 'none';
    map2d.style.display = '';
    document.getElementById('mode-3d').disabled = true;
    showBanner('⚠️ 当前设备不支持 WebGL，已切换为 2D 地图模式');
    console.warn('[antipode] WebGL 不可用，已降级为 2D 地图模式');
  }

  /** 显示橙色降级横幅（幂等：同时隐藏“恢复中”横幅） */
  function showBanner(msg) {
    if (recoverBanner) recoverBanner.classList.remove('show');
    if (bannerEl) { bannerEl.textContent = msg; bannerEl.classList.add('show'); }
  }

  /** (A2) 运行期永久降级 2D（仅 webglOK 分支可触发，此时 mode==='3d'）：横幅 + 禁用 3D + 中断动画 + 切 2D。 */
  function degradeTo2D(msg) {
    if (degraded) return;
    degraded = true;
    interruptAnim();
    showBanner(msg);
    document.getElementById('mode-3d').disabled = true;
    initRender2D();
    setMode('2d');
  }

  function initRender2D() {
    if (render2dInit) return;
    render2dInit = true;
    APP.Render2D.init(map2d);
    renderer = APP.Render2D;
    APP.Render2D.state.onPick = (lat, lon) => {
      interruptAnim();
      APP.Render2D.setLocation(lat, lon, { orient: false });
    };
    APP.Render2D.state.onLocate = (a, b) => {
      window.__currentPos = a;
      if (APP.UIModule.update) APP.UIModule.update(a, b);
    };
  }

  function setMode(m) {
    if (m === '3d' && !webglOK) return;
    if (m === '2d') initRender2D();
    renderer = m === '3d' ? APP.Render3D : APP.Render2D; // 切回 3D 时恢复 Render3D，避免后续定位误走 2D
    mode = m;
    document.getElementById('mode-3d').classList.toggle('active', m === '3d');
    document.getElementById('mode-2d').classList.toggle('active', m === '2d');
    container.style.display = m === '3d' ? 'block' : 'none';
    map2d.style.display = m === '2d' ? 'block' : 'none'; // block 而非 ''：覆盖 #map2d 的 CSS display:none
    if (m === '2d') {
      setTimeout(() => {
        const p = window.__currentPos || start;
        window.dispatchEvent(new Event('resize')); // Leaflet 在容器可见后重算尺寸
        APP.Render2D.setLocation(p.lat, p.lon, { orient: true });
      }, 60);
    }
  }

  // 动画进行中收到新定位 → 立即中断（方案书 §5.3：动画不阻塞交互）
  function interruptAnim() {
    if (APP.AnimModule && APP.AnimModule.isActive()) APP.AnimModule.abort();
  }

  // ---------- 定位统一入口 ----------
  function setCurrent(lat, lon, label, opts) {
    interruptAnim();
    window.__lastPlace = label || null;
    if (renderer) renderer.setLocation(lat, lon, opts || { orient: true });
    window.__currentPos = { lat, lon };
    remember(lat, lon);
  }

  if (renderer) {
    renderer.state.onPick = (lat, lon) => setCurrent(lat, lon, null, { orient: false });
  }

  // ---------- 移动端：信息抽屉（右缘把手开合，桌面端元素隐藏不受影响） ----------
  const panelEl = document.getElementById('panel');
  const handleEl = document.getElementById('panel-handle');
  const scrimEl = document.getElementById('panel-scrim');
  const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
  function setDrawer(open) {
    panelEl.classList.toggle('open', open);
    if (scrimEl) scrimEl.classList.toggle('show', open);
    if (handleEl) handleEl.classList.toggle('open', open);
  }
  function closeDrawerOnMobile() { if (isMobile()) setDrawer(false); }
  if (handleEl && scrimEl) {
    handleEl.addEventListener('click', () => setDrawer(!panelEl.classList.contains('open')));
    scrimEl.addEventListener('click', () => setDrawer(false));
  }

  APP.UIModule.bind(renderer ? renderer.state : null, {
    onLocate: (lat, lon, label) => {
      closeDrawerOnMobile();   // 手机端：定位指令发出即收起抽屉，让视野回到地球
      setCurrent(lat, lon, label, { orient: true });
    },
  });

  // ---------- 初始位置：URL > localStorage > 北京 ----------
  const params = new URLSearchParams(location.search);
  const qLat = parseFloat(params.get('lat'));
  const qLon = parseFloat(params.get('lon'));
  const hasQuery = isFinite(qLat) && isFinite(qLon)
    && qLat >= -90 && qLat <= 90 && qLon >= -180 && qLon <= 180;

  let start = null;
  if (hasQuery) start = { lat: qLat, lon: qLon };
  else {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY));
      if (saved && isFinite(saved.lat) && isFinite(saved.lon)) start = saved;
    } catch (e) { /* 忽略 */ }
    if (!start) start = DEFAULT_POS;
  }

  if (renderer) renderer.setLocation(start.lat, start.lon, { orient: true });
  window.__currentPos = start;

  function remember(lat, lon) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ lat, lon, t: Date.now() }));
    } catch (e) { /* 忽略 */ }
  }

  // ---------- 穿心动画（F08/F13，仅 3D 模式；2D 降级下置灰） ----------
  const animBtn = document.getElementById('anim-btn');
  if (renderer === APP.Render3D && APP.AnimModule) {
    APP.AnimModule.bindControls();
    animBtn.addEventListener('click', () => {
      closeDrawerOnMobile();   // 手机端：播放穿心动画前收起抽屉，动画全屏呈现
      const p = window.__currentPos || start;
      APP.AnimModule.play(p, APP.GeoModule.antipode(p.lat, p.lon));
    });
  } else {
    animBtn.disabled = true;
    animBtn.textContent = '🚀 穿心动画（2D 模式不可用）';
  }

  // ---------- HUD：3D/2D 切换 ----------
  document.getElementById('mode-3d').addEventListener('click', () => setMode('3d'));
  document.getElementById('mode-2d').addEventListener('click', () => setMode('2d'));

  // ---------- HUD：dock ----------
  let spinState = true;
  document.getElementById('btn-spin').addEventListener('click', () => {
    if (!APP.Render3D) return;
    spinState = !spinState;
    APP.Render3D.setAutoRotate(spinState);
    document.getElementById('btn-spin').classList.toggle('on', spinState);
  });
  let arcsState = true;
  document.getElementById('btn-arcs').addEventListener('click', () => {
    if (!APP.Render3D) return;
    arcsState = !arcsState;
    APP.Render3D.setArcsVisible(arcsState);
    document.getElementById('btn-arcs').classList.toggle('on', arcsState);
  });
  let labelsState = true;
  document.getElementById('btn-label').addEventListener('click', () => {
    if (!APP.Render3D) return;
    labelsState = !labelsState;
    APP.Render3D.setLabelsVisible(labelsState);
    document.getElementById('btn-label').classList.toggle('on', labelsState);
  });
  // (A1) Bloom 辉光开关：初始状态与实际管线同步；不可用时按钮置灰
  const bloomBtn = document.getElementById('btn-bloom');
  if (bloomBtn) {
    if (typeof APP.Render3D.isBloomOn !== 'function') {
      bloomBtn.disabled = true;
    } else {
      bloomBtn.classList.toggle('on', APP.Render3D.isBloomOn());
      bloomBtn.addEventListener('click', () => {
        bloomBtn.classList.toggle('on', APP.Render3D.setBloom(!APP.Render3D.isBloomOn()));
      });
    }
  }
  document.getElementById('btn-reset').addEventListener('click', () => {
    if (!APP.Render3D) return;
    const p = window.__currentPos || start;
    APP.Render3D.setLocation(p.lat, p.lon, { orient: true });
  });
  document.getElementById('btn-full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  });

  // ---------- HUD：开关 ----------
  let nightState = true;
  document.getElementById('sw-night').addEventListener('click', function () {
    if (!APP.Render3D) return;
    nightState = !nightState;
    this.classList.toggle('on', nightState);
    APP.Render3D.setNight(nightState);
  });
  document.getElementById('sw-atmo').addEventListener('click', function () {
    if (!APP.Render3D || !APP.Render3D.getCtx) return;
    const on = !this.classList.contains('on');
    this.classList.toggle('on', on);
    APP.Render3D.getCtx().atmosphere.visible = on;
  });

  // ---------- HUD：状态芯片（时钟 + 节点数） ----------
  setInterval(() => {
    const el = document.getElementById('clock');
    if (el) el.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  }, 1000);
  if (renderer && renderer.state) {
    renderer.state.onNodes = (n) => {
      const el = document.getElementById('node-count');
      if (el) el.textContent = String(n).padStart(2, '0');
    };
  }

  // ---------- HUD：悬浮信息卡 ----------
  let mouseX = 0, mouseY = 0;
  window.addEventListener('mousemove', (e) => {
    mouseX = e.clientX; mouseY = e.clientY;
    const tip = document.getElementById('tip');
    if (tip && tip.style.display === 'block') {
      tip.style.left = (e.clientX + 16) + 'px';
      tip.style.top = (e.clientY + 12) + 'px';
    }
  });
  if (renderer && renderer.state) {
    renderer.state.onHover = (p) => {
      const tip = document.getElementById('tip');
      if (!tip) return;
      if (p) {
        const name = p.type === 'me' ? 'Me · 当前位置'
          : p.type === 'antipode' ? '对跖点 · 地心正对面' : p.name;
        tip.innerHTML = `<div class="t-name">${escapeHtml(name)}</div>
          <div class="t-coord">${p.lat.toFixed(4)}°, ${p.lon.toFixed(4)}°</div>`;
        tip.style.display = 'block';
        tip.style.left = (mouseX + 16) + 'px';
        tip.style.top = (mouseY + 12) + 'px';
      } else {
        tip.style.display = 'none';
      }
    };
  }

  // ---------- 加载遮罩：纹理就绪或 4s 超时兜底 ----------
  const loader = document.getElementById('loader');
  let loaderDone = false;
  const hideLoader = () => {
    if (loaderDone) return;
    loaderDone = true;
    if (loader) loader.classList.add('hide');
  };
  if (renderer && renderer.state) renderer.state.onReady = hideLoader;
  setTimeout(hideLoader, 4000);

  // ---------- (B2) 分享卡片浮层按钮 ----------
  if (APP.ShareCardModule && APP.ShareCardModule.bind) APP.ShareCardModule.bind();

  // ---------- 分享链接 ----------
  APP.UIModule.onShare = () => {
    const p = window.__currentPos || start;
    const base = location.href.split('?')[0];
    return `${base}?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`;
  };

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // 底部提示 6 秒后淡出
  setTimeout(() => {
    const h = document.getElementById('hint');
    if (h) h.style.opacity = '0';
  }, 6000);
})();
