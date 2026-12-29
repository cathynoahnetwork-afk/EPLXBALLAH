'use strict';
const { Pool, types } = require('pg');
types.setTypeParser(20, (v) => Number(v)); // bigint → 数字

let pool = null;
const dbUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
function getPool() {
  if (!pool) {
    if (!dbUrl()) { const e = new Error('no database'); e.code = 'NO_DB'; throw e; }
    pool = new Pool({ connectionString: dbUrl(), max: 4, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
    pool.on('error', () => {});
  }
  return pool;
}
const q = async (sql, args) => (await getPool().query(sql, args)).rows;
const one = async (sql, args) => (await q(sql, args))[0] || null;
async function tx(fn) {
  const c = await getPool().connect();
  try {
    await c.query('begin');
    const h = { q: async (s, a) => (await c.query(s, a)).rows, one: async (s, a) => (await c.query(s, a)).rows[0] || null };
    const r = await fn(h);
    await c.query('commit');
    return r;
  } catch (e) { try { await c.query('rollback'); } catch (x) { /* 连线断了 */ } throw e; } finally { c.release(); }
}

const VERSION = 2; // 2：话题和活动可以带图
const SCHEMA = `
create table if not exists settings (k text primary key, v jsonb not null);
create table if not exists users (
  id serial primary key, phone text not null unique, name text not null, name_key text not null unique,
  club text not null default 'MUN', bio text not null default '', av text not null default 'p1',
  bn text not null default '', st text not null default '', banned boolean not null default false,
  streak int not null default 0, best int not null default 0, ok int not null default 0, tot int not null default 0,
  created timestamptz not null default now(), seen timestamptz not null default now(), agreed timestamptz not null default now());
create index if not exists users_rank on users (streak desc, ok desc);
create table if not exists imgs (user_id int not null references users(id) on delete cascade, kind text not null, data bytea not null, ver bigint not null, primary key (user_id, kind));
create table if not exists sessions (h text primary key, user_id int not null references users(id) on delete cascade, created timestamptz not null default now(), expires timestamptz not null);
create table if not exists admins (h text primary key, pw text not null, ip text not null default '', created timestamptz not null default now(), expires timestamptz not null);
create table if not exists otps (
  id serial primary key, phone text not null, provider text not null, ref text not null default '', code text not null default '',
  tries int not null default 0, used boolean not null default false, ticket text unique, created timestamptz not null default now(), expires timestamptz not null);
create index if not exists otps_phone on otps (phone, id desc);
create table if not exists rl (k text primary key, n int not null, reset timestamptz not null);
create table if not exists rounds (
  no int primary key, dates text not null default '', deadline timestamptz not null, qs jsonb not null, res jsonb not null default '[null,null]',
  published boolean not null default false, published_at timestamptz, settled_at timestamptz,
  drawn_at timestamptz, pool int, notified_at timestamptz, announced_at timestamptz, prize text not null default 'RM50 TNG Credit', created timestamptz not null default now());
create table if not exists picks (user_id int not null references users(id) on delete cascade, round int not null references rounds(no) on delete cascade, q int not null, v jsonb not null, at timestamptz not null default now(), primary key (user_id, round, q));
create index if not exists picks_round on picks (round);
create table if not exists winners (
  id serial primary key, kind text not null, round int not null default 0, user_id int not null references users(id) on delete cascade, pos int not null,
  st text not null default 'pending', note text not null default '', at timestamptz not null default now(), unique (kind, round, user_id));
create table if not exists hits (id serial primary key, user_id int not null references users(id) on delete cascade, round int not null, q int not null, st text not null default 'pending', at timestamptz not null default now(), unique (user_id, round, q));
create table if not exists topics (id text primary key, ord int not null default 0, live boolean not null default false, logos jsonb not null default '[]', date text not null default '', title text not null, descr text not null default '', pin_by text not null default 'l', pin text not null default '', created timestamptz not null default now());
alter table topics add column if not exists img text not null default '';
create table if not exists pics (id text primary key, data bytea not null, small bytea not null, created timestamptz not null default now());
create table if not exists comments (id serial primary key, topic text not null references topics(id) on delete cascade, user_id int not null references users(id) on delete cascade, body text not null, hidden boolean not null default false, at timestamptz not null default now());
create index if not exists comments_topic on comments (topic, id desc);
create table if not exists comment_likes (cid int not null references comments(id) on delete cascade, user_id int not null references users(id) on delete cascade, primary key (cid, user_id));
create table if not exists user_likes (target int not null references users(id) on delete cascade, user_id int not null references users(id) on delete cascade, primary key (target, user_id));
create table if not exists notices (id serial primary key, title text not null, body text not null, link text not null default '', at timestamptz not null default now());
create table if not exists adminlog (id serial primary key, act text not null, detail text not null default '', ip text not null default '', at timestamptz not null default now());
`;

let ready = null;
function ensure() {
  if (!ready) ready = init().catch((e) => { ready = null; throw e; });
  return ready;
}
async function init() {
  try { const r = await one("select v from settings where k='schema'"); if (r && r.v === VERSION) return; } catch (e) { if (e.code !== '42P01') throw e; }
  await tx(async (t) => {
    await t.q('select pg_advisory_xact_lock(81081)');
    await t.q(SCHEMA);
    const had = await t.one("select v from settings where k='schema'");
    if (!had) await seed(t);
    await t.q("insert into settings(k,v) values('schema',$1) on conflict (k) do update set v=excluded.v", [JSON.stringify(VERSION)]);
  });
}
// 第一次启动：放进首页对白、活动、话题（没有留言）和一份功课草稿，全部可以在后台改
async function seed(t) {
  const S = require('./seed.json');
  const put = (k, v) => t.q('insert into settings(k,v) values($1,$2) on conflict (k) do nothing', [k, JSON.stringify(v)]);
  await put('site', { telegram: S.telegram, prize: 'RM50 TNG Credit', winners: 10, reserves: 10, signup: true, comments: true, sms_cc: ['60'], sms_day: 500 });
  await put('talk', S.talk);
  await put('events', S.events);
  let i = 0;
  for (const x of S.topics) await t.q('insert into topics(id,ord,live,logos,date,title,descr,pin_by,pin) values($1,$2,true,$3,$4,$5,$6,$7,$8) on conflict do nothing', [x.id, i++, JSON.stringify(x.logos), x.date, x.title, x.desc, x.pin[0], x.pin[1]]);
  await t.q('insert into rounds(no,dates,deadline,qs) values($1,$2,$3,$4) on conflict do nothing', [S.homework.no, S.homework.dates, S.homework.deadline, JSON.stringify(S.homework.questions)]);
}

async function setting(k, d) { const r = await one('select v from settings where k=$1', [k]); return r ? r.v : d; }
async function saveSetting(k, v) { await q('insert into settings(k,v) values($1,$2) on conflict (k) do update set v=excluded.v', [k, JSON.stringify(v)]); }

// 次数限制：k 在 sec 秒内最多 max 次。回传 true = 可以
async function allow(k, max, sec) {
  const r = await one(`insert into rl(k,n,reset) values($1,1,now()+make_interval(secs=>$2))
    on conflict (k) do update set n = case when rl.reset<now() then 1 else rl.n+1 end, reset = case when rl.reset<now() then now()+make_interval(secs=>$2) else rl.reset end
    returning n`, [k, sec]);
  if (Math.random() < 0.01) q('delete from rl where reset < now() - interval \'1 day\'').catch(() => {});
  return r.n <= max;
}

module.exports = { q, one, tx, ensure, setting, saveSetting, allow, dbUrl };
