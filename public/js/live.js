/* 英超同学会：网站和服务器之间的连接。页面的画面不在这里，这里只管资料。 */
(function () {
  'use strict';
  var LG = {"ARS": "assets/logos/ARS.webp", "AVL": "assets/logos/AVL.webp", "BOU": "assets/logos/BOU.webp", "BRE": "assets/logos/BRE.webp", "BHA": "assets/logos/BHA.webp", "CHE": "assets/logos/CHE.webp", "COV": "assets/logos/COV.webp", "CRY": "assets/logos/CRY.webp", "EVE": "assets/logos/EVE.webp", "FUL": "assets/logos/FUL.webp", "HUL": "assets/logos/HUL.webp", "IPS": "assets/logos/IPS.webp", "LEE": "assets/logos/LEE.webp", "LIV": "assets/logos/LIV.webp", "MCI": "assets/logos/MCI.webp", "MUN": "assets/logos/MUN.webp", "NEW": "assets/logos/NEW.webp", "NFO": "assets/logos/NFO.webp", "SUN": "assets/logos/SUN.webp", "TOT": "assets/logos/TOT.webp"}, CN = { ARS: '阿森纳', AVL: '阿斯顿维拉', BOU: '伯恩茅斯', BRE: '布伦特福德', BHA: '布莱顿', CHE: '切尔西', COV: '考文垂', CRY: '水晶宫', EVE: '埃弗顿', FUL: '富勒姆', HUL: '赫尔城', IPS: '伊普斯维奇', LEE: '利兹联', LIV: '利物浦', MCI: '曼城', MUN: '曼联', NEW: '纽卡斯尔', NFO: '诺丁汉森林', SUN: '桑德兰', TOT: '热刺' }, AVS = [['p1', 'assets/img/avatar-p1.jpg', '热血前锋'], ['p2', 'assets/img/avatar-p2.jpg', '肌肉后卫'], ['p3', 'assets/img/avatar-p3.jpg', '墨镜阔少'], ['p4', 'assets/img/avatar-p4.jpg', '战术眼镜仔'], ['p5', 'assets/img/avatar-p5.jpg', '时髦辣妹'], ['p6', 'assets/img/avatar-p6.jpg', '元气球迷妹'], ['p7', 'assets/img/avatar-p7.jpg', '丸子头少女'], ['p8', 'assets/img/avatar-p8.jpg', '老球迷阿伯']], BADGE = 'assets/img/epl-classmate-badge.png';
  var D = null, off = 0, inst = null, busy = false, avs = {}, cards = {}, lastAt = 0;
  var PAGE = (location.pathname.match(/([a-z]+)\.html$/) || [])[1] || 'index';
  var EMPTY = { site: { telegram: '', cc: ['60'] }, week: { round: '', talk: [], events: [], topics: [], homework: null }, cur: null, picks: {}, me: null, board: [], winners: null, hits: [], notices: [] };
  var NOHW = { no: '', dates: '', deadline: '2100-01-01T00:00:00+08:00', deadlineText: '', questions: [] };
  var LS = {
    get: function (k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set: function (k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 存不了就算了 */ } }
  };

  /* ---------- 连服务器 ---------- */
  function call(method, path, data) {
    var ctl = window.AbortController ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, 25000);
    return fetch('/api/' + path, { method: method, credentials: 'same-origin', cache: 'no-store', signal: ctl ? ctl.signal : undefined, headers: data ? { 'Content-Type': 'application/json' } : undefined, body: data ? JSON.stringify(data) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) {
        clearTimeout(t);
        if (r.ok) return d;
        var e = new Error(d.error || '网络不稳，请再试一次'); e.status = r.status; e.d = d;
        if (r.status === 401 && D && D.me) { D.me = null; D.picks = {}; e.message = '登录过期了，请重新登录'; sync(); }
        throw e;
      }); }, function () { clearTimeout(t); var e = new Error('网络不稳，请再试一次'); e.status = 0; e.d = {}; throw e; });
  }
  function say(m) { if (inst && inst.say) inst.say(m); }
  function learn(x) { if (x && x.name && x.av) avs[x.name] = x.av; }
  function use(d) {
    D = Object.assign({}, EMPTY, d); if (d.now) off = Date.parse(d.now) - Date.now();
    (D.board || []).forEach(learn); (D.hits || []).forEach(learn); ((D.winners || {}).list || []).forEach(learn); learn(D.me);
    (D.week.topics || []).forEach(function (t) { (t.list || []).forEach(learn); });
    document.documentElement.classList.toggle('lv-nohw', !D.week.homework);
  }
  function keep() { if (D) LS.set('bl_boot_v1', Object.assign({}, D, { page: PAGE, at: Date.now() })); }
  function authObj() { var m = D && D.me; return m ? { phone: m.phone, cc: '', name: m.name, club: m.club } : null; }
  function sync() {
    var a = authObj();
    LS.set('bl_auth_v1', a);
    if (!inst) return;
    if (inst.TALK) inst.TALK = talk();
    var p = { lvT: Date.now() };
    if (inst.state.picks !== undefined) p.picks = B.picks();
    if (inst.state.bio !== undefined) p.bio = (D.me && D.me.bio) || '';
    inst.setState(p);
    if (inst.authChanged) inst.authChanged(a);
  }
  function talk() { var t = ((D && D.week.talk) || []); return t.length ? t.slice() : [['l', '欢迎来到英超同学会！'], ['r', '快去写本周功课！']]; }
  function refresh() { return call('GET', 'boot?p=' + PAGE).then(function (d) { use(d); lastAt = Date.now(); keep(); sync(); return d; }); }

  /* ---------- 小工具 ---------- */
  var MY = 288e5, pad = function (n) { return String(n).padStart(2, '0'); };
  function my(d) { var t = new Date(new Date(d).getTime() + MY); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), hm: pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()), day: Math.floor(t.getTime() / 864e5) }; }
  function dayText(d) { var t = my(d); return t.m + '月' + t.d + '日'; }
  function avUrl(av) { if (!av) return ''; if (av.charAt(0) === '/') return av; var a = AVS.filter(function (x) { return x[0] === av; })[0]; return a ? a[1] : AVS[0][1]; }
  function me() { return (D && D.me) || null; }
  function hw() { return (D && D.week.homework) || NOHW; }

  var B = window.BLL = {
    get busy() { return busy; },
    now: function () { return Date.now() + off; },
    me: me, say: say, call: call, refresh: refresh, LG: LG, CN: CN,
    week: function () { return (D && D.week) || EMPTY.week; },
    hw: hw, talk: talk,
    none: function () { return !(D && D.week.homework); },
    locked: function () { return B.none() || B.now() >= Date.parse(hw().deadline); },
    picks: function () { return me() ? Object.assign({}, D.picks) : {}; },
    people: function () { return (D && D.cur && D.cur.people) || 0; },
    av: function (name) { return avUrl(avs[name] || 'p1'); },
    avMe: function () { return avUrl((me() || {}).av || 'p1'); },
    avRead: function () { var a = (me() || {}).av; return !a ? null : (a.charAt(0) === '/' ? { t: 'u', src: a } : { t: 'p', id: a }); },
    stat: function (k) { return (me() || {})[k] || 0; },

    // 交功课
    save: function (c, v, done) {
      if (busy) return;
      busy = true; c.setState({ lvT: Date.now() });
      call('POST', 'picks', { round: hw().no, q1: v.q1, q2: v.q2 }).then(function () {
        busy = false; var had = D.picks.q1 !== undefined && D.picks.q2 !== undefined;
        D.picks = { q1: v.q1, q2: v.q2 }; if (!had && D.cur) D.cur.people++;
        keep(); c.setState({ lvT: Date.now() }); if (done) done();
      }, function (e) { busy = false; c.setState({ lvT: Date.now() }); say(e.message); if (e.status === 409) refresh().catch(function () {}); });
    },

    /* ----- 我的成绩、个人主页 ----- */
    hist: function () {
      var m = me(), cur = D && D.cur;
      return ((m && m.hist) || []).filter(function (h) { return !cur || h.no !== cur.no; }).map(function (h) {
        return [String(h.no), h.dates, h.draw, h.qs.map(function (q) { return [q.type, q.h, q.a, q.ask, q.mine, q.right, q.st, q.k]; })];
      });
    },
    curHist: function () { var m = me(), cur = D && D.cur; return cur && m ? m.hist.filter(function (h) { return h.no === cur.no; })[0] || null : null; },
    drawText: function () {
      var P = (D && D.site.prize) || 'RM50 TNG Credit';
      return { win: '周抽奖：抽中 ' + P + '，已发放。', claim: '周抽奖：抽中 ' + P + '，请到 Telegram 领奖。', no: '周抽奖：这轮没有抽中。', wait: '周抽奖：还没公布，周五 Podcast 见。', none: '这轮没交齐两题，不能参加周抽奖。' };
    },
    curFoot: function () { var h = B.curHist(), R = (D && D.cur && D.cur.res) || []; return h && R.length && R.every(Boolean) ? B.drawText()[h.draw] + ' 这轮结束时连胜 ' + h.k + ' 题。' : ''; },
    // 本周这轮如果已经有赛果，就在「我的成绩」标出对错
    rsNow: function (now) {
      var h = B.curHist(), R = (D && D.cur && D.cur.res) || [];
      now.forEach(function (x, i) {
        if (!R[i]) return;
        x.right = R[i].t;
        if (R[i].x) { x.st = '作废'; x.stCls = 'wait'; return; }
        var s = h ? h.qs[i].st : (x.stCls === 'wait' ? '' : 'miss');
        if (s === 'ok') { x.st = '答对'; x.stCls = 'ok'; x.mineCls = 'ok'; } else if (s === 'bad') { x.st = '答错'; x.stCls = 'bad'; x.mineCls = 'bad'; } else if (s === 'miss') { x.st = '漏答'; x.stCls = 'bad'; x.mineCls = 'bad'; }
      });
      return now;
    },
    pfNow: function (now) {
      var h = B.curHist(), R = (D && D.cur && D.cur.res) || [];
      return now.map(function (x, i) {
        if (!R[i]) return x;
        var y = Object.assign({}, x, { res: R[i].t }), q = h && h.qs[i];
        if (R[i].x) return Object.assign(y, { st: '作废', stCls: 'bl-tag-line', perf: '不计', perfCls: 'bl-mut', kind: 'void' });
        if (!q) return y;
        if (q.st === 'ok') return Object.assign(y, { st: '答对', stCls: 'bl-tag-ok', perf: '✓ 连胜 ' + q.k, perfCls: 'bl-ok', kind: 'ok' });
        return Object.assign(y, { st: q.st === 'miss' ? '漏答' : '答错', stCls: 'bl-tag-err', perf: q.st === 'miss' ? '归零' : '✗ 归零', perfCls: 'bl-err', kind: 'bad' });
      });
    },
    rewards: function (streak) {
      var m = me(); if (!m) return [];
      var ph = m.wins.filter(function (w) { return w.kind === 'phone'; })[0], out = [];
      out.push(['8 连胜大奖 · iPhone 抽奖', m.hits ? '已达成 8 连胜' : '当前 ' + streak + ' / 8 连胜', !!ph, ph ? (ph.st === 'paid' ? '已发放' : 'claim') : (m.hits ? '等待抽奖' : '还差 ' + Math.max(0, 8 - streak) + ' 题'), ph ? '' : 'bl-tag-y']);
      m.hist.slice().reverse().forEach(function (h) {
        if (h.draw === 'none') return;
        var w = m.wins.filter(function (x) { return x.kind === 'week' && x.round === h.no; })[0];
        out.push(['第 ' + h.no + ' 轮周抽奖', w ? w.prize : (h.draw === 'wait' ? '周五 Podcast 公布' : 'RM50 TNG Credit'), !!w, w ? (w.st === 'paid' ? '已发放' : 'claim') : (h.draw === 'wait' ? '待开奖' : '未中奖'), w ? 'bl-tag-line' : '']);
      });
      return out;
    },
    // 页面上写死的数字，改成这位用户的
    lv: function () {
      var m = me() || {}, w = m.wins || [], c = w.filter(function (x) { return x.st !== 'paid'; }).length, j = m.joined ? my(m.joined) : null;
      var W = D && D.winners;
      return { likes: m.likes || 0, likesAria: (m.likes || 0) + ' 人赞了你，查看我的资料卡', rank: m.rank ? '#' + m.rank : '未上榜', rankS: m.rank ? '按当前连胜排名' : '答对一题就能上榜', ok: m.ok || 0, tot: m.tot || 0, best: m.best || 0, rate: m.tot ? Math.round(m.ok * 100 / m.tot) : 0, draws: m.draws || 0, wins: w.length,
        winStat: w.length ? '中奖 ' + w.length + ' 次' + (c ? ' · ' + c + ' 份待领取' : '') : '还没中奖', no: m.id ? 'EPL-' + String(m.id).padStart(6, '0') : '—', since: j ? j.y + '.' + pad(j.m) : '—', bio: m.bio || '', hasBio: !!m.bio,
        md: D && D.cur ? 'Matchday ' + D.cur.no : 'Kick off', noHw: B.none(), noTopic: !(D && D.week.topics.length),
        wnSub: W ? '第 ' + W.no + ' 轮 · ' + dayText(W.at) + '公布 · 每周五更新' : '每周五更新', wnTag: W ? '第 ' + W.no + ' 轮周抽奖得奖' : '', wnNone: !W, wnHas: !!W, boardNone: !(D && D.board.length) };
    },

    /* ----- 排行榜 ----- */
    board: function () { return ((D && D.board) || []).map(function (x) { return [x.name, x.club, x.n, x.ok]; }); },
    tie: function (cnt) { ((D && D.board) || []).forEach(function (x) { cnt[x.n] = x.tie ? 2 : 1; }); },
    pod: function (r, i) { return r || { name: '虚位以待', club: '', n: '–', ok: '', rank: '', logo: BADGE, clubName: '', avImg: BADGE, avCl: '', hit: false, ord: String(i + 1), glowCls: '', pcls: 'p' + (i + 1) + ' lv-empty', isFirst: i === 0, aria: '第 ' + (i + 1) + ' 名还没有人' }; },
    meRow: function () {
      var m = me() || {}, n = m.streak || 0, cl = LG[m.club] ? m.club : 'MUN';
      return { rank: m.rank ? String(m.rank) : '–', n: n, val: n + ' 题', sub: '共答对 ' + (m.ok || 0) + ' 题', left: Math.max(0, 8 - n), logo: LG[cl], clubName: CN[cl], slots: [1, 2, 3, 4, 5, 6, 7, 8].map(function (k) { return { n: k, cls: k <= n ? 'on' : (k === 8 ? 'goal' : '') }; }) };
    },
    winners: function () { var m = me(); return ((D && D.winners && D.winners.list) || []).map(function (x) { return { name: x.name, cl: x.club, wait: x.wait, me: m && m.name === x.name ? '1' : '', avImg: avUrl(x.av), avCl: 'cl-' + x.club }; }); },
    hits: function () { return ((D && D.hits) || []).map(function (x) { return { name: x.name, when: x.when, club: x.club, n: x.n, ok: x.ok, rank: '', ini: x.name.charAt(0), avc: '', avImg: avUrl(x.av), avCl: 'cl-' + x.club }; }); },

    /* ----- 通知 ----- */
    win: function () {
      var m = me(), w = m && m.wins.filter(function (x) { return x.st !== 'paid'; })[0];
      return w ? { id: 'win-' + w.kind + w.round, round: w.round, prize: w.prize, url: (D.site.telegram || '#'), from: w.kind === 'phone' ? '8 连胜大奖' : '第 ' + w.round + ' 轮周抽奖', at: w.at } : null;
    },
    winId: function () { var w = B.win(); return w ? w.id : 'win'; },
    read: function (s) { return s || LS.get('bl_read_v1') || {}; },
    saveRead: function (r) { LS.set('bl_read_v1', r); return r; },
    sets: function (s) { return s || LS.get('bl_npsets_v1') || { a: true, b: true, c: true, d: true }; },
    saveSets: function (s) { LS.set('bl_npsets_v1', s); return s; },
    notes: function (c, L, WN) {
      var m = me(); if (!m) return [];
      var H = hw(), cur = D.cur, S = B.sets(c.state.npSets), out = [], T = my(B.now()).day, prize = D.site.prize || 'RM50 TNG Credit';
      var add = function (set, at, id, type, icon, title, body, cta, href) { if (S[set] || id.indexOf('win') === 0) out.push({ at: Date.parse(at) || 0, r: [id, '', type, icon, title, body, '', cta || '', href || '', true] }); };
      if (WN) add('c', WN.at || new Date().toISOString(), WN.id, 'draw', 'gift', '恭喜中奖！' + WN.from, '你抽中 ' + WN.prize + '。点这里，到 Telegram 领奖。');
      if (cur && H.no && !B.locked()) {
        var n = (D.picks.q1 !== undefined ? 1 : 0) + (D.picks.q2 !== undefined ? 1 : 0);
        if (n === 2) add('a', cur.at, 'hwd' + H.no, 'remind', 'clock', '本周功课已交齐', '你已列入第 ' + H.no + ' 轮 ' + prize + ' 抽奖名单。' + H.deadlineText + ' 截止前，还能修改答案。', '查看答案', L.Predictions);
        else add('a', cur.at, 'hwn' + H.no, 'remind', 'clock', '第 ' + H.no + ' 轮功课已公布', H.deadlineText + ' 截止。交齐两题，就能参加本周 ' + prize + ' 抽奖。', '去答题', L.Predictions);
      }
      m.hist.slice(-8).forEach(function (h) {
        var ok = h.qs.filter(function (q) { return q.st === 'ok'; }).length, wait = h.qs.some(function (q) { return q.st === 'wait'; }), miss = h.qs.some(function (q) { return q.st === 'miss'; }), dead = h.qs.filter(function (q) { return q.st === 'void'; }).length;
        if (!wait) add('b', h.set || h.end, 'res' + h.no, 'result', ok === 2 - dead && ok ? 'phone' : 'fire', '第 ' + h.no + ' 轮已结算：' + (ok === 2 ? '两题都答对' : (ok ? '答对 1 题' : '没有答对')), (miss ? '有题目漏答。' : '') + (dead ? '有 ' + dead + ' 题作废，不影响连胜。' : '') + (h.k ? '当前连胜 ' + h.k + ' 题' + (h.k < 8 ? '，还差 ' + (8 - h.k) + ' 题就能参加 iPhone 抽奖。' : '。') : '连胜归零了，下一题重新开始。'), '看我的战绩', L.Profile);
        if (h.draw === 'wait' && h.full) add('c', h.end, 'draw' + h.no, 'draw', 'gift', '已列入第 ' + h.no + ' 轮周抽奖', '你交齐了两题，得奖名单周五 Podcast 公布。');
        if (h.draw === 'no') add('c', h.ann, 'ann' + h.no, 'draw', 'gift', '第 ' + h.no + ' 轮周抽奖：这次没有抽中', '得奖名单已公布。这周交齐两题，可以再抽一次。', '看得奖名单', L.Leaderboard);
      });
      m.wins.forEach(function (w) { if (w.st === 'paid') add('c', w.at, 'paid' + w.kind + w.round, 'draw', 'gift', '奖品已发放：' + w.prize, (w.kind === 'phone' ? '8 连胜大奖' : '第 ' + w.round + ' 轮周抽奖') + '的奖品已经发出。没收到的话，请到 Telegram 找我们。'); });
      if (m.hits) { var hh = m.hist.filter(function (h) { return h.qs.some(function (q) { return q.k === 8; }); })[0]; add('b', (hh && (hh.set || hh.end)) || m.joined, 'hit', 'result', 'phone', '你达成 8 连胜了！', '主办方审核后，你就能参加 iPhone 18 Pro Max 抽奖。', '看我的战绩', L.Profile); }
      (D.notices || []).forEach(function (x) { if (Date.parse(x.at) > Date.parse(m.joined) - 7 * 864e5) add('d', x.at, 'nt' + x.id, 'sys', 'bell', x.title, x.body, x.link ? '去看看' : '', x.link); });
      add('b', m.joined, 'hi', 'sys', 'bell', '欢迎加入英超同学会', '每周两题，答齐就能抽 ' + prize + '；连续答对 8 题，参加 iPhone 18 Pro Max 抽奖。', '看规则', L.Rules);
      out.sort(function (a, b) { var w = (b.r[0].indexOf('win') === 0) - (a.r[0].indexOf('win') === 0); return w || b.at - a.at; });
      return out.map(function (x) { var t = my(x.at), d = T - t.day; x.r[1] = d <= 0 || x.r[0].indexOf('win') === 0 ? 'today' : (d === 1 ? 'yday' : 'older'); x.r[6] = d <= 0 ? t.hm : (d === 1 ? '昨天 ' + t.hm : t.m + '月' + t.d + '日'); return x.r; });
    },

    /* ----- 球迷资料卡 ----- */
    upGuard: function (c) { if (me()) return true; say('登录后才能看球迷的资料'); return false; },
    upVals: function (c, base) {
      var u = c.state.upU; if (!u) return Object.assign({}, base, { upShow: false });
      var m = me(), mine = !!u.me || (m && m.name === u.name), k = mine ? (m || {}) : cards[u.name];
      if (!mine && !k) {
        cards[u.name] = { load: 1 }; k = cards[u.name];
        call('GET', 'u?n=' + encodeURIComponent(u.name)).then(function (d) { cards[u.name] = d; learn(d); c.setState({ lvT: Date.now() }); }, function (e) { delete cards[u.name]; c.upClose(); say(e.message); });
      }
      var wait = !!k.load, name = mine ? (m ? m.name : '') : u.name, cl = CN[k.club] ? k.club : (CN[u.cl] ? u.cl : 'MUN'), sn = wait ? (+u.sn || 0) : (k.streak || 0), P = mine ? B.picks() : (k.picks || {}), liked = !mine && !!k.liked, j = k.joined ? my(k.joined) : null;
      var week = c.hwQs().map(function (q) {
        var t = c.hwText(q, P[q.id], CN), sh = function (x) { return (CN[x] || '').replace('阿斯顿维拉', '维拉'); };
        return { no: '第 ' + q.no + ' 题', type: q.typeLabel, hl: LG[q.h], al: LG[q.a], hn: sh(q.h), an: sh(q.a), a: wait ? '…' : (t || '还没作答'), cls: (t ? '' : 'none') + (t && q.type === 'score' ? ' s' : ' t'), aria: '第 ' + q.no + ' 题，' + CN[q.h] + ' vs ' + CN[q.a] + '，' + (t ? '猜' + t : '还没作答') };
      });
      var none = B.none(), locked = B.locked();
      return Object.assign({}, base, {
        upShow: true, upIsMe: mine, upName: name + (mine ? '（我）' : ''), upIni: name.charAt(0), upAvc: '', upAvCl: 'cl-' + cl, upAvImg: mine ? B.avMe() : (k.av ? avUrl(k.av) : B.av(name)),
        upLogo: LG[cl] || '', upClub: CN[cl], upJoin: j ? '加入于 ' + j.y + '年' + j.m + '月' : '读取中…', upHasRank: !!k.rank, upRank: k.rank || '', upHasTag: !!u.tag, upTag: u.tag,
        upLikes: k.likes || 0, upLiked: liked ? 'true' : 'false', upLikeCls: liked ? 'on' : '', upWho: mine ? '你' : 'TA', upLikeBtn: mine ? '这是你' : (liked ? '已赞' : '点赞'), upLikeAria: mine ? '不能给自己点赞' : (liked ? '取消点赞' : '给 ' + name + ' 点赞'),
        upLike: function () {
          if (mine || wait) return; if (!me()) { c.setState({ upNeed: true }); return; }
          k.liked = !k.liked; k.likes += k.liked ? 1 : -1; c.setState({ lvT: Date.now() });
          call('POST', 'u/like', { name: name, on: k.liked }).then(function (d) { k.likes = d.likes; c.setState({ lvT: Date.now() }); }, function (e) { k.liked = !k.liked; k.likes += k.liked ? 1 : -1; c.setState({ lvT: Date.now() }); say(e.message); });
        },
        upNeedLogin: !!c.state.upNeed, upLv: sn + ' 连胜', upSn: sn, upSn8: Math.min(sn, 8), upBest: wait ? '–' : (k.best || 0), upOk: k.ok || 0, upTot: k.tot || 0, upRate: k.tot ? Math.round(k.ok * 100 / k.tot) : 0, upPart: '',
        upEight: [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return { n: n, cls: n <= sn ? 'on' : (n === 8 ? 'goal' : '') }; }),
        upWeek: week, upRound: none ? '' : '第 ' + hw().no + ' 轮', upWkNote: none ? '本周功课还没公布。' : (locked ? '本轮已截止，答案不能再改。' : (mine ? '这是你本周的答案。截止前还能修改。' : '截止前 TA 还可以修改答案，仅供参考。')), upHist: []
      });
    },

    /* ----- 话题 ----- */
    tpList: function (c, topic) {
      return ((topic && topic.list) || []).map(function (x) {
        var ago = Math.max(0, (B.now() - Date.parse(x.at)) / 6e4);
        return { id: x.id, name: x.name, club: x.club, ago: ago, likes: x.likes, text: x.text, mine: x.mine, liked: x.liked, likesN: x.likes, clubName: CN[x.club] || '', logo: LG[x.club] || '', hasLogo: !!LG[x.club], avImg: avUrl(x.av), avCl: 'cl-' + x.club, time: c.tpAgo(ago), likeCls: x.liked ? 'on' : '', likeOn: x.liked ? 'true' : 'false', likeAria: (x.liked ? '取消赞，' : '赞，') + '现在 ' + x.likes + ' 个赞', upName: x.mine ? 'me' : x.name, upMe: x.mine ? '1' : '' };
      });
    },
    topic: function (id) { return ((D && D.week.topics) || []).filter(function (t) { return t.id === id; })[0] || null; },
    tpSend: function (c) {
      var s = c.state, text = String(s.draft || '').trim(), t = B.topic(s.t);
      if (!s.auth || text.length < 2 || !t || busy) return;
      busy = true;
      call('POST', 'comment', { topic: t.id, text: text }).then(function (d) { busy = false; learn(d.c); t.list.unshift(d.c); t.n++; keep(); c.setState({ rev: s.rev + 1, draft: '', sort: 'new', now: Date.now(), fresh: d.c.id }); say('已发表你的看法'); }, function (e) { busy = false; say(e.message); });
    },
    tpLike: function (c, id) {
      if (!me()) { say('登录后才能点赞'); return; }
      var t = B.topic(c.state.t), x = t && t.list.filter(function (y) { return y.id === id; })[0]; if (!x) return;
      var flip = function () { x.liked = !x.liked; x.likes += x.liked ? 1 : -1; c.setState({ rev: c.state.rev + 1 }); };
      flip(); call('POST', 'comment/like', { id: id, on: x.liked }).then(function (d) { x.likes = d.likes; keep(); c.setState({ rev: c.state.rev + 1 }); }, function (e) { flip(); say(e.message); });
    },
    tpDel: function (c, id) {
      var t = B.topic(c.state.t); if (!t) return;
      call('POST', 'comment/delete', { id: id }).then(function () { t.list = t.list.filter(function (y) { return y.id !== id; }); t.n--; keep(); c.setState({ rev: c.state.rev + 1 }); say('已删除'); }, function (e) { say(e.message); });
    },

    /* ----- 编辑资料、头像 ----- */
    avSave: function (c) {
      var d = c.state.avDraft; if (!d || busy) return;
      if (d.t === 'u' && !/^data:/.test(d.src)) { c.setState({ avOpen: false }); return; }
      busy = true;
      call('POST', 'me', { av: d.t === 'u' ? { t: 'u', src: d.src } : { t: 'p', id: d.id } }).then(function (r) { busy = false; D.me = r.me; learn(r.me); keep(); c.setState({ avOpen: false }); sync(); say('头像已更新'); }, function (e) { busy = false; c.setState({ avErr: e.message }); });
    },
    saveProfile: function (c) {
      var s = c.state; if (busy) return;
      var b = { name: s.dName.trim() || s.name, club: s.dClub, st: s.dSt && s.dSt !== s.dClub ? s.dSt : '' };
      if (s.dBnMine && s.dBn) { if (/^data:/.test(s.dBn)) b.bn = s.dBn; } else b.bn = '';
      busy = true;
      call('POST', 'me', b).then(function (r) { busy = false; D.me = r.me; learn(r.me); keep(); c.setState({ edit: false }); sync(); say('资料已更新'); refresh().catch(function () {}); }, function (e) { busy = false; if (/封面/.test(e.message)) c.setState({ bnErr: e.message }); say(e.message); });
    },
    logout: function () { call('POST', 'logout', {}).catch(function () {}); if (D) { D.me = null; D.picks = {}; } LS.set('bl_boot_v1', null); LS.set('bl_read_v1', null); LS.set('bl_auth_v1', null); sync(); },

    /* ----- 登录 ----- */
    ccOk: function (code) { return ((D && D.site.cc) || ['60']).indexOf(code) > -1; },
    sendCode: function (c, cc, d, again) {
      if (busy) return; busy = true; c.setState({ lvT: Date.now(), phoneErr: '', otpErr: '' });
      var go = function (wait) { busy = false; c.setState({ step: 'otp', otp: '', otpErr: '', otpOk: false, sentAt: Date.now() - (60 - wait) * 1000, now: Date.now(), phoneErr: '', agreeErr: false, ccOpen: false }); };
      call('POST', 'otp/send', { cc: cc, phone: d }).then(function () { go(60); }, function (e) {
        busy = false;
        if (e.d && e.d.wait) { go(e.d.wait); return; }
        c.setState(again ? { otpErr: e.message, now: Date.now() } : { phoneErr: e.message });
      });
    },
    verify: function (c, cc, d, code) {
      if (busy) return; busy = true; c.setState({ otpOk: true, otpErr: '' });
      call('POST', 'otp/verify', { cc: cc, phone: d, code: code }).then(function (r) {
        busy = false;
        if (r.isNew) { B.ticket = r.ticket; c.setState({ step: 'profile', isNew: true, otpOk: false }); return; }
        avs[r.user.name] = r.user.av; B.last = r.user.av; LS.set('bl_boot_v1', null); c.finish(r.user, false);
      }, function (e) { busy = false; c.setState({ otp: '', otpOk: false, otpErr: e.message }); });
    },
    register: function (c, name) {
      if (busy) return; busy = true; c.setState({ lvT: Date.now(), nickErr: false, avErr: '' });
      var s = c.state;
      call('POST', 'register', { ticket: B.ticket, name: name, club: s.club, av: s.avSel === 'u' ? { t: 'u', src: s.avUp } : { t: 'p', id: s.avSel }, agree: true }).then(function (r) {
        busy = false; B.last = r.user.av; LS.set('bl_boot_v1', null); c.finish(r.user, true);
      }, function (e) {
        busy = false; var x = e.d || {};
        if (x.restart) c.setState({ step: 'phone', otp: '', otpErr: '', phoneErr: e.message });
        else if (x.field === 'name') c.setState({ nickErr: true, nickMsg: e.message });
        else c.setState({ avErr: e.message });
      });
    },
    pic: function (id, small) { return id ? '/api/img?k=pic&id=' + id + (small ? '&s=1' : '') : ''; },
    avLast: function () { return avUrl(B.last || (me() || {}).av || 'p1'); },
    get tg() { return (D && D.site.telegram) || 'https://t.me/eplclassmate88'; },
    org: function () { var o = (D && D.site.org) || ''; return o || '英超同学会 × 开波啦（Ball-lah）'; },
    contact: function () { var m = D && D.site.email; return '有任何问题，请到 Telegram 找我们：' + B.tg.replace(/^https?:\/\//, '') + (m ? '，或发邮件到 ' + m : '') + '。'; },

    /* ----- 启动 ----- */
    start: function (Comp, props) {
      try { Object.keys(localStorage).forEach(function (k) { if (/^bl_(users_v1|avatar_v1|likes_v1|topics_v2|banner_v1|banner_st_v1|picks_)/.test(k)) localStorage.removeItem(k); }); } catch (e) { /* 没有权限 */ }
      var up = false, box = document.getElementById('lv-load');
      var mount = function () { if (up) return; up = true; LS.set('bl_auth_v1', authObj()); inst = DCLite.mount(Comp, props); sync(); if (box) box.remove(); };
      var c = PAGE === 'login' ? null : LS.get('bl_boot_v1');
      if (c && c.week && Date.now() - c.at < 3 * 864e5) { try { use(c); off = 0; mount(); } catch (e) { console.error(e); } }
      refresh().then(mount, function (e) {
        if (up) return;
        if (e.d && e.d.nodb) { box.classList.add('err'); box.innerHTML = '<b>网站还差一步</b><p></p>'; box.querySelector('p').textContent = e.message; return; }
        use(EMPTY); mount(); say('连不上服务器，请刷新再试');
      });
      document.addEventListener('visibilitychange', function () { if (!document.hidden && up && !busy && Date.now() - lastAt > 6e4) refresh().catch(function () {}); });
    }
  };
})();
