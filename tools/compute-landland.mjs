#!/usr/bin/env node
/**
 * tools/compute-landland.mjs —— 扫描 0.25° 海陆位图，实算"陆地面积中其对面也是陆地的比例"
 * 依据：docs/王炸包-执行手册.md §4 B1.3（徽章文案的 X% 必须是实算值）
 * 用法：node tools/compute-landland.mjs
 */
import { readFileSync } from 'node:fs';

globalThis.window = globalThis;
new Function(readFileSync(new URL('../src/app/GeoModule.js', import.meta.url), 'utf8'))();
new Function(readFileSync(new URL('../src/app/DataModule.js', import.meta.url), 'utf8'))();
new Function(readFileSync(new URL('../src/data/data.js', import.meta.url), 'utf8'))();
APP.DataModule.init(APP_DATA);
const G = APP.GeoModule, D = APP.DataModule;

let land = 0, ll = 0;
for (let lat = -89.875; lat < 90; lat += 0.25) {
  for (let lon = -179.875; lon < 180; lon += 0.25) {
    if (D.landAt(lat, lon) !== 'land') continue;
    land++;
    const b = G.antipode(lat, lon);
    if (D.landAt(b.lat, b.lon) === 'land') ll++;
  }
}
console.log(`陆地格 ${land}，陆陆对跖格 ${ll}，占比 ${(ll / land * 100).toFixed(2)}%`);
