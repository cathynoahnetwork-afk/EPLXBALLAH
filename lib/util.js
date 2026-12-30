'use strict';
const crypto = require('crypto');

const CLUBS = { ARS: '阿森纳', AVL: '阿斯顿维拉', BOU: '伯恩茅斯', BRE: '布伦特福德', BHA: '布莱顿', CHE: '切尔西', COV: '考文垂', CRY: '水晶宫', EVE: '埃弗顿', FUL: '富勒姆', HUL: '赫尔城', IPS: '伊普斯维奇', LEE: '利兹联', LIV: '利物浦', MCI: '曼城', MUN: '曼联', NEW: '纽卡斯尔', NFO: '诺丁汉森林', SUN: '桑德兰', TOT: '热刺' };
const PRESETS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];

// 给用户看的错误：status + 中文讯息
class Oops extends Error {
  constructor(msg, status = 400, extra) { super(msg); this.status = status; this.extra = extra || {}; }
}

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');

function cookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) { try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch (e) { /* 坏的 cookie 当作没有 */ } }
  });
  return out;
}
function setCookie(req, res, name, value, maxAge, path) {
  const host = String(req.headers.host || '');
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  const c = name + '=' + encodeURIComponent(value) + '; Path=' + (path || '/') + '; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (local ? '' : '; Secure');
  const cur = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', (cur ? [].concat(cur) : []).concat(c));
}
function ip(req) {
  return String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',').pop() || (req.socket && req.socket.remoteAddress) || '0').trim().slice(0, 64);
}
async function body(req) {
  let b;
  try { b = req.body; } catch (e) { throw new Oops('资料格式不对'); }
  if (b === undefined) {
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 3e6) throw new Oops('资料太大', 413); chunks.push(c); }
    b = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') { try { b = b ? JSON.parse(b) : {}; } catch (e) { throw new Oops('资料格式不对'); } }
  return b && typeof b === 'object' && !Array.isArray(b) ? b : {};
}
function json(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

// 文字清理：去掉控制字符，限制长度
const clean = (v, max) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim().slice(0, max);
const line = (v, max) => clean(v, max * 2).replace(/\s+/g, ' ').slice(0, max);
function httpUrl(v) {
  const s = line(v, 500);
  if (!s) return '';
  let u; try { u = new URL(s); } catch (e) { throw new Oops('网址格式不对：' + s); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Oops('网址要用 https:// 开头');
  return u.href;
}

// 一律用马来西亚时间显示
const MY = 8 * 3600e3;
const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad = (n) => String(n).padStart(2, '0');
function my(d) { const t = new Date(new Date(d).getTime() + MY); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), w: WD[t.getUTCDay()], hm: pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()) }; }
const dayText = (d) => { const t = my(d); return t.m + '月' + t.d + '日'; };
const deadlineText = (d) => { const t = my(d); return t.m + '月' + t.d + '日（' + t.w + '）' + t.hm; };
const isoMY = (d) => { const t = my(d); return t.y + '-' + pad(t.m) + '-' + pad(t.d) + 'T' + t.hm + ':00+08:00'; };

function phoneText(p) {
  const cc = ['852', '886', '60', '65', '62', '66', '86', '44'].find((c) => p.startsWith(c)) || p.slice(0, 2);
  const d = p.slice(cc.length);
  if (cc === '60') return '+60 ' + (d.length === 10 ? d.slice(0, 2) + '-' + d.slice(2, 6) + ' ' + d.slice(6) : d.slice(0, 2) + '-' + d.slice(2, 5) + ' ' + d.slice(5));
  if (cc === '65' || cc === '852') return '+' + cc + ' ' + d.slice(0, 4) + ' ' + d.slice(4);
  return '+' + cc + ' ' + d;
}

function jpeg(src, max, what) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(src || ''));
  const buf = m ? Buffer.from(m[1], 'base64') : null;
  if (!buf || buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Oops(what + '读不到，换一张试试', 400, { field: 'av' });
  if (buf.length > max) throw new Oops(what + '太大，换一张小一点的试试', 413, { field: 'av' });
  return buf;
}

module.exports = { jpeg, CLUBS, PRESETS, Oops, sha, token, cookies, setCookie, ip, body, json, clean, line, httpUrl, my, dayText, deadlineText, isoMY, phoneText };
