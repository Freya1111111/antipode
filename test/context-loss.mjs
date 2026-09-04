#!/usr/bin/env node
/**
 * test/context-loss.mjs —— WebGL 上下文丢失/恢复 状态机无头测试（A2）
 * 沙箱无法开真实 GPU：用最小 THREE/DOM 桩加载【真实】Render3D.js 并完成 init，
 * 捕获 canvas 上注册的 webglcontextlost/restored 监听，配合假定时器驱动 8s watchdog。
 *
 * 验证的状态机契约（与 three r148 内部自带恢复机制配合）：
 *  C1 lost → onGlLost 触发 + 调度 8000ms watchdog + preventDefault 被调用
 *  C2 restored(在窗口内) → onGlRestored 触发 + watchdog 取消 + 不再触发 final
 *  C3 lost → watchdog 到期 → onGlLostFinal 恰好一次
 *  C4 降级后迟到的 restored → 被互斥忽略（不会把已降级 2D 的页面拽回 3D）
 *  C5 降级后再次 lost → 被忽略（幂等）
 *  C6 无丢失记录的杂散 restored → 被忽略
 *
 * 用法：node test/context-loss.mjs
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

// ---------- 最小 THREE 桩（覆盖 Render3D init 全路径 + 事件注册） ----------
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  normalize() { const l = this.length() || 1; return this.multiplyScalar(1 / l); }
  length() { return Math.sqrt(this.x ** 2 + this.y ** 2 + this.z ** 2); }
  lengthSq() { return this.x ** 2 + this.y ** 2 + this.z ** 2; }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  crossVectors(a, b) {
    this.x = a.y * b.z - a.z * b.y; this.y = a.z * b.x - a.x * b.z; this.z = a.x * b.y - a.y * b.x;
    return this;
  }
  angleTo(v) {
    const c = this.dot(v) / ((this.length() * v.length()) || 1);
    return Math.acos(Math.max(-1, Math.min(1, c)));
  }
  applyAxisAngle(axis, ang) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const { x, y, z } = this, { x: ux, y: uy, z: uz } = axis;
    this.x = (c + ux * ux * (1 - c)) * x + (ux * uy * (1 - c) - uz * s) * y + (ux * uz * (1 - c) + uy * s) * z;
    this.y = (uy * ux * (1 - c) + uz * s) * x + (c + uy * uy * (1 - c)) * y + (uy * uz * (1 - c) - ux * s) * z;
    this.z = (uz * ux * (1 - c) - uy * s) * x + (uz * uy * (1 - c) + ux * s) * y + (c + uz * uz * (1 - c)) * z;
    return this;
  }
}
class Object3D {
  constructor() { this.children = []; this.visible = true; this.position = new Vector3(); this.rotation = {}; this.scale = { set() {} }; this.userData = {}; }
  add(...o) { this.children.push(...o); return this; }
  lookAt() {}
}
class Mesh extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m || {}; } }
class Sprite extends Object3D { constructor(m) { super(); this.material = m || {}; } }
const canvas2d = {
  width: 0, height: 0,
  getContext() {
    return {
      fillStyle: '', strokeStyle: '', textAlign: '', textBaseline: '', lineWidth: 0, font: '',
      createRadialGradient() { return { addColorStop() {} }; },
      createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
      measureText() { return { width: 10 }; },
      putImageData() {}, fillRect() {}, roundRect() {}, beginPath() {}, arcTo() {},
      moveTo() {}, fill() {}, stroke() {}, fillText() {},
    };
  },
};
const THREE = {
  Vector3,
  Color: class { constructor(hex) { this.hex = hex; } getHexString() { return 'ffb054'; } },
  Group: class extends Object3D {},
  Scene: class extends Object3D {},
  PerspectiveCamera: class extends Object3D { constructor() { super(); this.updateProjectionMatrix = () => {}; } },
  Clock: class { constructor() { this.elapsedTime = 0; } getDelta() { return 1 / 60; } },
  Raycaster: class { setFromCamera() {} intersectObjects() { return []; } intersectObject() { return []; } },
  WebGLRenderer: class {
    constructor() { this.domElement = mkCanvasEl(); this.outputEncoding = 0; }
    setPixelRatio() {} setSize() {} render() {}
  },
  MeshBasicMaterial: class { constructor(p) { Object.assign(this, p); } },
  MeshPhongMaterial: class { constructor(p) { Object.assign(this, p); } },
  SpriteMaterial: class { constructor(p) { Object.assign(this, p); } },
  ShaderMaterial: class {
    constructor(p) { Object.assign(this, p); this.uniforms = p.uniforms || {}; }
  },
  AmbientLight: class extends Object3D { constructor(c, i) { super(); this.intensity = i; } },
  DirectionalLight: class extends Object3D { constructor(c, i) { super(); this.intensity = i; } },
  SphereGeometry: class { constructor() {} },
  TubeGeometry: class { constructor() {} dispose() {} },
  CatmullRomCurve3: class { constructor(pts) { this.pts = pts; } },
  Mesh: Mesh, Sprite,
  Texture: class { constructor(i) { this.image = i; this.encoding = 0; this.offset = { x: 0 }; this.needsUpdate = false; } },
  CanvasTexture: class { constructor(c) { this.image = c; this.encoding = 0; this.offset = { x: 0 }; this.needsUpdate = false; } },
  sRGBEncoding: 2, BackSide: 2, AdditiveBlending: 2,
};

// ---------- 最小 DOM 桩 ----------
function mkCanvasEl() {
  return {
    style: {}, width: 0, height: 0,
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
    setPointerCapture() {},
  };
}
const el = (tag) => {
  if (tag === 'canvas') return Object.assign(canvas2d, { width: 0, height: 0, style: {}, addEventListener() {}, appendChild() {}, setPointerCapture() {}, getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; } });
  return { style: {}, classList: { add() {}, remove() {}, toggle() {} }, textContent: '', appendChild() {} };
};
globalThis.window = globalThis;
globalThis.THREE = THREE;
globalThis.document = {
  getElementById: () => el(),
  createElement: (t) => el(t),
  addEventListener() {},
};
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.Image = class {};
globalThis.requestAnimationFrame = () => {};
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.devicePixelRatio = 1;

const load = (p) => eval(readFileSync(join(root, p), 'utf8'));

// 真实 GeoModule + 最小 DataModule（Render3D 依赖 landAt / topCities）
load('src/app/GeoModule.js');
APP.DataModule = {
  landAt: () => 'sea',
  topCities: () => [
    { name: '北京', lat: 39.9, lon: 116.4 },
    { name: '纽约', lat: 40.7, lon: -74.0 },
  ],
};

// ---------- 假定时器（驱动 watchdog 而不等真实 8s） ----------
let fakeTimer = null;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
globalThis.setTimeout = (fn, ms) => { fakeTimer = { fn, ms }; return fakeTimer; };
globalThis.clearTimeout = () => { fakeTimer = null; };
const restoreTimers = () => {
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
};

// ---------- 加载真实 Render3D 并 init ----------
load('src/app/Render3D.js');
const state = APP.Render3D.state;
const ctx3d = APP.Render3D.init({
  clientWidth: 800, clientHeight: 600,
  appendChild() {}, style: {},
});
const canvasEl = ctx3d.renderer.domElement; // webglcontextlost/restored 注册在 renderer 画布上
const fire = (type) => canvasEl._listeners[type][0];

// 事件计数器
const calls = { lost: 0, restored: 0, final: 0 };
let prevented = false;
state.onGlLost = () => { calls.lost++; };
state.onGlRestored = () => { calls.restored++; };
state.onGlLostFinal = () => { calls.final++; };

const assert = (cond, msg) => {
  if (!cond) { console.error(`FAIL: ${msg}`); restoreTimers(); process.exit(1); }
  console.log(`ok - ${msg}`);
};

// C6：无丢失记录时的杂散 restored → 忽略
fire('webglcontextrestored')();
assert(calls.restored === 0 && fakeTimer === null, 'C6 无丢失记录时杂散 restored 被忽略');

// C1：lost → onGlLost + 8000ms watchdog + preventDefault
fire('webglcontextlost')({ preventDefault() { prevented = true; } });
assert(prevented, 'C1 lost 事件调用了 preventDefault（与 three 内部重复调用，幂等无害）');
assert(calls.lost === 1, 'C1 lost 触发 onGlLost（显示“恢复中”横幅）');
assert(fakeTimer && fakeTimer.ms === 8000, 'C1 watchdog 以 8000ms 调度');

// 窗口期内重复 lost（重复事件）→ 忽略，watchdog 保持原样
fire('webglcontextlost')({ preventDefault() {} });
assert(calls.lost === 1 && !!fakeTimer, 'C1b glLost 期间重复 lost 被忽略（watchdog 不重置）');

// C2：窗口内 restored → onGlRestored + watchdog 取消 + 不再 final
fire('webglcontextrestored')();
assert(calls.restored === 1, 'C2 restored 触发 onGlRestored（隐藏“恢复中”横幅）');
assert(fakeTimer === null, 'C2 watchdog 已取消（clearTimeout）');
if (fakeTimer) fakeTimer.fn(); // 防御：若未取消，到期也不得触发 final
assert(calls.final === 0, 'C2 watchdog 取消后到期不再触发降级');

// C3：再次 lost → watchdog 到期 → final 恰好一次
fire('webglcontextlost')({ preventDefault() {} });
assert(calls.lost === 2 && fakeTimer && fakeTimer.ms === 8000, 'C3 再次 lost 重新调度 watchdog');
const pending = fakeTimer;
fakeTimer = null;
pending.fn();
assert(calls.final === 1, 'C3 watchdog 到期触发 onGlLostFinal（永久降级 2D）恰好一次');

// C4：降级后迟到的 restored → 互斥忽略（不会把已降级页面拽回 3D）
fire('webglcontextrestored')();
assert(calls.restored === 1, 'C4 降级后迟到 restored 被忽略（互斥：restored 不再 +1）');

// C5：降级后再次 lost → 幂等忽略
fire('webglcontextlost')({ preventDefault() {} });
assert(calls.lost === 2 && calls.final === 1, 'C5 降级后再次 lost 被忽略（幂等）');

restoreTimers();

// ---------- 静态契约：index.html 横幅 DOM + main.js 接线（防误删） ----------
const idxHtml = readFileSync(join(root, 'src/index.html'), 'utf8');
assert(idxHtml.includes('id="gl-recover-banner"') && idxHtml.includes('正在尝试恢复'), 'index.html 含恢复中横幅元素');
assert(idxHtml.includes('#gl-recover-banner.show'), 'index.html 含恢复横幅 .show 样式');
const mainJs = readFileSync(join(root, 'src/main.js'), 'utf8');
assert(mainJs.includes('onGlLost') && mainJs.includes('onGlRestored') && mainJs.includes('onGlLostFinal'),
  'main.js 已接线 onGlLost / onGlRestored / onGlLostFinal 三钩子');
assert(mainJs.includes('function degradeTo2D') && mainJs.includes('3D 渲染上下文未能恢复'),
  'main.js 含 degradeTo2D 及运行期降级文案');
assert(mainJs.includes('mode-3d').valueOf() && mainJs.includes('interruptAnim()'),
  'main.js 降级路径含 禁用3D 与 中断动画');

console.log('\n上下文丢失状态机测试全部通过 ✅');
