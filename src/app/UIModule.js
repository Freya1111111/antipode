/**
 * UIModule —— 信息面板 + 定位输入
 * 定位方式：地名搜索（内置+在线）/ 我的位置 / 坐标输入（十进制+度分秒）
 * 依赖：APP.GeoModule、APP.DataModule、APP.LocationModule
 */
window.APP = window.APP || {};
APP.UIModule = (function () {
  'use strict';

  const G = () => APP.GeoModule;
  const D = () => APP.DataModule;
  const L = () => APP.LocationModule;

  let callbacks = { onLocate: null };
  let searchTimer = null;

  function $(id) { return document.getElementById(id); }

  function bind(renderState, cb) {
    callbacks = cb || callbacks;
    renderState.onLocate = (a, b) => update(a, b);
    bindLocateInputs();
  }

  // ---------- 定位输入 ----------
  function bindLocateInputs() {
    // 搜索：防抖 + 候选下拉
    const input = $('search-input');
    const list = $('search-list');
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      const q = input.value.trim();
      if (!q) { list.innerHTML = ''; list.classList.remove('show'); return; }
      searchTimer = setTimeout(async () => {
        const results = await L().searchPlaces(q);
        list.innerHTML = '';
        if (!results.length) {
          const li = document.createElement('div');
          li.className = 'candidate empty';
          li.textContent = '未找到匹配地点（试试坐标输入）';
          list.appendChild(li);
        } else {
          for (const r of results) {
            const li = document.createElement('div');
            li.className = 'candidate';
            li.innerHTML = `<span class="c-name">${escapeHtml(r.name)}</span><span class="c-sub">${escapeHtml(r.sub || '')}</span>`;
            li.addEventListener('click', () => {
              input.value = r.name;
              list.innerHTML = ''; list.classList.remove('show');
              fireLocate(r.lat, r.lon, r.name);
            });
            list.appendChild(li);
          }
        }
        list.classList.add('show');
      }, 300);
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-wrap')) list.classList.remove('show');
    });

    // 坐标输入
    $('coord-btn').addEventListener('click', submitCoord);
    $('coord-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitCoord(); });

    // 我的位置
    $('locate-btn').addEventListener('click', async () => {
      const btn = $('locate-btn');
      btn.disabled = true; btn.textContent = '定位中…';
      const r = await L().fromBrowser();
      btn.disabled = false; btn.textContent = '📡 我的位置';
      if (r.error) { showError(r.error); return; }
      const label = r.source === 'IP'
        ? (r.confidence >= 0.5
            ? '我的位置（网络定位·城市级，多源一致）'
            : '我的位置（网络定位·仅城市级，多源分歧，点击地图可微调）')
        : `我的位置（精度约 ${Math.round(r.accuracy || 0)}m）`;
      fireLocate(r.lat, r.lon, label);
    });

    // 分享链接（URL 由 main 通过 APP.UIModule.onShare 提供）
    $('share-btn').addEventListener('click', async () => {
      const url = APP.UIModule.onShare ? APP.UIModule.onShare() : location.href;
      try {
        await navigator.clipboard.writeText(url);
        flashShare('链接已复制，发给朋友试试对跖点吧 ✨');
      } catch (e) {
        // file:// 等场景 clipboard 不可用 → 显示链接让用户手动复制
        prompt('复制这个链接（分享对跖点）', url);
      }
    });

    // (B2) 生成分享卡片（renderCard 为 async：纹理加载带 1.5s 超时回退）
    $('card-btn').addEventListener('click', async () => {
      if (!APP.ShareCardModule) return;
      const btn = $('card-btn');
      btn.disabled = true; btn.textContent = '生成中…';
      try {
        const a = window.__currentPos || { lat: 39.9042, lon: 116.4074 };
        const b = G().antipode(a.lat, a.lon);
        const model = APP.ShareCardModule.buildCardModel(a, b, { fromName: window.__lastPlace || '我这里' });
        const canvas = await APP.ShareCardModule.renderCard(model);
        APP.ShareCardModule.openPreview(canvas);
      } finally {
        btn.disabled = false; btn.textContent = '🖼 生成分享卡片';
      }
    });
  }

  function flashShare(msg) {
    const el = $('share-msg');
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2500);
  }

  function submitCoord() {
    const r = L().parseCoord($('coord-input').value);
    if (r.error) { showError(r.error); return; }
    fireLocate(r.lat, r.lon, `${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}`);
  }

  function fireLocate(lat, lon, label) {
    hideError();
    if (callbacks.onLocate) callbacks.onLocate(lat, lon, label);
  }

  function showError(msg) {
    const el = $('locate-error');
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(hideError, 4000);
  }
  function hideError() {
    const el = $('locate-error');
    if (el) el.classList.remove('show');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------- 信息展示 ----------
  function coordBlock(label, p, color, placeName) {
    const dms = G().dms(p.lat, p.lon);
    const near = D().nearestCity(p.lat, p.lon, 900);
    const land = D().landAt(p.lat, p.lon);
    const landTxt = land === 'land' ? '陆地' : '海洋';
    const nearTxt = near ? `${near.name}（${near.country}，约 ${near.km} km）` : '附近无大城市';
    const placeTxt = placeName ? `<div class="coord-place">${escapeHtml(placeName)}</div>` : '';
    return `
      <div class="coord">
        <div class="coord-head">
          <span class="dot" style="background:${color};color:${color}"></span>
          <span class="coord-label">${label}</span>
          <span class="coord-land ${land}">${landTxt}</span>
        </div>
        ${placeTxt}
        <div class="coord-val">${p.lat.toFixed(4)}°, ${p.lon.toFixed(4)}°</div>
        <div class="coord-dms">${dms.lat} ${dms.lon}</div>
        <div class="coord-near">最近城市：${nearTxt}</div>
      </div>`;
  }

  function update(a, b) {
    window.__currentPos = a; // 供分享链接使用
    // (B1) 陆陆对跖徽章（三档判定，纯函数在 DataModule）
    const badge = D().badgeFor(a, b);
    const badgeEl = $('badge');
    if (badgeEl) {
      badgeEl.innerHTML = `<div class="badge tier-${badge.tier}"><div class="b-title">${badge.emoji} ${badge.title}</div><div class="b-sub">${badge.sub}</div></div>`;
      badgeEl.classList.add('show');
    }
    $('from').innerHTML = coordBlock('起点 · 我这里', a, '#ff4455', window.__lastPlace);
    $('to').innerHTML = coordBlock('对跖点 · 地球对面', b, '#33ccff');

    const chord = G().chordKm(a, b);
    const surf = G().surfaceKm(a, b);
    const tz = G().timeOffsetHours(a, b);
    const tzAbs = Math.abs(tz);
    const tzTxt = tzAbs < 1 ? '几乎同时区' : `当地大约晚 ${tzAbs.toFixed(1)} 小时`;
    const season = a.lat * b.lat < 0 ? '季节完全相反（北半球夏 ↔ 南半球冬）' : '季节大致相同';
    $('stats').innerHTML = `
      <div class="stat"><span class="stat-k">穿过地心距离</span><span class="stat-v">${chord.toFixed(0)} km</span></div>
      <div class="stat"><span class="stat-k">地表大圆距离</span><span class="stat-v">${surf.toFixed(0)} km</span></div>
      <div class="stat"><span class="stat-k">时差</span><span class="stat-v">${tzTxt}</span></div>
      <div class="stat"><span class="stat-k">季节</span><span class="stat-v">${season}</span></div>`;

    // 冷知识（随当前对跖点动态生成）
    const landNow = D().landAt(b.lat, b.lon);
    const dateline = Math.abs(G().normLon(b.lon - a.lon)) > 170 ? '横跨国际日期变更线' : '不跨越国际日期变更线';
    const facts = [
      `<b>对跖点</b>：地球上某一点沿地心直线穿透到另一侧的点 —— 纬度取反、经度 ±180°。`,
      `<b>海陆概率</b>：全球约 <b>71%</b> 的对跖点落在海洋里；当前对跖点是<b>${landNow === 'land' ? '陆地' : '海洋'}</b>。`,
      `<b>日期线</b>：这条对跖线${dateline}。`,
      `<b>挖个洞</b>：如果从起点垂直挖穿地球（无视地幔岩浆），你会在对跖点处坠落 42 分钟后回到原位附近。`,
    ];
    $('facts').innerHTML = facts.map((f) => `<div class="fact">${f}</div>`).join('');

    // 异步反查对跖点地名（在线增强，失败自动降级）
    L().reverseName(b.lat, b.lon).then((name) => {
      const near = D().nearestCity(b.lat, b.lon, 900);
      const nearTxt = near ? `${near.name}（${near.country}，约 ${near.km} km）` : '附近无大城市';
      const dms = G().dms(b.lat, b.lon);
      $('to').querySelector('.coord-place')?.remove();
      const ph = document.createElement('div');
      ph.className = 'coord-place';
      ph.textContent = name;
      $('to').querySelector('.coord-head').after(ph);
    }).catch(() => {});
  }

  return { bind, update };
})();
