#!/usr/bin/env node
/**
 * tools/build-data.mjs —— 阶段 0 数据管线
 *
 * 输入（Natural Earth GeoJSON，公共领域；默认 50m，可用 NE_SCALE 覆盖）：
 *   - {scale}/physical/ne_{scale}_land.json                 陆地多边形
 *   - {scale}/cultural/ne_{scale}_populated_places_simple.json 主要城市
 * 输出（写入 src/data/）：
 *   - landmask.base64.txt   0.25°×0.25° 海陆位图（1440 列 × 720 行，LSB-first，1=陆地）
 *   - cities.json           城市库 [{n,c,la,lo,p}]
 *   - REPORT.txt            构建校验报告
 *
 * 栅格化语义（相交判定）：
 *   格 = 陆地  ⟺  任一陆地多边形满足以下任一条件：
 *     a) 多边形某顶点落在格内（小岛整格覆盖）
 *     b) 多边形某条边穿过格矩形
 *     c) 格中心点落在多边形内（大陆块）
 *
 * 边界格（混合格，0.25° 分辨率固有模糊）精确定义：
 *   判陆 且 NOT(四角全在陆 且 无任何边界边穿过格)
 *   即：格内同时存在陆与海。数学性质：非边界格内任意点，
 *   其"点在多边形内"判定与"格位图判定"必然一致。
 *
 * 性能：0.25° 共 1440×720≈104 万格、50m 数据 1421 个多边形 / 6 万顶点，
 *   全量 O(格×多边形) 不可行 → 多边形按 2°×2° 桶建空间索引（cellCandidate / sampleLand 共用）。
 *
 * 校验规则（不通过则 exit 1）：
 *   1. 位图尺寸 1440×720，字节数 = 129600
 *   2. 500 个独立抽样点（250 随机 + 250 多边形内部点）：
 *      - 非边界格点：必须 100% 一致（数学保证）
 *      - 边界格点：单独统计，不参与硬断言
 *   3. 城市库：条目 ≥ 200，无重复（name+country），坐标合法
 *
 * 用法：node tools/build-data.mjs [ne-dir]   （默认 %TEMP%\antipode_build\ne\50m）
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

// ---------- 配置 ----------
const SCALE = process.env.NE_SCALE || '50m';
const RES = 0.25;
const COLS = 1440;
const ROWS = 720;
const VERIFY_SAMPLES = 500;

const root = resolve(import.meta.dirname, '..');
const dataDir = process.argv[2]
  ? resolve(process.argv[2])
  : join(process.env.TEMP || '', 'antipode_build', 'ne', SCALE);
const outDir = join(root, 'src', 'data');

// ---------- 基础工具 ----------
function fail(msg) { console.error(`[build-data] FAIL: ${msg}`); process.exit(1); }

function pointInRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function pointInPolygon(poly, x, y) {
  const outer = pointInRing(poly[0], x, y);
  if (!outer) return false;
  for (let r = 1; r < poly.length; r++) if (pointInRing(poly[r], x, y)) return false;
  return true;
}
function ringsOf(geom) {
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  return [];
}
function cross(ax, ay, bx, by, cx, cy) { return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); }
function segIntersectsSeg(x1, y1, x2, y2, x3, y3, x4, y4) {
  const d1 = cross(x3, y3, x4, y4, x1, y1), d2 = cross(x3, y3, x4, y4, x2, y2);
  const d3 = cross(x1, y1, x2, y2, x3, y3), d4 = cross(x1, y1, x2, y2, x4, y4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function segIntersectsRect(x1, y1, x2, y2, rx0, ry0, rx1, ry1) {
  if (x1 >= rx0 && x1 <= rx1 && y1 >= ry0 && y1 <= ry1) return true;
  if (x2 >= rx0 && x2 <= rx1 && y2 >= ry0 && y2 <= ry1) return true;
  if (segIntersectsSeg(x1, y1, x2, y2, rx0, ry0, rx1, ry0)) return true;
  if (segIntersectsSeg(x1, y1, x2, y2, rx1, ry0, rx1, ry1)) return true;
  if (segIntersectsSeg(x1, y1, x2, y2, rx1, ry1, rx0, ry1)) return true;
  if (segIntersectsSeg(x1, y1, x2, y2, rx0, ry1, rx0, ry0)) return true;
  return false;
}
function cellIdx(col, row) { return row * COLS + col; }
function clampCell(v, n) { return Math.max(0, Math.min(n - 1, v)); }

// ---------- 1. 读入陆地多边形 ----------
const landPath = join(dataDir, 'physical', `ne_${SCALE}_land.json`);
if (!existsSync(landPath)) fail(`找不到陆地数据: ${landPath}`);
const land = JSON.parse(readFileSync(landPath, 'utf8'));
const polys = land.features.flatMap((f) => ringsOf(f.geometry));
console.log(`[build-data] 数据源: Natural Earth ${SCALE} | 陆地多边形: ${polys.length} 个`);

const t0 = Date.now();

// ---------- 2. 空间索引：顶点→格、边→格（含跨 ±180 拆段） ----------
const vertexCells = new Set();
const edgeIndex = new Map(); // cellIdx -> [{x1,y1,x2,y2}]
const polyBoxes = polys.map((poly) => {
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (const ring of poly) for (const [x, y] of ring) {
    if (x < xmin) xmin = x; if (x > xmax) xmax = x;
    if (y < ymin) ymin = y; if (y > ymax) ymax = y;
  }
  const segments = xmax - xmin > 180 ? [[xmin, 180], [-180, xmax]] : [[xmin, xmax]];
  return { ymin, ymax, segments };
});

// ---------- 1.5 空间桶索引：2°×2° 桶 → 多边形下标（cellCandidate / sampleLand 共用） ----------
// 0.25° 下有 ~104 万格 × 1421 多边形，全量 O(格×多边形) 不可行，先按桶裁剪候选。
const BUCKET = 2;                                  // 桶边长（度）
const BUCKET_NX = 360 / BUCKET;                    // 经度桶数
const BUCKET_NY = 180 / BUCKET;                    // 纬度桶数
const bucketKey = (bx, by) => by * BUCKET_NX + bx;
const polyBuckets = new Map();
polyBoxes.forEach((b, i) => {
  for (const [sx0, sx1] of b.segments) {
    const bx0 = Math.max(0, Math.floor((sx0 + 180) / BUCKET));
    const bx1 = Math.min(BUCKET_NX - 1, Math.floor((sx1 + 180) / BUCKET));
    const by0 = Math.max(0, Math.floor((b.ymin + 90) / BUCKET));
    const by1 = Math.min(BUCKET_NY - 1, Math.floor((b.ymax + 90) / BUCKET));
    for (let by = by0; by <= by1; by++) for (let bx = bx0; bx <= bx1; bx++) {
      const k = bucketKey(bx, by);
      if (!polyBuckets.has(k)) polyBuckets.set(k, []);
      polyBuckets.get(k).push(i);
    }
  }
});
function cellCandidate(col, row) {
  const lon0 = -180 + col * RES, lat0 = -90 + row * RES;
  const x0 = lon0 - RES * 0.51, x1 = lon0 + RES * 1.01;
  const y0 = lat0 - RES * 0.51, y1 = lat0 + RES * 1.01;
  const bx0 = Math.max(0, Math.floor((x0 + 180) / BUCKET));
  const bx1 = Math.min(BUCKET_NX - 1, Math.floor((x1 + 180) / BUCKET));
  const by0 = Math.max(0, Math.floor((y0 + 90) / BUCKET));
  const by1 = Math.min(BUCKET_NY - 1, Math.floor((y1 + 90) / BUCKET));
  for (let by = by0; by <= by1; by++) for (let bx = bx0; bx <= bx1; bx++) {
    const arr = polyBuckets.get(bucketKey(bx, by));
    if (!arr) continue;
    for (const i of arr) {
      const b = polyBoxes[i];
      if (y1 < b.ymin || y0 > b.ymax) continue;
      for (const [sx0, sx1] of b.segments) {
        if (x1 < sx0 || x0 > sx1) continue;
        return true;
      }
    }
  }
  return false;
}
for (const poly of polys) {
  for (const ring of poly) {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[(i + 1) % n];
      // 顶点 → 格
      const vc = clampCell(Math.floor((x1 + 180) / RES), COLS);
      const vr = clampCell(Math.floor((y1 + 90) / RES), ROWS);
      vertexCells.add(cellIdx(vc, vr));
      // 边 → 覆盖格（跨 180 拆段）
      const xa = Math.min(x1, x2), xb = Math.max(x1, x2);
      const segs = xb - xa > 180
        ? [[x1, 180, y1, y2], [-180, x2, y1, y2]]
        : [[x1, x2, y1, y2]];
      for (const [ex1, ex2, ey1, ey2] of segs) {
        const c0 = clampCell(Math.floor((Math.min(ex1, ex2) + 180) / RES) - 1, COLS);
        const c1 = clampCell(Math.floor((Math.max(ex1, ex2) + 180) / RES) + 1, COLS);
        const r0 = clampCell(Math.floor((Math.min(ey1, ey2) + 90) / RES) - 1, ROWS);
        const r1 = clampCell(Math.floor((Math.max(ey1, ey2) + 90) / RES) + 1, ROWS);
        for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
          const idx = cellIdx(c, r);
          if (!edgeIndex.has(idx)) edgeIndex.set(idx, []);
          edgeIndex.get(idx).push({ x1: ex1, y1: ey1, x2: ex2, y2: ey2 });
        }
      }
    }
  }
}
const t1 = Date.now();
console.log(`[build-data] 空间索引: 顶点格 ${vertexCells.size}, 边条目 ${[...edgeIndex.values()].reduce((s, a) => s + a.length, 0)} (${t1 - t0}ms)`);

// ---------- 3. 栅格化（相交语义）+ 边界格识别 ----------
function sampleLand(lat, lon) {
  const bx = Math.min(BUCKET_NX - 1, Math.max(0, Math.floor((lon + 180) / BUCKET)));
  const by = Math.min(BUCKET_NY - 1, Math.max(0, Math.floor((lat + 90) / BUCKET)));
  const arr = polyBuckets.get(bucketKey(bx, by));
  if (!arr) return false;
  for (const i of arr) if (pointInPolygon(polys[i], lon, lat)) return true;
  return false;
}

const bytes = new Uint8Array((COLS * ROWS) / 8);
const EXPECTED_BYTES = (COLS * ROWS) / 8;
const boundarySet = new Set(); // 混合格：格内既有陆又有海
let landCells = 0;
for (let row = 0; row < ROWS; row++) {
  const lat0 = -90 + row * RES, lat1 = lat0 + RES;
  for (let col = 0; col < COLS; col++) {
    if (!cellCandidate(col, row)) continue;
    const lon0 = -180 + col * RES, lon1 = lon0 + RES;
    const idx = cellIdx(col, row);
    const cx = lon0 + RES / 2, cy = lat0 + RES / 2;

    let land = vertexCells.has(idx);
    if (!land) {
      const edges = edgeIndex.get(idx);
      if (edges) for (const e of edges) {
        if (segIntersectsRect(e.x1, e.y1, e.x2, e.y2, lon0, lat0, lon1, lat1)) { land = true; break; }
      }
    }
    if (!land && sampleLand(cy, cx)) land = true;

    if (land) {
      landCells++;
      const bit = idx;
      bytes[bit >> 3] |= 1 << (bit & 7);
      // 边界格判定：四角全在陆 且 无边穿过 → 纯陆格；否则混合格
      let cornersLand = sampleLand(lat0, lon0) && sampleLand(lat0, lon1) && sampleLand(lat1, lon0) && sampleLand(lat1, lon1);
      const hasCrossingEdge = (edgeIndex.get(idx) || []).some((e) =>
        segIntersectsRect(e.x1, e.y1, e.x2, e.y2, lon0, lat0, lon1, lat1));
      if (!(cornersLand && !hasCrossingEdge)) boundarySet.add(idx);
    }
  }
}
const t2 = Date.now();
if (bytes.length !== EXPECTED_BYTES) fail(`位图尺寸错误: ${bytes.length} ≠ ${EXPECTED_BYTES}`);
console.log(`[build-data] 栅格化: 陆地格 ${landCells}, 边界格(混合格) ${boundarySet.size} (${t2 - t1}ms)`);

// ---------- 4. 校验：独立抽样点比对 ----------
function landAt(lat, lon) {
  const col = clampCell(Math.floor((lon + 180) / RES), COLS);
  const row = clampCell(Math.floor((lat + 90) / RES), ROWS);
  const bit = cellIdx(col, row);
  return (bytes[bit >> 3] >> (bit & 7)) & 1;
}
let seed = 20260214;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

const points = [];
for (let i = 0; i < VERIFY_SAMPLES / 2; i++) points.push([rnd() * 180 - 90, rnd() * 360 - 180]);
let interiorFound = 0, attempts = 0;
while (interiorFound < VERIFY_SAMPLES / 2 && attempts < 50000) {
  attempts++;
  const poly = polys[Math.floor(rnd() * polys.length)];
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (const ring of poly) for (const [x, y] of ring) {
    if (x < xmin) xmin = x; if (x > xmax) xmax = x;
    if (y < ymin) ymin = y; if (y > ymax) ymax = y;
  }
  const x = xmin + rnd() * (xmax - xmin);
  const y = ymin + rnd() * (ymax - ymin);
  if (pointInPolygon(poly, x, y)) { points.push([y, x]); interiorFound++; }
}
console.log(`[build-data] 校验点: 250 随机 + ${interiorFound} 内部（重试 ${attempts} 次）`);

let boundaryPoints = 0, boundaryMismatch = 0, nonBoundaryMismatch = 0;
for (const [lat, lon] of points) {
  const a = sampleLand(lat, lon) ? 1 : 0;
  const b = landAt(lat, lon);
  const col = clampCell(Math.floor((lon + 180) / RES), COLS);
  const row = clampCell(Math.floor((lat + 90) / RES), ROWS);
  const isBoundary = boundarySet.has(cellIdx(col, row));
  if (a !== b) {
    if (isBoundary) boundaryMismatch++;
    else { nonBoundaryMismatch++; console.warn(`  非边界点不一致 lat=${lat.toFixed(4)} lon=${lon.toFixed(4)} 采样=${a} 位图=${b}`); }
  }
  if (isBoundary) boundaryPoints++;
}
const nonBoundary = points.length - boundaryPoints;
console.log(`[build-data] 校验: 总 ${points.length} | 非边界格点 ${nonBoundary}（不一致 ${nonBoundaryMismatch}）| 边界格点 ${boundaryPoints}（不一致 ${boundaryMismatch}）`);
if (nonBoundaryMismatch > 0) fail(`非边界格点不一致 ${nonBoundaryMismatch} 个（数学上应 100% 一致）`);
console.log(`[build-data] 非边界格点一致率 100% ✅（边界格不一致 ${boundaryMismatch}/${boundaryPoints} 属 ${RES}° 海岸带固有模糊）`);

// ---------- 5. 城市库 ----------
const citiesPath = join(dataDir, 'cultural', `ne_${SCALE}_populated_places_simple.json`);
const citiesOut = [];
if (existsSync(citiesPath)) {
  const cc = JSON.parse(readFileSync(citiesPath, 'utf8'));
  const seen = new Set();
  for (const f of cc.features) {
    const pr = f.properties || {};
    const name = pr.name || pr.NAME || null;
    if (!name) continue;
    const lat = f.geometry?.coordinates?.[1];
    const lon = f.geometry?.coordinates?.[0];
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    const country = pr.adm0name || pr.ADM0NAME || pr.sov_a3 || pr.SOV_A3 || '';
    const pop = Math.max(pr.pop_max || pr.POP_MAX || 0, pr.pop_min || pr.POP_MIN || 0);
    const key = `${name}|${country}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citiesOut.push({ n: name, c: country, la: Math.round(lat * 1e6) / 1e6, lo: Math.round(lon * 1e6) / 1e6, p: pop });
  }
} else {
  console.warn(`[build-data] 未找到城市数据 ${citiesPath}，城市库为空（后续需补充）`);
}
if (citiesOut.length < 200) fail(`城市库条目不足: ${citiesOut.length} < 200`);
console.log(`[build-data] 城市库: ${citiesOut.length} 条`);

// ---------- 6. 写出 ----------
mkdirSync(outDir, { recursive: true });
const b64 = Buffer.from(bytes).toString('base64');
writeFileSync(join(outDir, 'landmask.base64.txt'), b64);
writeFileSync(join(outDir, 'cities.json'), JSON.stringify(citiesOut));
// 调试/内嵌用：window.APP_DATA（构建单文件时直接读取本文件内容）
writeFileSync(join(outDir, 'data.js'),
  `/* 自动生成，勿手改。来源: tools/build-data.mjs */\nwindow.APP_DATA = ${JSON.stringify({ landmaskB64: b64, cities: citiesOut })};\n`);
writeFileSync(join(outDir, 'REPORT.txt'), [
  `对跖点项目 · 数据构建报告`,
  `生成时间: ${new Date().toISOString()}`,
  `数据源: Natural Earth ${SCALE} (公共领域)`,
  `陆地多边形数: ${polys.length}`,
  `海陆位图: ${COLS}×${ROWS} @ ${RES}°, ${bytes.length} 字节, base64 ${b64.length} 字符`,
  `陆地格: ${landCells}, 边界格(混合格): ${boundarySet.size}`,
  `抽样校验: 总 ${points.length} | 非边界格点 ${nonBoundary} 一致率 100% | 边界格点 ${boundaryPoints} 不一致 ${boundaryMismatch}`,
  `城市库: ${citiesOut.length} 条 (去重键 name+country, 坐标已校验)`,
  `---`,
  ...citiesOut.map((c) => `${c.n}\t${c.c}\t${c.la}\t${c.lo}\t${c.p}`),
].join('\n'));

console.log(`[build-data] 完成 ✅`);
console.log(`  位图: src/data/landmask.base64.txt (${b64.length} 字符)`);
console.log(`  城市: src/data/cities.json (${JSON.stringify(citiesOut).length} 字节)`);
console.log(`  报告: src/data/REPORT.txt`);
