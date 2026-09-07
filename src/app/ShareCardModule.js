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

  /** canvas 渲染 1080x1920 竖版卡片（视觉规范见手册 B2.2，勿自由发挥） */
  function renderCard(model) {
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
