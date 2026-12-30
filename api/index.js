'use strict';
const crypto = require('crypto');
const db = require('../lib/db');
const otp = require('../lib/otp');
const game = require('../lib/game');
const admin = require('../lib/admin');
const { CLUBS, PRESETS, Oops, sha, token, cookies, setCookie, ip, body, json, clean, line, deadlineText, isoMY, phoneText, jpeg } = require('../lib/util');

const DAY = 86400;
const LOGIN_DAYS = 180;

/* ---------- 登录状态 ---------- */
async function auth(req) {
  const t = cookies(req).bl_s;
  if (!t) return null;
  const u = await db.one('select u.*, s.h from sessions s join users u on u.id=s.user_id where s.h=$1 and s.expires>now()', [sha(t)]);
  if (!u || u.banned) return null;
  if (Date.now() - new Date(u.seen) > 3600e3) db.q('update users set seen=now() where id=$1', [u.id]).catch(() => {});
  return u;
}
async function need(req) { const u = await auth(req); if (!u) throw new Oops('请先登录', 401); return u; }
async function signIn(req, res, uid) {
  const t = token();
  await db.q('insert into sessions(h,user_id,expires) values($1,$2,now()+make_interval(days=>$3))', [sha(t), uid, LOGIN_DAYS]);
  setCookie(req, res, 'bl_s', t, LOGIN_DAYS * DAY);
}

/* ---------- 手机号码 ---------- */
function phone(b) {
  const cc = String(b.cc || '').replace(/\D/g, '').slice(0, 4);
  let d = String(b.phone || '').replace(/\D/g, '').slice(0, 15);
  if (cc === '60' && d.startsWith('60') && d.length > 10) d = d.slice(2);
  if (['60', '44', '66', '62'].includes(cc) && d.startsWith('0')) d = d.slice(1);
  const ok = cc === '60' ? /^1\d{8,9}$/.test(d) : (cc === '65' ? /^[89]\d{7}$/.test(d) : (cc === '852' ? /^[4-9]\d{7}$/.test(d) : (cc === '86' ? /^1\d{10}$/.test(d) : /^\d{7,12}$/.test(d))));
  if (!ok) throw new Oops('请输入正确的手机号码');
  return { cc, d, full: cc + d };
}

/* ---------- 昵称、头像 ---------- */
const RESERVED = /英超同学会|开波啦|開波啦|管理员|客服|官方|主办方|阿碌学长|阿柒学长|ball-?lah|admin/i;
function nickname(v) {
  const n = line(v, 16);
  if ([...n].length < 2) throw new Oops('昵称需要 2 个字以上', 400, { field: 'name' });
  if (/[<>"'`\\{}]/.test(n)) throw new Oops('昵称不能有特殊符号', 400, { field: 'name' });
  if (RESERVED.test(n)) throw new Oops('这个昵称不能用，换一个试试', 400, { field: 'name' });
  return n;
}
const nameKey = (n) => n.toLowerCase().replace(/\s+/g, '');
function sendJpeg(res, data, cache) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('Cache-Control', cache);
  res.end(data);
}
async function saveImg(h, uid, kind, buf) {
  const ver = Date.now();
  await h.q('insert into imgs(user_id,kind,data,ver) values($1,$2,$3,$4) on conflict (user_id,kind) do update set data=excluded.data, ver=excluded.ver', [uid, kind, buf, ver]);
  return ver;
}
const avOf = (u) => (/^u\d+$/.test(u.av) ? '/api/img?k=av&u=' + u.id + '&v=' + u.av.slice(1) : (PRESETS.includes(u.av) ? u.av : 'p1'));
const pub = (u) => ({ name: u.name, club: u.club, av: avOf(u) });
const dup = (e) => { if (e && e.code === '23505' && /name_key/.test(e.constraint || '')) throw new Oops('这个昵称有人用了，换一个试试', 409, { field: 'name' }); if (e && e.code === '23505' && /phone/.test(e.constraint || '')) throw new Oops('这个号码已经注册过了，请重新登录', 409, { restart: true }); throw e; };

/* ---------- 每一页开头要的资料 ---------- */
async function rankOf(u) { return u.streak > 0 ? (await db.one('select count(*)::int n from users where streak>$1 and not banned', [u.streak])).n + 1 : 0; }
async function meData(u) {
  const [rounds, picks, wins, likes, rank, liked] = await Promise.all([
    game.closedRounds(),
    db.q('select round,q,v from picks where user_id=$1', [u.id]),
    db.q("select w.kind,w.round,w.st,r.prize,r.notified_at at, w.at made from winners w left join rounds r on r.no=w.round and w.kind='week' where w.user_id=$1 and w.st in ('pending','ok','paid') and (w.kind='phone' or r.notified_at is not null) order by w.id desc", [u.id]),
    db.one('select count(*)::int n from user_likes where target=$1', [u.id]), rankOf(u),
    db.q('select x.name from user_likes l join users x on x.id=l.target where l.user_id=$1', [u.id])
  ]);
  const w = game.walk(rounds, picks);
  const full = {}; picks.forEach((p) => { full[p.round] = (full[p.round] || 0) + 1; });
  const won = {}; wins.forEach((x) => { if (x.kind === 'week') won[x.round] = x.st; });
  return {
    id: u.id, name: u.name, club: u.club, cc: '', phone: phoneText(u.phone), bio: u.bio, av: avOf(u), bn: u.bn ? '/api/img?k=bn&u=' + u.id + '&v=' + u.bn : '', st: u.st,
    joined: u.created, streak: w.streak, best: w.best, ok: w.ok, tot: w.tot, rank, likes: likes.n, liked: liked.map((x) => x.name),
    draws: Object.keys(full).filter((n) => full[n] === 2 && rounds.some((r) => r.no === +n)).length,
    hits: w.hits.length,
    wins: wins.map((x) => ({ kind: x.kind, round: x.round, st: x.st, prize: x.prize || 'iPhone 18 Pro Max', at: x.at || x.made })),
    hist: w.hist.map((x) => ({ no: x.r.no, dates: x.r.dates, end: x.r.deadline, set: x.r.settled_at, k: x.k, full: x.full, draw: !x.full ? 'none' : (won[x.r.no] ? (won[x.r.no] === 'paid' ? 'win' : 'claim') : (x.r.announced_at ? 'no' : 'wait')), ann: x.r.announced_at,
      qs: x.qs.map((s, i) => ({ type: game.TYPES[x.r.qs[i].type], h: x.r.qs[i].h, a: x.r.qs[i].a, ask: x.r.qs[i].type === 'wdl' ? '谁会赢？' : (x.r.qs[i].type === 'score' ? '全场比分是？' : x.r.qs[i].ask), ...s })) }))
  };
}
async function comments(ids, uid, lim) {
  if (!ids.length) return {};
  const rows = await db.q(`select * from (
      select c.id, c.topic, c.body, c.at, c.user_id, u.name, u.club, u.av, u.id uid, (select count(*)::int from comment_likes l where l.cid=c.id) n,
        exists(select 1 from comment_likes l where l.cid=c.id and l.user_id=$2) liked, row_number() over (partition by c.topic order by c.id desc) rn, count(*) over (partition by c.topic)::int tot
      from comments c join users u on u.id=c.user_id where c.topic = any($1) and not c.hidden and not u.banned) x where rn <= $3 order by id desc`, [ids, uid || 0, lim]);
  const out = {}; ids.forEach((i) => { out[i] = { n: 0, list: [] }; });
  rows.forEach((r) => { out[r.topic].n = r.tot; out[r.topic].list.push({ id: r.id, ...pub({ ...r, id: r.uid }), text: r.body, at: r.at, likes: r.n, liked: r.liked, mine: r.user_id === uid }); });
  return out;
}
async function boot(req, page) {
  const u = await auth(req);
  const [site, talk, events, cur, board, topics, last, hits, notices] = await Promise.all([
    db.setting('site', {}), db.setting('talk', []), db.setting('events', []),
    db.one('select * from rounds where published order by deadline desc, no desc limit 1'),
    db.q('select id,name,club,av,streak,ok from users where streak>0 and not banned order by streak desc, ok desc, best desc, id limit 20'),
    db.q('select id,logos,date,title,descr,pin_by,pin,img from topics where live order by ord, created desc limit 6'),
    db.one('select no,announced_at,prize from rounds where announced_at is not null order by announced_at desc limit 1'),
    db.q("select distinct on (h.user_id) h.user_id, h.round, h.at, u.id, u.name, u.club, u.av, u.streak, u.ok from hits h join users u on u.id=h.user_id where h.st='ok' and not u.banned order by h.user_id, h.id desc limit 60"),
    db.q('select id,title,body,link,at from notices order by id desc limit 10')
  ]);
  const [me, wn, cm, mine, count, tie] = await Promise.all([
    u ? meData(u) : null,
    last ? db.q("select w.st,u.id,u.name,u.club,u.av from winners w join users u on u.id=w.user_id where w.kind='week' and w.round=$1 and w.st in ('pending','ok','paid') order by w.pos", [last.no]) : [],
    comments(topics.map((t) => t.id), u && u.id, page === 'topic' ? 200 : 12),
    u && cur ? db.q('select q,v from picks where user_id=$1 and round=$2', [u.id, cur.no]) : [],
    cur ? db.one('select count(*)::int n from (select user_id from picks where round=$1 group by user_id having count(*)=2) x', [cur.no]) : { n: 0 },
    db.q('select streak, count(*)::int n from users where streak>0 and not banned group by streak')
  ]);
  const picks = {}; mine.forEach((p) => { picks['q' + p.q] = p.v; });
  const ties = {}; tie.forEach((t) => { ties[t.streak] = t.n; });
  let prev = null, rank = 0;
  return {
    now: new Date().toISOString(),
    site: { org: site.org || '', email: site.email || '', telegram: site.telegram || '', prize: site.prize || '', signup: site.signup !== false, comments: site.comments !== false, cc: site.sms_cc || ['60'] },
    week: {
      round: cur ? '第 ' + cur.no + ' 轮' : '', talk,
      events, homework: cur ? game.forSite(cur, deadlineText, isoMY) : null,
      topics: topics.map((t) => ({ id: t.id, logos: t.logos, date: t.date, title: t.title, desc: t.descr, img: t.img, pin: [t.pin_by, t.pin], n: cm[t.id].n, list: cm[t.id].list }))
    },
    cur: cur ? { no: cur.no, at: cur.published_at, res: cur.res.map((r, i) => (r ? { t: r.x ? '作废' : game.text(cur.qs[i], r.v), x: r.x ? 1 : 0, v: r.v } : null)), people: count.n } : null,
    picks, me,
    board: board.map((x, i) => { if (x.streak !== prev) { rank = i + 1; prev = x.streak; } return { ...pub(x), n: x.streak, ok: x.ok, rank, tie: ties[x.streak] > 1 }; }),
    winners: last ? { no: last.no, at: last.announced_at, prize: last.prize, list: wn.map((x) => ({ ...pub(x), wait: x.st === 'pending' })) } : null,
    hits: hits.map((x) => ({ ...pub(x), n: x.streak, ok: x.ok, when: '第 ' + x.round + ' 轮达成' })),
    notices
  };
}

/* ---------- 路线 ---------- */
const R = {
  'GET health': async () => { await db.q('select 1'); return { ok: true }; },
  'GET boot': async (req, res, b, url) => boot(req, url.searchParams.get('p') || ''),

  'POST otp/send': async (req, res, b) => {
    const p = phone(b), site = await db.setting('site', {});
    if (!(site.sms_cc || ['60']).includes(p.cc)) throw new Oops('目前还没开放这个国家的手机号码');
    const last = await db.one('select extract(epoch from now()-created)::int s from otps where phone=$1 order by id desc limit 1', [p.full]);
    if (last && last.s < 60) throw new Oops('验证码刚刚发过了，' + (60 - last.s) + ' 秒后可以重发', 429, { wait: 60 - last.s });
    const user = await db.one('select id,banned from users where phone=$1', [p.full]);
    if (user && user.banned) throw new Oops('这个账号已停用，请联系主办方', 403);
    if (!user && site.signup === false) throw new Oops('目前暂停新用户注册', 403);
    if (!(await db.allow('otp:p:' + p.full, 5, 3600)) || !(await db.allow('otp:d:' + p.full, 8, DAY))) throw new Oops('要求太多次了，请晚一点再试', 429);
    if (!(await db.allow('otp:ip:' + ip(req), 30, 3600))) throw new Oops('要求太多次了，请晚一点再试', 429);
    if (!(await db.allow('otp:all:' + new Date().toISOString().slice(0, 10), Math.max(1, site.sms_day || 500), DAY))) throw new Oops('今天的验证码已发完，请明天再试', 429);
    let r;
    try { r = await otp.send(p.cc, p.d); } catch (e) {
      if (e instanceof Oops) throw e;
      console.error('[otp]', e.message);
      await db.saveSetting('sms_error', { at: new Date().toISOString(), msg: String(e.message).slice(0, 300) }).catch(() => {});
      throw new Oops('验证码发送失败，请稍后再试', 502);
    }
    await db.q('insert into otps(phone,provider,ref,code,expires) values($1,$2,$3,$4,now()+interval \'10 minutes\')', [p.full, otp.which(), r.ref, r.code || '']);
    if (Math.random() < 0.05) db.q("delete from otps where created < now() - interval '30 days'").catch(() => {});
    return { ok: true, wait: 60 };
  },
  'POST otp/verify': async (req, res, b) => {
    const p = phone(b), code = String(b.code || '').replace(/\D/g, '');
    if (!/^\d{4,8}$/.test(code)) throw new Oops('请输入 6 位数验证码');
    if (!(await db.allow('otpv:ip:' + ip(req), 60, 3600))) throw new Oops('试太多次了，请晚一点再试', 429);
    // 同一个验证码最多试 5 次；先加次数再检查，避免同时乱猜
    const o = await db.one(`update otps set tries=tries+1 where id=(select id from otps where phone=$1 order by id desc limit 1) and not used and expires>now() and tries<5 returning *`, [p.full]);
    if (!o) throw new Oops('验证码已失效，请重新发送', 400, { old: true });
    let r;
    try { r = await otp.check(o, code); } catch (e) { console.error('[otp]', e.message); throw new Oops('验证失败，请稍后再试', 502); }
    if (r === 'old') throw new Oops('验证码已失效，请重新发送', 400, { old: true });
    if (r !== 'ok') throw new Oops('验证码不正确，请重新输入');
    const won = await db.one('update otps set used=true where id=$1 and not used returning id', [o.id]);
    if (!won) throw new Oops('验证码已失效，请重新发送', 400, { old: true });
    const u = await db.one('select * from users where phone=$1', [p.full]);
    if (u) {
      if (u.banned) throw new Oops('这个账号已停用，请联系主办方', 403);
      await signIn(req, res, u.id);
      return { ok: true, user: { phone: phoneText(u.phone), cc: p.cc, name: u.name, club: u.club, av: avOf(u) } };
    }
    const t = token();
    await db.q('update otps set ticket=$2, expires=now()+interval \'30 minutes\' where id=$1', [o.id, sha(t)]);
    return { ok: true, isNew: true, ticket: t };
  },
  'POST register': async (req, res, b) => {
    if (b.agree !== true) throw new Oops('请先勾选同意《用户协议》和《隐私政策》');
    const name = nickname(b.name);
    if (!CLUBS[b.club]) throw new Oops('请选择你的主队', 400, { field: 'club' });
    const av = b.av || {};
    const buf = av.t === 'u' ? jpeg(av.src, 200e3, '头像') : null;
    if (!buf && !PRESETS.includes(av.id)) throw new Oops('请选择一个头像', 400, { field: 'av' });
    const u = await db.tx(async (t) => {
      const o = await t.one('select * from otps where ticket=$1 and expires>now() for update', [sha(String(b.ticket || ''))]);
      if (!o) throw new Oops('注册时间过了，请重新验证手机号码', 400, { restart: true });
      const site = await db.setting('site', {});
      if (site.signup === false) throw new Oops('目前暂停新用户注册', 403);
      const x = await t.one('insert into users(phone,name,name_key,club,av) values($1,$2,$3,$4,$5) returning *', [o.phone, name, nameKey(name), b.club, buf ? 'p1' : av.id]);
      if (buf) { const v = await saveImg(t, x.id, 'av', buf); x.av = 'u' + v; await t.q('update users set av=$2 where id=$1', [x.id, x.av]); }
      await t.q('update otps set ticket=null where id=$1', [o.id]);
      return x;
    }).catch(dup);
    await signIn(req, res, u.id);
    return { ok: true, user: { phone: phoneText(u.phone), cc: '', name: u.name, club: u.club, av: avOf(u) } };
  },
  'POST logout': async (req, res) => {
    const t = cookies(req).bl_s;
    if (t) await db.q('delete from sessions where h=$1', [sha(t)]);
    setCookie(req, res, 'bl_s', '', 0);
    return { ok: true };
  },

  'POST me': async (req, res, b) => {
    const u = await need(req);
    if (!(await db.allow('me:' + u.id, 40, 3600))) throw new Oops('改太多次了，请晚一点再试', 429);
    const set = {};
    if (b.name !== undefined) { set.name = nickname(b.name); set.name_key = nameKey(set.name); }
    if (b.club !== undefined) { if (!CLUBS[b.club]) throw new Oops('请选择你的主队'); set.club = b.club; }
    if (b.bio !== undefined) set.bio = line(b.bio, 80);
    if (b.st !== undefined) set.st = CLUBS[b.st] ? b.st : '';
    await db.tx(async (t) => {
      if (b.av) {
        if (b.av.t === 'u') set.av = 'u' + (await saveImg(t, u.id, 'av', jpeg(b.av.src, 200e3, '头像')));
        else if (PRESETS.includes(b.av.id)) set.av = b.av.id; else throw new Oops('请选择一个头像');
      }
      if (b.bn !== undefined) {
        if (b.bn) set.bn = String(await saveImg(t, u.id, 'bn', jpeg(b.bn, 900e3, '封面')));
        else { set.bn = ''; await t.q("delete from imgs where user_id=$1 and kind='bn'", [u.id]); }
      }
      const k = Object.keys(set);
      if (k.length) await t.q('update users set ' + k.map((x, i) => x + '=$' + (i + 2)).join(',') + ' where id=$1', [u.id, ...k.map((x) => set[x])]);
    }).catch(dup);
    return { ok: true, me: await meData(await db.one('select * from users where id=$1', [u.id])) };
  },
  'GET img': async (req, res, b, url) => {
    // 话题和活动的配图：编号换了就是新图，所以可以一直存在浏览器和主机的快取
    if (url.searchParams.get('k') === 'pic') {
      const p = await db.one('select ' + (url.searchParams.get('s') ? 'small' : 'data') + ' data from pics where id=$1', [String(url.searchParams.get('id') || '').slice(0, 40)]);
      if (!p) throw new Oops('找不到图片', 404);
      return sendJpeg(res, p.data, 'public, max-age=31536000, s-maxage=31536000, immutable');
    }
    const k = url.searchParams.get('k') === 'bn' ? 'bn' : 'av', id = parseInt(url.searchParams.get('u'), 10) || 0;
    if (k === 'bn') { const u = await need(req); if (u.id !== id) throw new Oops('没有权限', 403); }
    const r = await db.one('select data from imgs where user_id=$1 and kind=$2', [id, k]);
    if (!r) throw new Oops('找不到图片', 404);
    sendJpeg(res, r.data, k === 'bn' ? 'private, max-age=86400' : 'public, max-age=604800, immutable');
  },

  'POST picks': async (req, res, b) => {
    const u = await need(req);
    if (!(await db.allow('picks:' + u.id, 60, 3600))) throw new Oops('改太多次了，请晚一点再试', 429);
    await db.tx(async (t) => {
      const r = await t.one('select no,qs,published,deadline>now() open from rounds where no=$1 for share', [parseInt(b.round, 10) || 0]);
      if (!r || !r.published) throw new Oops('这一轮的题目已更新，请刷新页面', 409);
      if (!r.open) throw new Oops('已经截止，不能再提交或修改', 409, { locked: true });
      const v = [b.q1, b.q2].map((x, i) => game.val(r.qs[i], x));
      if (v[0] === null || v[1] === null) throw new Oops('第 ' + (v[0] === null ? 1 : 2) + ' 题的答案不对，请刷新页面再答一次');
      for (let i = 0; i < 2; i++) await t.q('insert into picks(user_id,round,q,v) values($1,$2,$3,$4) on conflict (user_id,round,q) do update set v=excluded.v, at=now()', [u.id, r.no, i + 1, JSON.stringify(v[i])]);
    });
    return { ok: true };
  },

  'GET u': async (req, res, b, url) => {
    const me = await need(req);
    const x = await db.one('select * from users where name_key=$1 and not banned', [nameKey(line(url.searchParams.get('n'), 16))]);
    if (!x) throw new Oops('找不到这位球迷', 404);
    const [rank, likes, liked, week] = await Promise.all([rankOf(x), db.one('select count(*)::int n from user_likes where target=$1', [x.id]), db.one('select 1 y from user_likes where target=$1 and user_id=$2', [x.id, me.id]),
      db.q('select q,v from picks where user_id=$1 and round=(select no from rounds where published order by deadline desc, no desc limit 1)', [x.id])]);
    const picks = {}; week.forEach((p) => { picks['q' + p.q] = p.v; });
    return { ...pub(x), joined: x.created, streak: x.streak, best: x.best, ok: x.ok, tot: x.tot, rank, likes: likes.n, liked: !!liked, picks, self: x.id === me.id };
  },
  'POST u/like': async (req, res, b) => {
    const me = await need(req);
    if (!(await db.allow('like:' + me.id, 200, 3600))) throw new Oops('太快了，休息一下再点', 429);
    const x = await db.one('select id from users where name_key=$1 and not banned', [nameKey(line(b.name, 16))]);
    if (!x) throw new Oops('找不到这位球迷', 404);
    if (x.id === me.id) throw new Oops('不能给自己点赞');
    if (b.on) await db.q('insert into user_likes(target,user_id) values($1,$2) on conflict do nothing', [x.id, me.id]);
    else await db.q('delete from user_likes where target=$1 and user_id=$2', [x.id, me.id]);
    return { ok: true, likes: (await db.one('select count(*)::int n from user_likes where target=$1', [x.id])).n };
  },

  'POST comment': async (req, res, b) => {
    const u = await need(req), site = await db.setting('site', {});
    if (site.comments === false) throw new Oops('留言功能暂停中', 403);
    const text = clean(b.text, 200).replace(/\n{3,}/g, '\n\n');
    if ([...text].length < 2) throw new Oops('多写几个字吧');
    if (/https?:\/\/|www\.|wa\.me|t\.me\//i.test(text)) throw new Oops('留言不能放网址');
    const bad = await db.setting('badwords', []);
    if (bad.some((w) => w && text.toLowerCase().includes(String(w).toLowerCase()))) throw new Oops('留言有不能用的字眼，改一下再发');
    if (!(await db.one('select 1 from topics where id=$1 and live', [String(b.topic || '')]))) throw new Oops('这个话题已经结束了', 404);
    if (!(await db.allow('cm:' + u.id, 6, 60)) || !(await db.allow('cmh:' + u.id, 40, 3600))) throw new Oops('留言太快了，休息一下再发', 429);
    const r = await db.one('insert into comments(topic,user_id,body) values($1,$2,$3) returning id, at', [b.topic, u.id, text]);
    return { ok: true, c: { id: r.id, ...pub(u), text, at: r.at, likes: 0, liked: false, mine: true } };
  },
  'POST comment/delete': async (req, res, b) => {
    const u = await need(req);
    const r = await db.one('delete from comments where id=$1 and user_id=$2 returning id', [parseInt(b.id, 10) || 0, u.id]);
    if (!r) throw new Oops('找不到这条留言', 404);
    return { ok: true };
  },
  'POST comment/like': async (req, res, b) => {
    const u = await need(req), id = parseInt(b.id, 10) || 0;
    if (!(await db.allow('like:' + u.id, 200, 3600))) throw new Oops('太快了，休息一下再点', 429);
    if (!(await db.one('select 1 from comments where id=$1 and not hidden', [id]))) throw new Oops('找不到这条留言', 404);
    if (b.on) await db.q('insert into comment_likes(cid,user_id) values($1,$2) on conflict do nothing', [id, u.id]);
    else await db.q('delete from comment_likes where cid=$1 and user_id=$2', [id, u.id]);
    return { ok: true, likes: (await db.one('select count(*)::int n from comment_likes where cid=$1', [id])).n };
  }
};

module.exports = async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    let path = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
    if ((!path || path === 'index') && url.searchParams.get('__p')) path = url.searchParams.get('__p').replace(/^\/+|\/+$/g, '');
    if (req.method === 'POST') {
      // 只收自己网站发来的请求
      if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new Oops('资料格式不对', 415);
      // 主机的代理有时会改写 Host，所以浏览器自己标明的 Sec-Fetch-Site 也算数（网页没办法伪造它）
      const o = req.headers.origin, site = req.headers['sec-fetch-site'];
      if (site ? site !== 'same-origin' : o) { let h = ''; try { h = new URL(o).host; } catch (e) { h = ''; } if (!h || ![req.headers['x-forwarded-host'], req.headers.host].includes(h)) throw new Oops('来源不对', 403); }
    } else if (req.method !== 'GET') throw new Oops('不支持', 405);
    await db.ensure();
    const b = req.method === 'POST' ? await body(req) : {};
    const key = req.method + ' ' + path;
    const fn = path.startsWith('admin/') ? admin.route(key) : (Object.prototype.hasOwnProperty.call(R, key) ? R[key] : null);
    if (!fn) throw new Oops('没有这个功能', 404);
    const out = await fn(req, res, b, url);
    if (!res.writableEnded) json(res, 200, out);
  } catch (e) {
    if (res.writableEnded) return;
    if (e instanceof Oops) return json(res, e.status, { error: e.message, ...e.extra });
    if (e && e.code === 'NO_DB') return json(res, 503, { error: '资料库还没接上：请在主机的 Environment Variables 填好 DATABASE_URL，再重新部署一次', nodb: true });
    console.error(e);
    json(res, 500, { error: '服务器出错了，请稍后再试' });
  }
};
module.exports.boot = boot;
