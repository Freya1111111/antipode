#!/usr/bin/env node
/**
 * test/smoke-anim.mjs —— 穿心动画 Node 侧无头冒烟测试
 * 沙箱无法开浏览器（方案书 R5），用最小 THREE/DOM 桩驱动 AnimModule 全时间轴，
 * 验证：三段状态机推进、粒子/尘土更新、暂停/调速/跳过/中断均无异常。
 *
 * 用法：node test/smoke-anim.mjs
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

// ---------- 最小 THREE 桩（仅实现 AnimModule 用到的方法） ----------
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  cross(v) { return this.crossVectors(this, v); }
  crossVectors(a, b) {
    const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
    this.x = x; this.y = y; this.z = z; return this;
  }
  lengthSq() { return this.x ** 2 + this.y ** 2 + this.z ** 2; }
  length() { return Math.sqrt(this.lengthSq()); }
  normalize() { const l = this.length() || 1; return this.multiplyScalar(1 / l); }
  setLength(l) { return this.normalize().multiplyScalar(l); }
  lerp(v, k) { this.x += (v.x - this.x) * k; this.y += (v.y - this.y) * k; this.z += (v.z - this.z) * k; return this; }
  lerpVectors(a, b, k) { this.x = a.x + (b.x - a.x) * k; this.y = a.y + (b.y - a.y) * k; this.z = a.z + (b.z - a.z) * k; return this; }
  applyAxisAngle(axis, ang) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const { x, y, z } = this, { x: ux, y: uy, z: uz } = axis;
    this.x = (c + ux * ux * (1 - c)) * x + (ux * uy * (1 - c) - uz * s) * y + (ux * uz * (1 - c) + uy * s) * z;
    this.y = (uy * ux * (1 - c) + uz * s) * x + (c + uy * uy * (1 - c)) * y + (uy * uz * (1 - c) - ux * s) * z;
    this.z = (uz * ux * (1 - c) - uy * s) * x + (uz * uy * (1 - c) + ux * s) * y + (c + uz * uz * (1 - c)) * z;
    return this;
  }
}
class BufferAttribute {
  constructor(arr, size) { this.array = arr; this.itemSize = size; this.needsUpdate = false; }
  setXYZ(i, x, y, z) { this.array[i * 3] = x; this.array[i * 3 + 1] = y; this.array[i * 3 + 2] = z; return this; }
  getX(i) { return this.array[i * 3]; }
  getY(i) { return this.array[i * 3 + 1]; }
  getZ(i) { return this.array[i * 3 + 2]; }
}
class BufferGeometry {
  constructor() { this.attributes = {}; }
  setAttribute(name, attr) { this.attributes[name] = attr; return this; }
  getAttribute(name) { return this.attributes[name]; }
}
class Object3D {
  constructor() { this.children = []; this.visible = true; this.position = new Vector3(); this.up = new Vector3(0, 1, 0); this.userData = {}; this.scale = { set() {}, setScalar() {}, multiplyScalar() {} }; this.quaternion = { _to: null, setFromUnitVectors(from, to) { this._from = from; this._to = to; } }; }
  add(o) { this.children.push(o); return this; }
  lookAt() {}
}
class Mesh extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m || {}; } }
class Points extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m || {}; this.frustumCulled = true; } }

const THREE = {
  Vector3, BufferGeometry, BufferAttribute, Mesh, Points,
  Group: class extends Object3D {},
  SphereGeometry: class {}, CylinderGeometry: class {}, RingGeometry: class {},
  MeshBasicMaterial: class { constructor(p) { Object.assign(this, p); } },
  ShaderMaterial: class { constructor(p) { Object.assign(this, p); this.uniforms = p.uniforms; } },
  PointsMaterial: class { constructor(p) { Object.assign(this, p); } },
  LineBasicMaterial: class { constructor(p) { Object.assign(this, p); } },
  SpriteMaterial: class { constructor(p) { Object.assign(this, p); } },
  Sprite: class extends Object3D { constructor(m) { super(); this.material = m || {}; } },
  LineSegments: class extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m || {}; this.frustumCulled = true; } },
  CanvasTexture: class { constructor(c) { this.canvas = c; } },
  PointLight: class extends Object3D { constructor(c, i, d) { super(); this.intensity = i; this.distance = d; } },
  FogExp2: class { constructor(c, d) { this.color = c; this.density = d; } },
  BackSide: 2, AdditiveBlending: 2, DoubleSide: 3,
};

// ---------- 最小 DOM 桩 ----------
const mkEl = () => ({
  classList: { toggle() {}, add() {}, remove() {} },
  style: {}, textContent: '', innerHTML: '',
  addEventListener() {},
});
const elements = new Map();
// canvas 2d 桩：仅实现 makeCrackTexture 用到的方法（手册 A3.2-5：裂纹画法只用易打桩 API）
const ctx2d = {
  fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
  clearRect() {}, fillRect() {}, beginPath() {}, closePath() {},
  moveTo() {}, lineTo() {}, arc() {}, stroke() {}, fill() {},
};
const documentStub = {
  getElementById(id) { if (!elements.has(id)) elements.set(id, mkEl()); return elements.get(id); },
  addEventListener() {},
  createElement(tag) {
    if (tag === 'canvas') return { width: 0, height: 0, getContext: () => ctx2d };
    return mkEl();
  },
};

// ---------- 加载被测模块（浏览器脚本 → eval 到带桩的全局） ----------
globalThis.window = globalThis;
globalThis.THREE = THREE;
globalThis.document = documentStub;
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.requestAnimationFrame = () => {};

const load = (p) => eval(readFileSync(join(root, p), 'utf8'));
load('src/app/GeoModule.js');

// Render3D 桩：捕获相机驱动，提供假相机（earthGroup 持久引用：A3 断言裂纹/冲击波挂载点）
let driver = null;
const camera = { position: new Vector3(1.8, 1.2, 1.5), up: new Vector3(0, 1, 0), lookAt() {} };
const scene = new THREE.Group();
const earthGroup = new THREE.Group();
APP.Render3D = {
  getCtx: () => ({ scene, camera, earthGroup, earthMesh: {}, atmosphere: {}, EARTH_R: 1 }),
  setCameraDriver: (fn) => { driver = fn; },
  setEarthVisible() {}, setFog() {}, setAutoRotate() {},
  syncOrbitFromCamera() {},
};
load('src/app/AnimModule.js');

// ---------- 冒烟用例 ----------
const assert = (cond, msg) => { if (!cond) { console.error(`FAIL: ${msg}`); process.exit(1); } console.log(`ok - ${msg}`); };
const A = { lat: 39.9042, lon: 116.4074 };
const B = APP.GeoModule.antipode(A.lat, A.lon);
const dt = 1 / 60;

// 1) 完整播放：驱动 15s（覆盖 14.2s 全程），无异常且自动交还相机
assert(APP.AnimModule.play(A, B) === true, 'play 启动成功');
assert(APP.AnimModule.isActive() === true, '启动后处于活动态');
assert(typeof driver === 'function', '相机驱动已注入 Render3D');
let frames = 0;
for (let i = 0; i < 15 * 60 && APP.AnimModule.isActive(); i++) { driver(dt); frames++; }
assert(!APP.AnimModule.isActive(), `完整播放 ${(frames / 60).toFixed(1)}s 后自动结束并交还相机`);
assert(driver === null, '结束后相机驱动已移除');
const camR = camera.position.length();
assert(camR > 2.0 && camR < 3.5, `结束后相机停在对跖点上空（r=${camR.toFixed(2)}）`);
const dot = camera.position.clone().normalize().dot(new Vector3(-0.62, 0.64, -0.45).copy(
  (() => { const v = APP.GeoModule.latLonToVec3(B.lat, B.lon); return new Vector3(v.x, v.y, v.z); })()
));
assert(dot > 0.999, '结束相机朝向对跖点方向');

// 1b) (A2) 地心里程碑：全程播放必然过心 → milestoneDone 置位、timeDip 恢复 1
const dbg = APP.AnimModule.__debug();
assert(dbg.milestoneDone === true, '全程播放触发了地心里程碑');
assert(dbg.timeDip === 1, `过心减速结束后 timeDip 已恢复 1（当前 ${dbg.timeDip}）`);

// 2) 暂停 / 继续 / 调速
APP.AnimModule.play(A, B);
for (let i = 0; i < 120; i++) driver(dt);
APP.AnimModule.pause();
const px = camera.position.x, py = camera.position.y, pz = camera.position.z;
for (let i = 0; i < 60; i++) driver(dt); // 暂停 1s
assert(camera.position.x === px && camera.position.y === py && camera.position.z === pz, '暂停期间相机完全静止');
APP.AnimModule.pause(); // 继续
APP.AnimModule.setSpeed(2);
for (let i = 0; i < 60; i++) driver(dt);
APP.AnimModule.setSpeed(0.5);
for (let i = 0; i < 30; i++) driver(dt);
assert(APP.AnimModule.isActive(), '调速 0.5x~2x 后动画仍在运行');

// 3) 跳过（Esc 路径）
APP.AnimModule.skip();
assert(!APP.AnimModule.isActive() && driver === null, 'skip 立即进入终态并交还相机');

// 4) 中断（新定位路径，含隧道中段 |p|<1 的弹出保护）
APP.AnimModule.setSpeed(1); // 恢复 1x（用例 2 改过速度，speed 是持久状态）
APP.AnimModule.play(A, B);
for (let i = 0; i < Math.round(6.5 * 60); i++) driver(dt); // 推进到隧道中段
const midR = camera.position.length();
assert(midR < 1.0, `隧道中段相机在球内（r=${midR.toFixed(2)}）`);
APP.AnimModule.abort();
assert(!APP.AnimModule.isActive() && driver === null, 'abort 中断并交还相机');
assert(camera.position.length() >= 1.5, '中断时相机已弹出到球外安全距离');

// 5) 重入：中断后可立即再次播放
assert(APP.AnimModule.play(A, B) === true, '中断后可立即重开动画');
APP.AnimModule.abort();

// 6) 隧道朝向随地点更新（回归：buildTunnel 只建一次，tube.quaternion 曾被首播 A 烘死，
//    第二次换地点播放时隧道壁留在旧弦上，与相机/粒子走的新弦不一致 → 视觉穿帮）
const A2 = { lat: -33.86, lon: 151.21 }; // 悉尼（与北京弦方向差异显著）
const B2 = APP.GeoModule.antipode(A2.lat, A2.lon);
APP.AnimModule.play(A2, B2);
// 场景子节点：[0]=dust、[1]=tunnelGroup；tunnelGroup 子节点：[0]=隧道圆柱
const tunnelGroup = scene.children.find((c) => c.children.length > 5 && c.children[0].quaternion);
assert(!!tunnelGroup, '找到隧道组（几何已复用，未重建）');
const qTo = tunnelGroup.children[0].quaternion._to;
assert(!!qTo, '隧道圆柱的朝向已被写入（orientTunnel 生效）');
const vA2 = APP.GeoModule.latLonToVec3(A2.lat, A2.lon);
assert(qTo && Math.abs(qTo.x - vA2.x) < 1e-9 && Math.abs(qTo.y - vA2.y) < 1e-9 && Math.abs(qTo.z - vA2.z) < 1e-9,
  '第二次换地点播放后隧道朝向已对齐新弦（悉尼）而非首播弦（北京）');
const vA1 = APP.GeoModule.latLonToVec3(A.lat, A.lon);
assert(!(Math.abs(qTo.x - vA1.x) < 1e-6 && Math.abs(qTo.y - vA1.y) < 1e-6),
  '确认朝向不再是首播的北京弦（两弦可区分）');
APP.AnimModule.abort();

// 7) (A3) 破土强化：隧道段速度线存在；破土后裂纹/冲击波激活，restore 后隐藏复位
APP.AnimModule.play(A, B);
for (let i = 0; i < Math.round(5.5 * 60); i++) driver(dt);   // 隧道段中前部（速度线已激活）
const tunnelNow = scene.children.find((c) => c.children.length > 5 && c.children[0].quaternion);
assert(!!tunnelNow && tunnelNow.children.some((c) => c.geometry && c.geometry.attributes && c.geometry.attributes.position && c.geometry.attributes.position.array.length === 96 * 2 * 3),
  '隧道组内存在 96 条速度线的 LineSegments（C2）');
for (let i = 0; i < Math.round(6.3 * 60); i++) driver(dt);   // 推进越过破土点（exit t≈10.41 + 裂纹保质期 1.2s 内）
const crackObj = earthGroup.children[0], ringObj = earthGroup.children[1];   // buildTunnel 添加顺序：[0]=裂纹 Sprite [1]=冲击波环
assert(crackObj && crackObj.visible === true && !!crackObj.material.map,
  '破土后裂纹贴片已激活（earthGroup 内 Sprite 可见）');
assert(ringObj && ringObj.visible === true && ringObj.material.opacity > 0,
  '破土后冲击波环已激活且透明度大于 0');
APP.AnimModule.abort();
assert(crackObj.visible === false && ringObj.visible === false,
  'restore 后裂纹/冲击波已隐藏复位');

console.log('\n冒烟测试全部通过 ✅');
