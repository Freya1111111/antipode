#!/usr/bin/env node
/**
 * tools/serve.mjs —— 零依赖本地静态服务器（调试用）
 * 解决 file:// 打开带来的全部限制：
 *   1. Chrome 的 "Unsafe attempt to load URL ... from frame"（file 独特安全源）
 *   2. "我的位置" 不可用（Geolocation 要求安全上下文，http://localhost 视为安全）
 *   3. Firefox 拦截 file:// 页面的跨域 fetch（Nominatim 在线增强）
 *
 * 用法：node tools/serve.mjs [端口]   （默认 8080）
 * 打开：http://localhost:8080
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = fileURLToPath(new URL('../src/', import.meta.url));
const PORT = Number(process.argv[2] || process.env.PORT || 8080);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8',
};

createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (p === '/') p = '/index.html';
    const file = resolve(srcRoot, '.' + p);
    if (!file.startsWith(srcRoot)) { res.writeHead(403); res.end('Forbidden'); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
}).listen(PORT, () => {
  console.log(`[antipode] 调试服务器已启动：http://localhost:${PORT}  （Ctrl+C 停止）`);
});
