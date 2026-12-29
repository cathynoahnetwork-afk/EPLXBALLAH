'use strict';
// 短信验证码。用哪一家，看 Vercel 里填了哪些环境变量：
//   Message Central：MC_CUSTOMER_ID + MC_KEY（或 MC_PASSWORD = 登录密码）
//   MoceanAPI：MOCEAN_TOKEN（可加 MOCEAN_BRAND）
//   Twilio Verify：TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_VERIFY_SID
//   都没填 = 测试模式：不发短信，验证码只显示在后台
const crypto = require('crypto');
const { Oops } = require('./util');
const env = (k) => String(process.env[k] || '').trim();

function which() {
  const force = env('OTP_PROVIDER').toLowerCase();
  if (['test', 'messagecentral', 'mocean', 'twilio'].includes(force)) return force;
  if (env('MC_CUSTOMER_ID') && (env('MC_KEY') || env('MC_PASSWORD'))) return 'messagecentral';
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
let mcTok = null;
async function mcToken(fresh) {
  if (!fresh && mcTok && mcTok.until > Date.now()) return mcTok.v;
  const u = MC + '/auth/v1/authentication/token?' + form({ customerId: env('MC_CUSTOMER_ID'), key: env('MC_KEY') || Buffer.from(env('MC_PASSWORD')).toString('base64'), scope: 'NEW', country: '60' });
  const r = await call(u, { headers: { accept: '*/*' } });
  if (!r.data.token) throw new SendFail('Message Central 登录失败（' + (r.data.message || r.data.status || r.status) + '），请检查 MC_CUSTOMER_ID 和 MC_KEY');
  mcTok = { v: r.data.token, until: Date.now() + 6 * 3600e3 };
  return mcTok.v;
}
async function mc(path, method) {
  let r = await call(MC + path, { method, headers: { authToken: await mcToken(false) } });
  if (r.status === 401) r = await call(MC + path, { method, headers: { authToken: await mcToken(true) } });
  return r;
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

module.exports = { which, label: () => LABEL[which()], send: (cc, num) => P[which()].send(cc, num), check: (o, code) => P[o.provider].check(o, code) };
