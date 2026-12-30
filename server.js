'use strict';
// 一般主机（Hostinger 等）用这个文件启动：一边送出 public 里的网页，一边处理 /api。
// 在 Vercel 上不会用到它，那边看的是 vercel.json。
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const api = require('./api/index.js');

const ROOT = path.join(__dirname, 'public');
const TYPE = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', json: 'application/json; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon', mp3: 'audio/mpeg', mp4: 'video/mp4', woff2: 'font/woff2' };
const TEXT = /^(html|js|css|txt|svg|json)$/;

// 开机时记下 public 里有哪些文件，只送这份清单里的东西
const FILES = new Map();
(function walk(dir, base) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.name.startsWith('.')) continue;
    const full = path.join(dir, d.name), url = base + '/' + d.name;
    if (d.isDirectory()) { walk(full, url); continue; }
    if (!d.isFile()) continue;
    const ext = d.name.split('.').pop().toLowerCase(), f = { full, ext, type: TYPE[ext] || 'application/octet-stream', size: fs.statSync(full).size };
    FILES.set(url, f);
  }
})(ROOT, '');

// 第一次有人要这个文件时才读和压缩，之后直接用；这样开机很快
function prep(f) {
  if (f.tag) return;
  const data = fs.readFileSync(f.full);
  if (TEXT.test(f.ext)) { f.raw = data; f.gz = zlib.gzipSync(data); f.br = zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }); }
  f.tag = '"' + crypto.createHash('sha1').update(data).digest('base64url').slice(0, 20) + '"';
}

function send(req, res, f) {
  prep(f);
  const h = { 'Content-Type': f.type, ETag: f.tag, 'Cache-Control': /^(html|js|css|txt)$/.test(f.ext) ? 'public, max-age=0, must-revalidate' : 'public, max-age=86400' };
  if (path.basename(f.full) === 'admin.html') { h['Cache-Control'] = 'no-store'; h['X-Robots-Tag'] = 'noindex, nofollow'; }
  let body = null;
  if (f.raw) {
    const ae = String(req.headers['accept-encoding'] || '');
    h.Vary = 'Accept-Encoding';
    if (/\bbr\b/.test(ae)) { body = f.br; h['Content-Encoding'] = 'br'; } else if (/\bgzip\b/.test(ae)) { body = f.gz; h['Content-Encoding'] = 'gzip'; } else body = f.raw;
  } else h['Accept-Ranges'] = 'bytes';
  const inm = String(req.headers['if-none-match'] || '').split(',').map((x) => x.trim().replace(/^W\//, ''));
  if (inm.includes(f.tag)) { delete h['Content-Encoding']; res.writeHead(304, h); return res.end(); }
  if (body) { h['Content-Length'] = body.length; res.writeHead(200, h); return res.end(req.method === 'HEAD' ? undefined : body); }
  // 图片、音乐：支持只拿一段（iPhone 播音乐一定要）
  let a = 0, b = f.size - 1, code = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (m && (m[1] || m[2])) {
    if (m[1]) { a = +m[1]; if (m[2]) b = Math.min(b, +m[2]); } else a = Math.max(0, f.size - +m[2]);
    if (a > b || a >= f.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + f.size }); return res.end(); }
    code = 206; h['Content-Range'] = 'bytes ' + a + '-' + b + '/' + f.size;
  }
  h['Content-Length'] = b - a + 1; res.writeHead(code, h);
  if (req.method === 'HEAD') return res.end();
  const s = fs.createReadStream(f.full, { start: a, end: b });
  s.on('error', () => res.destroy()); res.on('close', () => s.destroy()); s.pipe(res);
}

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.statusCode = 400; return res.end('Bad request'); }
  if (p === '/api' || p.startsWith('/api/')) return api(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
  if (p === '/admin' || p === '/admin/') { res.writeHead(302, { Location: '/admin.html' }); return res.end(); }
  const f = FILES.get(p === '/' ? '/index.html' : p);
  if (f) return send(req, res, f);
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end('<!DOCTYPE html><html lang="zh-Hans"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>找不到这一页</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#FFE000;color:#101114;font:700 18px/1.6 sans-serif;text-align:center"><p>找不到这一页<br><a href="/" style="color:#101114">回到首页</a></p></body></html>');
});
process.on('unhandledRejection', (e) => console.error(e));
server.listen(process.env.PORT || 3000, () => console.log('英超同学会网站已启动'));
