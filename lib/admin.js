'use strict';
const crypto = require('crypto');
const db = require('./db');
const otp = require('./otp');
const game = require('./game');
const { CLUBS, Oops, sha, token, cookies, setCookie, ip, clean, line, httpUrl, my, dayText, deadlineText, isoMY, phoneText, jpeg } = require('./util');

const HOURS = 12;
const pw = () => String(process.env.ADMIN_PASSWORD || '');
const int = (v) => parseInt(v, 10) || 0;
const log = (req, act, detail) => db.q('insert into adminlog(act,detail,ip) values($1,$2,$3)', [act, String(detail || '').slice(0, 500), ip(req)]);

async function isAdmin(req) {
  const t = cookies(req).bl_admin;
  if (!t || pw().length < 10) return false;
  return !!(await db.one('select 1 from admins where h=$1 and pw=$2 and expires>now()', [sha(t), sha('pw:' + pw())]));
}

/* ---------- 功课 ---------- */
const roundRow = (r, extra) => ({ no: r.no, dates: r.dates, deadline: isoMY(r.deadline).slice(0, 16), deadlineText: deadlineText(r.deadline), qs: r.qs, res: r.res, published: r.published, closed: new Date(r.deadline) <= new Date(), done: r.res.every(Boolean),
  drawn: !!r.drawn_at, notified: !!r.notified_at, announced: !!r.announced_at, announcedText: r.announced_at ? dayText(r.announced_at) : '', pool: r.pool, prize: r.prize, ...extra });
async function rounds() {
  const rows = await db.q('select r.*, (select count(*)::int from (select user_id from picks p where p.round=r.no group by user_id having count(*)=2) x) people from rounds r order by deadline desc, no desc');
  return rows.map((r) => roundRow(r, { people: r.people }));
}
function when(v) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(String(v || ''));
  const d = m ? new Date(m[0] + ':00+08:00') : null;
  if (!d || isNaN(d)) throw new Oops('请选截止日期和时间');
  return d;
}

// 话题和活动的配图
const picId = (v) => (/^[a-f0-9]{24}$/.test(String(v || '')) ? String(v) : '');
async function picOk(ids) {
  const want = ids.filter(Boolean); if (!want.length) return;
  const have = await db.q('select id from pics where id=any($1::text[])', [want]);
  if (want.some((x) => !have.find((h) => h.id === x))) throw new Oops('有一张图片找不到了，请重新上传');
}
// 清掉超过一天没有用到的图
async function picSweep() {
  const used = (await db.setting('events', [])).map((x) => x.img).filter(Boolean);
  await db.q("delete from pics where created<now()-interval '1 day' and not id=any($1::text[]) and id not in (select img from topics)", [used]);
}

const T = {
  'GET state': async () => {
    const [site, talk, events, rs, c, topics, notices, smsErr, codes, hits, wins, bad, logs] = await Promise.all([
      db.setting('site', {}), db.setting('talk', []), db.setting('events', []), rounds(),
      db.one(`select (select count(*)::int from users) users, (select count(*)::int from users where created>now()-interval '7 days') new7, (select count(*)::int from users where banned) banned,
        (select count(*)::int from users where seen>now()-interval '7 days') active7, (select count(*)::int from comments where not hidden) comments, (select count(*)::int from comments where at>now()-interval '1 day') comments1,
        (select count(*)::int from otps where created>now()-interval '1 day') otp1, (select count(*)::int from otps where created>date_trunc('month',now())) otpm`),
      db.q('select t.id,t.live,t.logos,t.date,t.title,t.descr "desc",t.img,t.pin_by,t.pin,(select count(*)::int from comments c where c.topic=t.id and not c.hidden) n from topics t order by t.live desc, t.ord, t.created desc'),
      db.q('select * from notices order by id desc limit 30'), db.setting('sms_error', null),
      otp.which() === 'test' ? db.q('select phone,code,created,used,expires>now() ok from otps where provider=\'test\' and created>now()-interval \'1 hour\' order by id desc limit 12') : [],
      db.q("select h.id,h.round,h.q,h.st,h.at,u.id uid,u.name,u.phone,u.banned from hits h join users u on u.id=h.user_id order by (h.st='pending') desc, h.id desc limit 300"),
      db.q("select w.id,w.st,w.note,w.at,u.name,u.phone from winners w join users u on u.id=w.user_id where w.kind='phone' order by w.id desc"),
      db.setting('badwords', []), db.q('select act,detail,ip,at from adminlog order by id desc limit 100')
    ]);
    const ph = (x) => ({ ...x, phone: phoneText(x.phone) });
    return { now: new Date().toISOString(), clubs: CLUBS, site, talk, events, rounds: rs, count: c, topics, notices, badwords: bad, hits: hits.map(ph), phoneWins: wins.map(ph), codes: codes.map(ph), logs,
      sms: { which: otp.which(), label: otp.label(), error: smsErr } };
  },

  'POST round': async (req, res, b) => {
    const no = int(b.no), deadline = when(b.deadline);
    if (no < 1 || no > 999) throw new Oops('请填第几轮');
    const qs = [0, 1].map((i) => game.cleanQ((b.qs || [])[i], i));
    const dates = line(b.dates, 30), prize = line(b.prize, 40) || 'RM50 TNG Credit';
    const r = await db.tx(async (t) => {
      const cur = await t.one('select * from rounds where no=$1 for update', [no]);
      if (b.isNew && cur) throw new Oops('第 ' + no + ' 轮已经有了');
      if (!cur) return t.one('insert into rounds(no,dates,deadline,qs,prize) values($1,$2,$3,$4,$5) returning *', [no, dates, deadline, JSON.stringify(qs), prize]);
      if (cur.drawn_at) throw new Oops('这一轮已经抽奖，不能再改题目或时间');
      const core = (q) => JSON.stringify([q.type, q.h, q.a, q.opts || []]);
      const diff = [0, 1].filter((i) => core(cur.qs[i]) !== core(qs[i]));
      if (diff.length && (cur.published && new Date(cur.deadline) <= new Date())) throw new Oops('已经截止，不能再改题目。题目有问题的话，请用「作废」');
      if (cur.res.some(Boolean) && deadline > new Date()) throw new Oops('已经填了赛果，不能把截止时间改到以后');
      if (diff.length) {
        const n = (await t.one('select count(distinct user_id)::int n from picks where round=$1 and q=any($2)', [no, diff.map((i) => i + 1)])).n;
        if (n && !b.reset) throw new Oops('已经有 ' + n + ' 人答了这题。改题目会清掉他们这题的答案，要他们重新答。', 409, { need: 'reset' });
        if (n) await t.q('delete from picks where round=$1 and q=any($2)', [no, diff.map((i) => i + 1)]);
      }
      return t.one('update rounds set dates=$2, deadline=$3, qs=$4, prize=$5 where no=$1 returning *', [no, dates, deadline, JSON.stringify(qs), prize]);
    });
    await log(req, '保存功课', '第 ' + no + ' 轮');
    return { ok: true, no: r.no };
  },
  'POST round/publish': async (req, res, b) => {
    const r = await db.one('select * from rounds where no=$1', [int(b.no)]);
    if (!r) throw new Oops('没有这一轮');
    if (b.on) {
      if (new Date(r.deadline) <= new Date()) throw new Oops('截止时间已经过了，请先改截止时间再公布');
      await db.q('update rounds set published=true, published_at=now() where no=$1', [r.no]);
    } else {
      if ((await db.one('select count(*)::int n from picks where round=$1', [r.no])).n) throw new Oops('已经有人答题，不能收回');
      await db.q('update rounds set published=false where no=$1', [r.no]);
    }
    await log(req, b.on ? '公布功课' : '收回功课', '第 ' + r.no + ' 轮');
    return { ok: true };
  },
  'POST round/delete': async (req, res, b) => {
    const r = await db.one('delete from rounds where no=$1 and not published returning no', [int(b.no)]);
    if (!r) throw new Oops('已公布的功课不能删除');
    await log(req, '删除功课草稿', '第 ' + r.no + ' 轮');
    return { ok: true };
  },
  'POST round/result': async (req, res, b) => {
    const i = int(b.q) - 1;
    const r = await db.tx(async (t) => {
      const x = await t.one('select * from rounds where no=$1 for update', [int(b.no)]);
      if (!x || !x.published || !x.qs[i]) throw new Oops('没有这一题');
      if (new Date(x.deadline) > new Date()) throw new Oops('还没截止，不能填赛果');
      const v = x.res.slice();
      if (b.clear) v[i] = null; else if (b.cancel) v[i] = { x: 1 };
      else { const a = game.val(x.qs[i], b.v); if (a === null) throw new Oops('请选正确答案'); v[i] = { v: a }; }
      return t.one('update rounds set res=$2, settled_at=case when $3 then now() else null end where no=$1 returning *', [x.no, JSON.stringify(v), v.every(Boolean)]);
    });
    const n = await game.recompute();
    const s = r.res[i];
    await log(req, '填赛果', '第 ' + r.no + ' 轮第 ' + (i + 1) + ' 题：' + (s ? (s.x ? '作废' : game.text(r.qs[i], s.v)) : '清除'));
    return { ok: true, users: n };
  },
  'GET round/detail': async (req, res, b, url) => {
    const no = int(url.searchParams.get('no'));
    const r = await db.one('select * from rounds where no=$1', [no]);
    if (!r) throw new Oops('没有这一轮', 404);
    const [picks, people, wins] = await Promise.all([
      db.q('select q, v, count(*)::int n from picks where round=$1 group by q, v order by n desc', [no]),
      db.q('select u.id,u.name,u.phone,u.club,u.banned,u.streak,max(p.at) at,jsonb_object_agg(p.q,p.v) v from picks p join users u on u.id=p.user_id where p.round=$1 group by u.id order by max(p.at) desc limit 2000', [no]),
      db.q("select w.id,w.pos,w.st,w.note,u.id uid,u.name,u.phone,u.club,u.banned from winners w join users u on u.id=w.user_id where w.kind='week' and w.round=$1 order by w.pos", [no])
    ]);
    const right = (i, v) => (r.res[i] && !r.res[i].x ? game.same(r.qs[i], v, r.res[i].v) : null);
    return { ...roundRow(r), dist: [0, 1].map((i) => picks.filter((p) => p.q === i + 1).map((p) => ({ t: game.text(r.qs[i], p.v), n: p.n, ok: right(i, p.v) }))),
      people: people.map((p) => ({ id: p.id, name: p.name, phone: phoneText(p.phone), club: CLUBS[p.club], banned: p.banned, streak: p.streak, at: p.at, a: [1, 2].map((q) => (p.v[q] === undefined ? '' : game.text(r.qs[q - 1], p.v[q]))) })),
      winners: wins.map((w) => ({ ...w, phone: phoneText(w.phone), club: CLUBS[w.club] })) };
  },

  /* ---------- 抽奖 ---------- */
  'POST draw': async (req, res, b) => {
    const s = await db.setting('site', {});
    const r = await game.draw(int(b.no), Math.min(100, Math.max(1, s.winners || 10)), Math.min(100, Math.max(0, s.reserves === undefined ? 10 : s.reserves)));
    await log(req, '周抽奖', '第 ' + int(b.no) + ' 轮：' + r.pool + ' 人参加，抽出 ' + r.n + ' 位');
    return { ok: true, ...r };
  },
  'POST draw/redo': async (req, res, b) => {
    const no = int(b.no);
    if (String(b.confirm) !== '重抽') throw new Oops('请输入「重抽」两个字确认');
    await db.tx(async (t) => {
      const r = await t.one('select * from rounds where no=$1 for update', [no]);
      if (!r || !r.drawn_at) throw new Oops('这一轮还没抽过');
      if (r.notified_at || r.announced_at) throw new Oops('已经通知或公布得奖者，不能重抽');
      const old = await t.q("select u.name from winners w join users u on u.id=w.user_id where w.kind='week' and w.round=$1 and w.st<>'reserve' order by w.pos", [no]);
      await t.q("delete from winners where kind='week' and round=$1", [no]);
      await t.q('update rounds set drawn_at=null, pool=null where no=$1', [no]);
      await t.q('insert into adminlog(act,detail,ip) values($1,$2,$3)', ['取消抽奖结果', '第 ' + no + ' 轮，原本抽中：' + old.map((x) => x.name).join('、'), ip(req)]);
    });
    return { ok: true };
  },
  'POST round/notify': async (req, res, b) => {
    const r = await db.one('update rounds set notified_at=coalesce(notified_at,now()) where no=$1 and drawn_at is not null returning no', [int(b.no)]);
    if (!r) throw new Oops('请先抽奖');
    await log(req, '通知得奖者', '第 ' + r.no + ' 轮');
    return { ok: true };
  },
  'POST round/announce': async (req, res, b) => {
    const r = await db.one('update rounds set announced_at=case when $2 then now() else null end, notified_at=case when $2 then coalesce(notified_at,now()) else notified_at end where no=$1 and drawn_at is not null returning no', [int(b.no), !!b.on]);
    if (!r) throw new Oops('请先抽奖');
    await log(req, b.on ? '公布得奖名单' : '收起得奖名单', '第 ' + r.no + ' 轮');
    return { ok: true };
  },
  'POST winner': async (req, res, b) => {
    const st = String(b.st);
    if (!['pending', 'ok', 'paid', 'skip'].includes(st)) throw new Oops('状态不对');
    const out = await db.tx(async (t) => {
      const w = await t.one('select w.*, u.name from winners w join users u on u.id=w.user_id where w.id=$1 for update of w', [int(b.id)]);
      if (!w) throw new Oops('找不到这位得奖者');
      if (w.st === 'reserve') throw new Oops('候补要等有人放弃才会递补');
      let next = null;
      if (st !== 'skip' && w.st === 'skip') throw new Oops('已放弃的名额不能恢复，因为候补已经递补');
      if (st === 'skip' && w.st !== 'skip' && w.kind === 'week') {
        next = await t.one("update winners set st='pending' where id=(select x.id from winners x join users u on u.id=x.user_id where x.kind='week' and x.round=$1 and x.st='reserve' and not u.banned order by x.pos limit 1) returning user_id", [w.round]);
        if (next) next = (await t.one('select name from users where id=$1', [next.user_id])).name;
      }
      await t.q('update winners set st=$2, note=$3, at=now() where id=$1', [w.id, st, b.note === undefined ? w.note : line(b.note, 120)]);
      return { w, next };
    });
    const L = { pending: '待领奖', ok: '已核实', paid: '已发奖', skip: '放弃' };
    await log(req, '得奖者状态', (out.w.kind === 'week' ? '第 ' + out.w.round + ' 轮 ' : 'iPhone ') + out.w.name + ' → ' + L[st] + (out.next ? '，候补 ' + out.next + ' 递补' : ''));
    return { ok: true, next: out.next };
  },
  'POST hit': async (req, res, b) => {
    const st = ['pending', 'ok', 'no'].includes(b.st) ? b.st : null;
    const r = st && await db.one('update hits set st=$2 where id=$1 returning user_id', [int(b.id), st]);
    if (!r) throw new Oops('找不到这条记录');
    await log(req, '8 连胜审核', (await db.one('select name from users where id=$1', [r.user_id])).name + ' → ' + { pending: '待审核', ok: '通过', no: '不通过' }[st]);
    return { ok: true };
  },
  'POST draw/phone': async (req) => {
    const r = await game.drawPhone();
    await log(req, 'iPhone 抽奖', r.pool + ' 人合资格，抽中 ' + r.name);
    return { ok: true, ...r };
  },

  /* ---------- 用户 ---------- */
  'GET users': async (req, res, b, url) => {
    const s = line(url.searchParams.get('q'), 30), p = Math.max(0, int(url.searchParams.get('p'))), sort = { new: 'u.id desc', streak: 'u.streak desc, u.ok desc', seen: 'u.seen desc' }[url.searchParams.get('s')] || 'u.id desc';
    const digits = s.replace(/\D/g, '').replace(/^0/, '');
    const like = (x) => '%' + x.replace(/[\\%_]/g, '\\$&') + '%';
    const args = [s ? like(s.toLowerCase()) : '%', digits.length >= 3 ? like(digits) : null];
    const where = 'where (u.name_key like $1 or lower(u.name) like $1' + ' or ($2::text is not null and u.phone like $2))';
    const [rows, n] = await Promise.all([
      db.q(`select u.id,u.name,u.phone,u.club,u.bio,u.av,u.banned,u.streak,u.best,u.ok,u.tot,u.created,u.seen,(select count(*)::int from winners w where w.user_id=u.id and w.st in ('pending','ok','paid')) wins,(select count(*)::int from comments c where c.user_id=u.id) cm from users u ${where} order by ${sort} limit 50 offset $3`, [...args, p * 50]),
      db.one(`select count(*)::int n from users u ${where}`, args)]);
    return { n: n.n, rows: rows.map((u) => ({ ...u, phone: phoneText(u.phone), club: CLUBS[u.club], custom: /^u/.test(u.av) })) };
  },
  'POST user': async (req, res, b) => {
    const u = await db.one('select id,name from users where id=$1', [int(b.id)]);
    if (!u) throw new Oops('找不到这位用户');
    if (b.act === 'ban' || b.act === 'unban') {
      await db.q('update users set banned=$2 where id=$1', [u.id, b.act === 'ban']);
      if (b.act === 'ban') await db.q('delete from sessions where user_id=$1', [u.id]);
    } else if (b.act === 'rename') {
      const n = line(b.name, 16);
      if ([...n].length < 2) throw new Oops('昵称需要 2 个字以上');
      try { await db.q('update users set name=$2, name_key=$3 where id=$1', [u.id, n, n.toLowerCase().replace(/\s+/g, '')]); } catch (e) { if (e.code === '23505') throw new Oops('这个昵称有人用了'); throw e; }
    } else if (b.act === 'resetav') await db.tx(async (t) => { await t.q("update users set av='p1', bio='' where id=$1", [u.id]); await t.q("delete from imgs where user_id=$1 and kind='av'", [u.id]); });
    else if (b.act === 'delete') {
      if (String(b.confirm) !== u.name) throw new Oops('请输入这位用户的昵称来确认删除');
      await db.q('delete from users where id=$1', [u.id]);
    } else throw new Oops('没有这个操作');
    await log(req, { ban: '停用账号', unban: '恢复账号', rename: '改昵称', resetav: '重置头像和简介', delete: '删除账号' }[b.act], u.name + (b.act === 'rename' ? ' → ' + line(b.name, 16) : '') + '（编号 ' + u.id + '）');
    return { ok: true };
  },

  /* ---------- 话题和留言 ---------- */
  'POST pic': async (req, res, b) => {
    const big = jpeg(b.src, 900e3, '图片'), small = jpeg(b.small, 150e3, '图片'), id = crypto.randomBytes(12).toString('hex');
    await db.q('insert into pics(id,data,small) values($1,$2,$3)', [id, big, small]);
    return { ok: true, id };
  },
  'POST topic': async (req, res, b) => {
    const title = line(b.title, 60);
    if (!title) throw new Oops('请写话题标题');
    const v = [JSON.stringify((Array.isArray(b.logos) ? b.logos : []).filter((c) => CLUBS[c]).slice(0, 2)), line(b.date, 20) || dayText(new Date()), title, line(b.desc, 160), b.pin_by === 'r' ? 'r' : 'l', line(b.pin, 120), !!b.live, picId(b.img)];
    await picOk([picId(b.img)]);
    let id = String(b.id || '');
    if (id) {
      const r = await db.one('update topics set logos=$2,date=$3,title=$4,descr=$5,pin_by=$6,pin=$7,live=$8,img=$9 where id=$1 returning id', [id, ...v]);
      if (!r) throw new Oops('找不到这个话题');
    } else {
      id = 't' + Date.now().toString(36);
      await db.q('update topics set ord=ord+1');
      await db.q('insert into topics(id,logos,date,title,descr,pin_by,pin,live,img,ord) values($1,$2,$3,$4,$5,$6,$7,$8,$9,0)', [id, ...v]);
    }
    await picSweep(); await log(req, '保存话题', title);
    return { ok: true, id };
  },
  'POST topic/order': async (req, res, b) => {
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 100);
    await db.q('update topics t set ord=x.o from unnest($1::text[],$2::int[]) x(id,o) where t.id=x.id', [ids, ids.map((_, i) => i)]);
    return { ok: true };
  },
  'POST topic/delete': async (req, res, b) => {
    const r = await db.one('delete from topics where id=$1 returning title', [String(b.id || '')]);
    if (!r) throw new Oops('找不到这个话题');
    await picSweep(); await log(req, '删除话题（连同留言）', r.title);
    return { ok: true };
  },
  'GET comments': async (req, res, b, url) => {
    const t = url.searchParams.get('t') || '', p = Math.max(0, int(url.searchParams.get('p'))), s = line(url.searchParams.get('q'), 30);
    const like = '%' + s.replace(/[\\%_]/g, '\\$&') + '%';
    const rows = await db.q(`select c.id,c.body,c.hidden,c.at,c.topic,t.title,u.id uid,u.name,u.banned,(select count(*)::int from comment_likes l where l.cid=c.id) likes from comments c join users u on u.id=c.user_id join topics t on t.id=c.topic
      where ($1='' or c.topic=$1) and (c.body ilike $2 or u.name ilike $2) order by c.id desc limit 51 offset $3`, [t, like, p * 50]);
    return { rows: rows.slice(0, 50), more: rows.length > 50 };
  },
  'POST comment': async (req, res, b) => {
    const r = b.act === 'delete' ? await db.one('delete from comments where id=$1 returning body', [int(b.id)]) : await db.one('update comments set hidden=$2 where id=$1 returning body', [int(b.id), b.act === 'hide']);
    if (!r) throw new Oops('找不到这条留言');
    await log(req, { delete: '删除留言', hide: '隐藏留言' }[b.act] || '恢复留言', r.body.slice(0, 80));
    return { ok: true };
  },

  /* ---------- 首页、活动、公告、设置 ---------- */
  'POST talk': async (req, res, b) => {
    const t = (Array.isArray(b.talk) ? b.talk : []).slice(0, 30).map((x) => [x && x[0] === 'r' ? 'r' : 'l', clean(x && x[1], 60).replace(/\n{2,}/g, '\n')]).filter((x) => x[1]);
    if (!t.length) throw new Oops('至少要有一句对白');
    await db.saveSetting('talk', t); await log(req, '保存首页对白', t.length + ' 句');
    return { ok: true };
  },
  'POST events': async (req, res, b) => {
    const e = (Array.isArray(b.events) ? b.events : []).slice(0, 12).map((x) => ({ type: x.type === 'game' ? 'game' : 'ig', tag: line(x.tag, 12), title: line(x.title, 24), desc: line(x.desc, 60), btn: line(x.btn, 12) || '去看看', link: httpUrl(x.link), img: picId(x.img) })).filter((x) => x.title);
    await picOk(e.map((x) => x.img));
    await db.saveSetting('events', e); await picSweep(); await log(req, '保存活动', e.length + ' 个');
    return { ok: true };
  },
  'POST notice': async (req, res, b) => {
    const title = line(b.title, 40), text = line(b.body, 160);
    if (!title || !text) throw new Oops('请写标题和内容');
    await db.q('insert into notices(title,body,link) values($1,$2,$3)', [title, text, httpUrl(b.link)]);
    await log(req, '发公告', title);
    return { ok: true };
  },
  'POST notice/delete': async (req, res, b) => {
    const r = await db.one('delete from notices where id=$1 returning title', [int(b.id)]);
    if (!r) throw new Oops('找不到这条公告');
    await log(req, '删除公告', r.title);
    return { ok: true };
  },
  'POST site': async (req, res, b) => {
    const s = await db.setting('site', {});
    const n = (v, lo, hi, d) => { const x = Number(v); return Number.isInteger(x) && x >= lo && x <= hi ? x : d; };
    const cc = (Array.isArray(b.sms_cc) ? b.sms_cc : []).map(String).filter((x) => ['60', '65', '62', '66', '86', '852', '886', '44'].includes(x));
    const v = { ...s, org: line(b.org, 80), email: line(b.email, 80), telegram: httpUrl(b.telegram), winners: n(b.winners, 1, 100, 10), reserves: n(b.reserves, 0, 100, 10), signup: !!b.signup, comments: !!b.comments, sms_cc: cc.length ? cc : ['60'], sms_day: n(b.sms_day, 1, 100000, 500) };
    if (!v.telegram) throw new Oops('请填领奖的 Telegram 链接');
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) throw new Oops('邮箱格式不对');
    await db.saveSetting('site', v);
    await db.saveSetting('badwords', String(b.badwords || '').split(/[\n,，、]/).map((x) => line(x, 20)).filter(Boolean).slice(0, 300));
    await log(req, '保存设置', '');
    return { ok: true };
  },
  'POST sms/clear': async () => { await db.q("delete from settings where k='sms_error'"); return { ok: true }; },

  /* ---------- 导出 Excel 可以开的 CSV ---------- */
  'GET export': async (req, res, b, url) => {
    const t = url.searchParams.get('t'), no = int(url.searchParams.get('no'));
    let head, rows, name;
    const tm = (d) => { const x = my(d); return x.y + '-' + String(x.m).padStart(2, '0') + '-' + String(x.d).padStart(2, '0') + ' ' + x.hm; };
    if (t === 'users') {
      name = 'users'; head = ['编号', '昵称', '手机号', '主队', '当前连胜', '最长连胜', '答对', '已结算题数', '注册时间', '最近上线', '状态'];
      rows = (await db.q('select * from users order by id')).map((u) => [u.id, u.name, phoneText(u.phone), CLUBS[u.club], u.streak, u.best, u.ok, u.tot, tm(u.created), tm(u.seen), u.banned ? '已停用' : '正常']);
    } else if (t === 'round') {
      const d = await T['GET round/detail'](req, res, b, url);
      name = 'round-' + no; head = ['编号', '昵称', '手机号', '主队', '第 1 题', '第 2 题', '最后提交时间', '是否列入抽奖'];
      rows = d.people.map((p) => [p.id, p.name, p.phone, p.club, p.a[0], p.a[1], tm(p.at), p.a[0] && p.a[1] && !p.banned ? '是' : '否']);
    } else if (t === 'winners') {
      name = 'winners'; head = ['奖项', '轮次', '顺序', '昵称', '手机号', '状态', '备注', '更新时间'];
      rows = (await db.q('select w.*,u.name,u.phone from winners w join users u on u.id=w.user_id order by w.kind,w.round desc,w.pos')).map((w) => [w.kind === 'week' ? '周抽奖' : 'iPhone', w.round || '', w.pos, w.name, phoneText(w.phone), { pending: '待领奖', ok: '已核实', paid: '已发奖', skip: '放弃', reserve: '候补' }[w.st], w.note, tm(w.at)]);
    } else throw new Oops('没有这份资料');
    // 以 = + - @ 开头的文字加一个引号，避免在 Excel 里被当成公式
    const cell = (v) => { let s = String(v == null ? '' : v); if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    await log(req, '导出资料', name);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="' + name + '.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.end('\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n'));
  }
};

async function login(req, res, b) {
  if (pw().length < 10) throw new Oops('后台密码还没设定：请到 Vercel → Settings → Environment Variables 加上 ADMIN_PASSWORD（至少 10 个字），再重新部署', 503, { nopw: true });
  if (!(await db.allow('adm:' + ip(req), 6, 900)) || !(await db.allow('adm:all', 200, 900))) throw new Oops('密码错太多次，请 15 分钟后再试', 429);
  const a = Buffer.from(sha('pw:' + String(b.password || ''))), c = Buffer.from(sha('pw:' + pw()));
  if (!crypto.timingSafeEqual(a, c)) { await log(req, '后台登录失败', ''); throw new Oops('密码不对', 401); }
  await db.q('delete from rl where k=$1', ['adm:' + ip(req)]);
  await db.q('delete from admins where expires<now()');
  const t = token();
  await db.q('insert into admins(h,pw,ip,expires) values($1,$2,$3,now()+make_interval(hours=>$4))', [sha(t), sha('pw:' + pw()), ip(req), HOURS]);
  setCookie(req, res, 'bl_admin', t, HOURS * 3600, '/api/admin');
  await log(req, '后台登录', '');
  return { ok: true };
}
async function logout(req, res) {
  const t = cookies(req).bl_admin;
  if (t) await db.q('delete from admins where h=$1', [sha(t)]);
  setCookie(req, res, 'bl_admin', '', 0, '/api/admin');
  return { ok: true };
}

function route(key) {
  const k = key.replace(' admin/', ' ');
  if (k === 'POST login') return login;
  if (k === 'POST logout') return logout;
  const fn = Object.prototype.hasOwnProperty.call(T, k) ? T[k] : null;
  if (!fn) return null;
  return async (req, res, b, url) => { if (!(await isAdmin(req))) throw new Oops('请先登录后台', 401, { login: true }); return fn(req, res, b, url); };
}
module.exports = { route };
