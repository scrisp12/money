/* Trips & Events Planner — loads after the main scripts in index.html.
   Uses the app's globals: $, api, st, esc, fmt, CFG, openSetup, showHome, TRIPS, KNOWN. */
(function () {
'use strict';
var DAY = 864e5, LBL = 44, ROW = 64, MINBAR = 104;
var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
var TYPES = ['Travel Trip', 'Project', 'Outing', 'Big Purchase'];
var TI = { 'Travel Trip': '✈️', 'Project': '🔨', 'Outing': '🎟️', 'Big Purchase': '🛍️' };
var LS = { 'Travel Trip': 'Trips', 'Project': 'Projects', 'Outing': 'Outings', 'Big Purchase': 'Buys' };
var OFFS = [[0, 'At event'], [-2, '2d before'], [-7, '1w before'], [-14, '2w before'], [-21, '3w before'], [-30, '1m before'], [-61, '2m before'], [-91, '3m before'], [-183, '6m before']];
var KEYS = { events: 'event_id', event_expenses: 'expense_id', event_tasks: 'task_id', event_days: 'item_id', event_packing: 'pack_id', event_savings: 'saving_id' };
var TP = { events: [], event_expenses: [], event_tasks: [], event_days: [], event_packing: [], event_savings: [], cash: null, actuals: {}, loaded: false, loading: false, err: '',
  win: '3M', ideas: false, view: 'tl', sel: null, tab: 'p', sub: 'prep', packer: '', edit: false };
var Q = {}, timer = 0, chain = Promise.resolve(), B = [], TOT = 0, T0 = null, E = [], LANES = {}, DR = null, noClick = 0, raf = 0;

/* ---------- small helpers ---------- */
function uid(p) { return p + '-' + Math.random().toString(36).slice(2, 10); }
function sod(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function addD(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function diff(a, b) { return Math.round((b - a) / DAY); }
function pd(s) { var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
function iso(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function md(d) { return MON[d.getMonth()] + ' ' + d.getDate(); }
function num(v) { return Number(v) || 0; }
function yes(v) { return String(v).toUpperCase() === 'Y'; }
function kfmt(n) { n = Math.round(n); return n >= 1000 ? '$' + (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : '$' + n; }
function tmin(t) { var m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(t || ''); if (!m) return 9999; var h = +m[1] % 12; if (/pm/i.test(m[3] || '') ) h += 12; return h * 60 + +m[2]; }
function offLabel(d) { d = num(d); for (var i = 0; i < OFFS.length; i++) if (OFFS[i][0] === d) return OFFS[i][1]; var n = -d; if (n <= 0) return d > 0 ? d + 'd after' : 'At event'; return n >= 28 ? Math.round(n / 30.4) + 'm before' : (n % 7 === 0 ? n / 7 + 'w' : n + 'd') + ' before'; }
function offOpts(sel) { return OFFS.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === num(sel) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join(''); }
function by(t, id) { return TP[t].filter(function (x) { return x.event_id === id; }); }
function row(t, id) { var k = KEYS[t]; for (var i = 0; i < TP[t].length; i++) if (TP[t][i][k] === id) return TP[t][i]; return null; }
function g(id) { return document.getElementById(id); }
function val(id) { var el = g(id); return el ? el.value.trim() : ''; }

/* ---------- default cover art (used until you upload a photo) ---------- */
var CV = {
  'Travel Trip': ['#0284c7', '#1e3a8a', '#38bdf8', '<polygon points="0,200 65,85 135,200" fill="#0f172a" opacity=".45"/><polygon points="60,200 135,65 210,200" fill="#0f172a" opacity=".65"/>'],
  'Project': ['#d97706', '#78350f', '#fbbf24', '<rect x="24" y="34" width="152" height="58" rx="8" fill="#fff" opacity=".18"/><rect x="0" y="138" width="200" height="62" fill="#0f172a" opacity=".45"/>'],
  'Outing': ['#4f46e5', '#312e81', '#a5b4fc', '<polygon points="100,20 25,180 175,180" fill="#a5b4fc" opacity=".24"/><path d="M0,155 Q50,130 100,155 T200,155 L200,200 L0,200 Z" fill="#0f172a" opacity=".6"/>'],
  'Big Purchase': ['#059669', '#064e3b', '#34d399', '<rect x="28" y="105" width="144" height="48" rx="18" fill="#0f172a" opacity=".65"/><circle cx="62" cy="154" r="16" fill="#0f172a"/><circle cx="138" cy="154" r="16" fill="#0f172a"/>']
};
function defCover(t) {
  var c = CV[t] || CV['Travel Trip'];
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + c[0] + '"/><stop offset="1" stop-color="' + c[1] + '"/></linearGradient></defs><rect width="200" height="200" fill="url(#g)"/><circle cx="150" cy="48" r="24" fill="' + c[2] + '" opacity=".85"/>' + c[3] + '</svg>';
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}
function cover(e) { return e._pv || e.cover_url || defCover(e.type); }

/* ---------- time axis: weeks -> months -> quarters -> years, built from today ---------- */
function buckets() {
  var t0 = T0, i, d = 0, x = 0; B = [];
  for (i = 0; i < 8; i++) { B.push({ l: 'W' + (i + 1), sub: md(addD(t0, d)), sc: 'Next 8 weeks', s: d, e: d + 7, w: 64 }); d += 7; }
  var cur = addD(t0, d), nx = new Date(cur.getFullYear(), cur.getMonth() + 1, 1), lab = new Date(cur.getFullYear(), cur.getMonth(), 1), bd = cur;
  if (diff(cur, nx) < 10) { lab = nx; nx = new Date(nx.getFullYear(), nx.getMonth() + 1, 1); }
  for (i = 0; i < 10; i++) {
    B.push({ l: MON[lab.getMonth()], sub: "'" + String(lab.getFullYear()).slice(2), sc: 'Months', s: diff(t0, bd), e: diff(t0, nx), w: 78 });
    bd = nx; lab = nx; nx = new Date(nx.getFullYear(), nx.getMonth() + 1, 1);
  }
  var q = bd;
  for (i = 0; i < 8; i++) {
    var qn = new Date(q.getFullYear(), (Math.floor(q.getMonth() / 3) + 1) * 3, 1);
    B.push({ l: 'Q' + (Math.floor(q.getMonth() / 3) + 1), sub: "'" + String(q.getFullYear()).slice(2), sc: 'Quarters', s: diff(t0, q), e: diff(t0, qn), w: 84 });
    q = qn;
  }
  var y = q;
  for (i = 0; i < 3; i++) {
    var yn = new Date(y.getFullYear() + 1, 0, 1);
    B.push({ l: String(y.getFullYear()) + (i === 2 ? '+' : ''), sub: 'Year', sc: 'Years', s: diff(t0, y), e: diff(t0, yn), w: 96 });
    y = yn;
  }
  B.forEach(function (b) { b.x = x; x += b.w; }); TOT = x;
}
function dpx(d) { if (d <= 0) return 0; for (var i = 0; i < B.length; i++) { var b = B[i]; if (d <= b.e) return b.x + (d - b.s) / (b.e - b.s) * b.w; } return TOT; }
function pxd(x) { if (x <= 0) return 0; for (var i = 0; i < B.length; i++) { var b = B[i]; if (x <= b.x + b.w) return b.s + (x - b.x) / b.w * (b.e - b.s); } return B[B.length - 1].e; }

/* ---------- derived numbers + geometry ---------- */
function compute() {
  T0 = sod(new Date()); buckets();
  E = TP.events.map(function (ev) {
    var ex = by('event_expenses', ev.event_id), sv = by('event_savings', ev.event_id), tk = by('event_tasks', ev.event_id);
    var total = ex.reduce(function (a, x) { return a + num(x.amount); }, 0), saved = sv.reduce(function (a, x) { return a + num(x.amount); }, 0);
    var sd = pd(ev.start_date) || addD(T0, 28), ed = pd(ev.end_date) || sd; if (ed < sd) ed = sd;
    var sD = diff(T0, sd), dur = diff(sd, ed) + 1, lead = num(ev.lead_months);
    var esx = dpx(Math.max(0, sD)), bw = Math.max(MINBAR, dpx(Math.max(0, sD) + dur) - esx);
    var psx = dpx(Math.max(0, sD - lead * 30.4)), prepW = esx - psx, drawPrep = prepW > 16;
    var remaining = Math.max(0, total - saved), monthly = Math.round(remaining / Math.max(1, sD / 30.4));
    return Object.assign({}, ev, {
      total: total, saved: saved, remaining: remaining, monthly: monthly, pct: total > 0 ? Math.min(100, Math.round(saved / total * 100)) : 100,
      sd: sd, ed: ed, sD: sD, dur: dur, esx: esx, bw: bw, psx: psx, prepW: drawPrep ? prepW : 0, tsx: drawPrep ? psx : esx, eex: esx + bw,
      todo: tk.filter(function (t) { return !yes(t.done); }).map(function (t) { return t.text; }).join(' · '), status: ev.status === 'idea' ? 'idea' : 'plan'
    });
  });
  LANES = {};
  TYPES.forEach(function (type) {
    var list = E.filter(function (e) { return e.type === type && (TP.ideas || e.status !== 'idea'); }).sort(function (a, b) { return a.tsx - b.tsx; }), ends = [];
    list.forEach(function (e) { var r = 0; while (ends[r] !== undefined && ends[r] > e.tsx - 6) r++; ends[r] = e.eex + 8; e.row = r; });
    LANES[type] = list;
  });
}
function evOf(id) { for (var i = 0; i < E.length; i++) if (E[i].event_id === id) return E[i]; return null; }

/* ---------- saving: edit locally, send changed rows through the existing `ingest` action ---------- */
function put(t, r) { (Q[t] = Q[t] || {})[r[KEYS[t]]] = r; clearTimeout(timer); timer = setTimeout(function () { flush().catch(function () {}); }, 900); }
function clean(r) { var o = {}; Object.keys(r).forEach(function (k) { if (k[0] !== '_') o[k] = r[k]; }); return o; }
function take() { var tabs = {}, n = 0; Object.keys(Q).forEach(function (t) { var rows = Object.keys(Q[t]).map(function (k) { return clean(Q[t][k]); }); if (rows.length) { tabs[t] = { key: KEYS[t], rows: rows }; n += rows.length; } delete Q[t]; }); return n ? tabs : null; }
function run() {
  var tabs = take(); if (!tabs) return;
  st('Saving…');
  return api('ingest', { tabs: tabs }).then(function () { st('Saved ✓'); }, function (err) {
    Object.keys(tabs).forEach(function (t) { tabs[t].rows.forEach(function (r) { var id = r[KEYS[t]]; Q[t] = Q[t] || {}; if (!Q[t][id]) Q[t][id] = r; }); });
    st('⚠ ' + err.message, 1); throw err;
  });
}
function flush() { clearTimeout(timer); var p = chain.then(run); chain = p.catch(function () {}); return p; }
function addTrip(n) { try { if (n && TRIPS.indexOf(n) < 0) TRIPS.push(n); if (n) KNOWN[n] = 1; } catch (e) {} }
function promote(id) {
  var r = row('events', id); if (!r) return;
  flush().then(function () { return api('plannerPromote', { event_id: id, status: r.status }); })
    .then(function (j) { if (r.status === 'plan') addTrip(j.project_name); }).catch(function (x) { st('⚠ ' + x.message, 1); });
}

/* ---------- load ---------- */
function load() {
  TP.loading = true; TP.err = ''; renderAll();
  api('plannerLoad').then(function (d) {
    Object.keys(KEYS).forEach(function (t) { TP[t] = (d[t] || []).map(function (r) { if (t !== 'event_savings' && !r.active) r.active = 'Y'; return r; }); });
    TP.cash = d.cash; TP.actuals = d.actuals || {}; TP.loaded = true; TP.loading = false;
    TP.events.forEach(function (e) { addTrip(e.status === 'plan' ? (e.project_name || e.name) : ''); });
    renderAll();
  }).catch(function (e) { TP.loading = false; TP.err = e.message; renderAll(); });
}
window.openTrips = function () {
  if (!CFG.url || !CFG.key) { openSetup(); return; }
  mount(); $('home').style.display = 'none'; $('tp').style.display = 'flex';
  if (!TP.loaded && !TP.loading) load(); else renderAll();
};

/* ---------- render: timeline ---------- */
function laneHtml(type) {
  var list = LANES[type] || [], gl = '';
  B.forEach(function (b) { gl += '<i class="tp-gl" style="left:' + (LBL + b.x) + 'px"></i>'; });
  var bars = list.map(function (e) {
    var top = 6 + e.row * ROW, id = esc(e.event_id);
    var pr = e.prepW ? '<div class="tp-pr" data-open="' + id + '" data-id="' + id + '" style="left:' + (LBL + e.psx) + 'px;width:' + e.prepW + 'px;top:' + top + 'px"><b>Get ready</b><span>' + esc(e.todo || 'Nothing left to do') + '</span></div>' : '';
    return pr + '<div class="tp-bar' + (e.status === 'idea' ? ' idea' : '') + '" data-open="' + id + '" data-id="' + id + '" style="left:' + (LBL + e.esx) + 'px;width:' + e.bw + 'px;top:' + top + 'px;--img:url(\'' + esc(cover(e)) + '\')"><i class="tp-grip" title="Drag to move">⠿</i><b>' + esc(e.name) + '</b><small>' + md(e.sd) + (e.dur > 1 ? ' – ' + md(e.ed) : '') + '</small><span class="tp-pg" style="--p:' + e.pct + '"></span></div>';
  }).join('');
  return '<div class="tp-lane" data-t="' + type + '"><div class="tp-ll"><i>' + TI[type] + '</i><small>' + LS[type] + '</small></div>' + gl + bars + '</div>';
}
function renderTL() {
  var p = g('tpTL'), sc = g('tpScroll'), keep = sc ? sc.scrollLeft : 0, axis = '';
  if (TP.loading) { p.innerHTML = '<div class="tp-empty">Loading your plans…</div>'; return; }
  if (TP.err) { p.innerHTML = '<div class="tp-empty"><b>Couldn’t load the planner</b>' + esc(TP.err) + '<br><br><button class="tp-chip" data-a="reload">Try again</button></div>'; return; }
  var groups = [];
  B.forEach(function (b) { var l = groups[groups.length - 1]; if (l && l.sc === b.sc) l.w += b.w; else groups.push({ sc: b.sc, x: b.x, w: b.w }); });
  groups.forEach(function (q) { axis += '<div class="tp-sc" style="left:' + (LBL + q.x) + 'px;width:' + q.w + 'px">' + q.sc + '</div>'; });
  B.forEach(function (b) { axis += '<div class="tp-bk" style="left:' + (LBL + b.x) + 'px;width:' + b.w + 'px">' + b.l + '<small>' + b.sub + '</small></div>'; });
  var shown = E.filter(function (e) { return TP.ideas || e.status !== 'idea'; }).length;
  p.innerHTML = '<div class="tp-ph"><b>Timeline</b><small>' + shown + ' on the board</small><span class="tp-sp"></span><button class="tp-arr" data-a="rw" aria-label="Scroll left">‹</button><button class="tp-arr" data-a="fw" aria-label="Scroll right">›</button><button class="tp-arr" data-a="reload" aria-label="Refresh">↻</button></div>' +
    '<div class="tp-scroll" id="tpScroll"><div class="tp-inner" style="width:' + (LBL + TOT) + 'px"><div class="tp-axis">' + axis + '</div>' + TYPES.map(laneHtml).join('') + '</div></div>';
  sc = g('tpScroll'); sc.scrollLeft = keep; sc.onscroll = function () { cancelAnimationFrame(raf); raf = requestAnimationFrame(sizeLanes); };
  sizeLanes();
}
function sizeLanes() {
  var sc = g('tpScroll'); if (!sc) return;
  var l = sc.scrollLeft - LBL, r = l + sc.clientWidth;
  sc.querySelectorAll('.tp-lane').forEach(function (L) {
    var mx = -1; (LANES[L.dataset.t] || []).forEach(function (e) { if (e.tsx < r && e.eex > l) mx = Math.max(mx, e.row); });
    L.style.height = (mx < 0 ? 34 : (mx + 1) * ROW + 10) + 'px';
  });
}

/* ---------- render: plan cards ---------- */
function card(e) {
  var yr = e.sd.getFullYear() !== T0.getFullYear() ? " '" + String(e.sd.getFullYear()).slice(2) : '';
  return '<div class="tp-card' + (e.status === 'idea' ? ' idea' : '') + '" data-t="' + esc(e.type) + '" data-open="' + esc(e.event_id) + '" style="--p:' + e.pct + '"><div class="tp-ci" style="--img:url(\'' + esc(cover(e)) + '\')"><span class="tp-db">' + md(e.sd) + yr + '</span><b>' + esc(e.name) + '</b><small>' + fmt(e.total) + ' total</small><span class="tp-mo">' + (e.remaining > 0 ? fmt(e.monthly) + '/mo to save' : 'Fully funded ✓') + '</span></div></div>';
}
function renderPL() {
  var p = g('tpPL'); if (TP.loading || TP.err) { p.innerHTML = ''; return; }
  var plans = E.filter(function (e) { return e.status === 'plan'; }).sort(function (a, b) { return a.sD - b.sD; });
  var ideas = E.filter(function (e) { return e.status === 'idea'; }).sort(function (a, b) { return a.sD - b.sD; });
  var mo = plans.reduce(function (a, e) { return a + e.monthly; }, 0), h = '<div class="tp-ph"><b>Plans' + (TP.ideas ? ' & ideas' : '') + '</b><small>' + plans.length + ' planned</small><span class="tp-sp"></span><small>' + fmt(mo) + '/mo</small></div><div class="tp-list">';
  if (!E.length) h += '<div class="tp-empty"><b>Nothing here yet</b>Tap ＋ New to add a trip, project, outing, or big purchase.</div>';
  else {
    h += '<div class="tp-sech"><span>Plans</span><span>count toward monthly savings</span></div>' + (plans.length ? '<div class="tp-grid">' + plans.map(card).join('') + '</div>' : '<div class="tp-empty">No plans yet. Open an idea and make it a plan.</div>');
    if (TP.ideas) h += '<div class="tp-sech"><span>Ideas</span><span>not counted</span></div>' + (ideas.length ? '<div class="tp-grid">' + ideas.map(card).join('') + '</div>' : '<div class="tp-empty">No ideas yet.</div>');
    else if (ideas.length) h += '<div class="tp-sech"><span>' + ideas.length + ' idea' + (ideas.length > 1 ? 's' : '') + ' hidden</span><span>turn on Ideas at the top</span></div>';
  }
  p.innerHTML = h + '</div>';
}

/* ---------- render: monthly cashflow ---------- */
function renderCF() {
  var p = g('tpCF'); if (TP.loading || TP.err || !TP.cash) { p.innerHTML = ''; return; }
  var c = TP.cash, w = TP.win, inc = num(c.income[w]), bil = num(c.bills[w]), extra = Math.max(0, inc - bil), ret = Math.max(0, num(c.retirement));
  var plans = E.filter(function (e) { return e.status === 'plan'; }), ev = plans.reduce(function (a, e) { return a + e.monthly; }, 0);
  var committed = ret + ev, short = Math.max(0, committed - extra), room = Math.max(0, extra - committed), mx = Math.max(extra, committed, 100);
  var pc = function (n) { return (n / mx * 100).toFixed(2) + '%'; }, evIn = Math.max(0, Math.min(ev, extra - ret));
  var h = '<div class="tp-ph"><b>Monthly cashflow</b><span class="tp-sp"></span><small>Avg per month</small></div><div class="tp-cf"><div class="tp-win">' +
    ['3M', '6M', '12M'].map(function (k) { return '<button data-win="' + k + '"' + (k === w ? ' class="on"' : '') + '>' + k + '</button>'; }).join('') + '</div>' +
    '<div class="tp-cr"><label><span>Extra cash after bills</span><b>' + fmt(extra) + '</b></label><div class="tp-track"><i class="tp-s-extra" style="width:' + pc(extra) + '"></i></div></div>' +
    '<div class="tp-cr"><label><span>What you’ve committed to</span><b>' + fmt(committed) + '</b></label><div class="tp-track"><i class="tp-s-ret" style="width:' + pc(Math.min(ret, mx)) + '"></i><i class="tp-s-ev" style="width:' + pc(evIn) + '"></i><i class="tp-s-sp" style="width:' + pc(short) + '"></i><b class="tp-mk" style="left:' + pc(extra) + '" title="Extra cash"></b></div>' +
    (short > 0 ? '<div class="tp-call">Find ' + fmt(short) + ' per month<small>Plans and retirement need more than your extra cash. Push a date out, trim a budget, or move one to Ideas.</small></div>' : '<div class="tp-call ok">' + fmt(room) + ' per month to spare<small>Everything planned fits inside your extra cash.</small></div>') + '</div>' +
    '<div class="tp-lg"><span><i style="background:var(--green)"></i>Extra cash</span><span><i style="background:var(--purple)"></i>Retirement</span><span><i style="background:var(--blue)"></i>Planned events</span><span><i style="background:var(--tp-warn)"></i>Shortfall</span></div>' +
    '<div class="tp-fl"><span>Income</span><span>' + fmt(inc) + '</span></div><div class="tp-fl"><span>Bills</span><span>' + fmt(bil) + '</span></div><div class="tp-fl"><span>Retirement</span><span>' + fmt(ret) + '</span></div>' +
    plans.sort(function (a, b) { return b.monthly - a.monthly; }).map(function (e) { return '<div class="tp-fl"><span>' + esc(e.name) + '</span><span>' + fmt(e.monthly) + '</span></div>'; }).join('') +
    '<p><button class="tp-chip" data-a="edit">' + (TP.edit ? 'Cancel' : 'Edit these numbers') + '</button></p>';
  if (TP.edit) h += '<div class="tp-ed"><div><label>Income / mo</label><input id="tpInc" type="number" inputmode="decimal" value="' + inc + '"></div><div><label>Bills / mo</label><input id="tpBil" type="number" inputmode="decimal" value="' + bil + '"></div><div><label>Retirement / mo</label><input id="tpRet" type="number" inputmode="decimal" value="' + ret + '"></div><div><label>&nbsp;</label><button class="tp-chip plan" data-a="savecash" style="width:100%">Save for ' + w + '</button></div></div>';
  if (c.dummy) h += '<p class="tp-note">These are placeholder numbers until the real forecast math is connected.</p>';
  p.innerHTML = h + '</div>';
}

/* ---------- render: event detail modal ---------- */
function renderModal() {
  var m = g('tpm'), e = E.length && TP.sel ? evOf(TP.sel) : null;
  if (!e) { m.className = ''; m.innerHTML = ''; return; }
  var mb = m.querySelector('.tp-mb'), top = mb ? mb.scrollTop : 0, id = esc(e.event_id), act = TP.actuals[e.project_name || e.name];
  var ex = by('event_expenses', e.event_id).sort(function (a, b) { return num(a.offset_days) - num(b.offset_days); });
  var tk = by('event_tasks', e.event_id).sort(function (a, b) { return num(a.offset_days) - num(b.offset_days); });
  var dy = by('event_days', e.event_id), pk = by('event_packing', e.event_id), sv = by('event_savings', e.event_id);
  var open = tk.filter(function (t) { return !yes(t.done); }), soon = open.filter(function (t) { return diff(T0, addD(e.sd, num(t.offset_days))) <= 14; });
  var packed = pk.filter(function (x) { return yes(x.packed); }).length;
  var head = '<div class="tp-mh"><button class="tp-x" data-a="close" aria-label="Close">×</button><div class="tp-cv" data-a="cover" title="Change photo" style="--img:url(\'' + esc(cover(e)) + '\')"><span>📷</span></div>' +
    '<div class="tp-mt"><input class="tp-name" data-f="name" value="' + esc(e.name) + '" aria-label="Name"><div class="tp-meta"><select data-f="type">' + TYPES.map(function (t) { return '<option' + (t === e.type ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select><button class="tp-chip' + (e.status === 'plan' ? ' plan' : '') + '" data-a="status">' + (e.status === 'plan' ? '✓ Plan' : '💡 Idea') + '</button></div>' +
    '<div class="tp-meta"><input type="date" data-f="start_date" value="' + iso(e.sd) + '"><input type="date" data-f="end_date" value="' + iso(e.ed) + '"><select data-f="lead_months">' + [0, 1, 2, 3, 4, 6, 9, 12].map(function (n) { return '<option value="' + n + '"' + (n === num(e.lead_months) ? ' selected' : '') + '>Prep ' + n + ' mo</option>'; }).join('') + '</select></div></div>' +
    '<div class="tp-fund"><b>' + fmt(e.saved) + '</b> saved of ' + fmt(e.total) + ' · ' + e.pct + '%<div class="tp-bar2"><span style="width:' + e.pct + '%"></span></div><small>' + (e.remaining > 0 ? fmt(e.monthly) + ' a month gets you there' : 'Fully funded') + '</small></div></div>';
  var tabs = '<div class="tp-tabs">' + [['p', 'Purchases', kfmt(e.saved) + ' / ' + kfmt(e.total)], ['s', 'Schedule', soon.length ? soon.length + ' due soon' : open.length + ' to do'], ['k', 'Packing', packed + '/' + pk.length + ' packed']].map(function (t) { return '<button data-tab="' + t[0] + '"' + (TP.tab === t[0] ? ' class="on"' : '') + '><b>' + t[1] + '</b>' + t[2] + '</button>'; }).join('') + '</div>';
  var body = '';
  if (TP.tab === 'p') {
    body = (ex.length ? ex.map(function (x) {
      return '<div class="tp-r' + (yes(x.paid) ? ' done' : '') + '"><input type="checkbox" data-a="paid" data-id="' + esc(x.expense_id) + '"' + (yes(x.paid) ? ' checked' : '') + ' aria-label="Paid"><div class="t">' + esc(x.name) + '<small>' + offLabel(x.offset_days) + ' · ' + md(addD(e.sd, num(x.offset_days))) + '</small></div><span class="a">' + fmt(num(x.amount)) + '</span><button class="d" data-a="delx" data-id="' + esc(x.expense_id) + '" aria-label="Remove">✕</button></div>';
    }).join('') : '<div class="tp-empty">No purchases yet.</div>') +
      '<div class="tp-f"><input id="tpXn" placeholder="What to buy"><input id="tpXa" type="number" inputmode="decimal" placeholder="$" style="flex:0 1 80px"><select id="tpXo">' + offOpts(-30) + '</select><button data-a="addx">Add</button></div>' +
      '<div class="tp-sech" style="margin-top:20px"><span>Money</span></div><div class="tp-fl"><span>Planned total</span><span>' + fmt(e.total) + '</span></div><div class="tp-fl"><span>Saved so far</span><span>' + fmt(e.saved) + '</span></div><div class="tp-fl"><span>Still to find</span><span>' + fmt(e.remaining) + '</span></div>' +
      (act !== undefined ? '<div class="tp-fl"><span>Spent so far (ledger, tagged “' + esc(e.project_name || e.name) + '”)</span><span>' + fmt(act) + '</span></div>' : '') +
      '<div class="tp-f"><input id="tpSv" type="number" inputmode="decimal" placeholder="Add savings (negative to undo)"><button data-a="addsav">Add savings</button></div>' +
      (sv.length ? '<p class="tp-note">Last: ' + sv.slice(-3).reverse().map(function (s) { return fmt(num(s.amount)) + ' on ' + esc(s.date || '') ; }).join(' · ') + '</p>' : '');
  } else if (TP.tab === 's') {
    body = '<div class="tp-sub"><button data-sub="prep"' + (TP.sub === 'prep' ? ' class="on"' : '') + '>Leading up</button><button data-sub="days"' + (TP.sub === 'days' ? ' class="on"' : '') + '>Event days</button></div>';
    if (TP.sub === 'prep') {
      body += (tk.length ? tk.map(function (t) {
        var due = addD(e.sd, num(t.offset_days)), late = !yes(t.done) && diff(T0, due) <= 14;
        return '<div class="tp-r' + (yes(t.done) ? ' done' : '') + (late ? ' soon' : '') + '"><input type="checkbox" data-a="done" data-id="' + esc(t.task_id) + '"' + (yes(t.done) ? ' checked' : '') + ' aria-label="Done"><div class="t">' + esc(t.text) + '<small>' + offLabel(t.offset_days) + ' · by ' + md(due) + (late ? (diff(T0, due) < 0 ? ' · overdue' : ' · due soon') : '') + '</small></div><button class="d" data-a="delt" data-id="' + esc(t.task_id) + '" aria-label="Remove">✕</button></div>';
      }).join('') : '<div class="tp-empty">No prep tasks yet.</div>') + '<div class="tp-f"><input id="tpTt" placeholder="New to-do"><select id="tpTo">' + offOpts(-14) + '</select><button data-a="addt">Add</button></div>';
    } else {
      var nums = {}; dy.forEach(function (d) { nums[num(d.day_no) || 1] = 1; }); var ks = Object.keys(nums).map(Number).sort(function (a, b) { return a - b; });
      body += (ks.length ? ks.map(function (n) {
        return '<div class="tp-dayh">Day ' + n + ' · ' + WD[addD(e.sd, n - 1).getDay()] + ' ' + md(addD(e.sd, n - 1)) + '</div>' + dy.filter(function (d) { return (num(d.day_no) || 1) === n; }).sort(function (a, b) { return tmin(a.time) - tmin(b.time) || num(a.sort) - num(b.sort); }).map(function (d) {
          return '<div class="tp-r"><span class="a" style="width:72px;font-size:12px">' + esc(d.time || '') + '</span><div class="t">' + esc(d.activity) + '</div><button class="d" data-a="deld" data-id="' + esc(d.item_id) + '" aria-label="Remove">✕</button></div>';
        }).join('');
      }).join('') : '<div class="tp-empty">No event-day plans yet.</div>') +
        '<div class="tp-f"><select id="tpDd">' + Array.apply(null, Array(ks.length ? ks[ks.length - 1] + 1 : 1)).map(function (_, i) { return '<option value="' + (i + 1) + '">Day ' + (i + 1) + '</option>'; }).join('') + '</select><input id="tpDt" placeholder="9:00 AM" style="flex:0 1 90px"><input id="tpDa" placeholder="What’s happening"><button data-a="addd">Add</button></div>';
    }
  } else {
    var ppl = []; pk.forEach(function (x) { if (ppl.indexOf(x.person) < 0) ppl.push(x.person); });
    if (ppl.indexOf(TP.packer) < 0) TP.packer = ppl[0] || '';
    body = '<div class="tp-pp">' + ppl.map(function (n) { var l = pk.filter(function (x) { return x.person === n; }); return '<button data-pick="' + esc(n) + '"' + (n === TP.packer ? ' class="on"' : '') + '>' + esc(n) + ' ' + l.filter(function (x) { return yes(x.packed); }).length + '/' + l.length + '</button>'; }).join('') + '</div>';
    if (TP.packer) body += pk.filter(function (x) { return x.person === TP.packer; }).sort(function (a, b) { return num(a.sort) - num(b.sort); }).map(function (x) {
      return '<div class="tp-r' + (yes(x.packed) ? ' done' : '') + '"><input type="checkbox" data-a="packed" data-id="' + esc(x.pack_id) + '"' + (yes(x.packed) ? ' checked' : '') + ' aria-label="Packed"><div class="t">' + esc(x.item) + '</div><button class="d" data-a="delk" data-id="' + esc(x.pack_id) + '" aria-label="Remove">✕</button></div>';
    }).join('') + '<div class="tp-f"><input id="tpKi" placeholder="Add an item for ' + esc(TP.packer) + '"><button data-a="addk">Add</button></div>';
    body += '<div class="tp-f"><input id="tpKp" placeholder="Add a person"><button data-a="addp">Add person</button></div>';
  }
  body += '<div class="tp-del"><button data-a="del">Remove from planner</button></div>';
  m.className = 'on'; m.innerHTML = '<div class="tp-m" role="dialog" aria-label="' + esc(e.name) + '" data-id="' + id + '">' + head + tabs + '<div class="tp-mb">' + body + '</div></div>';
  mb = m.querySelector('.tp-mb'); if (mb) mb.scrollTop = top;
}

/* ---------- render: everything ---------- */
function summary() {
  var pl = E.filter(function (e) { return e.status === 'plan'; }), mo = pl.reduce(function (a, e) { return a + e.monthly; }, 0);
  var s = pl.length ? pl.length + (pl.length > 1 ? ' plans · ' : ' plan · ') + fmt(mo) + '/mo' : 'Nothing planned yet';
  try { localStorage.setItem('fin_tp_sum', s); } catch (x) {} var h = g('htrips'); if (h) h.textContent = s;
}
function renderAll() {
  if (!g('tp')) return;
  if (TP.loaded) compute(); else { T0 = sod(new Date()); buckets(); E = []; LANES = {}; }
  g('tpBody').dataset.v = TP.view; g('tpSw').classList.toggle('on', TP.ideas); g('tpIdeas').checked = TP.ideas;
  g('tpSeg').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === TP.view); });
  renderTL(); renderPL(); renderCF(); renderModal(); if (TP.loaded) summary();
}

/* ---------- create / edit actions ---------- */
function openNew() {
  var n = g('tpn');
  n.innerHTML = '<div class="tp-n" role="dialog" aria-label="New event"><b style="font-size:17px">New event</b><label>Name</label><input id="nName" placeholder="Summer concert" autocomplete="off"><div class="row2"><div><label>Type</label><select id="nType">' + TYPES.map(function (t) { return '<option>' + t + '</option>'; }).join('') + '</select></div><div><label>Is it a plan or an idea?</label><select id="nStat"><option value="plan">Plan</option><option value="idea">Idea</option></select></div></div>' +
    '<div class="row2"><div><label>Weeks from now</label><input id="nWeeks" type="number" inputmode="numeric" value="16"></div><div><label>Budget</label><input id="nBud" type="number" inputmode="decimal" value="1000"></div></div><label>Months of prep</label><input id="nLead" type="number" inputmode="numeric" value="3"><div class="bt"><button class="x" data-a="ncancel">Cancel</button><button class="go" data-a="ncreate">Add event</button></div></div>';
  n.className = 'on'; setTimeout(function () { var f = g('nName'); if (f) f.focus(); }, 50);
}
function createEvent() {
  var name = val('nName'); if (!name) { g('nName').focus(); return; }
  var type = val('nType'), status = val('nStat'), weeks = Math.max(1, num(val('nWeeks')) || 16), bud = Math.max(0, num(val('nBud'))), lead = Math.max(0, num(val('nLead')));
  var start = addD(T0, Math.round(weeks * 7)), len = { 'Travel Trip': 5, 'Project': 3, 'Outing': 1, 'Big Purchase': 1 }[type] || 1, id = uid('EV'), off = -Math.round(lead * 30.4);
  var ev = { event_id: id, active: 'Y', name: name, title: '', type: type, status: status, start_date: iso(start), end_date: iso(addD(start, len - 1)), lead_months: lead, cover_url: '', project_name: name, notes: '', created_at: iso(T0) };
  var rows = [['events', ev],
    ['event_expenses', { expense_id: uid('XP'), event_id: id, active: 'Y', name: 'Main budget', amount: bud, offset_days: off, paid: 'N', paid_date: '', ledger_base_id: '' }],
    ['event_tasks', { task_id: uid('TK'), event_id: id, active: 'Y', text: 'Lock in reservations & tickets', offset_days: off, done: 'N', done_at: '' }],
    ['event_days', { item_id: uid('DY'), event_id: id, active: 'Y', day_no: 1, time: '9:00 AM', activity: 'Main event', sort: 0 }],
    ['event_packing', { pack_id: uid('PK'), event_id: id, active: 'Y', person: 'Stephen', item: 'Wallet, keys & charger', packed: 'N', sort: 0 }],
    ['event_packing', { pack_id: uid('PK'), event_id: id, active: 'Y', person: 'Alexa', item: 'Day bag & essentials', packed: 'N', sort: 0 }]];
  rows.forEach(function (p) { TP[p[0]].push(p[1]); put(p[0], p[1]); });
  g('tpn').className = ''; g('tpn').innerHTML = ''; TP.sel = id; TP.tab = 'p'; renderAll();
  if (status === 'plan') promote(id); else flush().catch(function () {});
  st('Added “' + name + '”');
}
function removeRow(t, id) { var r = row(t, id); if (!r) return; if (t !== 'event_savings') r.active = 'N'; put(t, r); TP[t] = TP[t].filter(function (x) { return x !== r; }); }
function act(a, id) {
  var e = TP.sel ? row('events', TP.sel) : null, r;
  if (a === 'close') { TP.sel = null; return renderAll(); }
  if (a === 'cover') return g('tpFile').click();
  if (a === 'status' && e) { e.status = e.status === 'plan' ? 'idea' : 'plan'; put('events', e); renderAll(); st(e.status === 'plan' ? 'Now a plan' : 'Moved to ideas'); if (e.status === 'plan') promote(e.event_id); else flush().then(function () { return api('plannerPromote', { event_id: e.event_id, status: 'idea' }); }).catch(function () {}); return; }
  if (a === 'paid' && (r = row('event_expenses', id))) { r.paid = yes(r.paid) ? 'N' : 'Y'; r.paid_date = yes(r.paid) ? iso(T0) : ''; put('event_expenses', r); }
  else if (a === 'done' && (r = row('event_tasks', id))) { r.done = yes(r.done) ? 'N' : 'Y'; r.done_at = yes(r.done) ? iso(T0) : ''; put('event_tasks', r); }
  else if (a === 'packed' && (r = row('event_packing', id))) { r.packed = yes(r.packed) ? 'N' : 'Y'; put('event_packing', r); }
  else if (a === 'delx') removeRow('event_expenses', id);
  else if (a === 'delt') removeRow('event_tasks', id);
  else if (a === 'deld') removeRow('event_days', id);
  else if (a === 'delk') removeRow('event_packing', id);
  else if (a === 'addx' && e) { var n = val('tpXn'); if (!n) return g('tpXn').focus(); r = { expense_id: uid('XP'), event_id: e.event_id, active: 'Y', name: n, amount: num(val('tpXa')), offset_days: num(val('tpXo')), paid: 'N', paid_date: '', ledger_base_id: '' }; TP.event_expenses.push(r); put('event_expenses', r); }
  else if (a === 'addt' && e) { var tx = val('tpTt'); if (!tx) return g('tpTt').focus(); r = { task_id: uid('TK'), event_id: e.event_id, active: 'Y', text: tx, offset_days: num(val('tpTo')), done: 'N', done_at: '' }; TP.event_tasks.push(r); put('event_tasks', r); }
  else if (a === 'addd' && e) { var ac = val('tpDa'); if (!ac) return g('tpDa').focus(); r = { item_id: uid('DY'), event_id: e.event_id, active: 'Y', day_no: num(val('tpDd')) || 1, time: val('tpDt'), activity: ac, sort: by('event_days', e.event_id).length }; TP.event_days.push(r); put('event_days', r); }
  else if (a === 'addk' && e && TP.packer) { var it = val('tpKi'); if (!it) return g('tpKi').focus(); r = { pack_id: uid('PK'), event_id: e.event_id, active: 'Y', person: TP.packer, item: it, packed: 'N', sort: by('event_packing', e.event_id).length }; TP.event_packing.push(r); put('event_packing', r); }
  else if (a === 'addp' && e) { var pn = val('tpKp'); if (!pn) return g('tpKp').focus(); r = { pack_id: uid('PK'), event_id: e.event_id, active: 'Y', person: pn, item: 'Essentials & ID', packed: 'N', sort: 0 }; TP.event_packing.push(r); put('event_packing', r); TP.packer = pn; }
  else if (a === 'addsav' && e) { var am = num(val('tpSv')); if (!am) return g('tpSv').focus(); r = { saving_id: uid('SV'), event_id: e.event_id, date: iso(T0), amount: am, source: 'manual', note: '' }; TP.event_savings.push(r); put('event_savings', r); }
  else if (a === 'del' && e) { if (!confirm('Remove “' + e.name + '” from the planner? Its rows stay in the sheet, marked inactive.')) return; e.active = 'N'; put('events', e); TP.events = TP.events.filter(function (x) { return x !== e; }); TP.sel = null; flush().catch(function () {}); }
  renderAll();
}
function upCover(file) {
  var id = TP.sel, r = id && row('events', id); if (!file || !r) return;
  st('Resizing photo…');
  var rd = new FileReader(); rd.onload = function () {
    var img = new Image(); img.onload = function () {
      var s = Math.min(1, 800 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      var url = c.toDataURL('image/jpeg', 0.82); r._pv = url; renderAll(); st('Uploading photo…');
      flush().then(function () { return api('plannerCover', { event_id: id, mime: 'image/jpeg', data: url.split(',')[1] }); })
        .then(function (j) { r.cover_url = j.cover_url; st('Photo saved ✓'); }).catch(function (x) { r._pv = ''; renderAll(); st('⚠ ' + x.message, 1); });
    }; img.onerror = function () { st('⚠ Couldn’t read that image', 1); }; img.src = rd.result;
  }; rd.readAsDataURL(file);
}
function saveCash() {
  var w = TP.win, inc = num(val('tpInc')), bil = num(val('tpBil')), ret = num(val('tpRet'));
  TP.cash.income[w] = inc; TP.cash.bills[w] = bil; TP.cash.retirement = ret; TP.edit = false; renderAll(); st('Saving…');
  api('plannerSetting', { key: 'planner_income_' + w, value: inc }).then(function () { return api('plannerSetting', { key: 'planner_bills_' + w, value: bil }); })
    .then(function () { return api('plannerSetting', { key: 'planner_retirement_monthly', value: ret }); }).then(function () { st('Saved ✓'); }).catch(function (x) { st('⚠ ' + x.message, 1); });
}

/* ---------- drag a bar to a new date (grab the ⠿ handle) ---------- */
function dragStart(e) {
  var grip = e.target.closest('.tp-grip'); if (!grip) return;
  var bar = grip.closest('.tp-bar'), ev = evOf(bar.dataset.id), sc = g('tpScroll'); if (!ev) return;
  DR = { ev: ev, x: e.clientX, sx: sc.scrollLeft, moved: false, nd: Math.max(0, ev.sD), els: sc.querySelectorAll('[data-id="' + bar.dataset.id + '"]') };
  try { grip.setPointerCapture(e.pointerId); } catch (x) {} e.preventDefault();
}
function dragMove(e) {
  if (!DR) return;
  var sc = g('tpScroll'), dx = e.clientX - DR.x + (sc.scrollLeft - DR.sx); if (Math.abs(dx) > 4) DR.moved = true;
  DR.nd = Math.max(0, Math.round(pxd(DR.ev.esx + dx))); DR.els.forEach(function (el) { el.style.transform = 'translateX(' + dx + 'px)'; el.style.zIndex = 8; });
  var d = addD(T0, DR.nd), lbl = g('tpDrop'); lbl.style.display = 'block'; lbl.textContent = 'Moves to ' + WD[d.getDay()] + ' ' + md(d);
}
function dragEnd() {
  if (!DR) return; var d = DR; DR = null; g('tpDrop').style.display = 'none';
  d.els.forEach(function (el) { el.style.transform = ''; el.style.zIndex = ''; });
  if (!d.moved) return; noClick = Date.now();
  var r = row('events', d.ev.event_id), ns = addD(T0, d.nd); if (!r || d.nd === Math.max(0, d.ev.sD)) return;
  r.start_date = iso(ns); r.end_date = iso(addD(ns, d.ev.dur - 1)); put('events', r); renderAll(); st('Moved to ' + md(ns));
}

/* ---------- wire up ---------- */
function mount() {
  if (g('tp')) return;
  var d = document.createElement('div'); d.id = 'tp';
  d.innerHTML = '<div class="tp-hd"><button class="tp-ic" id="tpHome" aria-label="Home">⌂</button><b>Trips &amp; Events</b><span class="tp-sp"></span><label class="tp-sw" id="tpSw"><input type="checkbox" id="tpIdeas">Ideas</label><button class="tp-add" id="tpNew">＋ New</button></div>' +
    '<div class="tp-seg" id="tpSeg"><button data-v="tl" class="on">Timeline</button><button data-v="pl">Plans</button><button data-v="cf">Cash</button></div>' +
    '<div class="tp-body" id="tpBody" data-v="tl"><section class="tp-p" id="tpTL"></section><section class="tp-p" id="tpPL"></section><section class="tp-p" id="tpCF"></section></div><div class="tp-drop" id="tpDrop"></div><input type="file" accept="image/*" id="tpFile" hidden>';
  document.body.appendChild(d);
  var m = document.createElement('div'); m.id = 'tpm'; document.body.appendChild(m);
  var n = document.createElement('div'); n.id = 'tpn'; document.body.appendChild(n);
  g('tpHome').onclick = function () { showHome(); };
  g('tpIdeas').onchange = function () { TP.ideas = this.checked; renderAll(); };
  g('tpNew').onclick = function () { if (TP.loaded) openNew(); };
  g('tpSeg').onclick = function (e) { var b = e.target.closest('button'); if (b) { TP.view = b.dataset.v; renderAll(); } };
  g('tpFile').onchange = function () { var f = this.files[0]; this.value = ''; upCover(f); };
  d.addEventListener('click', function (e) {
    var t = e.target, a = t.closest('[data-a]'), w = t.closest('[data-win]'), o = t.closest('[data-open]');
    if (a) { var k = a.dataset.a, sc = g('tpScroll'); if (k === 'rw') sc.scrollBy({ left: -sc.clientWidth * 0.7, behavior: 'smooth' }); else if (k === 'fw') sc.scrollBy({ left: sc.clientWidth * 0.7, behavior: 'smooth' }); else if (k === 'reload') { flush().then(load).catch(function () {}); } else if (k === 'edit') { TP.edit = !TP.edit; renderCF(); } else if (k === 'savecash') saveCash(); return; }
    if (w) { TP.win = w.dataset.win; TP.edit = false; renderCF(); return; }
    if (o && Date.now() - noClick > 300) { TP.sel = o.dataset.open; TP.tab = 'p'; TP.sub = 'prep'; renderModal(); }
  });
  d.addEventListener('pointerdown', dragStart); d.addEventListener('pointermove', dragMove); d.addEventListener('pointerup', dragEnd); d.addEventListener('pointercancel', dragEnd);
  m.addEventListener('click', function (e) {
    var t = e.target; if (t === m) return act('close');
    var a = t.closest('[data-a]'); if (a && a.type !== 'checkbox') return act(a.dataset.a, a.dataset.id);
    var tb = t.closest('[data-tab]'); if (tb) { TP.tab = tb.dataset.tab; return renderModal(); }
    var sb = t.closest('[data-sub]'); if (sb) { TP.sub = sb.dataset.sub; return renderModal(); }
    var pk = t.closest('[data-pick]'); if (pk) { TP.packer = pk.dataset.pick; renderModal(); }
  });
  m.addEventListener('change', function (e) {
    var t = e.target;
    if (t.type === 'checkbox' && t.dataset.a) return act(t.dataset.a, t.dataset.id);
    var f = t.dataset.f, r = row('events', TP.sel); if (!f || !r) return;
    var v = t.value; if ((f === 'start_date' || f === 'end_date') && !pd(v)) return renderModal();
    if (f === 'lead_months') v = num(v); if (f === 'name') { v = v.trim() || r.name; }
    r[f] = v; if (f === 'start_date' && (!r.end_date || r.end_date < v)) r.end_date = v; if (f === 'end_date' && v < r.start_date) r.end_date = r.start_date;
    put('events', r); renderAll();
  });
  m.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.closest('.tp-f') && e.target.tagName === 'INPUT') { var b = e.target.closest('.tp-f').querySelector('button'); if (b) b.click(); } });
  n.addEventListener('click', function (e) { var a = e.target.closest('[data-a]'); if (e.target === n || (a && a.dataset.a === 'ncancel')) { n.className = ''; n.innerHTML = ''; } else if (a && a.dataset.a === 'ncreate') createEvent(); });
  n.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') createEvent(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && g('tp') && g('tp').style.display !== 'none') { if (g('tpn').className) { g('tpn').className = ''; } else if (TP.sel) act('close'); } });
  window.addEventListener('resize', function () { if (g('tp') && g('tp').style.display !== 'none') sizeLanes(); });
}
try { var cached = localStorage.getItem('fin_tp_sum'), hh = document.getElementById('htrips'); if (cached && hh) hh.textContent = cached; } catch (e) {}
})();
