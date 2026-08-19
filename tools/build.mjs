#!/usr/bin/env node
/**
 * tools/build.mjs —— 单文件构建
 * 将 src/index.html 及其引用的全部 JS/CSS 内联，输出 dist/index.html（可双击、可静态托管）
 * 资源：src/assets/* 复制到 dist/assets/
 *
 * 用法：node tools/build.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const srcDir = join(root, 'src');
const distDir = join(root, 'dist');

let html = readFileSync(join(srcDir, 'index.html'), 'utf8');
const before = html.length;

// 内联 <script src="...">
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, p) => {
  const file = join(srcDir, p);
  const code = readFileSync(file, 'utf8');
  return `<!-- inline: ${p} -->\n<script>\n${code}\n</script>`;
});
// 内联 <link rel="stylesheet" href="...">
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, p) => {
  const file = join(srcDir, p);
  const css = readFileSync(file, 'utf8');
  return `<!-- inline: ${p} -->\n<style>\n${css}\n</style>`;
});

// 校验：不应残留外部 src/href 引用
const leftovers = [...html.matchAll(/<(script|link)[^>]*(?:src|href)="(?!data:)[^"]+"/g)].map((x) => x[0]);
if (leftovers.length) {
  console.error(`[build] FAIL: 仍有外部引用未内联:\n${leftovers.join('\n')}`);
  process.exit(1);
}

mkdirSync(distDir, { recursive: true });
writeFileSync(join(distDir, 'index.html'), html);
// 逐文件复制（copyFileSync 覆盖不触发 unlink；cpSync 在已有目录上会被环境安全删除拦截）
const assetsOut = join(distDir, 'assets');
mkdirSync(assetsOut, { recursive: true });
for (const f of readdirSync(join(srcDir, 'assets'))) {
  copyFileSync(join(srcDir, 'assets', f), join(assetsOut, f));
}

const sizeKB = (f) => Math.round(statSync(f).size / 1024);
console.log(`[build] 完成 ✅`);
console.log(`  dist/index.html: ${sizeKB(join(distDir, 'index.html'))} KB（源码模板 ${before} 字节 → 内联后 ${html.length} 字节）`);
console.log(`  dist/assets/: ${sizeKB(join(distDir, 'assets', 'earth.jpg'))}KB earth + ${sizeKB(join(distDir, 'assets', 'earth_bump.jpg'))}KB bump + ${sizeKB(join(distDir, 'assets', 'starfield.png'))}KB starfield`);
