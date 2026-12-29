'use strict';
// 短信验证码。用哪一家，看 Vercel 里填了哪些环境变量：
//   Message Central：MC_CUSTOMER_ID + MC_KEY（填后台 API Credentials 的 key；旧式新式、有没有转过 Base64 都可以）
//                    或 MC_TOKEN（填后台那串 eyJ 开头的 authToken）
//   MoceanAPI：MOCEAN_TOKEN（可加 MOCEAN_BRAND）
//   Twilio Verify：TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_VERIFY_SID
//   都没填 = 测试模式：不发短信，验证码只显示在后台
const crypto = require('crypto');
const { Oops } = require('./util');
const env = (k) => String(process.env[k] || '').trim();

function which() {
  const force = env('OTP_PROVIDER').toLowerCase();
  if (['test', 'messagecentral', 'mocean', 'twilio'].includes(force)) return force;
  if (mcJwt() || (mcId() && mcKeys().length)) return 'messagecentral';
  if (env('MOCEAN_TOKEN')) return 'mocean';
  if (env('TWILIO_ACCOUNT_SID') && env('TWILIO_AUTH_TOKEN') && env('TWILIO_VERIFY_SID')) return 'twilio';
  return 'test';
}
const LABEL = { test: '测试模式（不发短信）', messagecentral: 'Message Central', mocean: 'MoceanAPI', twilio: 'Twilio Verify' };

async function call(url, opt) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { ...opt, signal: ctl.signal });
    const text = await r.text(); let data = {};
    try { data = JSON.parse(text); } catch (e) { data = {}; }
    return { status: r.status, data };
  } finally { clearTimeout(t); }
}
const form = (o) => new URLSearchParams(o).toString();
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
class SendFail extends Error { constructor(m) { super(m); this.sendFail = true; } }

/* ---------- Message Central ---------- */
const MC = 'https://cpaas.messagecentral.com';
const clean = (v) => v.replace(/^(bearer|key=|authToken:?)\s*/i, '').replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '').replace(/\s+/g, '');
const isJwt = (v) => /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(v);
const mcId = () => clean(env('MC_CUSTOMER_ID'));
const mcAll = () => ['MC_TOKEN', 'MC_KEY', 'MC_PASSWORD'].map((k) => [k, clean(env(k))]).filter((x) => x[1]);
const mcKeys = () => mcAll().filter((x) => !isJwt(x[1]));
const mcJwt = () => (mcAll().find((x) => isJwt(x[1])) || [])[1] || '';
const b64 = (v) => Buffer.from(v).toString('base64');
const day = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
function claims(t) { try { const c = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()); return { sub: String(c.sub || ''), exp: Number(c.exp || 0) * 1000 }; } catch (e) { return { sub: '', exp: 0 }; } }

// 出错时说明填了什么样的东西，只讲外形，不写出内容
function mcLook() {
  const id = mcId(), out = [];
  if (!id) out.push('没有填 MC_CUSTOMER_ID'); else if (!/^C-/i.test(id)) out.push('MC_CUSTOMER_ID 不是 C- 开头，可能填错栏');
  for (const [k, v] of mcAll()) {
    if (isJwt(v)) { const c = claims(v); out.push(k + ' 是 authToken' + (c.exp && c.exp < Date.now() ? '，已在 ' + day(c.exp) + ' 过期' : '') + (id && /^C-/i.test(c.sub) && c.sub !== id ? '，而且跟 MC_CUSTOMER_ID 不是同一个账号' : '')); }
    else if (/[•●*]{3,}/.test(v)) out.push(k + ' 贴到的是遮住的圆点，不是真正的内容');
    else if (v === id) out.push(k + ' 跟 MC_CUSTOMER_ID 填了一样的东西');
    else if (v.startsWith('eyJ')) out.push(k + ' 像是没复制完整的 authToken');
    else if (v.includes('@')) out.push(k + ' 里有 @，可能是电邮或密码');
    else out.push(k + ' 是 ' + v.length + ' 个字的 key' + ((v.match(/^[A-Za-z]{2,8}[_-]/) || [''])[0] ? '，' + v.match(/^[A-Za-z]{2,8}[_-]/)[0] + ' 开头' : ''));
  }
  return out.join('；');
}

let mcTok = null, mcGood = '';
const mcSay = (r) => { let t = String(r.data.message || r.data.error || (r.data.data || {}).errorMessage || ''); mcAll().forEach((x) => { t = t.split(x[1]).join('***').split(b64(x[1])).join('***'); }); t = t.slice(0, 50); return r.status + (t ? ' ' + t : ''); };
// 旧式：用 Customer ID + key 换一个 token。后台给的 key 有时已经是 Base64，有时不是，两种都试，成功的会记住
async function mcLogin(log) {
  if (!mcId()) return '';
  const tries = [...new Set([mcGood, ...mcKeys().flatMap((x) => [x[1], b64(x[1])])].filter(Boolean))];
  for (const key of tries) {
    const r = await call(MC + '/auth/v1/authentication/token?' + form({ customerId: mcId(), key, scope: 'NEW' }), { headers: { accept: '*/*' } });
    if (r.data.token) { mcGood = key; return r.data.token; }
    const m = mcSay(r); if (!log.includes(m)) log.push(m);
    if (r.status >= 500) break;
  }
  return '';
}
async function mc(path, method) {
  const go = (t) => call(MC + path, { method, headers: { authToken: t } });
  const keep = (v, direct) => { mcTok = { v, direct, until: Date.now() + 6 * 3600e3 }; };
  if (mcTok && mcTok.until > Date.now()) { const r = await go(mcTok.v); if (r.status !== 401) return r; }
  mcTok = null; const log = [];
  const t = await mcLogin(log);
  if (t) { const r = await go(t); if (r.status !== 401) keep(t, ''); return r; }
  // 新式：key 或 authToken 直接放进 authToken 这一栏
  const j = mcJwt(), dead = j && claims(j).exp && claims(j).exp < Date.now(), log2 = [];
  for (const v of [...new Set([...(j && !dead ? [j] : []), ...mcKeys().map((x) => x[1])])]) {
    if (/[^\x21-\x7e]/.test(v) || v === mcId()) continue;
    const r = await go(v), d = r.data.data || {}, c = Number(d.responseCode || r.data.responseCode || 0);
    if (c && c !== 401 && c !== 403 && r.status !== 401 && r.status !== 403) { keep(v, isJwt(v) ? 'jwt' : 'key'); return r; }
    const m = mcSay(r); if (!log2.includes(m)) log2.push(m);
  }
  throw new SendFail('Message Central 不接受这组资料。换 token：' + (log.join(' / ') || '没试') + '；直接用：' + (log2.join(' / ') || '没试') + '。你填的：' + mcLook());
}
function mcLabel() {
  if (mcTok && mcTok.direct === 'key') return 'Message Central（直接用 key）';
  if (mcKeys().length && mcId() && !(mcTok && mcTok.direct)) return 'Message Central';
  const x = claims(mcJwt()).exp; if (!x) return 'Message Central（用 authToken）';
  return 'Message Central（用 authToken，' + (x < Date.now() ? '已在 ' + day(x) + ' 过期，请换新的' : '有效到 ' + day(x) + '，到期前要换新的') + '）';
}

const P = {
  test: {
    async send() { return { ref: '', code: String(crypto.randomInt(0, 1e6)).padStart(6, '0') }; },
    async check(o, code) { return code.length === o.code.length && crypto.timingSafeEqual(Buffer.from(code), Buffer.from(o.code)) ? 'ok' : 'bad'; }
  },
  messagecentral: {
    async send(cc, num) {
      const r = await mc('/verification/v3/send?' + form({ countryCode: cc, flowType: 'SMS', mobileNumber: num, otpLength: 6 }), 'POST');
      const d = r.data.data || {}, code = Number(d.responseCode || r.data.responseCode || r.status);
      if (d.verificationId && code === 200) return { ref: String(d.verificationId) };
      if (code === 506) throw new Oops('验证码刚刚发过了，请等 1 分钟再试', 429);
      if (code === 800) throw new Oops('这个号码今天要求太多次了，请明天再试', 429);
      throw new SendFail('Message Central 发送失败：' + code + ' ' + (d.errorMessage || r.data.message || ''));
    },
    async check(o, code) {
      const r = await mc('/verification/v3/validateOtp?' + form({ verificationId: o.ref, code }), 'GET');
      const d = r.data.data || {}, c = Number(d.responseCode || r.data.responseCode || r.status);
      if (d.verificationStatus === 'VERIFICATION_COMPLETED' && c === 200) return 'ok';
      return c === 705 || c === 505 ? 'old' : 'bad';
    }
  },
  mocean: {
    async send(cc, num) {
      const r = await call('https://rest.moceanapi.com/rest/2/verify/req/sms', { method: 'POST', headers: { ...FORM, Authorization: 'Bearer ' + env('MOCEAN_TOKEN') }, body: form({ 'mocean-to': cc + num, 'mocean-brand': env('MOCEAN_BRAND') || 'EPLClassmate', 'mocean-code-length': 6, 'mocean-pin-validity': 300, 'mocean-resp-format': 'JSON' }) });
      if (String(r.data.status) === '0' && r.data.reqid) return { ref: String(r.data.reqid) };
      throw new SendFail('MoceanAPI 发送失败：' + r.data.status + ' ' + (r.data.err_msg || ''));
    },
    async check(o, code) {
      const r = await call('https://rest.moceanapi.com/rest/2/verify/check', { method: 'POST', headers: { ...FORM, Authorization: 'Bearer ' + env('MOCEAN_TOKEN') }, body: form({ 'mocean-reqid': o.ref, 'mocean-code': code, 'mocean-resp-format': 'JSON' }) });
      const s = String(r.data.status);
      return s === '0' ? 'ok' : (s === '15' || s === '17' ? 'old' : 'bad');
    }
  },
  twilio: {
    auth() { return 'Basic ' + Buffer.from(env('TWILIO_ACCOUNT_SID') + ':' + env('TWILIO_AUTH_TOKEN')).toString('base64'); },
    async send(cc, num) {
      const r = await call('https://verify.twilio.com/v2/Services/' + encodeURIComponent(env('TWILIO_VERIFY_SID')) + '/Verifications', { method: 'POST', headers: { ...FORM, Authorization: this.auth() }, body: form({ To: '+' + cc + num, Channel: 'sms' }) });
      if (r.status === 201 && r.data.sid) return { ref: r.data.sid };
      throw new SendFail('Twilio 发送失败：' + (r.data.code || r.status) + ' ' + (r.data.message || ''));
    },
    async check(o, code) {
      const r = await call('https://verify.twilio.com/v2/Services/' + encodeURIComponent(env('TWILIO_VERIFY_SID')) + '/VerificationCheck', { method: 'POST', headers: { ...FORM, Authorization: this.auth() }, body: form({ VerificationSid: o.ref, Code: code }) });
      if (r.status === 404) return 'old';
      return r.data.status === 'approved' ? 'ok' : 'bad';
    }
  }
};

module.exports = { which, label: () => (which() === 'messagecentral' ? mcLabel() : LABEL[which()]), send: (cc, num) => P[which()].send(cc, num), check: (o, code) => P[o.provider].check(o, code) };
