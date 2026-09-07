/**
 * ShareCardModule —— (B2) 结果卡片一键生成（王炸包 §4 B2）
 * 依赖：APP.GeoModule、APP.DataModule（badgeFor）
 * 结构：buildCardModel（纯函数，可单测）→ renderCard（canvas 1080x1920）→ openPreview（浮层）
 * 所有 2D 绘制收敛在本文件 renderCard/makeCard 内，不触碰 WebGL。
 */
window.APP = window.APP || {};
APP.ShareCardModule = (function () {
  'use strict';

  const G = () => APP.GeoModule;
  const D = () => APP.DataModule;
  const FONT_SANS = '"PingFang SC", "Microsoft YaHei", sans-serif';
  const FONT_MONO = 'Consolas, Menlo, monospace';
  const GOLD = '#ffb054', CYAN = '#4fd2ff', DIM = '#7f8db3', TEXT = '#e6ecff';
  const W = 1080, H = 1920;
  let lastCanvas = null;

  /** 纯函数：组装卡片数据（单测目标） */
  function buildCardModel(a, b, extra) {
    const e = extra || {};
    const badge = D().badgeFor(a, b);
    const dmsA = G().dms(a.lat, a.lon), dmsB = G().dms(b.lat, b.lon);
    return {
      from: {
        name: e.fromName || '我这里',
        coord: `${a.lat.toFixed(4)}°, ${a.lon.toFixed(4)}°`,
        dms: `${dmsA.lat} ${dmsA.lon}`,
        land: D().landAt(a.lat, a.lon) === 'land' ? '陆地' : '海洋',
      },
      to: {
        name: e.toName || '对跖点 · 地球对面',
        coord: `${b.lat.toFixed(4)}°, ${b.lon.toFixed(4)}°`,
        dms: `${dmsB.lat} ${dmsB.lon}`,
        land: D().landAt(b.lat, b.lon) === 'land' ? '陆地' : '海洋',
      },
      badge,
      chord: `${Math.round(G().chordKm(a, b)).toLocaleString('en-US')} km`,
      surface: `${Math.round(G().surfaceKm(a, b)).toLocaleString('en-US')} km`,
      date: new Date().toLocaleDateString('zh-CN'),
    };
  }

  /** canvas 渲染（async）：优先「写实地球 + 星空」高级版；纹理加载失败或 file:// 画布污染时回退程序版 */
  async function renderCard(model) {
    const imgs = await loadImages(['assets/night-sky.png', 'assets/earth.jpg'], 1500);
    if (!imgs) return renderCardBasic(model);
    try {
      const canvas = renderCardPremium(model, imgs[0], imgs[1]);
      canvas.toDataURL('image/png');   // 探测画布污染（file:// 下 drawImage 后会被 taint）
      return canvas;
    } catch (e) {
      return renderCardBasic(model);
    }
  }

  /** 加载纹理（带超时；任一失败即整体回退程序版） */
  function loadImages(urls, timeoutMs) {
    return Promise.all(urls.map((u) => new Promise((res) => {
      const img = new Image();
      let done = false;
      const finish = (ok) => { if (!done) { done = true; res(ok ? img : null); } };
      img.onload = () => finish(true);
      img.onerror = () => finish(false);
      setTimeout(() => finish(false), timeoutMs);
      img.src = u;
    }))).then((arr) => (arr.every(Boolean) ? arr : null)).catch(() => null);
  }

  /** 高级版：星空底 + 写实地球（正圆裁剪）+ 地心隧道虚线贯穿 + 双栏数据排版 */
  function renderCardPremium(model, skyImg, earthImg) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const CX = W / 2;

    // —— 背景：星空铺满 + 上下渐变压暗保证文字可读 ——
    g.drawImage(skyImg, 0, 0, W, H);
    const bgGrad = g.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, 'rgba(2, 4, 9, 0.35)');
    bgGrad.addColorStop(0.42, 'rgba(2, 4, 9, 0.15)');
    bgGrad.addColorStop(0.62, 'rgba(2, 4, 9, 0.72)');
    bgGrad.addColorStop(1, 'rgba(2, 4, 9, 0.94)');
    g.fillStyle = bgGrad;
    g.fillRect(0, 0, W, H);

    // —— 顶部标题 ——
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.fillStyle = GOLD;
    g.font = `600 28px ${FONT_SANS}`;
    g.fillText('对 跖 点 · A N T I P O D E', CX, 88);
    g.fillStyle = DIM;
    g.font = `400 20px ${FONT_SANS}`;
    g.fillText('从这里，穿过地心到对面', CX, 126);

    // —— 写实地球（中心 = 我的位置视角；大气辉光环 + 单侧光影）——
    const EX = CX, EY = 520, ER = 340;
    // 外圈大气辉光
    const glow = g.createRadialGradient(EX, EY, ER * 0.96, EX, EY, ER * 1.18);
    glow.addColorStop(0, 'rgba(79, 210, 255, 0.30)');
    glow.addColorStop(0.6, 'rgba(79, 140, 255, 0.12)');
    glow.addColorStop(1, 'rgba(79, 140, 255, 0)');
    g.fillStyle = glow;
    g.fillRect(EX - ER * 1.2, EY - ER * 1.2, ER * 2.4, ER * 2.4);
    // 圆形裁剪画地球
    g.save();
    g.beginPath();
    g.arc(EX, EY, ER, 0, Math.PI * 2);
    g.clip();
    g.drawImage(earthImg, EX - ER, EY - ER, ER * 2, ER * 2);
    // 单侧光影（右上光源）
    const shade = g.createLinearGradient(EX - ER, EY - ER, EX + ER * 0.9, EY + ER * 0.9);
    shade.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
    shade.addColorStop(0.45, 'rgba(0, 0, 0, 0)');
    shade.addColorStop(1, 'rgba(0, 0, 0, 0.10)');
    g.fillStyle = shade;
    g.fillRect(EX - ER, EY - ER, ER * 2, ER * 2);
    g.restore();
    // 细描边
    g.strokeStyle = 'rgba(160, 200, 255, 0.35)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(EX, EY, ER, 0, Math.PI * 2);
    g.stroke();
    // Me 标记：金点 + 双圈脉冲环
    g.fillStyle = GOLD;
    g.beginPath();
    g.arc(EX, EY, 10, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255, 176, 84, 0.85)';
    g.lineWidth = 3;
    g.beginPath(); g.arc(EX, EY, 22, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(255, 176, 84, 0.35)';
    g.lineWidth = 2;
    g.beginPath(); g.arc(EX, EY, 34, 0, Math.PI * 2); g.stroke();

    // —— 地心隧道：从球心向下贯穿到文字区的金色虚线 ——
    g.save();
    g.strokeStyle = 'rgba(255, 176, 84, 0.85)';
    g.lineWidth = 3;
    g.setLineDash([10, 12]);
    g.shadowColor = 'rgba(255, 176, 84, 0.8)';
    g.shadowBlur = 14;
    g.beginPath();
    g.moveTo(EX, EY + 10);
    g.lineTo(EX, 1000);
    g.stroke();
    g.restore();
    g.fillStyle = DIM;
    g.font = `400 20px ${FONT_SANS}`;
    g.fillText(`地心隧道 · ${model.chord}`, EX + 24, 950);

    // —— 双栏：起点（金）| 对跖点（青）——
    const colL = W * 0.27, colR = W * 0.73;
    drawCol(g, { label: '起点 · 我这里', blk: model.from }, '#ff4455', colL, 1060);
    drawCol(g, { label: '对跖点 · 地球对面', blk: model.to }, '#33ccff', colR, 1060);
    // 中缝分隔线
    g.strokeStyle = 'rgba(127, 141, 179, 0.35)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(CX, 1040); g.lineTo(CX, 1330);
    g.stroke();

    // —— 徽章 ——
    g.fillStyle = GOLD;
    g.font = `600 32px ${FONT_SANS}`;
    g.fillText(`${model.badge.emoji} ${model.badge.title}`, CX, 1430);
    g.fillStyle = DIM;
    g.font = `400 22px ${FONT_SANS}`;
    g.fillText(model.badge.sub, CX, 1470);

    // —— 数据块 ——
    g.font = `400 20px ${FONT_SANS}`;
    g.fillStyle = DIM;
    g.fillText('穿地心距离', CX - 200, 1560);
    g.fillText('地表大圆距离', CX + 200, 1560);
    g.font = `600 30px ${FONT_MONO}`;
    g.fillStyle = TEXT;
    g.fillText(model.chord, CX - 200, 1604);
    g.fillText(model.surface, CX + 200, 1604);

    // —— 底部 ——
    g.fillStyle = DIM;
    g.font = `400 20px ${FONT_SANS}`;
    g.fillText('对跖点 · Antipode —— 垂直挖洞，你会从哪冒出来？', CX, 1800);
    g.fillText(model.date, CX, 1840);
    return c;
  }

  /** 双栏数据块：小标签 + 地名（自适应字号）+ 坐标 + DMS + 海陆标签 */
  function drawCol(g, { label, blk }, color, x, y) {
    g.textAlign = 'center';
    g.fillStyle = DIM;
    g.font = `400 20px ${FONT_SANS}`;
    g.fillText(label, x, y);
    g.fillStyle = color;
    g.font = fitFont(g, blk.name, 380, 44, 600, FONT_SANS);
    g.fillText(blk.name, x, y + 62);
    g.fillStyle = TEXT;
    g.font = `400 24px ${FONT_MONO}`;
    g.fillText(blk.coord, x, y + 112);
    g.fillStyle = DIM;
    g.font = `400 20px ${FONT_MONO}`;
    g.fillText(blk.dms, x, y + 148);
    g.fillStyle = blk.land === '陆地' ? '#54e07e' : CYAN;
    g.font = `400 20px ${FONT_SANS}`;
    g.fillText(`— ${blk.land} —`, x, y + 190);
  }

  /** 地名过长时自动缩字号 */
  function fitFont(g, text, maxWidth, baseSize, weight, family) {
    let size = baseSize;
    g.font = `${weight} ${size}px ${family}`;
    while (size > 20 && g.measureText(text).width > maxWidth) {
      size -= 4;
      g.font = `${weight} ${size}px ${family}`;
    }
    return g.font;
  }

  /** 程序版（回退）：纯 canvas 几何图形，不依赖任何外部纹理 */
  function renderCardBasic(model) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');

    // 背景
    g.fillStyle = '#05070f';
    g.fillRect(0, 0, W, H);

    // 顶部标题
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.fillStyle = GOLD;
    g.font = `600 28px ${FONT_SANS}`;
    g.fillText('对 跖 点 · A N T I P O D E', W / 2, 96);
    g.fillStyle = DIM;
    g.font = `400 20px ${FONT_SANS}`;
    g.fillText('从这里，穿过地心到对面', W / 2, 134);

    // 起点块（金）
    drawBlock(g, model.from, '#ff4455', 300);

    // 中缝虚线 + 地心图标
    g.strokeStyle = 'rgba(127, 141, 179, 0.5)';
    g.lineWidth = 3;
    g.setLineDash([8, 10]);
    g.beginPath();
    g.moveTo(W / 2, 560);
    g.lineTo(W / 2, 880);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = GOLD;
    g.beginPath();
    g.arc(W / 2, 720, 26, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255, 176, 84, 0.6)';
    g.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.beginPath();
      g.moveTo(W / 2 + Math.cos(a) * 38, 720 + Math.sin(a) * 38);
      g.lineTo(W / 2 + Math.cos(a) * 52, 720 + Math.sin(a) * 52);
      g.stroke();
    }
    g.fillStyle = DIM;
    g.font = `400 22px ${FONT_SANS}`;
    g.fillText('地心 · 深度 6371 km', W / 2, 730);

    // 对跖点块（青）
    drawBlock(g, model.to, '#33ccff', 950);

    // 徽章
    g.fillStyle = GOLD;
    g.font = `600 36px ${FONT_SANS}`;
    g.fillText(`${model.badge.emoji} ${model.badge.title}`, W / 2, 1330);
    g.fillStyle = DIM;
    g.font = `400 24px ${FONT_SANS}`;
    g.fillText(model.badge.sub, W / 2, 1374);

    // 数据块
    g.font = `400 22px ${FONT_SANS}`;
    g.fillStyle = DIM;
    g.fillText('穿地心距离', W / 2 - 200, 1470);
    g.fillText('地表大圆距离', W / 2 + 200, 1470);
    g.font = `600 34px ${FONT_MONO}`;
    g.fillStyle = TEXT;
    g.fillText(model.chord, W / 2 - 200, 1516);
    g.fillText(model.surface, W / 2 + 200, 1516);

    // 底部：品牌字 + 日期（不放长链接，见手册 §11-4 拍板）
    g.fillStyle = DIM;
    g.font = `400 22px ${FONT_SANS}`;
    g.fillText('对跖点 · Antipode —— 垂直挖洞，你会从哪冒出来？', W / 2, 1800);
    g.fillText(model.date, W / 2, 1840);
    return c;
  }

  /** 起点/对跖点共用块：地名 56px + 坐标 30px 等宽 + DMS + 海陆标签 */
  function drawBlock(g, blk, color, y) {
    g.textAlign = 'center';
    g.fillStyle = color;
    g.font = `600 56px ${FONT_SANS}`;
    g.fillText(blk.name, W / 2, y);
    g.fillStyle = TEXT;
    g.font = `400 30px ${FONT_MONO}`;
    g.fillText(blk.coord, W / 2, y + 58);
    g.fillStyle = DIM;
    g.font = `400 26px ${FONT_MONO}`;
    g.fillText(blk.dms, W / 2, y + 100);
    // 海陆标签
    g.font = `400 24px ${FONT_SANS}`;
    g.fillStyle = blk.land === '陆地' ? '#54e07e' : CYAN;
    g.fillText(`— ${blk.land} —`, W / 2, y + 148);
  }

  /** 浮层：展示 + 保存 + 关闭 */
  function openPreview(canvas) {
    lastCanvas = canvas;
    const modal = document.getElementById('card-modal');
    const img = document.getElementById('card-img');
    if (!modal || !img) return;
    img.src = canvas.toDataURL('image/png');
    modal.classList.add('show');
  }

  function saveCard() {
    if (!lastCanvas) return;
    const msg = document.getElementById('card-save-msg');
    const flash = (t) => {
      if (!msg) return;
      msg.textContent = t;
      msg.classList.add('show');
      setTimeout(() => msg.classList.remove('show'), 2600);
    };
    try {
      lastCanvas.toBlob((blob) => {
        if (!blob) { flash('长按上方图片保存到相册'); return; }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'antipode-card.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        flash('已开始下载；手机若未响应，长按图片保存');
      }, 'image/png');
    } catch (e) {
      flash('长按上方图片保存到相册');
    }
  }

  /** 一次性绑定浮层按钮（main.js 调用） */
  function bind() {
    const modal = document.getElementById('card-modal');
    const save = document.getElementById('card-save');
    const close = document.getElementById('card-close');
    if (save) save.addEventListener('click', saveCard);
    if (close) close.addEventListener('click', () => modal && modal.classList.remove('show'));
    if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('show'); });
  }

  return { buildCardModel, renderCard, openPreview, bind };
})();
