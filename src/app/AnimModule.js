/**
 * AnimModule —— 穿心动画（方案书 §4.3，F08 / F13）
 *
 * 三段式镜头穿越（科幻写实风）：
 *   第一段 · 俯冲：相机从当前位姿飞向起点上空，沿地表法线俯冲切入地壳（闪光 + 震动）
 *   第二段 · 隧道：沿弦直线穿越 地壳→地幔→外核→内核（半透明岩层球壳 + 隧道壁
 *                   岩浆脉络 shader + 逆向粒子流 + 地核光），过地心后镜头翻转 180°（重力反转）
 *   第三段 · 破出：从对跖点破土而出（闪光 + 尘土粒子），镜头拉远成全景后交还轨道相机
 *
 * 控制（F13）：播放 / 暂停 / 跳过(Esc 或按钮) / 调速 0.5x~2x；动画进行中收到新定位立即中断。
 * 依赖：THREE、APP.GeoModule、APP.Render3D（相机接管与场景钩子）
 */
window.APP = window.APP || {};
APP.AnimModule = (function () {
  'use strict';

  const G = () => APP.GeoModule;

  // ---------- 时间轴（1x 速度下的秒数） ----------
  const T_DIVE = 2.4;        // 0 → T_DIVE：接近起点上空
  const T_ENTER = 3.8;       // T_DIVE → T_ENTER：俯冲切入地表
  const T_SURFACE_OUT = 10.6;// T_ENTER → T_SURFACE_OUT：隧道穿越（抵达对跖点地表）
  const T_EMERGE = 11.8;     // 破土 + 尘土
  const T_END = 14.2;        // 拉远全景，交还相机

  const R_EARTH_KM = 6371;   // 显示用深度换算
  const LS_SPEED = 'antipode:animSpeed';

  // ---------- 状态机：IDLE / RUNNING / PAUSED（对齐方案书 §5.3 子集） ----------
  let state = 'IDLE';
  let speed = loadSpeed();
  let t = 0;                 // 动画时间（秒，已被 speed 缩放）
  let shake = 0;             // 震动幅度（随时间衰减）

  let ctx = null;            // Render3D.getCtx()
  let A = null, B = null;    // 起点 / 对跖点单位向量（B = -A）
  let D = null, W = null, U = null; // 弦方向 / 弦平面正交基
  let startPos = null;       // 动画起始相机位

  // 隧道视觉（惰性构建一次，复用）
  let tunnelGroup = null;
  let tunnelTube = null;   // 隧道圆柱（朝向随每次 play 的 A 重新对齐，见 orientTunnel）
  let tubeMat = null;
  let particles = null, pGeo = null;
  let pS = null, pAngle = null, pRad = null; // 粒子参数（弦参数 s / 角度 / 半径）
  let coreLight = null, coreBall = null;
  let dust = null, dustGeo = null, dustVel = null, dustT = -1;
  let entered = false;       // 是否已切入地表
  let exited = false;        // 是否已破出地表

  // (A2) 地心里程碑：过心减速 + 白闪 + 大字；粒子/速度线方向随 camS 逆转
  let milestoneDone = false, milestoneTimer = -1, timeDip = 1;
  let camS = 0;              // 相机当前弦参数（0=起点 1=对跖点）
  // (A3) 破土强化：裂纹贴片 + 冲击波环（惰性创建一次，exitTunnel 触发）
  let crack = null, crackMat = null, crackT = -1;
  let shockRing = null, shockMat = null, shockT = -1;
  // (C2) 隧道速度线：拉长线段贴壁飞掠，方向与粒子流一致（随 camS 逆转）
  let speedLines = null, slGeo = null, slS = null, slAngle = null, slRad = null, slLen = null;
  const SL_COUNT = 96;

  const P_COUNT = 520;
  const DUST_COUNT = 140;
  const WORLD_UP = { x: 0, y: 1, z: 0 };

  // ---------- 对外 API ----------
  function play(a, b) {
    if (!APP.Render3D || !APP.Render3D.getCtx) return false;
    if (state !== 'IDLE') abort(); // 重开前先清理
    ctx = APP.Render3D.getCtx();

    const va = G().latLonToVec3(a.lat, a.lon);
    A = new THREE.Vector3(va.x, va.y, va.z);
    B = A.clone().negate(); // 对跖点向量恰为 -A
    D = B.clone().sub(A).normalize();
    let w = new THREE.Vector3(WORLD_UP.x, WORLD_UP.y, WORLD_UP.z).cross(D);
    if (w.lengthSq() < 1e-6) w = new THREE.Vector3(1, 0, 0).cross(D);
    W = w.normalize();
    U = new THREE.Vector3().crossVectors(D, W).normalize(); // 隧道段基准 up

    buildTunnel();
    orientTunnel();
    startPos = ctx.camera.position.clone();
    t = 0; shake = 0; entered = false; exited = false; dustT = -1;
    // (A2/A3) 状态复位：里程碑、时间减速、破土强化
    milestoneDone = false; milestoneTimer = -1; timeDip = 1; camS = 0;
    crackT = -1; shockT = -1;
    if (crack) crack.visible = false;
    if (shockRing) shockRing.visible = false;
    state = 'RUNNING';

    APP.Render3D.setAutoRotate(false);
    APP.Render3D.setCameraDriver(tick);
    tunnelGroup.visible = false;
    hud(true);
    updatePauseBtn();
    updateSpeedBtn();
    return true;
  }

  function pause() {
    if (state === 'RUNNING') { state = 'PAUSED'; updatePauseBtn(); }
    else if (state === 'PAUSED') { state = 'RUNNING'; updatePauseBtn(); }
  }

  function setSpeed(x) {
    speed = Math.min(2, Math.max(0.5, x || 1));
    try { localStorage.setItem(LS_SPEED, String(speed)); } catch (e) { /* 静默 */ }
    updateSpeedBtn();
  }

  /** 跳过：直接到终态（对跖点上空全景） */
  function skip() {
    if (state === 'IDLE') return;
    ctx.camera.position.copy(B).multiplyScalar(2.7);
    ctx.camera.up.set(0, 1, 0);
    ctx.camera.lookAt(0, 0, 0);
    restore();
  }

  /** 中断：新定位/点选触发，就地交还相机 */
  function abort() {
    if (state === 'IDLE') return;
    // 相机可能在地心隧道里（|p| < 1.5）→ 先沿当前方向弹出到安全距离，避免轨道相机卡进球内
    if (ctx.camera.position.length() < 1.5) ctx.camera.position.setLength(2.2);
    ctx.camera.up.set(0, 1, 0);
    restore();
  }

  function isActive() { return state !== 'IDLE'; }
  function getState() { return state; }

  // ---------- 每帧驱动（由 Render3D 相机钩子调用） ----------
  function tick(dt) {
    if (state !== 'PAUSED') {
      t += dt * speed * timeDip;   // (A2) 过心时 timeDip<1 → 感知慢动作
      shake = Math.max(0, shake - dt * 1.6);
      if (milestoneTimer >= 0) {   // (A2) 减速窗口计时（按动画时间计，pause 时冻结）
        milestoneTimer -= dt * speed;
        if (milestoneTimer < 0) { milestoneTimer = -1; timeDip = 1; }
      }
    }
    if (t >= T_END) { finish(); return; }
    step(dt);
  }

  function step(dt) {
    const cam = ctx.camera;
    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const up = new THREE.Vector3();

    if (t < T_DIVE) {
      // —— 第一段 · 接近：当前位 → 起点上空（r≈1.9） ——
      const k = easeInOut(t / T_DIVE);
      pos.lerpVectors(startPos, A.clone().multiplyScalar(1.9), k);
      look.lerpVectors(new THREE.Vector3(0, 0, 0), A.clone(), k);
      up.set(0, 1, 0).lerp(U, k).normalize();
      setHud('第一段 · 接近起点', '');
    } else if (t < T_ENTER) {
      // —— 第一段 · 俯冲：起点上空 → 地表（r≈1.01），视线扎入地心方向 ——
      const k = easeIn((t - T_DIVE) / (T_ENTER - T_DIVE));
      pos.lerpVectors(A.clone().multiplyScalar(1.9), A.clone().multiplyScalar(1.012), k);
      look.lerpVectors(A.clone(), A.clone().multiplyScalar(0.55), k);
      up.copy(U);
      setHud('第一段 · 俯冲进入', '');
      if (!entered && k > 0.96) enterTunnel();
    } else if (t < T_SURFACE_OUT) {
      // —— 第二段 · 地心隧道：沿弦 A → B，过心后重力反转 ——
      if (!entered) enterTunnel();
      const k = (t - T_ENTER) / (T_SURFACE_OUT - T_ENTER);
      const s = smooth(k); // 0→1，两端缓、中段快
      camS = s;            // (A2) 粒子/速度线方向判定用
      pos.copy(A).multiplyScalar(1 - 2 * s);
      look.copy(pos).addScaledVector(D, 0.5);
      const roll = s <= 0.5 ? 0 : Math.PI * easeInOut(clamp((s - 0.5) / 0.32, 0, 1));
      up.copy(U).applyAxisAngle(D, roll);
      // 地心附近轻微失重抖动
      const r = pos.length();
      if (r < 0.28) shake = Math.max(shake, 0.12);
      // (A2) 地心里程碑：首次 r<0.10 → 减速 + 白闪 + 大字
      if (!milestoneDone && r < 0.10) {
        milestoneDone = true;
        timeDip = 0.45;
        milestoneTimer = 0.6;   // 动画秒（受 speed 缩放）
        flash(0.85);
        showMilestone();
      }
      // 隧道氛围
      tubeMat.uniforms.uTime.value += dt * speed;
      coreLight.intensity = 2.2 + Math.sin(t * 9) * 0.7;
      updateParticles(dt);
      updateSpeedLines(dt);   // (C2)
      setHud('第二段 · 地心隧道', depthText(r));
      // 抵达对跖点地表 → 破出
      // ⚠️ bug 修复（P2 测试门捕获）：r = |1-2s| 在弦两端都为 1.0，原条件 `r >= 0.995`
      //    会在隧道刚开始（s≈0）时立即触发破土，导致隧道视觉全程被关闭。
      //    破土语义 = 弦远端回到地表：必须同时满足 s > 0.5。
      if (!exited && s > 0.5 && r >= 0.995) exitTunnel();
    } else if (t < T_EMERGE) {
      // —— 第三段 · 破土而出：地表 → r≈1.55，尘土飞扬 + 裂纹/冲击波/镜头回弹 ——
      if (!exited) exitTunnel();
      const k = easeOut((t - T_SURFACE_OUT) / (T_EMERGE - T_SURFACE_OUT));
      pos.lerpVectors(B.clone().multiplyScalar(1.012), B.clone().multiplyScalar(1.55), k);
      pos.multiplyScalar(1 + 0.04 * Math.sin(k * Math.PI) * (1 - k));   // (A3) 镜头回弹：过冲 4% 后回落
      look.lerpVectors(B.clone().multiplyScalar(0.6), B.clone().multiplyScalar(0.9), k);
      up.copy(U).applyAxisAngle(D, Math.PI + Math.PI * Math.min(k * 1.5, 1)); // 完成翻转 360°
      updateDust(dt);
      updateBreakout(dt);     // (A3)
      setHud('第三段 · 破土而出', '');
    } else {
      // —— 第三段 · 拉远全景：r≈1.55 → 2.7，视线回球心，up 平滑回世界 Y ——
      const k = easeInOut((t - T_EMERGE) / (T_END - T_EMERGE));
      pos.lerpVectors(B.clone().multiplyScalar(1.55), B.clone().multiplyScalar(2.7), k);
      look.lerpVectors(B.clone().multiplyScalar(0.9), new THREE.Vector3(0, 0, 0), Math.min(1, k * 1.6));
      const upAnim = U.clone().applyAxisAngle(D, Math.PI * 2);
      up.copy(upAnim).lerp(new THREE.Vector3(0, 1, 0), smooth(clamp((k - 0.4) / 0.6, 0, 1))).normalize();
      setHud('第三段 · 抵达对跖点', '');
    }

    // 震动（俯冲切入 / 地心 / 破土）
    if (shake > 0) {
      pos.x += (Math.random() - 0.5) * shake * 0.03;
      pos.y += (Math.random() - 0.5) * shake * 0.03;
      pos.z += (Math.random() - 0.5) * shake * 0.03;
    }

    cam.up.copy(up);
    cam.position.copy(pos);
    cam.lookAt(look);
    setProgress(t / T_END);
  }

  // ---------- 进入 / 离开隧道 ----------
  function enterTunnel() {
    entered = true;
    flash(0.9);
    shake = 0.55;
    APP.Render3D.setEarthVisible(false);
    APP.Render3D.setFog(new THREE.FogExp2(0x160602, 0.5));
    tunnelGroup.visible = true;
    vignette(true);
  }

  function exitTunnel() {
    exited = true;
    flash(0.95);
    shake = 0.65;
    APP.Render3D.setEarthVisible(true);
    APP.Render3D.setFog(null);
    tunnelGroup.visible = false;
    vignette(false);
    burstDust();
    triggerBreakout();   // (A3)
  }

  /** (A3) 破土强化触发：把裂纹贴片与冲击波环放到对跖点并激活（对象已在 buildTunnel 惰性创建） */
  function triggerBreakout() {
    if (crack && crackMat) {
      crack.position.set(B.x * 1.005, B.y * 1.005, B.z * 1.005);
      crack.visible = true;
      crackMat.opacity = 0.95;
      crackT = 0;
    }
    if (shockRing && shockMat) {
      shockRing.position.set(B.x * 1.002, B.y * 1.002, B.z * 1.002);
      // RingGeometry 默认躺在 XY 平面（法线 +Z），转到 B 方向
      shockRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), B);
      shockRing.scale.setScalar(0.05);
      shockRing.visible = true;
      shockMat.opacity = 0.8;
      shockT = 0;
    }
  }

  /** (A3) 每帧驱动：裂纹渐隐（1.2s）+ 冲击波扩散（0.9s） */
  function updateBreakout(dt) {
    if (crackT >= 0) {
      crackT += dt * speed;
      crackMat.opacity = Math.max(0, 0.95 * (1 - crackT / 1.2));
      if (crackT > 1.2) { crackT = -1; crack.visible = false; }
    }
    if (shockT >= 0) {
      shockT += dt * speed;
      const k = Math.min(shockT / 0.9, 1);
      shockRing.scale.setScalar(0.05 + 0.30 * k);   // 半径扩到 0.35 地球半径
      shockMat.opacity = 0.8 * (1 - k);
      if (k >= 1) { shockT = -1; shockRing.visible = false; }
    }
  }

  // ---------- 正常结束 ----------
  function finish() {
    ctx.camera.position.copy(B).multiplyScalar(2.7);
    ctx.camera.up.set(0, 1, 0);
    ctx.camera.lookAt(0, 0, 0);
    restore();
  }

  /** 交还相机 + 清理现场（finish / skip / abort 共用） */
  function restore() {
    APP.Render3D.setCameraDriver(null);
    APP.Render3D.setEarthVisible(true);
    APP.Render3D.setFog(null);
    if (tunnelGroup) tunnelGroup.visible = false;
    // (A2) 里程碑清理
    timeDip = 1; milestoneTimer = -1;
    const ms = $('anim-milestone');
    if (ms) ms.classList.remove('show');
    // (A3) 破土强化清理
    crackT = -1; shockT = -1;
    if (crack) crack.visible = false;
    if (shockRing) shockRing.visible = false;
    vignette(false);
    hud(false);
    APP.Render3D.syncOrbitFromCamera();
    state = 'IDLE';
  }

  /** (A2) 里程碑大字：1.6s 后淡出（pause 时淡出照常，D6 已拍板） */
  function showMilestone() {
    const el = $('anim-milestone');
    if (!el) return;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 1600);
  }

  // ---------- 隧道视觉（惰性构建） ----------
  /**
   * 隧道朝向对齐：buildTunnel() 只在首播执行（几何/材质/粒子缓冲复用），
   * 但圆柱的局部 +Y 轴 → 弦方向的 quaternion 必须随每次 play 的 A 重新计算，
   * 否则第二次换地点播放时隧道壁仍停在首播的旧弦上（相机与粒子走新弦 → 视觉穿帮）。
   */
  function orientTunnel() {
    if (!tunnelTube) return;
    tunnelTube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), A);
  }

  function buildTunnel() {
    if (tunnelGroup) return;
    tunnelGroup = new THREE.Group();

    // 1) 隧道壁：沿弦的开口圆柱，岩浆脉络 shader（BackSide，相机在管内）
    tubeMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uTime;
        void main() {
          // 岩层条带（沿管长方向沉积纹理 + 周向扰动）
          float strata = sin(vUv.y * 90.0 + sin(vUv.x * 28.0) * 3.0) * 0.5 + 0.5;
          float grain  = sin(vUv.y * 300.0 + vUv.x * 60.0) * 0.5 + 0.5;
          vec3 rock = mix(vec3(0.09, 0.045, 0.025), vec3(0.30, 0.13, 0.05), strata);
          rock *= 0.85 + grain * 0.3;
          // 岩浆脉络（随时间流动，制造速度感）
          float vein = smoothstep(0.72, 1.0,
            sin(vUv.x * 43.0 + uTime * 1.8) * sin(vUv.y * 22.0 - uTime * 9.0));
          vec3 lava = vec3(1.0, 0.42, 0.08) * vein * 1.7;
          // 远处收暗（管口尽头没入黑暗）
          float fade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
          gl_FragColor = vec4((rock + lava) * (0.35 + fade * 0.65), 1.0);
        }`,
      side: THREE.BackSide,
    });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.0, 40, 24, true), tubeMat);
    tunnelTube = tube;
    tube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), A);
    tunnelGroup.add(tube);

    // 2) 岩层球壳（BackSide 半透明叠加：地幔 / 外核 / 内核）
    const shell = (r, color, opacity) => new THREE.Mesh(
      new THREE.SphereGeometry(r, 48, 48),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity,
        side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    tunnelGroup.add(shell(0.99, 0x7a2408, 0.22));   // 地幔
    tunnelGroup.add(shell(0.545, 0xff5a00, 0.30));  // 外核
    coreBall = new THREE.Mesh(                       // 内核（实心亮球）
      new THREE.SphereGeometry(0.19, 48, 48),
      new THREE.MeshBasicMaterial({ color: 0xffd27a })
    );
    tunnelGroup.add(coreBall);
    coreLight = new THREE.PointLight(0xff7733, 2.4, 3.5);
    tunnelGroup.add(coreLight);

    // 3) 逆向粒子流（热屑向后飞掠，强化速度感）
    pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P_COUNT * 3), 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(P_COUNT * 3), 3));
    pS = new Float32Array(P_COUNT);
    pAngle = new Float32Array(P_COUNT);
    pRad = new Float32Array(P_COUNT);
    for (let i = 0; i < P_COUNT; i++) {
      pS[i] = Math.random();
      pAngle[i] = Math.random() * Math.PI * 2;
      pRad[i] = 0.012 + Math.random() * 0.04;
    }
    particles = new THREE.Points(pGeo, new THREE.PointsMaterial({
      size: 0.011, vertexColors: true, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    particles.frustumCulled = false;
    tunnelGroup.add(particles);
    updateParticles(0);

    // 4) 破土尘土（一次性喷发，exitTunnel 触发）
    dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST_COUNT * 3), 3));
    dustVel = new Float32Array(DUST_COUNT * 3);
    dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
      size: 0.02, color: 0xccb89a, transparent: true, opacity: 0,
      depthWrite: false,
    }));
    dust.frustumCulled = false;
    ctx.scene.add(dust);

    // 5) (A3) 裂纹贴片：canvas 程序化放射状裂纹，Sprite 贴在对跖点
    crackMat = new THREE.SpriteMaterial({
      map: makeCrackTexture(), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    crack = new THREE.Sprite(crackMat);
    crack.scale.set(0.34, 0.34, 1);
    crack.visible = false;
    ctx.earthGroup.add(crack);   // 挂 earthGroup：贴球面旋转一致

    // 6) (A3) 冲击波环：地表扩散的环面
    shockMat = new THREE.MeshBasicMaterial({
      color: 0xffd9a0, side: THREE.DoubleSide, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    shockRing = new THREE.Mesh(new THREE.RingGeometry(0.96, 1.0, 64), shockMat);
    shockRing.visible = false;
    ctx.earthGroup.add(shockRing);

    // 7) (C2) 速度线：96 条拉长线段贴隧道壁飞掠
    slGeo = new THREE.BufferGeometry();
    slGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SL_COUNT * 2 * 3), 3));
    slGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SL_COUNT * 2 * 3), 3));
    slS = new Float32Array(SL_COUNT);
    slAngle = new Float32Array(SL_COUNT);
    slRad = new Float32Array(SL_COUNT);
    slLen = new Float32Array(SL_COUNT);
    for (let i = 0; i < SL_COUNT; i++) {
      slS[i] = Math.random();
      slAngle[i] = Math.random() * Math.PI * 2;
      slRad[i] = 0.030 + Math.random() * 0.020;   // 贴壁（隧道半径 0.055 内）
      slLen[i] = 0.06 + Math.random() * 0.06;
    }
    speedLines = new THREE.LineSegments(slGeo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    speedLines.frustumCulled = false;
    tunnelGroup.add(speedLines);

    ctx.scene.add(tunnelGroup);
  }

  /** (A3) 裂纹纹理：中心向外的 10 条随机折线裂纹（只用易打桩的 2D API） */
  function makeCrackTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    g.strokeStyle = 'rgba(255, 214, 150, 0.95)';
    g.lineWidth = 5;
    for (let i = 0; i < 10; i++) {
      const a0 = (i / 10) * Math.PI * 2 + Math.random() * 0.4;
      g.beginPath();
      g.moveTo(256, 256);
      let a = a0, r = 30;
      for (let seg = 0; seg < 6; seg++) {
        a += (Math.random() - 0.5) * 0.5;
        r += 30 + Math.random() * 30;
        g.lineTo(256 + Math.cos(a) * r, 256 + Math.sin(a) * r);
      }
      g.stroke();
    }
    g.lineWidth = 2;
    g.strokeStyle = 'rgba(255, 240, 210, 0.6)';
    for (let i = 0; i < 14; i++) {
      const a0 = Math.random() * Math.PI * 2;
      g.beginPath();
      g.moveTo(256 + Math.cos(a0) * 40, 256 + Math.sin(a0) * 40);
      g.lineTo(256 + Math.cos(a0) * (90 + Math.random() * 60), 256 + Math.sin(a0) * (90 + Math.random() * 60));
      g.stroke();
    }
    return new THREE.CanvasTexture(c);
  }

  /** 粒子沿弦流动：过心前相对向后飞掠（dir=-1），过心后逆转向前（dir=+1，暗示冲出） */
  function updateParticles(dt) {
    const posAttr = pGeo.getAttribute('position');
    const colAttr = pGeo.getAttribute('color');
    const flow = dt * speed * 0.16;
    const dir = camS > 0.5 ? 1 : -1;   // (A2) 方向因子
    for (let i = 0; i < P_COUNT; i++) {
      pS[i] += flow * dir;
      if (pS[i] < 0) { pS[i] += 1; pAngle[i] = Math.random() * Math.PI * 2; }
      if (pS[i] > 1) { pS[i] -= 1; pAngle[i] = Math.random() * Math.PI * 2; }
      const s = pS[i];
      const cx = A.x * (1 - 2 * s), cy = A.y * (1 - 2 * s), cz = A.z * (1 - 2 * s);
      const ca = Math.cos(pAngle[i]) * pRad[i], sa = Math.sin(pAngle[i]) * pRad[i];
      posAttr.setXYZ(i,
        cx + W.x * ca + U.x * sa,
        cy + W.y * ca + U.y * sa,
        cz + W.z * ca + U.z * sa);
      // 颜色随深度升温：两端暗红 → 地心亮黄
      const heat = 1 - Math.abs(s - 0.5) * 2;
      colAttr.setXYZ(i, 0.55 + heat * 0.45, 0.16 + heat * 0.62, 0.05 + heat * 0.30);
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  /** (C2) 速度线：与粒子同向同速，两端点 = 弦上 (s) 与 (s + L·dir)，颜色同套深度升温（×0.8） */
  function updateSpeedLines(dt) {
    if (!slGeo) return;
    const posAttr = slGeo.getAttribute('position');
    const colAttr = slGeo.getAttribute('color');
    const flow = dt * speed * 0.16;
    const dir = camS > 0.5 ? 1 : -1;
    for (let i = 0; i < SL_COUNT; i++) {
      slS[i] += flow * dir;
      if (slS[i] < 0) slS[i] += 1;
      if (slS[i] > 1) slS[i] -= 1;
      const heat = 1 - Math.abs(slS[i] - 0.5) * 2;
      const cr = (0.55 + heat * 0.45) * 0.8, cg = (0.16 + heat * 0.62) * 0.8, cb = (0.05 + heat * 0.30) * 0.8;
      const ca = Math.cos(slAngle[i]) * slRad[i], sa = Math.sin(slAngle[i]) * slRad[i];
      for (let e = 0; e < 2; e++) {
        const s = slS[i] + (e === 0 ? 0 : slLen[i] * dir);   // 第二个端点沿飞行方向拉开
        const cx = A.x * (1 - 2 * s), cy = A.y * (1 - 2 * s), cz = A.z * (1 - 2 * s);
        posAttr.setXYZ(i * 2 + e,
          cx + W.x * ca + U.x * sa,
          cy + W.y * ca + U.y * sa,
          cz + W.z * ca + U.z * sa);
        colAttr.setXYZ(i * 2 + e, cr, cg, cb);
      }
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  /** 破土尘土喷发 */
  function burstDust() {
    const posAttr = dustGeo.getAttribute('position');
    for (let i = 0; i < DUST_COUNT; i++) {
      posAttr.setXYZ(i, B.x, B.y, B.z);
      // 沿法线向外 + 锥形随机
      const rx = (Math.random() - 0.5), ry = (Math.random() - 0.5), rz = (Math.random() - 0.5);
      const v = 0.25 + Math.random() * 0.55;
      dustVel[i * 3] = (B.x * 1.6 + rx) * v;
      dustVel[i * 3 + 1] = (B.y * 1.6 + ry) * v;
      dustVel[i * 3 + 2] = (B.z * 1.6 + rz) * v;
    }
    posAttr.needsUpdate = true;
    dust.material.opacity = 0.95;
    dustT = 0;
  }

  function updateDust(dt) {
    if (dustT < 0) return;
    dustT += dt * speed;
    const posAttr = dustGeo.getAttribute('position');
    for (let i = 0; i < DUST_COUNT; i++) {
      posAttr.setXYZ(i,
        posAttr.getX(i) + dustVel[i * 3] * dt * speed,
        posAttr.getY(i) + dustVel[i * 3 + 1] * dt * speed,
        posAttr.getZ(i) + dustVel[i * 3 + 2] * dt * speed);
    }
    posAttr.needsUpdate = true;
    dust.material.opacity = Math.max(0, 0.95 * (1 - dustT / 1.4));
    if (dustT > 1.4) dustT = -1;
  }

  // ---------- HUD / 覆盖层 ----------
  function $(id) { return document.getElementById(id); }

  function hud(show) {
    const el = $('anim-hud');
    if (el) el.classList.toggle('show', show);
    if (show) { setProgress(0); }
  }
  function setHud(phase, depth) {
    const p = $('anim-phase'), d = $('anim-depth');
    if (p && p.textContent !== phase) p.textContent = phase;
    if (d) d.textContent = depth;
  }
  function setProgress(k) {
    const bar = $('anim-bar-fill');
    if (bar) bar.style.width = `${Math.round(clamp(k, 0, 1) * 100)}%`;
  }
  function depthText(r) {
    const depthKm = Math.max(0, (1 - r) * R_EARTH_KM);
    let layer = '地壳';
    if (r <= 0.191) layer = '内核（固态铁镍）';
    else if (r <= 0.545) layer = '外核（液态铁镍）';
    else if (r <= 0.9945) layer = '地幔';
    return `深度 ${depthKm.toFixed(0)} km · ${layer}`;
  }
  function vignette(on) {
    const el = $('anim-vignette');
    if (el) el.classList.toggle('show', on);
  }
  function flash(peak) {
    const el = $('anim-flash');
    if (!el) return;
    el.style.transition = 'none';
    el.style.opacity = String(peak);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = 'opacity 0.55s ease-out';
      el.style.opacity = '0';
    }));
  }
  function updatePauseBtn() {
    const b = $('anim-pause');
    if (b) b.textContent = state === 'PAUSED' ? '▶ 继续' : '⏸ 暂停';
  }
  function updateSpeedBtn() {
    const b = $('anim-speed');
    if (b) b.textContent = `${speed}x`;
  }

  /** 绑定 HUD 控件与键盘（由 main.js 在 DOM 就绪后调用一次） */
  function bindControls() {
    const pauseBtn = $('anim-pause');
    const skipBtn = $('anim-skip');
    const speedBtn = $('anim-speed');
    if (pauseBtn) pauseBtn.addEventListener('click', () => pause());
    if (skipBtn) skipBtn.addEventListener('click', () => skip());
    if (speedBtn) speedBtn.addEventListener('click', () => {
      // 循环 1 → 1.5 → 2 → 0.5 → 1
      const seq = [1, 1.5, 2, 0.5];
      const idx = seq.findIndex((v) => Math.abs(v - speed) < 1e-6);
      setSpeed(seq[(idx + 1) % seq.length]);
    });
    document.addEventListener('keydown', (e) => {
      if (state === 'IDLE') return;
      if (e.key === 'Escape') skip();
      else if (e.key === ' ') { e.preventDefault(); pause(); }
    });
    updateSpeedBtn();
  }

  // ---------- 工具 ----------
  function loadSpeed() {
    try {
      const v = parseFloat(localStorage.getItem(LS_SPEED));
      if (isFinite(v)) return Math.min(2, Math.max(0.5, v));
    } catch (e) { /* 静默 */ }
    return 1;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function easeIn(k) { return k * k * k; }
  function easeOut(k) { return 1 - Math.pow(1 - k, 3); }
  function easeInOut(k) { return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; }
  function smooth(k) { return k * k * (3 - 2 * k); }

  return { play, pause, skip, abort, setSpeed, isActive, getState, bindControls,
    __debug: () => ({ timeDip, milestoneDone, camS, milestoneTimer }) };   // 仅供测试断言（手册 A2.3）
})();
