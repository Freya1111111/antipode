/**
 * AnimModule —— 穿心动画（科幻写实三段式，降预算方案）
 *   第一段 俯冲：相机从全景缓动到起点上方，沿弦切入地表（伴随震动）
 *   第二段 隧道：相机穿过半透明岩层球壳（地壳→地幔→外核→内核），过地心重力反转
 *   第三段 破出：从对跖点破土而出，镜头拉远到全景
 * 控制：play/pause/resume/skip/setSpeed，全程可中断（新定位即中断）
 * 依赖：APP.GeoModule、Render3D（通过 getApi 获取相机与场景）
 */
window.APP = window.APP || {};
APP.AnimModule = (function () {
  'use strict';

  const G = () => APP.GeoModule;

  const TOTAL_DURATION = 6.5;      // 动画总时长（秒，speed=1）
  const PHASE = {                  // 各阶段时间点（秒）
    prep: 0.8,      // 俯冲前准备（全景→起点上方）
    dive: 2.0,      // 俯冲切入地表结束
    tunnel: 4.6,    // 隧道穿行结束（到对跖点内侧）
    burst: 5.6,     // 破土而出结束
    end: TOTAL_DURATION,
  };

  // 岩层球壳配置（内半径 / 颜色 / 透明度）
  const LAYERS = [
    { r: 0.99, color: 0x7a3b1e, opacity: 0.30 },  // 地壳
    { r: 0.85, color: 0xc2541f, opacity: 0.42 },  // 地幔
    { r: 0.55, color: 0xe8942a, opacity: 0.55 },  // 外核
    { r: 0.30, color: 0xffd24a, opacity: 0.75 },  // 内核
  ];

  let api = null;          // Render3D api
  let status = 'idle';     // idle | running | paused
  let anim = null;         // {a, b, t0, pauseAt, speed}
  let layers = null;       // 岩层 group
  let onEndCb = null;      // 结束/中断通知（main 设置）

  // ---------- 对外控制 ----------
  function bind(render3d) {
    api = render3d.getApi();
    ensureLayers();
  }

  function play(a, b) {
    if (!api) return;
    stop();
    status = 'running';
    api.setAutoRotate(false);
    api.earthVisible = true;
    anim = { a, b, t0: performance.now(), pauseAt: 0, speed: 1 };
    layers.visible = false;
    api.setCameraOverride(tick);
  }

  function pause() {
    if (status !== 'running') return;
    status = 'paused';
    anim.pauseAt = performance.now();
  }

  function resume() {
    if (status !== 'paused') return;
    status = 'running';
    anim.t0 += performance.now() - anim.pauseAt; // 时间补偿
  }

  function skip() {
    if (status === 'idle') return;
    finish();
  }

  function setSpeed(v) {
    if (anim) anim.speed = Math.max(0.5, Math.min(2, v));
  }

  function getStatus() { return status; }

  /** 中断（新定位时调用） */
  function stop() {
    if (status === 'idle') return;
    cleanup();
  }

  // ---------- 动画循环 ----------
  function tick() {
    if (status !== 'running') return; // 暂停时相机冻结
    const now = performance.now();
    let t = ((now - anim.t0) / 1000) * anim.speed;
    if (t >= TOTAL_DURATION) { finish(); return; }

    const p = cameraPose(t);
    api.camera.position.set(p.x, p.y, p.z);
    // 朝向：看向稍前方的路径点（拉远阶段看向全景中心）
    if (t < PHASE.end - 0.5) {
      const q = cameraPose(Math.min(t + 0.15, TOTAL_DURATION - 0.1));
      api.camera.lookAt(q.x, q.y, q.z);
    } else {
      api.camera.lookAt(0, 0, 0);
    }
    // 岩层只在隧道阶段可见
    layers.visible = t > PHASE.dive && t < PHASE.tunnel;
  }

  /** 根据时间 t（秒）计算相机位置（沿起点→对跖点弦） */
  function cameraPose(t) {
    const va = G().latLonToVec3(anim.a.lat, anim.a.lon);
    const vb = G().latLonToVec3(anim.b.lat, anim.b.lon);
    let k = 0, r = 2.6;

    if (t < PHASE.prep) {
      // 准备：全景 → 起点上方 2.2R
      const p = easeInOut(t / PHASE.prep);
      r = 2.6 - (2.6 - 2.2) * p;
    } else if (t < PHASE.dive) {
      // 俯冲：2.2R → 0.85R，切入地表
      const p = easeIn((t - PHASE.prep) / (PHASE.dive - PHASE.prep));
      r = 2.2 - (2.2 - 0.85) * p;
    } else if (t < PHASE.tunnel) {
      // 隧道：沿弦 0.85R → -0.85R（过地心）
      k = (t - PHASE.dive) / (PHASE.tunnel - PHASE.dive);
      r = 0.85;
    } else if (t < PHASE.burst) {
      // 破出：-0.85R → -1.3R
      const p = easeOut((t - PHASE.tunnel) / (PHASE.burst - PHASE.tunnel));
      k = 1;
      r = 0.85 + (1.3 - 0.85) * p;
    } else {
      // 拉远：-1.3R → 2.6R 全景
      const p = easeInOut((t - PHASE.burst) / (PHASE.end - PHASE.burst));
      k = 1;
      r = 1.3 + (2.6 - 1.3) * p;
    }

    const mid = G().slerpVec(va, vb, k);
    // 震动：俯冲段 + 过地心段
    let jx = 0, jy = 0, jz = 0;
    const shakeOn = (t > 0.9 && t < 1.5) || (t > 2.9 && t < 3.9);
    if (shakeOn) {
      const s = Math.sin(t * 42) * 0.012;
      jx = s * 0.75; jy = s * 0.35; jz = s * 0.25;
    }
    return { x: mid.x * r + jx, y: mid.y * r + jy, z: mid.z * r + jz };
  }

  /** 动画结束：恢复相机到对跖点全景 */
  function finish() {
    const b = anim.b;
    const vb = G().latLonToVec3(b.lat, b.lon);
    api.setCameraOverride(null);
    api.setCam(Math.atan2(vb.z, vb.x), Math.acos(Math.max(-1, Math.min(1, vb.y))), 2.6);
    api.setAutoRotate(true);
    layers.visible = false;
    status = 'idle';
    anim = null;
    if (onEndCb) onEndCb('done');
  }

  function cleanup() {
    api.setCameraOverride(null);
    api.setAutoRotate(true);
    layers.visible = false;
    status = 'idle';
    anim = null;
    if (onEndCb) onEndCb('stopped');
  }

  // ---------- 岩层球壳（惰性创建） ----------
  function ensureLayers() {
    if (layers || !api) return;
    layers = new THREE.Group();
    for (const L of LAYERS) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(L.r, 48, 48),
        new THREE.MeshBasicMaterial({
          color: L.color,
          transparent: true,
          opacity: L.opacity,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      layers.add(mesh);
    }
    layers.visible = false;
    api.scene.add(layers);
  }

  // ---------- 缓动 ----------
  function easeInOut(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function easeIn(x) { return x * x * x; }
  function easeOut(x) { return 1 - Math.pow(1 - x, 3); }

  return { bind, play, pause, resume, skip, setSpeed, stop, getStatus, get onEnd() { return onEndCb; }, set onEnd(fn) { onEndCb = fn; } };
})();
