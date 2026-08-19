/**
 * UIModule —— 信息面板（阶段 1：基础展示；阶段 2 起扩展搜索/坐标输入）
 * 依赖：APP.GeoModule、APP.DataModule
 */
window.APP = window.APP || {};
APP.UIModule = (function () {
  'use strict';

  const G = () => APP.GeoModule;
  const D = () => APP.DataModule;

  const el = {};

  function $(id) { return document.getElementById(id); }

  function bind(renderState) {
    el.from = $('from');
    el.to = $('to');
    el.stats = $('stats');
    renderState.onLocate = (a, b) => update(a, b);
  }

  /** 格式化坐标块 */
  function coordBlock(label, p, color) {
    const dms = G().dms(p.lat, p.lon);
    const near = D().nearestCity(p.lat, p.lon, 900);
    const land = D().landAt(p.lat, p.lon);
    const landTxt = land === 'land' ? '陆地' : '海洋';
    const nearTxt = near ? `${near.name}（${near.country}，约 ${near.km} km）` : '附近无大城市';
    return `
      <div class="coord">
        <div class="coord-head">
          <span class="dot" style="background:${color}"></span>
          <span class="coord-label">${label}</span>
          <span class="coord-land ${land}">${landTxt}</span>
        </div>
        <div class="coord-val">${p.lat.toFixed(4)}°, ${p.lon.toFixed(4)}°</div>
        <div class="coord-dms">${dms.lat} ${dms.lon}</div>
        <div class="coord-near">最近城市：${nearTxt}</div>
      </div>`;
  }

  function update(a, b) {
    el.from.innerHTML = coordBlock('起点 · 我这里', a, '#ff4455');
    el.to.innerHTML = coordBlock('对跖点 · 地球对面', b, '#33ccff');

    const chord = G().chordKm(a, b);
    const surf = G().surfaceKm(a, b);
    const tz = G().timeOffsetHours(a, b);
    const tzAbs = Math.abs(tz);
    const tzTxt = tzAbs < 1 ? '几乎同时区' : `当地大约晚 ${tzAbs.toFixed(1)} 小时`;
    const season = a.lat * b.lat < 0 ? '季节完全相反（北半球夏 ↔ 南半球冬）' : '季节大致相同';
    el.stats.innerHTML = `
      <div class="stat"><span class="stat-k">穿过地心距离</span><span class="stat-v">${chord.toFixed(0)} km</span></div>
      <div class="stat"><span class="stat-k">地表大圆距离</span><span class="stat-v">${surf.toFixed(0)} km</span></div>
      <div class="stat"><span class="stat-k">时差</span><span class="stat-v">${tzTxt}</span></div>
      <div class="stat"><span class="stat-k">季节</span><span class="stat-v">${season}</span></div>`;
  }

  return { bind, update };
})();
