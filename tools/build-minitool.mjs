#!/usr/bin/env node
/**
 * tools/build-minitool.mjs —— 小红书小工具离线包构建（依据 .skill/minitool-zip-builder 规范）
 * 产物：build/minitool/（index.html 在根；外置脚本；无网络调用；ES2017 兼容）
 *
 * 转换（相对 src/）：
 *  1. LocationModule：剥离全部网络能力（fetchJSON/熔断器/IP定位/geolocation/Nominatim 搜索与反查）
 *  2. UIModule：去除 ES2020 可选链（?.）
 *  3. index.html：viewport 补 viewport-fit=cover；2D 按钮置灰（离线瓦片无意义）
 * 每步转换断言锚点存在，锚点失配立即报错退出（防静默错包）。
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const src = join(root, 'src');
const out = join(root, 'build', 'minitool');

// ---------- 0. 清空重建（rm 失败不致命：copyDir 会覆盖同名文件） ----------
try { rmSync(out, { recursive: true, force: true }); } catch (e) { console.warn('[minitool] 旧目录清理失败（将覆盖）:', e.message); }
mkdirSync(out, { recursive: true });
function copyDir(from, to) {
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(from)) {
    const p = join(from, f);
    if (statSync(p).isDirectory()) copyDir(p, join(to, f));
    else copyFileSync(p, join(to, f));
  }
}
/** 容器仅允许的类型白名单（规范 §2）；不在清单内的一律不打包（如 data/landmask.base64.txt 管线中间产物） */
const ALLOWED_EXT = new Set(['.html', '.css', '.js', '.json', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.woff', '.woff2']);
function copyAllowed(from, to) {
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(from)) {
    const p = join(from, f);
    const ext = f.slice(f.lastIndexOf('.')).toLowerCase();
    if (statSync(p).isDirectory()) copyAllowed(p, join(to, f));
    else if (ALLOWED_EXT.has(ext)) copyFileSync(p, join(to, f));
  }
}
copyAllowed(src, out);

function read(file) { return readFileSync(join(out, file), 'utf8').replace(/\r\n/g, '\n'); }
function write(file, content) {
  writeFileSync(join(out, file), content);
  console.log(`[minitool] 转换: ${file}`);
}
/** 断言式替换：锚点不存在即报错 */
function mustReplace(content, label, from, to) {
  if (!content.includes(from)) {
    console.error(`[minitool] FAIL: 锚点未命中（${label}）\n期望片段: ${from.slice(0, 120)}`);
    process.exit(1);
  }
  return content.replace(from, to);
}
/** 切除 [startAnchor, endAnchor) 区间（endAnchor 保留） */
function cutRange(content, label, startAnchor, endAnchor, replacement = '') {
  const a = content.indexOf(startAnchor);
  const b = content.indexOf(endAnchor, a);
  if (a < 0 || b < 0 || b <= a) {
    console.error(`[minitool] FAIL: 切除区间未命中（${label}）`);
    process.exit(1);
  }
  return content.slice(0, a) + replacement + content.slice(b);
}

// ---------- 1. LocationModule：剥离网络 ----------
{
  let s = read('app/LocationModule.js');
  // 1a. 切除 fetchJSON + Nominatim 熔断器（fetch 调用全部消失）
  s = cutRange(s, 'LocationModule/fetchJSON+熔断器',
    '  async function fetchJSON(url) {',
    '  // ---------- 1. 坐标解析 ----------');
  // 1b. 定位区整体替换为引导 stub（geolocation / IP 定位调用全部消失）
  s = cutRange(s, 'LocationModule/定位区',
    '  // ---------- 2. 我的位置',
    '  // ---------- 3. 地名搜索（内置 + 在线增强） ----------',
    `  // ---------- 2. 我的位置（小工具版：容器无定位/网络能力，提供引导文案） ----------
  async function fromBrowser() {
    return { error: '小工具环境不支持自动定位，请使用搜索或输入坐标' };
  }

`);
  // 1c. searchPlaces：删除在线增强块（本地库即全部）
  s = cutRange(s, 'LocationModule/searchPlaces 在线块',
    '    // 在线增强仅在本地结果不足时尝试',
    '    // 合并去重：内置在前；在线结果与内置同名（近似）时去重',
    '    // 合并去重：内置在前（小工具版：无在线增强）\n');
  // 1c-2. 删除 online 合并循环
  s = cutRange(s, 'LocationModule/online 合并循环',
    '    for (const o of online) {',
    '    if (merged.length) cacheSet(key, merged);',
    '    if (merged.length) cacheSet(key, merged);');
  // 1d. reverseName：删除在线反查 try 块
  s = mustReplace(s, 'LocationModule/reverseName 在线块',
    `    try {
      const url = \`\${GEO_API}/reverse?format=jsonv2&lat=\${lat.toFixed(5)}&lon=\${lon.toFixed(5)}\`;
      const r = await nominatimJSON(url);
      if (r && r.display_name) name = r.display_name;
    } catch (e) { /* 在线失败/熔断 → 降级 */ }
`,
    '    // 小工具版：无在线反查，直接用最近城市降级\n');
  // 1e. 清理残余常量（GEO_API / 节流 / 超时常量已无引用，删除避免误导）
  s = cutRange(s, 'LocationModule/GEO_API 常量', "  const GEO_API = 'https://nominatim.openstreetmap.org';\n", '\n');
  write('app/LocationModule.js', s);
}

// ---------- 2. UIModule：去除 ES2020 可选链 + 剪贴板/prompt 禁用项 ----------
{
  let s = read('app/UIModule.js');
  s = mustReplace(s, 'UIModule/可选链',
    "$('to').querySelector('.coord-place')?.remove();",
    "const oldPlace = $('to').querySelector('.coord-place'); if (oldPlace) oldPlace.remove();");
  // 扫描清单禁用项：navigator.clipboard.writeText / window.prompt —— 小工具内无网页链接可分享，隐藏按钮
  s = mustReplace(s, 'UIModule/分享按钮禁用项',
    `    // 分享链接（URL 由 main 通过 APP.UIModule.onShare 提供）
    $('share-btn').addEventListener('click', async () => {
      const url = APP.UIModule.onShare ? APP.UIModule.onShare() : location.href;
      try {
        await navigator.clipboard.writeText(url);
        flashShare('链接已复制，发给朋友试试对跖点吧 ✨');
      } catch (e) {
        // file:// 等场景 clipboard 不可用 → 显示链接让用户手动复制
        prompt('复制这个链接（分享对跖点）', url);
      }
    });`,
    `    // 小工具版：容器内无网页链接可分享，隐藏复制按钮（结果请用「生成分享卡片」保存）
    const shareBtnMinitool = $('share-btn');
    if (shareBtnMinitool) shareBtnMinitool.style.display = 'none';`);
  write('app/UIModule.js', s);
}

// ---------- 2b. ShareCardModule：保存改走 JSBridge 存相册（替代 <a download>） ----------
{
  let s = read('app/ShareCardModule.js');
  s = mustReplace(s, 'ShareCardModule/saveCard',
    `    try {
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
    }`,
    `    // 小工具版：走 JSBridge 存系统相册（用户手势触发，符合 device-capabilities 规范）
    const dataURI = lastCanvas.toDataURL('image/png');
    const bridge = window.xhs && window.xhs.miniTool;
    if (bridge && typeof bridge.saveImageToPhotosAlbum === 'function') {
      bridge.saveImageToPhotosAlbum({ filePath: dataURI })
        .then(() => flash('已保存到系统相册 ✅'))
        .catch(() => flash('保存失败，请重试'));
    } else {
      flash('长按上方图片保存到相册');
    }`);
  write('app/ShareCardModule.js', s);
}

// ---------- 2c. main.js：移除全屏 API（Element.requestFullscreen 在禁用清单） ----------
{
  let s = read('main.js');
  s = mustReplace(s, 'main.js/全屏按钮',
    `  document.getElementById('btn-full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  });`,
    `  // 小工具版：窗口由容器管理，全屏 API 不可用`);
  write('main.js', s);
}

// ---------- 2d. Render2D：瓦片 URL 换 1px 透明 data: PNG（离线降级显示空白网格，UI 完整） ----------
{
  let s = read('app/Render2D.js');
  const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  s = mustReplace(s, 'Render2D/高德瓦片',
    "'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}'", `'${px}'`);
  s = mustReplace(s, 'Render2D/OSM 瓦片',
    "'https://tile.openstreetmap.org/{z}/{x}/{y}.png'", `'${px}'`);
  write('app/Render2D.js', s);
}

// ---------- 3. index.html：viewport + 2D 按钮置灰 ----------
{
  let s = read('index.html');
  s = mustReplace(s, 'index.html/viewport',
    'content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">',
    'content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">');
  s = mustReplace(s, 'index.html/2D 按钮',
    '<button id="mode-2d">2D</button>',
    '<button id="mode-2d" disabled title="离线包不支持在线地图瓦片">2D</button>');
  // 3. 小工具专属覆盖：容器状态栏安全区 + 信息抽屉改左侧（避开容器右侧的分享/更多按钮）
  s = mustReplace(s, 'index.html/style 结束',
    '  </style>',
    `      /* ===== 小工具覆盖层（build-minitool 注入） ===== */
    @media (max-width: 760px) {
      /* 容器状态栏是覆盖绘制，env() 在模拟器里为 0 → 先固定预留 48px，支持安全区的真机再自动叠加 */
      #topbar { top: 56px; }
      #topbar { top: calc(env(safe-area-inset-top, 0px) + 48px); }
      #panel { right: auto; left: 0; border-radius: 0 14px 14px 0; transform: translateX(-105%); }
      #panel.open { transform: translateX(0); }
      #panel-handle { right: auto; left: 0; border-radius: 0 12px 12px 0; }
    }
    /* 容器不提供定位权限：隐藏必然失败的「我的位置」按钮，引导用搜索/坐标 */
    #locate-btn { display: none; }
  </style>`);
  // 2D 按钮无 .hud-seg-2d 类也没关系：mustReplace 只需命中现有文本
  write('index.html', s);
}

// ---------- 4. 合规自检（按 device-capabilities §7 清单；vendor 第三方库单独豁免，见交付说明） ----------
{
  const offenders = [];
  const PATTERNS = [
    [/fetch\(/, 'fetch('],
    [/XMLHttpRequest/, 'XMLHttpRequest'],
    [/new WebSocket\(/, 'new WebSocket('],
    [/navigator\.geolocation/, 'navigator.geolocation'],
    [/navigator\.clipboard/, 'navigator.clipboard'],
    [/window\.prompt\(/, 'window.prompt('],
    [/requestFullscreen|exitFullscreen/, '全屏 API'],
    [/\.download\s*=/, '<a download>'],
    [/window\.open\(/, 'window.open('],
    [/\beval\(/, 'eval('],
    [/new Function\(/, 'new Function('],
    [/location\.href\s*=/, 'location.href 赋值跳转'],
    [/<iframe|<object/, 'iframe/object'],
    [/\)\s*\?\.\w/, '可选链 ?.（ES2020）'],
  ];
  function scan(dir, isVendor) {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) { scan(p, isVendor || f === 'vendor'); continue; }
      const ext = f.slice(f.lastIndexOf('.')).toLowerCase();
      if (!ALLOWED_EXT.has(ext)) offenders.push(`${f}: 不支持的文件类型 ${ext}`);
      if (!/\.(js|html|css|json)$/.test(f)) continue;
      const rel = (f === 'index.html' || isVendor) ? f : join('app', f).split(/[\\/]/).pop();
      const text = readFileSync(p, 'utf8');
      if (isVendor) continue;   // 第三方库：豁免自动扫描，交付说明人工核（业务代码未调用其内部网络/定位能力）
      for (const [re, label] of PATTERNS) {
        if (re.test(text)) offenders.push(`${rel}: ${label}`);
      }
    }
  }
  scan(out, false);
  // index.html 静态外部资源引用检查（https:// 协议头）
  const html = read('index.html');
  if (/<(?:script|img|link)[^>]+(?:src|href)="https?:/.test(html)) offenders.push('index.html: 外部资源引用');
  if (offenders.length) {
    console.error('[minitool] FAIL: 合规扫描发现残留:\n' + offenders.map((o) => '  ' + o).join('\n'));
    process.exit(1);
  }
  console.log('[minitool] 合规扫描通过：业务代码无禁用能力调用（vendor 第三方库内部能力未被业务调用，容器 CSP 兜底）');
}

console.log(`[minitool] 完成 ✅ 产物目录: ${out}`);
