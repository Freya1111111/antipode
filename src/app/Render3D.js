/**
 * Render3D —— Three.js 3D 写实地球场景
 * 依赖：window.THREE（three.min.js r148）、APP.GeoModule、APP.DataModule
 *
 * 对齐常量（浏览器验证后微调）：
 *   TEX_LON_OFFSET_DEG  纹理经度偏移（度）：贴图与标记错位时调整
 *   TEX_V_FLIP          canvas 行序是否翻转
 */
window.APP = window.APP || {};
APP.Render3D = (function () {
  'use strict';

  const TEX_LON_OFFSET_DEG = 0;
  const TEX_V_FLIP = false;
  const EARTH_R = 1.0;            // 场景中地球半径
  const CAM_DEFAULT_R = 2.6;      // 相机默认距离
  const CAM_MIN_R = 1.35;
  const CAM_MAX_R = 8.0;

  const G = () => APP.GeoModule;
  const D = () => APP.DataModule;

  let renderer, scene, camera, earthGroup, earthMesh, atmosphere;
  let starfieldTex;
  let markerSource, markerAntipode;
  let ray = null;
  let raycaster;
  let clock;
  let cameraDriver = null; // 动画接管相机的驱动函数（AnimModule 注入），null = 轨道相机

  // 相机球坐标（绕地球旋转）
  const cam = { theta: 0.9, phi: 1.1, radius: CAM_DEFAULT_R };
  const target = { theta: 0.9, phi: 1.1, radius: CAM_DEFAULT_R }; // 平滑目标
  const autoRotate = { on: true, speed: 0.05 }; // 弧度/秒

  const state = {
    hasLocation: false,
    onPick: null,          // 点选回调 (lat, lon)
    onLocate: null,        // 定位完成回调
  };

  // ---------- 场景初始化 ----------
  function init(container) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputEncoding = THREE.sRGBEncoding;
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.01, 100);

    clock = new THREE.Clock();
    raycaster = new THREE.Raycaster();
    ray = { x: 0, y: 0 };

    buildStarfield();
    buildEarth();
    buildMarkers();
    buildLights();
    buildAtmosphere();

    bindEvents(container);
    window.addEventListener('resize', () => resize(container));

    animate();
    return { renderer, scene, camera };
  }

  /** 星空背景（galaxy_starfield.png 等距柱状） */
  function buildStarfield() {
    const img = new Image();
    img.onload = () => {
      starfieldTex = new THREE.Texture(img);
      starfieldTex.mapping = THREE.EquirectangularReflectionMapping;
      scene.background = starfieldTex;
    };
    img.src = 'assets/starfield.png';
    // 兜底：无星空时深空色
    scene.background = new THREE.Color(0x02030a);
  }

  /** 地球：先用海陆位图渲染 canvas 纹理（形状准确），异步替换为卫星贴图 */
  function buildEarth() {
    earthGroup = new THREE.Group();
    scene.add(earthGroup);

    const tex = makeLandmaskTexture();
    earthMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R, 96, 96),
      new THREE.MeshPhongMaterial({ map: tex, specular: new THREE.Color(0x111111), shininess: 8 })
    );
    earthGroup.add(earthMesh);

    // 异步加载 Blue Marble 卫星贴图（写实升级）
    const img = new Image();
    img.onload = () => {
      const sat = new THREE.Texture(img);
      sat.encoding = THREE.sRGBEncoding;
      applyTextureAlignment(sat);
      earthMesh.material.map = sat;
      earthMesh.material.needsUpdate = true;
      const bump = new Image();
      bump.onload = () => {
        const b = new THREE.Texture(bump);
        earthMesh.material.bumpMap = b;
        earthMesh.material.bumpScale = 0.06;
        earthMesh.material.needsUpdate = true;
      };
      bump.src = 'assets/earth_bump.jpg';
    };
    img.src = 'assets/earth.jpg';
  }

  /** 海陆位图 → CanvasTexture（调试/兜底纹理，形状与数据一致） */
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

  /** 纹理对齐（经度/纬度方向修正，浏览器验证用） */
  function applyTextureAlignment(tex) {
    if (TEX_LON_OFFSET_DEG) {
      tex.offset.x = TEX_LON_OFFSET_DEG / 360;
      tex.wrapS = THREE.RepeatWrapping;
    }
  }

  /** 双标记：起点（红）+ 对跖点（蓝） */
  function buildMarkers() {
    const mk = (color) => {
      const g = new THREE.Group();
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.018, 16, 16),
        new THREE.MeshBasicMaterial({ color })
      );
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.028, 0.036, 32),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
      );
      g.add(dot); g.add(ring);
      ring.lookAt(0, 0, 0); // 环面朝向球心
      g.userData.ring = ring;
      g.userData.phase = Math.random() * Math.PI * 2;
      g.visible = false;
      earthGroup.add(g);
      return g;
    };
    markerSource = mk(0xff4455);
    markerAntipode = mk(0x33ccff);
  }

  function buildLights() {
    scene.add(new THREE.AmbientLight(0x404860, 0.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(3, 1.5, 2);
    scene.add(sun);
  }

  /** 大气辉光（Fresnel，BackSide） */
  function buildAtmosphere() {
    atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.18, 64, 64),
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
            float intensity = pow(0.62 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.2);
            gl_FragColor = vec4(0.25, 0.55, 1.0, 1.0) * intensity;
          }`,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
      })
    );
    scene.add(atmosphere);
  }

  // ---------- 交互：拖拽旋转 / 滚轮缩放 / 触摸 ----------
  function bindEvents(container) {
    const el = renderer.domElement;
    let dragging = false, lastX = 0, lastY = 0;
    let pinchDist = 0;

    el.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX; lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (dragging && e.pointerType === 'mouse') {
        const dx = e.clientX - lastX, dy = e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY;
        target.theta -= dx * 0.005;
        target.phi = clamp(target.phi - dy * 0.005, 0.12, Math.PI - 0.12);
        autoRotate.on = false;
      }
      // 记录鼠标位置供点选
      ray.x = (e.clientX / container.clientWidth) * 2 - 1;
      ray.y = -(e.clientY / container.clientHeight) * 2 + 1;
    });
    const onUp = () => { dragging = false; };
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);

    // 点击拾取（区分拖拽：位移小才算点击）
    let downPos = null;
    el.addEventListener('pointerdown', (e) => { downPos = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', (e) => {
      if (downPos && Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]) < 5) {
        pickAt(e.clientX, e.clientY);
      }
      downPos = null;
    });

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      target.radius = clamp(target.radius * (e.deltaY > 0 ? 1.08 : 0.92), CAM_MIN_R, CAM_MAX_R);
    }, { passive: false });

    // 触摸：单指旋转 / 双指缩放
    let touches = new Map();
    el.addEventListener('touchstart', (e) => {
      for (const t of e.changedTouches) touches.set(t.identifier, [t.clientX, t.clientY]);
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinchDist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      }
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
          target.phi = clamp(target.phi - (t.clientY - prev[1]) * 0.005, 0.12, Math.PI - 0.12);
          autoRotate.on = false;
        }
        touches.set(t.identifier, [t.clientX, t.clientY]);
      }
    }, { passive: false });
    el.addEventListener('touchend', (e) => {
      for (const t of e.changedTouches) touches.delete(t.identifier);
      pinchDist = 0;
    }, { passive: true });
  }

  /** 屏幕坐标拾取地球表面 → (lat, lon) */
  function pickAt(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hits = raycaster.intersectObject(earthMesh, false);
    if (!hits.length) return;
    const local = earthMesh.worldToLocal(hits[0].point.clone());
    local.normalize();
    const ll = G().vec3ToLatLon(local);
    if (state.onPick) state.onPick(ll.lat, ll.lon);
  }

  /** 平滑相机跟随目标（动画接管时交给 cameraDriver） */
  function updateCamera(dt) {
    if (cameraDriver) { cameraDriver(dt); return; }
    if (autoRotate.on) target.theta += autoRotate.speed * dt;
    const k = 1 - Math.pow(0.001, dt); // 平滑系数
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

  /** 标记呼吸动画 */
  function pulseMarkers(time) {
    for (const m of [markerSource, markerAntipode]) {
      if (!m.visible) continue;
      m.userData.phase += 0.04;
      const s = 1 + Math.sin(m.userData.phase) * 0.25;
      m.userData.ring.scale.set(s, s, s);
      m.userData.ring.material.opacity = 0.55 + Math.sin(m.userData.phase) * 0.35;
    }
  }

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    updateCamera(dt);
    if (autoRotate.on) earthGroup.rotation.y += autoRotate.speed * dt;
    pulseMarkers(clock.elapsedTime);
    renderer.render(scene, camera);
  }

  // ---------- 对外 API ----------
  /** WebGL 可用性探测（降级开关） */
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
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  /**
   * 定位：更新双标记并可选把相机转向该点
   * opts.orient: 是否旋转视角朝向该点（默认 true）
   */
  function setLocation(lat, lon, opts) {
    const o = opts || {};
    const a = { lat, lon };
    const b = G().antipode(lat, lon);

    const va = G().latLonToVec3(a.lat, a.lon);
    const vb = G().latLonToVec3(b.lat, b.lon);
    markerSource.position.set(va.x, va.y, va.z);
    markerAntipode.position.set(vb.x, vb.y, vb.z);
    markerSource.visible = true;
    markerAntipode.visible = true;
    markerSource.userData.ring.lookAt(0, 0, 0);
    markerAntipode.userData.ring.lookAt(0, 0, 0);

    if (o.orient !== false) {
      // 相机移动到起点所在方向（保持当前距离）
      const dir = new THREE.Vector3(va.x, va.y, va.z);
      target.phi = Math.acos(Math.max(-1, Math.min(1, dir.y)));
      target.theta = Math.atan2(dir.z, dir.x);
      cam.theta = target.theta;
      cam.phi = target.phi;
      cam.radius = target.radius;
      autoRotate.on = false;
    }
    state.hasLocation = true;
    if (state.onLocate) state.onLocate(a, b);
  }

  /** 动画期间禁用/恢复自转 */
  function setAutoRotate(v) { autoRotate.on = !!v; }

  // ---------- 动画接管钩子（AnimModule 专用，方案书 §4.3） ----------
  /** 暴露场景内部对象（只读使用） */
  function getCtx() {
    return { scene, camera, earthGroup, earthMesh, atmosphere, EARTH_R };
  }
  /** 注入/移除相机驱动：fn(dt) 每帧直接控制 camera；传 null 交还轨道相机 */
  function setCameraDriver(fn) { cameraDriver = fn || null; }
  /** 地球（含标记）与大气整体显隐 —— 穿心隧道段使用 */
  function setEarthVisible(v) {
    earthGroup.visible = !!v;
    atmosphere.visible = !!v;
  }
  /** 设置/清除雾效（隧道氛围），传 null 清除 */
  function setFog(fog) { scene.fog = fog || null; }
  /** 动画结束后把轨道相机参数同步到当前 camera 位姿，避免交还时跳变 */
  function syncOrbitFromCamera() {
    const p = camera.position;
    const r = Math.max(p.length(), 1e-6);
    cam.radius = target.radius = clamp(r, CAM_MIN_R, CAM_MAX_R);
    cam.phi = target.phi = clamp(Math.acos(clamp(p.y / r, -1, 1)), 0.12, Math.PI - 0.12);
    cam.theta = target.theta = Math.atan2(p.z, p.x);
  }

  return {
    init, setLocation, pickAt, resize, setAutoRotate, detectWebGL, state,
    getCtx, setCameraDriver, setEarthVisible, setFog, syncOrbitFromCamera,
  };

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
})();
