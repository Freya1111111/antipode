/**
 * Render3D —— Three.js 3D 写实地球场景（融合「对跖点指挥台」HUD 视觉）
 * 依赖：window.THREE（three.min.js r148）、APP.GeoModule、APP.DataModule
 *
 * 视觉：昼夜混合（背阳面城市灯光）、云层（存在即加载）、大气渐变辉光、
 *       发光点位（核心+光晕+药丸标签+呼吸+hover）、对跖链路流光弧线、
 *       相机阻尼 + 静止 3s 恢复自转。
 * 动画钩子（AnimModule 专用，勿改）：getCtx / setCameraDriver / setEarthVisible / setFog / syncOrbitFromCamera
 */
window.APP = window.APP || {};
APP.Render3D = (function () {
  'use strict';

  const TEX_LON_OFFSET_DEG = 0;
  const TEX_V_FLIP = false;
  // 夜光贴图（three-globe 源）与 three.js 球 UV 对齐；镜像修正后无需偏移
  const NIGHT_LON_OFFSET = 0;
  const EARTH_R = 1.0;
  const CAM_DEFAULT_R = 2.6;
  const CAM_MIN_R = 1.35;
  const CAM_MAX_R = 8.0;
  const CITY_COUNT = 14;             // 3D 城市节点数
  const SPIN_IDLE = 3.0;             // 静止多久恢复自转（秒）

  const G = () => APP.GeoModule;
  const D = () => APP.DataModule;

  // 点位配色（对齐图例）
  const COLOR = { me: 0xffb054, antipode: 0x4fd2ff, city: 0x9b8cff };

  let renderer, scene, camera, earthGroup, earthMesh, atmosphere;
  let sunDir;                    // 平行光方向（夜光 shader 注入用）
  let cloudMesh;
  let pointsGroup, arcsGroup, hitMeshes = [];
  let mePointG, antiPointG, arcLink = null;
  let arcMatLink = null;
  let arcMeshes = [];        // 城市链路 mesh 列表（me → 各城市）
  let raycaster, clock;
  let cameraDriver = null;
  let hoveredPoint = null;
  let idleTimer = 0;
  let containerEl = null;    // (A2) init 容器引用：恢复后重设视口
  let glLost = false;        // (A2) WebGL 上下文丢失中 → 渲染循环暂停
  let glWatchdog = null;     // (A2) 8s 恢复窗口定时器句柄
  let glDegraded = false;    // (A2) 已判永久降级 2D（与 restored 事件互斥）
  const GL_WATCHDOG_MS = 8000; // (A2) 丢失后等待浏览器恢复的宽限期

  // (A1) Bloom 后期（王炸包 §4 A1）
  let composer = null, bloomPass = null;
  let bloomOn = true;        // 会话内生效值；初始值受 localStorage 记忆影响
  let fpsEMA = 60;           // 帧率滑动平均（EMA）
  let degradeTimer = 0;      // 低帧率持续计时（秒）
  let degradeStage = 0;      // 0 无降级 / 1 降档（一次）/ 2 已关闭（单向，会话内不回升）

  const cam = { theta: 0.9, phi: 1.1, radius: CAM_DEFAULT_R };
  const target = { theta: 0.9, phi: 1.1, radius: CAM_DEFAULT_R };
  const autoRotate = { on: true, speed: 0.05 };
  const night = { on: true };
  const arcsOn = { on: true };
  const labelsOn = { on: true };

  const state = {
    hasLocation: false,
    onPick: null,          // (lat, lon) 点击地表/城市
    onLocate: null,        // (a, b) 定位完成
    onHover: null,         // (point|null) 悬浮点位
    onNodes: null,         // (count) 节点数
    onReady: null,         // 主纹理加载完成（隐藏 loader）
    onGlLost: null,        // (A2) 上下文丢失（瞬态）：主控显示“恢复中”横幅 + 中断动画
    onGlRestored: null,    // (A2) 上下文恢复：主控隐藏横幅（three 内部已重建 GL 缓存）
    onGlLostFinal: null,   // (A2) 8s 内未恢复：主控永久降级 2D
  };

  // ---------- 初始化 ----------
  function init(container) {
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.outputEncoding = THREE.sRGBEncoding;
      container.appendChild(renderer.domElement);

      // (A2) WebGL 上下文丢失/恢复：three r148 内部已 preventDefault 并在恢复时重建 GL 缓存
      // （下次 render 惰性重传纹理/几何/程序），此处只负责“冻结渲染 + 8s 恢复窗口 + 超时降级 2D”。
      containerEl = container;
      renderer.domElement.addEventListener('webglcontextlost', onGlContextLost, false);
      renderer.domElement.addEventListener('webglcontextrestored', onGlContextRestored, false);

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.01, 100);

      clock = new THREE.Clock();
      raycaster = new THREE.Raycaster();

      buildStarfield();
      buildEarth();
      buildClouds();
      buildLights();
      buildAtmosphere();
      buildPoints();
      buildLink();
      bindEvents(container);
      window.addEventListener('resize', () => resize(container));

      buildComposer();   // (A1) Bloom 后期：失败自动回退直渲，不阻塞主链路
      animate();
      return { renderer, scene, camera };
    } catch (err) {
      throw err;
    }
  }

  // ---------- 星空：内翻大球贴 night-sky，压暗星点（参照 antipode-globe.html） ----------
  function buildStarfield() {
    scene.background = new THREE.Color(0x020409);   // 兜底深空黑
    const img = new Image();
    img.onload = () => {
      const skyTex = new THREE.Texture(img);
      skyTex.encoding = THREE.sRGBEncoding; // 关键：night-sky 是 sRGB，解码后暗空才纯净（否则灰蒙蒙、星点糊成一片）
      skyTex.needsUpdate = true;                    // r148: 普通 Texture 不显式上传则采样为黑
      const sky = new THREE.Mesh(
        new THREE.SphereGeometry(90, 48, 48),
        new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false })
      );
      sky.material.color = new THREE.Color(0x8a93b8);   // 压暗星点，保持高级感
      scene.add(sky);
    };
    img.src = 'assets/night-sky.png';
  }

  // ---------- 地球：位图兜底 → 卫星贴图（材质参数回退到已验证版本） ----------
  function buildEarth() {
    earthGroup = new THREE.Group();
    scene.add(earthGroup);

    const tex = makeLandmaskTexture();
    const mat = new THREE.MeshPhongMaterial({
      map: tex,
      specular: new THREE.Color(0x111111),
      shininess: 8,
    });
    earthMesh = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 96, 96), mat);
    earthGroup.add(earthMesh);

    // 昼夜混合：背阳面亮夜光（参照 antipode-globe.html:411-421）
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSunDir = { value: sunDir };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;')
        .replace('#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           // 向阳面 dayNight≈0 压暗灯光，背阳面≈1 亮起（1-smoothstep 等价于原型的反边写法）
           float dayNight = 1.0 - smoothstep(-0.25, 0.12, dot(normalize(vNormal), normalize(uSunDir)));
           totalEmissiveRadiance *= dayNight;`);
    };

    // 卫星贴图（写实）+ 法线
    const img = new Image();
    img.onload = () => {
      const sat = new THREE.Texture(img);
      sat.encoding = THREE.sRGBEncoding;
      applyTextureAlignment(sat);
      sat.needsUpdate = true;   // r148: 普通 Texture 不显式上传则 GPU 采样为黑
      mat.map = sat;
      mat.needsUpdate = true;
      const bump = new Image();
      bump.onload = () => {
        const b = new THREE.Texture(bump);
        b.needsUpdate = true;   // 同上，法线贴图也需显式上传
        mat.bumpMap = b;
        mat.bumpScale = 0.06;
        mat.needsUpdate = true;
      };
      bump.src = 'assets/earth_bump.jpg';
      // 夜光（背阳面城市灯光）
      const nightImg = new Image();
      nightImg.onload = () => {
        const nt = new THREE.Texture(nightImg);
        nt.encoding = THREE.sRGBEncoding;
        if (NIGHT_LON_OFFSET) {
          nt.offset.x = NIGHT_LON_OFFSET;
          nt.wrapS = THREE.RepeatWrapping;
        }
        nt.needsUpdate = true; // r148 必须显式上传
        mat.emissiveMap = nt;
        mat.emissive = new THREE.Color(0xffd9a0);
        mat.emissiveIntensity = night.on ? 1.25 : 0;
        mat.needsUpdate = true;
      };
      nightImg.src = 'assets/earth_night.jpg';
      if (state.onReady) state.onReady();
    };
    img.src = 'assets/earth.jpg';
  }

  /** 海陆位图 → CanvasTexture（兜底纹理） */
  function makeLandmaskTexture() {
    const W = 720, H = 360;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const land = [42, 96, 58], sea = [6, 18, 40];
    for (let row = 0; row < H; row++) {
      const lat = TEX_V_FLIP ? 90 - (row + 0.5) * (180 / H) : -90 + (row + 0.5) * (180 / H);
      for (let col = 0; col < W; col++) {
        let lon = -180 + (col + 0.5) * (360 / W) + TEX_LON_OFFSET_DEG;
        lon = G().normLon(lon);
        const isLand = D().landAt(lat, lon) === 'land';
        const c = isLand ? land : sea;
        const p = (row * W + col) * 4;
        img.data[p] = c[0]; img.data[p + 1] = c[1]; img.data[p + 2] = c[2]; img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    applyTextureAlignment(tex);
    return tex;
  }

  function applyTextureAlignment(tex) {
    if (TEX_LON_OFFSET_DEG) {
      tex.offset.x = TEX_LON_OFFSET_DEG / 360;
      tex.wrapS = THREE.RepeatWrapping;
    }
  }

  /** 云层：半透明云球壳，缓慢漂移（贴图自带透明通道，参照 antipode-globe.html:432-444） */
  function buildClouds() {
    const img = new Image();
    img.onload = () => {
      const t = new THREE.Texture(img);
      t.encoding = THREE.sRGBEncoding;
      t.needsUpdate = true; // r148 必须显式上传
      cloudMesh = new THREE.Mesh(
        new THREE.SphereGeometry(EARTH_R * 1.012, 96, 96),
        new THREE.MeshPhongMaterial({ map: t, transparent: true, opacity: 0.38, depthWrite: false })
      );
      earthGroup.add(cloudMesh);
    };
    img.src = 'assets/earth_clouds.png';
  }

  function buildLights() {
    // 回退到已验证的打光：环境光 + 暖白平行光
    scene.add(new THREE.AmbientLight(0x404860, 0.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(3, 1.5, 2);
    sunDir = sun.position.clone().normalize(); // 夜光 shader 注入用，与光源同向
    scene.add(sun);
  }

  /** 大气辉光：渐变蓝→蓝紫（Fresnel） */
  function buildAtmosphere() {
    atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.16, 64, 64),
      new THREE.ShaderMaterial({
        vertexShader: `
          varying vec3 vNormal;
          void main() {
            vNormal = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          varying vec3 vNormal;
          void main() {
            float rim = pow(0.68 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.6);
            vec3 col = mix(vec3(0.15, 0.42, 1.0), vec3(0.35, 0.55, 1.0), rim);
            gl_FragColor = vec4(col, 1.0) * rim * 1.15;
          }`,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
      })
    );
    scene.add(atmosphere);
  }

  // ---------- (A1) Bloom 后期管线（王炸包 §4 A1；依赖 vendor/three-post.js） ----------
  function buildComposer() {
    try {
      // localStorage 记忆（默认开；手动关过则本次会话初始为关）
      try {
        const saved = localStorage.getItem('antipode:bloom');
        if (saved === '0') bloomOn = false;
      } catch (e) { /* file:// 下可能禁用，静默 */ }
      if (typeof THREE.EffectComposer !== 'function' || typeof THREE.UnrealBloomPass !== 'function') {
        console.warn('[antipode] three-post 后期通道不可用，Bloom 已禁用（回退直渲）');
        bloomOn = false;
        return;
      }
      composer = new THREE.EffectComposer(renderer);
      composer.addPass(new THREE.RenderPass(scene, camera));
      bloomPass = new THREE.UnrealBloomPass(
        new THREE.Vector2(containerEl.clientWidth, containerEl.clientHeight),
        0.9,  // strength
        0.55, // radius
        0.82  // threshold：只让高亮部分发光（夜光/流光/地心光）
      );
      composer.addPass(bloomPass);
    } catch (e) {
      console.warn('[antipode] Bloom 初始化失败，回退直渲：', e);
      composer = null; bloomPass = null; bloomOn = false;
    }
  }

  /** (A1) 帧率自适应降级（单向）：EMA <45fps 持续 2s 降档一次；<32fps 持续 2s 关闭。 */
  function degradeCheck(dt) {
    if (!composer || !bloomOn || degradeStage >= 2) return;
    fpsEMA += (1 / Math.max(dt, 1e-4) - fpsEMA) * 0.05;
    degradeTimer += dt;
    if (degradeTimer < 2) return;
    degradeTimer = 0;
    if (fpsEMA < 32) {
      degradeStage = 2;
      bloomOn = false;   // 自动降级不写 localStorage：下个会话仍从默认值开始
      console.log('[antipode] 帧率过低，Bloom 已自动关闭（本会话内）');
    } else if (fpsEMA < 45 && degradeStage === 0) {
      degradeStage = 1;
      if (bloomPass) bloomPass.strength *= 0.7;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      if (containerEl) composer.setSize(containerEl.clientWidth, containerEl.clientHeight);
      console.log('[antipode] 帧率偏低，Bloom 降档');
    }
  }

  /** (A1) 手动开关（dock）。persist=false 用于自动降级，不写 localStorage。 */
  function setBloom(v, opts) {
    bloomOn = !!v;
    const o = opts || {};
    if (o.persist !== false) {
      try { localStorage.setItem('antipode:bloom', bloomOn ? '1' : '0'); } catch (e) { /* 静默 */ }
    }
    // 从关到开时恢复降档前的基本参数，避免“开了但很弱”的困惑
    if (bloomOn && bloomPass && degradeStage === 1) {
      bloomPass.strength *= 1 / 0.7;
      degradeStage = 0;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    }
    return bloomOn;
  }
  function isBloomOn() { return !!(composer && bloomOn); }

  // ---------- 点位系统：Me / 对跖点 / 城市节点 ----------
  function makeGlowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0.0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }
  const glowTex = makeGlowTexture();

  function makeLabelSprite(text, colorCss) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 72;
    const ctx = c.getContext('2d');
    ctx.font = '600 30px "PingFang SC", "Microsoft YaHei", sans-serif';
    const w = Math.min(ctx.measureText(text).width + 36, 240);
    const x0 = (256 - w) / 2;
    ctx.fillStyle = 'rgba(8, 12, 24, 0.72)';
    ctx.strokeStyle = colorCss;
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x0, 10, w, 50, 25);
    else {
      ctx.moveTo(x0 + 25, 10);
      ctx.arcTo(x0 + w, 10, x0 + w, 60, 25);
      ctx.arcTo(x0 + w, 60, x0, 60, 25);
      ctx.arcTo(x0, 60, x0, 10, 25);
      ctx.arcTo(x0, 10, x0 + w, 10, 25);
    }
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#eef2ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 36);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(0.30, 0.084, 1);
    return sp;
  }

  function createPoint(p) {
    const color = COLOR[p.type] || COLOR.city;
    const g = new THREE.Group();
    const pos = G().latLonToVec3(p.lat, p.lon);
    g.position.set(pos.x, pos.y, pos.z);

    const core = new THREE.Mesh(
      new THREE.SphereGeometry(p.type === 'me' ? 0.013 : (p.type === 'antipode' ? 0.013 : 0.009), 16, 16),
      new THREE.MeshBasicMaterial({ color })
    );
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    const glowBase = p.type === 'city' ? 0.075 : 0.11;
    glow.scale.set(glowBase, glowBase, 1);
    const label = makeLabelSprite(p.name, '#' + new THREE.Color(color).getHexString());
    const up = new THREE.Vector3(pos.x, pos.y, pos.z).normalize();
    label.position.copy(up.clone().multiplyScalar(0.075));
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 8, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.userData.point = p;

    g.add(core, glow, label, hit);
    g.userData = { point: p, glow, label, glowBase, phase: Math.random() * Math.PI * 2 };
    pointsGroup.add(g);
    hitMeshes.push(hit);
    return g;
  }

  function buildPoints() {
    pointsGroup = new THREE.Group();
    arcsGroup = new THREE.Group();
    earthGroup.add(pointsGroup, arcsGroup);

    mePointG = createPoint({ id: 'me', name: 'Me', lat: 39.9042, lon: 116.4074, type: 'me' });
    antiPointG = createPoint({ id: 'antipode', name: 'Antipode', lat: -39.9042, lon: -63.5926, type: 'antipode' });
    mePointG.visible = false;
    antiPointG.visible = false;

    // 城市节点：人口 top N
    const cities = D().topCities(CITY_COUNT);
    for (const c of cities) {
      createPoint({ id: c.name, name: c.name, lat: c.lat, lon: c.lon, type: 'city' });
    }
    if (state.onNodes) state.onNodes(hitMeshes.length);
  }

  // ---------- 对跖链路：Me → 对跖点 流光弧线 ----------
  /** 对跖/城市链路弧线：沿大圆插值，恒定抬升保证不穿入地球；
   *  对跖(va≈-vb)时叉积轴退化，改用垂直于 va 的任意轴，保证弧线稳定成型。 */
  function makeArcCurve(a, b) {
    const v1 = G().latLonToVec3(a.lat, a.lon);
    const v2 = G().latLonToVec3(b.lat, b.lon);
    const va = new THREE.Vector3(v1.x, v1.y, v1.z);
    const vb = new THREE.Vector3(v2.x, v2.y, v2.z);
    const angle = va.angleTo(vb);
    let axis = new THREE.Vector3().crossVectors(va, vb);
    if (axis.lengthSq() < 1e-8) {
      const ref = Math.abs(va.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      axis = new THREE.Vector3().crossVectors(va, ref).normalize();
    } else axis.normalize();
    const peak = EARTH_R * (0.01 + Math.min(angle, Math.PI) * 0.035);   // 中部拱起（弧度适中偏小）
    const pts = [];
    const N = 64;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = va.clone().applyAxisAngle(axis, angle * t);
      p.multiplyScalar(EARTH_R + 0.015 + peak * Math.sin(Math.PI * t));
      pts.push(p);
    }
    return new THREE.CatmullRomCurve3(pts);
  }

  function buildLink() {
    arcMatLink = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: new THREE.Color(COLOR.me) },
        uColorB: { value: new THREE.Color(COLOR.antipode) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uTime;
        uniform vec3 uColorA, uColorB;
        void main() {
          vec3 base = mix(uColorA, uColorB, vUv.x);
          float f = fract(vUv.x - uTime * 0.14);
          float pulse = smoothstep(0.0, 0.05, f) * smoothstep(0.30, 0.05, f);
          float glow = 0.34 + pulse * 0.95;
          gl_FragColor = vec4(base * glow, glow);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    arcLink = new THREE.Mesh(
      new THREE.TubeGeometry(makeArcCurve({ lat: 39.9042, lon: 116.4074 }, { lat: -39.9042, lon: -63.5926 }), 72, 0.0022, 8, false),
      arcMatLink
    );
    arcLink.visible = false;
    arcsGroup.add(arcLink);

    // 城市链路：me → 全部 top 城市（共享流光材质，参照 antipode-globe 通信网络）
    rebuildCityArcs({ lat: 39.9042, lon: 116.4074 });
  }

  /** 城市链路：me → 各城市，起点随定位重建 */
  function rebuildCityArcs(me) {
    for (const m of arcMeshes) {
      arcsGroup.remove(m);
      if (m.geometry) m.geometry.dispose();
    }
    arcMeshes.length = 0;
    const cities = D().topCities(CITY_COUNT);
    for (const c of cities) {
      const mesh = new THREE.Mesh(
        new THREE.TubeGeometry(makeArcCurve(me, c), 72, 0.0022, 8, false),
        arcMatLink
      );
      mesh.visible = false;
      arcsGroup.add(mesh);
      arcMeshes.push(mesh);
    }
  }

  // ---------- 交互 ----------
  function bindEvents(container) {
    const el = renderer.domElement;
    let dragging = false, lastX = 0, lastY = 0, pinchDist = 0;
    const touches = new Map();

    el.addEventListener('pointerdown', (e) => {
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
      idleTimer = 0;
    });
    el.addEventListener('pointermove', (e) => {
      updateHover(e.clientX, e.clientY);
      if (!dragging || e.pointerType !== 'mouse') return;
      target.theta -= (e.clientX - lastX) * 0.0045;
      target.phi = clamp(target.phi - (e.clientY - lastY) * 0.0045, 0.15, Math.PI - 0.15);
      lastX = e.clientX; lastY = e.clientY;
      idleTimer = 0;
    });
    const onUp = (e) => {
      dragging = false;
      if (e && downPos && Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]) < 5) {
        handleClick(e.clientX, e.clientY);
      }
      downPos = null;
    };
    let downPos = null;
    el.addEventListener('pointerdown', (e) => { downPos = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', () => { dragging = false; downPos = null; });

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      target.radius = clamp(target.radius * (e.deltaY > 0 ? 1.07 : 0.93), CAM_MIN_R, CAM_MAX_R);
    }, { passive: false });

    el.addEventListener('touchstart', (e) => {
      for (const t of e.changedTouches) touches.set(t.identifier, [t.clientX, t.clientY]);
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinchDist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      }
      idleTimer = 0;
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (touches.size === 2 && e.touches.length === 2) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (pinchDist > 0) target.radius = clamp(target.radius * (pinchDist / d), CAM_MIN_R, CAM_MAX_R);
        pinchDist = d;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        const prev = touches.get(t.identifier);
        if (prev) {
          target.theta -= (t.clientX - prev[0]) * 0.005;
          target.phi = clamp(target.phi - (t.clientY - prev[1]) * 0.005, 0.15, Math.PI - 0.15);
        }
        touches.set(t.identifier, [t.clientX, t.clientY]);
      }
      idleTimer = 0;
    }, { passive: false });
    el.addEventListener('touchend', (e) => {
      for (const t of e.changedTouches) touches.delete(t.identifier);
      pinchDist = 0;
    }, { passive: true });
  }

  function setRay(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
  }

  /** 悬浮高亮 + tip（节流在事件频率内足够） */
  function updateHover(x, y) {
    setRay(x, y);
    const hits = raycaster.intersectObjects(hitMeshes, false);
    const p = hits.length ? hits[0].object.userData.point : null;
    if (p !== hoveredPoint) {
      hoveredPoint = p;
      renderer.domElement.style.cursor = p ? 'pointer' : '';
      if (state.onHover) state.onHover(p);
    }
  }

  /** 点击：城市节点 → 定位到该城市；地表 → 重新定位 */
  function handleClick(x, y) {
    setRay(x, y);
    const hitP = raycaster.intersectObjects(hitMeshes, false);
    if (hitP.length) {
      const p = hitP[0].object.userData.point;
      if (p.type === 'city' && state.onPick) state.onPick(p.lat, p.lon);
      return;
    }
    const hit = raycaster.intersectObject(earthMesh, false);
    if (!hit.length) return;
    const local = earthMesh.worldToLocal(hit[0].point.clone());
    local.normalize();
    const ll = G().vec3ToLatLon(local);
    if (state.onPick) state.onPick(ll.lat, ll.lon);
  }

  // ---------- 相机（阻尼 + 静止恢复自转） ----------
  function updateCamera(dt) {
    if (cameraDriver) { cameraDriver(dt); return; }
    idleTimer += dt;
    if (autoRotate.on && idleTimer > SPIN_IDLE) target.theta += autoRotate.speed * dt;
    const k = 1 - Math.pow(0.0001, dt);
    cam.theta += (target.theta - cam.theta) * k;
    cam.phi += (target.phi - cam.phi) * k;
    cam.radius += (target.radius - cam.radius) * k;
    const sinPhi = Math.sin(cam.phi);
    camera.position.set(
      cam.radius * sinPhi * Math.cos(cam.theta),
      cam.radius * Math.cos(cam.phi),
      cam.radius * sinPhi * Math.sin(cam.theta)
    );
    camera.lookAt(0, 0, 0);
  }

  // ---------- 动画帧 ----------
  function animate() {
    requestAnimationFrame(animate);
    if (glLost) return;    // (A2) 上下文丢失：暂停一切渲染，等恢复或降级（rAF 保持运转以便恢复后自动续跑）
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    updateCamera(dt);
    // 地球不自转（对齐原型：相机绕地球转，高光随视角扫过地表）
    if (cloudMesh) cloudMesh.rotation.y += dt * 0.008;
    if (arcMatLink) arcMatLink.uniforms.uTime.value = t;

    // 点位呼吸 + hover 放大
    for (const g of pointsGroup.children) {
      if (!g.visible) continue;
      const u = g.userData;
      const hl = hoveredPoint && hoveredPoint.id === u.point.id ? 1.45 : 1.0;
      const s = u.glowBase * (1 + Math.sin(t * 2.2 + u.phase) * 0.14) * hl;
      u.glow.scale.set(s, s, 1);
      u.glow.material.opacity = hl > 1 ? 1.0 : 0.85;
    }
    // (A1) 渲染出口：Bloom 管线或直渲
    degradeCheck(dt);
    if (composer && bloomOn) composer.render();
    else renderer.render(scene, camera);
  }

  // ---------- (A2) WebGL 上下文丢失/恢复 ----------
  /**
   * 上下文丢失：冻结渲染并开启 8s 恢复窗口。
   * 出口互斥设计：
   *  - restored 先到 → 清 watchdog、解冻 → 3D 自动续跑（three 内部 Mt() 已重建缓存）；
   *  - watchdog 先到 → glDegraded=true 判永久降级 → 此后迟到的 restored 一律忽略，
   *    避免“已切 2D 又被恢复事件拽回 3D”。
   *  - glLost 期间再次收到 lost（重复事件）→ 直接忽略，保持原 watchdog 不变。
   */
  function onGlContextLost(e) {
    if (glDegraded || glLost) return;
    if (e && e.preventDefault) e.preventDefault();   // 幂等：three 内部已 preventDefault
    glLost = true;
    if (state.onGlLost) state.onGlLost();
    if (glWatchdog) clearTimeout(glWatchdog);
    glWatchdog = setTimeout(() => {
      glWatchdog = null;
      if (!glLost) return;               // 窗口内已恢复（防御分支）
      glDegraded = true;                 // 互斥：此后 restored 一律忽略
      if (state.onGlLostFinal) state.onGlLostFinal();
    }, GL_WATCHDOG_MS);
  }

  function onGlContextRestored() {
    if (glDegraded) return;              // 互斥：watchdog 已判永久降级，忽略迟到恢复
    if (!glLost) return;                 // 无丢失记录：忽略杂散事件
    if (glWatchdog) { clearTimeout(glWatchdog); glWatchdog = null; }
    glLost = false;
    if (containerEl) resize(containerEl); // 重设视口，使下一帧即按最新尺寸渲染
    if (state.onGlRestored) state.onGlRestored();
  }

  // ---------- 对外 API ----------
  function detectWebGL() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext &&
        (c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (e) { return false; }
  }

  function resize(container) {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    if (glLost) return;            // (A2) 上下文丢失期间不动 GL（恢复事件里会补一次 resize）
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    if (composer) composer.setSize(w, h);   // (A1) 后期缓冲跟随视口
  }

  function setLocation(lat, lon, opts) {
    const o = opts || {};
    const a = { lat, lon };
    const b = G().antipode(lat, lon);

    const va = G().latLonToVec3(a.lat, a.lon);
    const vb = G().latLonToVec3(b.lat, b.lon);
    mePointG.position.set(va.x, va.y, va.z);
    antiPointG.position.set(vb.x, vb.y, vb.z);
    mePointG.visible = true;
    antiPointG.visible = true;
    mePointG.userData.point = { ...mePointG.userData.point, lat, lon };
    antiPointG.userData.point = { ...antiPointG.userData.point, lat: b.lat, lon: b.lon };
    // 标签沿“球心→该点”法线方向向外偏移；定位点会变，必须重新定向，否则标签方向错乱/被球体遮挡
    mePointG.userData.label.position.copy(new THREE.Vector3(va.x, va.y, va.z).normalize().multiplyScalar(0.075));
    antiPointG.userData.label.position.copy(new THREE.Vector3(vb.x, vb.y, vb.z).normalize().multiplyScalar(0.075));

    // 对跖链路弧线随定位重建
    if (arcLink && arcLink.geometry) arcLink.geometry.dispose();
    arcLink.geometry = new THREE.TubeGeometry(makeArcCurve(a, b), 72, 0.0022, 8, false);
    arcLink.visible = arcsOn.on;
    rebuildCityArcs(a);

    if (o.orient !== false) {
      const dir = new THREE.Vector3(va.x, va.y, va.z);
      target.phi = Math.acos(Math.max(-1, Math.min(1, dir.y)));
      target.theta = Math.atan2(dir.z, dir.x);
      cam.theta = target.theta;
      cam.phi = target.phi;
      cam.radius = target.radius;
      idleTimer = 0;
    }
    state.hasLocation = true;
    for (const m of arcMeshes) m.visible = arcsOn.on;
    if (state.onLocate) state.onLocate(a, b);
  }

  function setAutoRotate(v) { autoRotate.on = !!v; }

  // HUD 开关（dock / switches）
  function setNight(v) {
    night.on = !!v;
    const mat = earthMesh.material;
    if (mat && mat.emissiveMap) mat.emissiveIntensity = night.on ? 1.25 : 0;
  }
  function setArcsVisible(v) {
    arcsOn.on = !!v;
    if (arcLink) arcLink.visible = v && state.hasLocation;
    for (const m of arcMeshes) m.visible = v && state.hasLocation;
  }
  function setLabelsVisible(v) {
    labelsOn.on = !!v;
    for (const g of pointsGroup.children) g.userData.label.visible = v;
  }

  // ---------- 动画接管钩子（AnimModule 专用） ----------
  function getCtx() {
    return { scene, camera, earthGroup, earthMesh, atmosphere, EARTH_R };
  }
  function setCameraDriver(fn) { cameraDriver = fn || null; }
  function setEarthVisible(v) {
    earthGroup.visible = !!v;
    atmosphere.visible = !!v;
  }
  function setFog(fog) { scene.fog = fog || null; }
  function syncOrbitFromCamera() {
    const p = camera.position;
    const r = Math.max(p.length(), 1e-6);
    cam.radius = target.radius = clamp(r, CAM_MIN_R, CAM_MAX_R);
    cam.phi = target.phi = clamp(Math.acos(clamp(p.y / r, -1, 1)), 0.12, Math.PI - 0.12);
    cam.theta = target.theta = Math.atan2(p.z, p.x);
  }

  return {
    init, setLocation, pickAt: handleClick, resize, setAutoRotate, detectWebGL, state,
    setNight, setArcsVisible, setLabelsVisible,
    getCtx, setCameraDriver, setEarthVisible, setFog, syncOrbitFromCamera,
    setBloom, isBloomOn,   // (A1)
  };

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
})();
