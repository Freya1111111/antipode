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
      const s = Math.round((mFloat - m) * 60 * 10) / 10;
      return `${deg}°${String(m).padStart(2, '0')}′${s.toFixed(1).padStart(4, '0')}″${v >= 0 ? pos : neg}`;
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
    const z = sPhi * Math.sin(theta);
    if (out) { out.set(x, y, z); return out; }
    return { x, y, z };
  }

  /** 3D 单位向量 → 经纬度 */
  function vec3ToLatLon(v) {
    const lat = toDeg(Math.asin(Math.max(-1, Math.min(1, v.y))));
    const lon = normLon(toDeg(Math.atan2(v.z, v.x)));
    return { lat, lon };
  }

  return {
    R, normLon, clampLat, antipode,
    chordKm, surfaceKm, timeOffsetHours, dms,
    latLonToVec3, vec3ToLatLon,
  };
})();
