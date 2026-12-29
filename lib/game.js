'use strict';
const crypto = require('crypto');
const db = require('./db');
const { CLUBS, Oops, line, dayText } = require('./util');

const TYPES = { wdl: '猜胜平负', score: '猜比分', custom: '选择题' };

/* ---------- 题目和答案的格式 ---------- */
function cleanQ(q, i) {
  const n = '第 ' + (i + 1) + ' 题：';
  if (!q || !TYPES[q.type]) throw new Oops(n + '请选题目形式');
  if (!CLUBS[q.h] || !CLUBS[q.a]) throw new Oops(n + '请选主队和客队');
  if (q.h === q.a) throw new Oops(n + '主队和客队不能是同一队');
  const out = { type: q.type, h: q.h, a: q.a, ask: line(q.ask, 60) };
  if (!out.ask) throw new Oops(n + '请写问题');
  if (q.type === 'custom') {
    const o = (Array.isArray(q.opts) ? q.opts : []).map((x) => line(Array.isArray(x) ? x[1] : x, 24)).filter(Boolean);
    if (o.length < 2 || o.length > 6) throw new Oops(n + '选择题要有 2 到 6 个选项');
    if (new Set(o).size !== o.length) throw new Oops(n + '选项不能重复');
    out.opts = o.map((t, k) => ['o' + (k + 1), t]);
  }
  return out;
}
// 检查并整理一个答案；不合格回传 null
function val(q, v) {
  if (q.type === 'wdl') return v === 'H' || v === 'D' || v === 'A' ? v : null;
  if (q.type === 'score') {
    if (!v || typeof v !== 'object') return null;
    const h = Number(v.h), a = Number(v.a);
    return Number.isInteger(h) && Number.isInteger(a) && h >= 0 && a >= 0 && h <= 20 && a <= 20 ? { h, a } : null;
  }
  return typeof v === 'string' && (q.opts || []).some((o) => o[0] === v) ? v : null;
}
const same = (q, x, y) => (q.type === 'score' ? x.h === y.h && x.a === y.a : x === y);
function text(q, v) {
  if (v === null || v === undefined) return '';
  if (q.type === 'wdl') return v === 'H' ? CLUBS[q.h] + '胜' : (v === 'A' ? CLUBS[q.a] + '胜' : '平局');
  if (q.type === 'score') return v.h + ' : ' + v.a;
  const o = (q.opts || []).find((x) => x[0] === v); return o ? o[1] : '';
}

/* ---------- 连胜：按题序一题一题算 ----------
   res 每题：null 还没结果；{ v } 正确答案；{ x: 1 } 作废（跳过，不影响连胜）
   遇到还没结果的题，后面的题先标对错，但连胜停在这里等 */
const closedRounds = (h) => (h || db).q('select no, dates, deadline, qs, res, settled_at, drawn_at, announced_at, prize from rounds where published and deadline <= now() order by deadline, no');
function walk(rounds, picks) {
  const mine = {}; let first = -1;
  picks.forEach((p) => { (mine[p.round] = mine[p.round] || {})[p.q] = p.v; });
  rounds.forEach((r, i) => { if (first < 0 && mine[r.no]) first = i; });
  let k = 0, best = 0, ok = 0, tot = 0, wait = false;
  const hist = [], hits = [];
  if (first < 0) return { streak: 0, best: 0, ok: 0, tot: 0, hist, hits };
  rounds.slice(first).forEach((r) => {
    const m = mine[r.no] || {};
    const qs = r.qs.map((q, i) => {
      const a = m[i + 1], res = (r.res || [])[i];
      let st;
      if (!res) { st = 'wait'; wait = true; } else if (res.x) st = 'void';
      else if (a === undefined) st = 'miss';
      else st = same(q, a, res.v) ? 'ok' : 'bad';
      if (st === 'ok' || st === 'bad' || st === 'miss') { tot++; if (st === 'ok') ok++; }
      if (!wait && st !== 'void') {
        if (st === 'ok') { k++; if (k === 8) hits.push([r.no, i + 1]); } else k = 0;
        best = Math.max(best, k);
      }
      return { mine: text(q, a), right: res ? (res.x ? '作废' : text(q, res.v)) : '', st, k };
    });
    hist.push({ r, qs, full: m[1] !== undefined && m[2] !== undefined, k });
  });
  return { streak: k, best, ok, tot, hist, hits };
}
// 有新结果时，重算每个人的连胜和 8 连胜名单
async function recompute() {
  const rounds = await closedRounds();
  let last = 0, users = 0;
  for (;;) {
    const ids = (await db.q('select distinct user_id from picks where user_id > $1 order by user_id limit 1500', [last])).map((r) => r.user_id);
    if (!ids.length) break;
    last = ids[ids.length - 1]; users += ids.length;
    const picks = await db.q('select user_id, round, q, v from picks where user_id = any($1)', [ids]);
    const by = {}; picks.forEach((p) => { (by[p.user_id] = by[p.user_id] || []).push(p); });
    const U = [[], [], [], [], []], H = [[], [], []];
    ids.forEach((id) => {
      const w = walk(rounds, by[id] || []);
      [id, w.streak, w.best, w.ok, w.tot].forEach((v, i) => U[i].push(v));
      w.hits.forEach(([no, i]) => { H[0].push(id); H[1].push(no); H[2].push(i); });
    });
    await db.tx(async (t) => {
      await t.q('update users u set streak=x.a, best=x.b, ok=x.c, tot=x.d from unnest($1::int[],$2::int[],$3::int[],$4::int[],$5::int[]) x(id,a,b,c,d) where u.id=x.id', U);
      await t.q(`delete from hits h where h.user_id = any($4::int[]) and h.st='pending' and not exists (select 1 from unnest($1::int[],$2::int[],$3::int[]) x(u,r,i) where x.u=h.user_id and x.r=h.round and x.i=h.q)`, [...H, ids]);
      await t.q('insert into hits(user_id,round,q) select * from unnest($1::int[],$2::int[],$3::int[]) on conflict do nothing', H);
    });
  }
  return users;
}

/* ---------- 抽奖 ---------- */
const eligible = (no, h) => (h || db).q(`select u.id, u.name from users u where not u.banned and (select count(*) from picks p where p.user_id=u.id and p.round=$1) = 2 order by u.id`, [no]);
function shuffle(a) { const x = a.slice(); for (let i = x.length - 1; i > 0; i--) { const j = crypto.randomInt(0, i + 1); const t = x[i]; x[i] = x[j]; x[j] = t; } return x; }
async function draw(no, nWin, nRes) {
  return db.tx(async (t) => {
    const r = await t.one('select * from rounds where no=$1 for update', [no]);
    if (!r || !r.published) throw new Oops('没有这一轮');
    if (new Date(r.deadline) > new Date()) throw new Oops('还没截止，不能抽奖');
    if (r.drawn_at) throw new Oops('这一轮已经抽过了');
    const list = await eligible(no, t);
    if (!list.length) throw new Oops('这一轮没有人答齐两题');
    const pick = shuffle(list).slice(0, nWin + nRes);
    await t.q('insert into winners(kind,round,user_id,pos,st) select \'week\',$1,x.u,x.p,case when x.p<=$4 then \'pending\' else \'reserve\' end from unnest($2::int[],$3::int[]) x(u,p)', [no, pick.map((u) => u.id), pick.map((u, i) => i + 1), nWin]);
    await t.q('update rounds set drawn_at=now(), pool=$2 where no=$1', [no, list.length]);
    return { pool: list.length, n: Math.min(nWin, pick.length) };
  });
}
async function drawPhone() {
  return db.tx(async (t) => {
    await t.q('select pg_advisory_xact_lock(81082)');
    if (await t.one("select 1 from winners where kind='phone' and st<>'skip'")) throw new Oops('iPhone 已经抽过了');
    const list = await t.q(`select distinct h.user_id id, u.name from hits h join users u on u.id=h.user_id where h.st='ok' and not u.banned and not exists (select 1 from winners w where w.kind='phone' and w.user_id=u.id) order by 1`);
    if (!list.length) throw new Oops('还没有审核通过的 8 连胜球迷');
    const w = list[crypto.randomInt(0, list.length)];
    await t.q("insert into winners(kind,round,user_id,pos,st) values('phone',0,$1,1,'pending')", [w.id]);
    return { pool: list.length, name: w.name };
  });
}

/* ---------- 给网站用的功课格式 ---------- */
function forSite(r, deadlineText, isoMY) {
  return { no: r.no, dates: r.dates || dayText(r.deadline), deadline: isoMY(r.deadline), deadlineText: deadlineText(r.deadline), questions: r.qs };
}

module.exports = { TYPES, cleanQ, val, same, text, closedRounds, walk, recompute, eligible, draw, drawPhone, forSite };
