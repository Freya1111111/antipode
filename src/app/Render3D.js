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
  // 夜光贴图（three-globe 源）与主贴图（Blue Marble）经度基准不同：0.5 = 偏移 180°
  // 若夜光灯光位置与陆地错位，调整此值（0 或 0.5 二选一）
  const NIGHT_LON_OFFSET = 0.5;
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
  let cloudMesh;
  let pointsGroup, arcsGroup, hitMeshes = [];
  let mePointG, antiPointG, arcLink = null;
  let arcMatLink = null;
  let raycaster, clock;
  let cameraDriver = null;
  let hoveredPoint = null;
  let idleTimer = 0;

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
  };

  // ---------- 纹理加载诊断（临时排查用，定位后删除） ----------
  const diagEl = (() => {
    const d = document.createElement('div');
    d.id = 'tex-diag';
    d.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:999;font:11px Consolas,monospace;color:#7fdbff;background:rgba(0,0,0,0.75);padding:6px 10px;border-radius:6px;max-width:70vw;white-space:pre-wrap;pointer-events:none;';
    document.body.appendChild(d);
    return d;
  })();
  function diag(msg) {
    diagEl.textContent += msg + '\n';
    console.log('[tex-diag]', msg);
  }
  function trackTex(el, label) {
    el.onload = () => diag(`✓ ${label} ${el.naturalWidth || ''}×${el.naturalHeight || ''}`);
    el.onerror = () => diag(`✗ ${label} 加载失败: ${el.src}`);
  }

  // 全局错误捕获：任何异常显示到诊断条（定位 init 中断）
  window.addEventListener('error', (e) => {
    diag('❗ 异常: ' + (e.message || (e.error && e.error.message) || 'unknown'));
  });
  window.addEventListener('unhandledrejection', (e) => {
    diag('❗ promise: ' + ((e.reason && e.reason.message) || e.reason || 'unknown'));
  });

  // ---------- 初始化 ----------
  function init(container) {
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.outputEncoding = THREE.sRGBEncoding;
      container.appendChild(renderer.domElement);

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.01, 100);

      clock = new THREE.Clock();
      raycaster = new THREE.Raycaster();

      buildStarfield();
      buildEarth();
      buildLights();
      buildAtmosphere();
      buildPoints();
      buildLink();
      bindEvents(container);
      window.addEventListener('resize', () => resize(container));

      animate();
      diag('✓ init 完成，渲染循环启动');
      return { renderer, scene, camera };
    } catch (err) {
      diag('❗ init 异常: ' + err.message);
      diag((err.stack || '').split('\n').slice(0, 4).join('\n'));
      throw err;
    }
  }

  // ---------- 星空：scene.background + 稀疏提亮（只留星点，压掉暗噪） ----------
  function buildStarfield() {
    scene.background = new THREE.Color(0x020409);
    const img = new Image();
    trackTex(img, 'night-sky.png');
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || 2048;
      c.height = img.naturalHeight || 1024;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const data = ctx.getImageData(0, 0, c.width, c.height);
      const px = data.data;
      for (let i = 0; i < px.length; i += 4) {
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (lum > 90) {
          // 真星点：提亮并带光晕扩散
          px[i] = Math.min(255, px[i] * 3.5);
          px[i + 1] = Math.min(255, px[i + 1] * 3.5);
          px[i + 2] = Math.min(255, px[i + 2] * 3.5);
        } else {
          px[i] = px[i + 1] = px[i + 2] = 0; // 暗噪压黑，保持稀疏
        }
      }
      ctx.putImageData(data, 0, 0);
      const t = new THREE.CanvasTexture(c);
      t.mapping = THREE.EquirectangularReflectionMapping;
      scene.background = t;
      diag('✓ 星空背景已设置（稀疏提亮）');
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

    // 卫星贴图（写实）+ 法线
    const img = new Image();
    trackTex(img, 'earth.jpg(主贴图)');
    img.onload = () => {
      diag('→ earth.jpg onload 触发，开始替换贴图');
      const sat = new THREE.Texture(img);
      sat.encoding = THREE.sRGBEncoding;
      applyTextureAlignment(sat);
      mat.map = sat;
      mat.needsUpdate = true;
      const bump = new Image();
      trackTex(bump, 'earth_bump.jpg');
      bump.onload = () => {
        const b = new THREE.Texture(bump);
        mat.bumpMap = b;
        mat.bumpScale = 0.06;
        mat.needsUpdate = true;
      };
      bump.src = 'assets/earth_bump.jpg';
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

  function buildLights() {
    // 回退到已验证的打光：环境光 + 暖白平行光
    scene.add(new THREE.AmbientLight(0x404860, 0.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(3, 1.5, 2);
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
  function makeArcCurve(a, b) {
    const v1 = G().latLonToVec3(a.lat, a.lon);
    const v2 = G().latLonToVec3(b.lat, b.lon);
    const va = new THREE.Vector3(v1.x, v1.y, v1.z);
    const vb = new THREE.Vector3(v2.x, v2.y, v2.z);
    const angle = va.angleTo(vb);
    const alt = EARTH_R * (0.06 + angle * 0.22);
    const mid = va.clone().add(vb).multiplyScalar(0.5).normalize().multiplyScalar(EARTH_R + alt);
    const c1 = va.clone().lerp(mid, 0.55).normalize().multiplyScalar(EARTH_R + alt * 0.72);
    const c2 = vb.clone().lerp(mid, 0.55).normalize().multiplyScalar(EARTH_R + alt * 0.72);
    return new THREE.CubicBezierCurve3(va, c1, c2, vb);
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
  let firstFrameDiag = false;
  function animate() {
    requestAnimationFrame(animate);
    if (!firstFrameDiag) {
      firstFrameDiag = true;
      diag('✓ 渲染循环运行中（第1帧）');
    }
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
    renderer.render(scene, camera);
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
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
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

    // 对跖链路弧线随定位重建
    if (arcLink && arcLink.geometry) arcLink.geometry.dispose();
    arcLink.geometry = new THREE.TubeGeometry(makeArcCurve(a, b), 72, 0.0022, 8, false);
    arcLink.visible = arcsOn.on;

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
  };

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
})();
