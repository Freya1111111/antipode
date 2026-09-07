#!/usr/bin/env node
/**
 * tools/make-three-post.mjs —— 将 three r148 examples/jsm 后期通道源码合并转写为 UMD 风格
 * 用法：
 *   1. 源文件放在 /tmp/three-r148/{postprocessing,shaders}/（jsdelivr npm three@0.148.0 提取）
 *   2. node tools/make-three-post.mjs
 * 产物：src/vendor/three-post.js（挂到 THREE 全局；勿手改产物逻辑）
 * 依据：docs/王炸包-执行手册.md §4 A1.2
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const SRC = resolve(root, '.three-r148');
const ORDER = [
  'postprocessing/Pass.js',
  'postprocessing/MaskPass.js',
  'postprocessing/ShaderPass.js',
  'postprocessing/RenderPass.js',
  'shaders/CopyShader.js',
  'shaders/LuminosityHighPassShader.js',
  'postprocessing/UnrealBloomPass.js',
  'postprocessing/EffectComposer.js',
];
const NAMES = ['Pass', 'FullScreenQuad', 'MaskPass', 'ClearMaskPass', 'ShaderPass', 'RenderPass',
  'CopyShader', 'LuminosityHighPassShader', 'UnrealBloomPass', 'EffectComposer'];

// 收集所有 from 'three' 的导入符号（含多行）
const threeNames = new Set();
const parts = [`/* eslint-disable */`, `/*`, ` * three-post.js —— three.js r148 examples/jsm 后期通道 UMD 移植`,
  ` * 来源：https://cdn.jsdelivr.net/npm/three@0.148.0/examples/jsm/（postprocessing + shaders）`,
  ` * 生成：tools/make-three-post.mjs（去 import/export，挂载到 THREE 全局）`,
  ` * ⚠️ 产物为自动生成，勿手改逻辑；重新生成请改脚本。`, ` */`, ``, `(function () {`, `'use strict';`, ``];

for (const rel of ORDER) {
  let code = readFileSync(resolve(SRC, rel), 'utf8');
  // 收集 three 导入符号
  const threeImports = code.matchAll(/import\s*\{([^}]*)\}\s*from\s*'three';/gs);
  for (const m of threeImports) for (const n of m[1].split(',')) {
    const name = n.trim().split(/\s+as\s+/).pop();
    if (name) threeNames.add(name);
  }
  // 去除 import（three 与相对路径，含多行）
  code = code.replace(/import\s*\{[^}]*\}\s*from\s*'three';\s*/gs, '');
  code = code.replace(/import\s*\{[^}]*\}\s*from\s*'\.[^']*';\s*/gs, '');
  // 去除 export 行
  code = code.replace(/^export\s*\{[^}]*\};\s*$/gm, '');
  parts.push(`/* ========== ${rel} ========== */`, code.trim(), ``);
}

parts.push(`  Object.assign(THREE, { ${NAMES.join(', ')} });`, `})();`, ``);
parts.unshift(`  const { ${[...threeNames].sort().join(', ')} } = THREE;`);

const out = parts.join('\n');
const dest = resolve(root, 'src/vendor/three-post.js');
writeFileSync(dest, out);
console.log(`[make-three-post] 完成 → src/vendor/three-post.js（${(out.length / 1024).toFixed(1)} KB，three 符号 ${threeNames.size} 个）`);
