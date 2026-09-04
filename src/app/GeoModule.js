/**
 * GeoModule —— 地理计算纯函数（无任何依赖，可独立单测）
 * 对跖点：纬度取反、经度 ±180°（归一化）
 */
window.APP = window.APP || {};
APP.GeoModule = (function () {
  'use strict';

  /** 地球平均半径（km） */
  const R = 6371.0088;

  /** 经度归一化到 [-180, 180) */
  function normLon(lon) {
    let l = lon;
    while (l >= 180) l -= 360;
    while (l < -180) l += 360;
    return l;
  }

  /** 纬度钳制到 [-90, 90] */
  function clampLat(lat) {
    return Math.max(-90, Math.min(90, lat));
  }

  /** 对跖点 */
  function antipode(lat, lon) {
    return { lat: -clampLat(lat), lon: normLon(lon + 180) };
  }

  function toRad(d) { return (d * Math.PI) / 180; }
  function toDeg(r) { return (r * 180) / Math.PI; }

  /**
   * 穿过地心的弦长（km）
   * 把两点转成单位向量，求 3D 欧氏距离 × R
   */
  function chordKm(a, b) {
    const la1 = toRad(a.lat), lo1 = toRad(a.lon);
    const la2 = toRad(b.lat), lo2 = toRad(b.lon);
    const dx = Math.cos(la1) * Math.cos(lo1) - Math.cos(la2) * Math.cos(lo2);
    const dy = Math.cos(la1) * Math.sin(lo1) - Math.cos(la2) * Math.sin(lo2);
    const dz = Math.sin(la1) - Math.sin(la2);
    return Math.sqrt(dx * dx + dy * dy + dz * dz) * R;
  }

  /** 地表大圆距离（km，haversine） */
  function surfaceKm(a, b) {
    const dLat = toRad(b.lat - a.lat);
    const dLon = toRad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  /** 经度差估算时区差（小时），约 ±12 */
  function timeOffsetHours(a, b) {
    return normLon(b.lon - a.lon) / 15;
  }

  /** 度分秒格式化 */
  function dms(lat, lon) {
    const fmt = (v, pos, neg) => {
      const abs = Math.abs(v);
      const deg = Math.floor(abs);
      const mFloat = (abs - deg) * 60;
      const m = Math.floor(mFloat);
      let s = Math.round((mFloat - m) * 60 * 10) / 10;
      let mm = m, dd = deg;
      if (s >= 60) { s = 0; mm += 1; }      // (A3) 秒进位：≥59.95″ 舍入成 60.0″ 时进到分
      if (mm >= 60) { mm = 0; dd += 1; }    // (A3) 分进位：59′ + 1′ → 60′ 时进到度
      return `${dd}°${String(mm).padStart(2, '0')}′${s.toFixed(1).padStart(4, '0')}″${v >= 0 ? pos : neg}`;
    };
    return { lat: fmt(clampLat(lat), 'N', 'S'), lon: fmt(normLon(lon), 'E', 'W') };
  }

  /**
   * 经纬度 → 3D 单位向量（three.js 坐标系，y 向上）
   * lon=0 → 赤道上 +x 方向
   */
  function latLonToVec3(lat, lon, out) {
    const phi = toRad(90 - lat);          // 极角（北极=0）
    const theta = toRad(lon);             // 方位角
    const sPhi = Math.sin(phi);
    const x = sPhi * Math.cos(theta);
    const y = Math.cos(phi);
    const z = -sPhi * Math.sin(theta);    // z 取负：与 three.js 球体贴图 UV 对齐（否则左右镜像，标签与贴图错位）
    if (out) { out.set(x, y, z); return out; }
    return { x, y, z };
  }

  /** 3D 单位向量 → 经纬度（与 latLonToVec3 互逆） */
  function vec3ToLatLon(v) {
    const lat = toDeg(Math.asin(Math.max(-1, Math.min(1, v.y))));
    const lon = normLon(toDeg(Math.atan2(-v.z, v.x)));
    return { lat, lon };
  }

  // ---------- 大圆路径（球面插值，供 2D 隧道路径 / 动画使用） ----------
  function slerpVec(a, b, t) {
    const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
    // 对跖点（dot ≈ -1）：旋转轴取垂直于 a 的任意方向
    if (dot < -0.9999) {
      let axis = cross(a, { x: 0, y: 1, z: 0 });
      let len = Math.hypot(axis.x, axis.y, axis.z);
      if (len < 1e-6) { axis = cross(a, { x: 1, y: 0, z: 0 }); len = Math.hypot(axis.x, axis.y, axis.z); }
      axis = { x: axis.x / len, y: axis.y / len, z: axis.z / len };
      return rotateVec(a, axis, Math.PI * t);
    }
    if (dot > 0.9999) {
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      const inv = 1 / Math.hypot(x, y, z);
      return { x: x * inv, y: y * inv, z: z * inv };
    }
    const theta = Math.acos(dot);
    const sinT = Math.sin(theta);
    const wa = Math.sin((1 - t) * theta) / sinT;
    const wb = Math.sin(t * theta) / sinT;
    return { x: wa * a.x + wb * b.x, y: wa * a.y + wb * b.y, z: wa * a.z + wb * b.z };
  }
  function cross(a, b) { return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }; }
  function rotateVec(v, axis, ang) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const [x, y, z] = [v.x, v.y, v.z];
    const [ux, uy, uz] = [axis.x, axis.y, axis.z];
    return {
      x: (c + ux * ux * (1 - c)) * x + (ux * uy * (1 - c) - uz * s) * y + (ux * uz * (1 - c) + uy * s) * z,
      y: (uy * ux * (1 - c) + uz * s) * x + (c + uy * uy * (1 - c)) * y + (uy * uz * (1 - c) - ux * s) * z,
      z: (uz * ux * (1 - c) - uy * s) * x + (uz * uy * (1 - c) + ux * s) * y + (c + uz * uz * (1 - c)) * z,
    };
  }
  /**
   * 两点间大圆路径插值点（stepDeg 度/步），返回按经度跳变分段的路径数组
   * 对跖点也可用（自动选旋转平面）
   */
  function greatCircleSegments(a, b, stepDeg) {
    const step = stepDeg || 1;
    const va = latLonToVec3(a.lat, a.lon);
    const vb = latLonToVec3(b.lat, b.lon);
    const n = Math.max(1, Math.ceil(180 / step));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const v = slerpVec(va, vb, i / n);
      const ll = vec3ToLatLon(v);
      pts.push([ll.lat, ll.lon]);
    }
    // 跨 ±180 分段
    const segs = [];
    let cur = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (Math.abs(pts[i][1] - pts[i - 1][1]) > 180) { segs.push(cur); cur = []; }
      cur.push(pts[i]);
    }
    segs.push(cur);
    return segs;
  }

  return {
    R, normLon, clampLat, antipode,
    chordKm, surfaceKm, timeOffsetHours, dms,
    latLonToVec3, vec3ToLatLon, greatCircleSegments,
  };
})();
