/* ============================================================================
   MOTEUR DE CALCUL du dashboard : récupération des données + probabilités.
   Partagé entre la page (navigateur) et archive.js (GitHub Actions).
   Aucune clé d'API n'est nécessaire ici. Tout est public.
   ========================================================================== */
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.Moteur = f(); })(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const J = 864e5;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const moy = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
const jour = t => new Date(t).toISOString().slice(0, 10);
/* transforme une valeur en note de -1 (défavorable) à +1 (favorable) */
const note = (x, neg, pos) => x == null || !isFinite(x) ? null : clamp((x - (neg + pos) / 2) / ((pos - neg) / 2), -1, 1);

/* ---------- 1. RÉCUPÉRATION ---------- */
async function get(url, ms = 25000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'délai dépassé' : e.message); }
  finally { clearTimeout(t); }
}
const SPOT = ['https://data-api.binance.vision', 'https://api.binance.com'];
async function bougies(sym, debut) {
  let err;
  for (const h of SPOT) try {
    const req = [];
    for (let s = debut; s < Date.now(); s += 1000 * J) req.push(get(`${h}/api/v3/klines?symbol=${sym}&interval=1d&startTime=${s}&limit=1000`));
    const m = new Map(); (await Promise.all(req)).flat().forEach(k => m.set(k[0], k));
    const k = [...m.values()].sort((a, b) => a[0] - b[0]); if (k.length < 100) throw new Error('historique trop court');
    const live = +k[k.length - 1][4], clos = k.filter(x => x[6] < Date.now());
    return { t: clos.map(x => x[0]), h: clos.map(x => +x[2]), l: clos.map(x => +x[3]), c: clos.map(x => +x[4]), prix: live };
  } catch (e) { err = e; }
  throw err;
}
const DEBUT = { BTC: Date.UTC(2017, 7, 17), ETH: Date.UTC(2017, 7, 17), SOL: Date.UTC(2020, 7, 11) };
const etfLocal = a => { const l = ((globalThis.ETF || {}).s || {})[a]; return l && l.length > 4 ? l.map(x => [x[0] * J, x[1], x[2], x[3]]) : null; };
const SRC = {
  bougies: a => bougies(a + 'USDT', DEBUT[a]),
  or: () => bougies('PAXGUSDT', Date.UTC(2020, 7, 28)),
  mvrv: async a => {
    if (a === 'SOL') return null;
    const d = await get(`https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=${a.toLowerCase()}&metrics=CapMVRVCur,PriceUSD&frequency=1d&page_size=10000&start_time=2017-01-01`);
    return d.data.filter(x => x.CapMVRVCur).map(x => [Date.parse(x.time.slice(0, 10)), +x.CapMVRVCur, +x.PriceUSD]);
  },
  stables: async () => (await get('https://stablecoins.llama.fi/stablecoincharts/all')).filter(x => +x.date > 1483228800).map(x => [+x.date * 1000, x.totalCirculatingUSD.peggedUSD]),
  peur: async () => (await get('https://api.alternative.me/fng/?limit=0')).data.map(x => [+x.timestamp * 1000, +x.value]).reverse(),
  options: async a => {
    const cur = a === 'SOL' ? 'USDC' : a, d = await get(`https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${cur}&kind=option`);
    return lireOptions(d.result.filter(x => x.instrument_name.startsWith(a)));
  },
  dvol: async a => a === 'SOL' ? null : (await get(`https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=${a}&start_timestamp=${Date.now() - 900 * J}&end_timestamp=${Date.now()}&resolution=1D`)).result.data.map(x => [x[0], x[4]]),
  fed: async () => {
    const d = await get('https://gamma-api.polymarket.com/public-search?q=fed%20decision&limit_per_type=20&events_status=active');
    return d.events.filter(e => !e.closed && /^fed decision in \w+\??$/i.test(e.title) && Date.parse(e.endDate) > Date.now()).map(e => {
      const p = { baisse: 0, pause: 0, hausse: 0 };
      e.markets.forEach(m => { const q = +JSON.parse(m.outcomePrices)[0], n = m.groupItemTitle.toLowerCase(); p[/decrease|cut/.test(n) ? 'baisse' : /increase|hike/.test(n) ? 'hausse' : 'pause'] += q; });
      const s = p.baisse + p.pause + p.hausse; for (const k in p) p[k] /= s;
      return { fin: Date.parse(e.endDate), titre: e.title, ...p };
    }).sort((a, b) => a.fin - b.fin);
  },
  cot: async a => {
    const code = { BTC: '133741', ETH: '146021' }[a]; if (!code) return null;
    const d = await get(`https://publicreporting.cftc.gov/resource/gpe5-46if.json?$limit=104&$order=report_date_as_yyyy_mm_dd%20DESC&$where=cftc_contract_market_code=%27${code}%27`);
    return d.map(x => ({ t: Date.parse(x.report_date_as_yyyy_mm_dd.slice(0, 10)), oi: +x.open_interest_all, gerants: x.asset_mgr_positions_long - x.asset_mgr_positions_short, fonds: x.lev_money_positions_long - x.lev_money_positions_short })).reverse();
  },
  /* flux des ETF. BTC : données SoSoValue compilées par The Commoner Bitcoin ETF Tracker (TFTC). ETH et SOL : data/etf.js, rempli par mise-a-jour.js avec ta clé SoSoValue */
  etf: async a => a !== 'BTC' ? etfLocal(a) : (await get('https://www.tftc.io/bitcoin-etf-flows/data.json')).days.filter(x => x.netFlowUsd != null).map(x => [Date.parse(x.date), x.netFlowUsd, x.totalNetAssetsUsd]).sort((x, y) => x[0] - y[0]),
  financement: async a => (await get(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${a}USDT&limit=1000`)).map(x => [x.fundingTime, +x.fundingRate * 100]),
  oi: async a => (await get(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${a}USDT&period=2h&limit=360`)).map(x => [x.timestamp, +x.sumOpenInterest, +x.sumOpenInterestValue]),
  k2h: async a => (await get(`https://fapi.binance.com/fapi/v1/klines?symbol=${a}USDT&interval=2h&limit=360`)).map(x => [x[0], +x[2], +x[3], +x[4]]),
  ls: async a => (await get(`https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${a}USDT&period=1d&limit=30`)).map(x => [x.timestamp, +x.longShortRatio]),
};
/* chaque source est isolée : une panne n'arrête pas les autres */
const COMMUN = { or: 1, stables: 1, peur: 1, fed: 1 }, memo = {}; // sources identiques pour tous les actifs : lues une seule fois
async function charger(actif, suivi) {
  const D = { actif, err: {} }, noms = Object.keys(SRC);
  let n = 0;
  const lire = async (cle, f) => { try { const m = COMMUN[cle] ? cle : cle === 'btc' ? 'BTC' : cle === 'bougies' ? actif : null; D[cle] = await (m ? memo[m] || (memo[m] = f().catch(e => { delete memo[m]; throw e; })) : f()); } catch (e) { D[cle] = null; D.err[cle] = e.message; } suivi && suivi(++n); };
  await Promise.all([...noms.map(k => lire(k, () => SRC[k](actif))), actif === 'BTC' ? null : lire('btc', () => SRC.bougies('BTC'))]);
  if (actif === 'BTC') D.btc = D.bougies;
  return D;
}

/* ---------- 2. OUTILS STATISTIQUES ---------- */
const N = x => { const t = 1 / (1 + .2316419 * Math.abs(x)), d = .3989422804 * Math.exp(-x * x / 2), p = d * t * (.31938153 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x > 0 ? 1 - p : p; };
/* intervalle de Wilson à 80 % : marge d'erreur honnête quand il y a peu d'épisodes */
function marge(p, n) { n = Math.max(n, 1); const z = 1.28, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, e = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [clamp(c - e, 0, 1), clamp(c + e, 0, 1)]; }
function mm(c, n) { const o = Array(c.length).fill(null); let s = 0; for (let i = 0; i < c.length; i++) { s += c[i]; if (i >= n) s -= c[i - n]; if (i >= n - 1) o[i] = s / n; } return o; }
/* variance quotidienne : les jours récents comptent plus (EWMA 0,94) */
function variance(c) { const v = [null]; let e = null; for (let i = 1; i < c.length; i++) { const r = Math.log(c[i] / c[i - 1]); e = e == null ? r * r : .94 * e + .06 * r * r; v.push(e); } return v; }
/* repondère les trajets pour que leur moyenne vaille « cible » (0 = aucun biais haussier ni baissier) */
function poids(x, cible) {
  let sd = Math.sqrt(moy(x.map(v => v * v))) || 1, a = -4 / sd, b = 4 / sd, w;
  for (let k = 0; k < 50; k++) { const th = (a + b) / 2; let s = 0, m = 0; w = x.map(v => { const q = Math.exp(th * v); s += q; m += q * v; return q; }); if (m / s < cible) a = th; else b = th; }
  const s = w.reduce((p, q) => p + q, 0); return w.map(q => q / s);
}

/* ---------- 3. REJEU HISTORIQUE ----------
   Chaque jour du passé sert de point de départ : on rejoue la suite réelle (H jours) depuis le prix
   d'aujourd'hui, mise à l'échelle de la volatilité actuelle. */
function preparer(s, H, fin) {
  const n = fin == null ? s.c.length : fin + 1, V = s._v || (s._v = variance(s.c)), lt = moy(V.slice(30, n));
  const prev = v => { const r = Math.pow(.5, 1 / 30), g = (1 - Math.pow(r, H)) / (H * (1 - r)); return Math.sqrt(lt + (v - lt) * g); }; // la volatilité revient vers sa moyenne (demi-vie 30 j)
  const sig = prev(V[n - 1]), P = { H, n, sigJ: sig, sd: sig * Math.sqrt(H), dep: [], k: [], mx: [], mn: [], fin: [], s };
  for (let i = 60; i < n - H; i++) {
    let a = -9, b = 9; for (let j = i + 1; j <= i + H; j++) { if (s.h[j] > a || a === -9) a = Math.max(a, s.h[j]); b = b === 9 ? s.l[j] : Math.min(b, s.l[j]); }
    const k = clamp(sig / prev(V[i]), .3, 3);
    P.dep.push(i); P.k.push(k); P.mx.push(k * Math.log(a / s.c[i])); P.mn.push(k * Math.log(b / s.c[i])); P.fin.push(k * Math.log(s.c[i + H] / s.c[i]));
  }
  P.nEff = Math.max(1, Math.floor(P.dep.length / H));
  return P;
}
function toucher(P, w, prix, L) { const x = Math.log(L / prix), up = x > 0; let p = 0; for (let i = 0; i < w.length; i++) if (up ? P.mx[i] >= x : P.mn[i] <= x) p += w[i]; return p; }
function repartition(x, w) { const id = x.map((_, i) => i).sort((a, b) => x[a] - x[b]), X = id.map(i => x[i]), C = []; let s = 0; id.forEach(i => C.push(s += w[i]));
  return { q: p => { let a = 0, b = X.length - 1; while (a < b) { const m = a + b >> 1; if (C[m] < p) a = m + 1; else b = m; } return X[a]; }, sous: v => { let a = 0, b = X.length; while (a < b) { const m = a + b >> 1; if (X[m] < v) a = m + 1; else b = m; } return a ? C[a - 1] : 0; } }; }
/* objectif ou invalidation : lequel est touché en premier ? (le même jour = invalidation, par prudence) */
function duel(P, w, prix, obj, inv) {
  const s = P.s, a = Math.log(obj / prix), b = Math.log(inv / prix), long = a > 0; let po = 0, pi = 0, gain = 0;
  for (let q = 0; q < w.length; q++) { const i = P.dep[q], k = P.k[q]; let r = 0;
    for (let j = i + 1; j <= i + P.H; j++) { const h = k * Math.log(s.h[j] / s.c[i]), l = k * Math.log(s.l[j] / s.c[i]); if (long ? l <= b : h >= b) { r = -1; break; } if (long ? h >= a : l <= a) { r = 1; break; } }
    if (r > 0) po += w[q]; else if (r < 0) pi += w[q]; else gain += w[q] * (Math.exp(P.fin[q]) - 1) * (long ? 1 : -1); }
  return { objectif: po, invalidation: pi, rien: 1 - po - pi, resteMoyen: gain };
}

/* ---------- 4. OPTIONS : les probabilités que les professionnels paient ---------- */
const MOIS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
function lireOptions(l) {
  const E = new Map();
  l.forEach(o => { const m = o.instrument_name.match(/-(\d+)([A-Z]{3})(\d\d)-([\dd]+)-([CP])$/); if (!m) return;
    const T = Date.UTC(2000 + +m[3], MOIS[m[2]], +m[1], 8), K = +m[4].replace('d', '.'); if (T < Date.now() + J / 2) return;
    if (!E.has(T)) E.set(T, { T, F: o.underlying_price, K: new Map() });
    const e = E.get(T), k = e.K.get(K) || { K, c: 0, p: 0 }; if (m[5] === 'C') { k.c = o.open_interest || 0; k.ic = o.mark_iv; } else { k.p = o.open_interest || 0; k.ip = o.mark_iv; } e.K.set(K, k); });
  return [...E.values()].sort((a, b) => a.T - b.T).map(e => { const K = [...e.K.values()].sort((a, b) => a.K - b.K);
    K.forEach(k => k.iv = (k.K >= e.F ? k.ic || k.ip : k.ip || k.ic) / 100);
    let best = null, mp = null; K.forEach(x => { const d = K.reduce((s, k) => s + k.c * Math.max(0, x.K - k.K) + k.p * Math.max(0, k.K - x.K), 0); if (best == null || d < best) { best = d; mp = x.K; } });
    return { T: e.T, F: e.F, K: K.filter(k => k.iv > 0), douleur: mp, call: K.reduce((s, k) => s + k.c, 0), put: K.reduce((s, k) => s + k.p, 0) }; }).filter(e => e.K.length > 4);
}
function optionsH(ex, prix, H) {
  if (!ex || !ex.length) return null;
  const an = 365 * J, T = H * J / an, ti = e => (e.T - Date.now()) / an, sm = (e, x) => { const s = Math.sqrt(ti(e)), K = e.K, X = k => Math.log(k.K / e.F) / s; if (x <= X(K[0])) return K[0].iv; for (let i = 1; i < K.length; i++) if (x <= X(K[i])) { const a = X(K[i - 1]), b = X(K[i]); return K[i - 1].iv + (K[i].iv - K[i - 1].iv) * (x - a) / (b - a); } return K[K.length - 1].iv; };
  let b = ex.find(e => ti(e) >= T), a = [...ex].reverse().find(e => ti(e) < T); if (!b && T > ti(ex[ex.length - 1]) * 1.3) return null; a = a || b; b = b || a;
  const iv = K => { const x = Math.log(K / prix) / Math.sqrt(T), va = sm(a, x), vb = sm(b, x); if (a === b) return va; const Ta = ti(a), Tb = ti(b); return Math.sqrt((va * va * Ta + (vb * vb * Tb - va * va * Ta) * (T - Ta) / (Tb - Ta)) / T); };
  const call = K => { const s = iv(K) * Math.sqrt(T), d = Math.log(prix / K) / s + s / 2; return prix * N(d) - K * N(d - s); };
  const s0 = iv(prix) * Math.sqrt(T), g = []; let m = 0;
  for (let z = -5; z <= 5.001; z += .05) { const K = prix * Math.exp(z * s0), h = K * .004, p = clamp(1 + (call(K + h) - call(K - h)) / (2 * h), 0, 1); m = Math.max(m, p); g.push([z * s0, m]); }
  const inv = p => { for (let i = 1; i < g.length; i++) if (g[i][1] >= p) { const [x0, y0] = g[i - 1], [x1, y1] = g[i]; return y1 > y0 ? x0 + (x1 - x0) * clamp((p - y0) / (y1 - y0), 0, 1) : x1; } return g[g.length - 1][0]; };
  const ech = Array.from({ length: 400 }, (_, i) => inv((i + .5) / 400));
  return { ech, iv: iv(prix), touche: L => { const s = iv(L) * Math.sqrt(T), x = Math.log(L / prix), u = -s * s / 2, e = Math.exp(2 * u * x / (s * s)); return clamp(x < 0 ? N((x - u) / s) + e * N((x + u) / s) : N((u - x) / s) + e * N((-x - u) / s), 0, 1); } };
}

/* ---------- 5. NIVEAUX & SCÉNARIOS ---------- */
const ord = (x, prix) => { const p = Math.pow(10, Math.floor(Math.log10(prix)) - 2); return Math.round(x / p) * p; };
function niveaux(s, mvrv) {
  const c = s.c, n = c.length, mx = (a, k) => Math.max(...a.slice(-k)), mn = (a, k) => Math.min(...a.slice(-k)), L = [];
  const add = (nom, v) => v && isFinite(v) && L.push({ nom, v });
  add('plus haut 30 j', mx(s.h, 30)); add('plus bas 30 j', mn(s.l, 30)); add('plus haut 90 j', mx(s.h, 90)); add('plus bas 90 j', mn(s.l, 90)); add('plus haut 1 an', mx(s.h, 365)); add('plus bas 1 an', mn(s.l, 365));
  add('record historique', s.h.reduce((a, b) => Math.max(a, b), 0));
  add('moyenne 50 j', mm(c, 50)[n - 1]); add('moyenne 200 j', mm(c, 200)[n - 1]); if (n > 1400) add('moyenne 200 semaines', mm(c, 1400)[n - 1]);
  if (mvrv && mvrv.length) { const d = mvrv[mvrv.length - 1]; add("prix d'achat moyen", d[2] / d[1]); }
  return L.filter((x, i) => !L.slice(0, i).some(y => Math.abs(y.v / x.v - 1) < .004));
}
function bornes(L, prix, sd) { // deux seuils sous le prix, deux au-dessus, pris si possible sur de vrais niveaux de marché
  const ch = (sens, but, mi, ma) => { const c = L.map(x => ({ ...x, d: Math.log(x.v / prix) / sd * sens })).filter(x => x.d >= mi && x.d <= ma).sort((a, b) => Math.abs(a.d - but) - Math.abs(b.d - but))[0]; return c ? { nom: c.nom, v: c.v, reel: true, d: c.d } : { nom: 'seuil statistique', v: ord(prix * Math.exp(sens * but * sd), prix), reel: false, d: but }; };
  const s1 = ch(-1, .6, .3, .85), r1 = ch(1, .6, .3, .85);
  return { s2: ch(-1, 1.5, s1.d + .45, 2.4), s1, r1, r2: ch(1, 1.5, r1.d + .45, 2.4) };
}
const SCEN = [['A', 'Chute forte'], ['B', 'Repli'], ['C', 'Range'], ['D', 'Rebond'], ['E', 'Hausse forte']];
/* Les signaux ne modifient PAS les probabilités : testé sur 2019-2026, cet ajustement dégradait la précision. */
function analyser(D, H) {
  const s = D.bougies, prix = s.prix, P = preparer(s, H), O = optionsH(D.options, prix, H);
  const w = poids(P.fin, 0), wo = O && O.ech.map(() => 1 / O.ech.length);
  const niv = niveaux(s, D.mvrv), B = bornes(niv, prix, P.sd), b = [B.s2, B.s1, B.r1, B.r2].map(x => Math.log(x.v / prix));
  const masses = r => { const c = [0, ...b.map(x => r.sous(x)), 1]; return SCEN.map((_, i) => Math.max(0, c[i + 1] - c[i])); };
  const h0 = masses(repartition(P.fin, w)), o0 = O && masses(repartition(O.ech, wo));
  const X = O ? P.fin.concat(O.ech) : P.fin, W = O ? w.map(v => v / 2).concat(wo.map(v => v / 2)) : w, R = repartition(X, W), f = masses(R);
  const v = [null, B.s2, B.s1, B.r1, B.r2, null];
  return { H, prix, P, O, w, R, niv, B, sd: P.sd,
    scen: SCEN.map(([id, nom], i) => ({ id, nom, bas: v[i], haut: v[i + 1], p: f[i], hist: h0[i], opt: o0 ? o0[i] : null, marge: marge(f[i], P.nEff) })),
    touche: L => { const h = toucher(P, w, prix, L), o = O ? O.touche(L) : null; return { p: o == null ? h : (h + o) / 2, hist: h, opt: o, marge: marge(h, P.nEff) }; },
    q: p => prix * Math.exp(R.q(p)), sous: L => R.sous(Math.log(L / prix)) };
}

/* ---------- 6. SIGNAUX ---------- */
function serieJ(pts, dates, retard, col = 1) { // aligne une série sur les dates de cotation, avec un retard de publication pour ne jamais « voir le futur »
  const o = Array(dates.length).fill(null); if (!pts) return o; let j = -1;
  for (let i = 0; i < dates.length; i++) { while (j + 1 < pts.length && pts[j + 1][0] <= dates[i] - retard * J) j++; if (j >= 0 && dates[i] - pts[j][0] < 45 * J) o[i] = pts[j][col]; } return o;
}
const SEUIL_ETF = { BTC: 3, ETH: .8, SOL: .2 }; // en milliards de dollars sur 20 séances : repères choisis selon la taille des fonds
const FAM = { tendance: 'Tendance du prix', liquidite: 'Liquidité et flux', macro: 'Économie et Fed', valeur: 'Valorisation et sentiment', levier: 'Levier' };
function signaux(D, M) {
  const s = D.bougies, d = s.t, c = s.c, n = c.length, V = s._v || (s._v = variance(c)), m200 = mm(c, 200), m50 = mm(c, 50), F = id => serieJ(M && M[id], d, id === 'DTWEXBGS' ? 5 : 1);
  const st = serieJ(D.stables, d, 0), mv = serieJ(D.mvrv, d, 0), et = serieJ(D.etf && D.etf.map((x, i, a) => i < 19 ? [x[0], null] : [x[0], a.slice(i - 19, i + 1).reduce((s, y) => s + y[1], 0) / 1e9]), d, 1), fg = serieJ(D.peur, d, 0), re = F('DFII10'), dx = F('DTWEXBGS'), vx = F('VIXCLS'), hy = F('BAMLH0A0HYM2'), sp = F('SP500'), wa = F('WALCL'), tg = F('WTREGEN'), rr = F('RRPONTSYD');
  const net = wa.map((x, i) => x == null || tg[i] == null || rr[i] == null ? null : (x - tg[i]) / 1000 - rr[i]), sp200 = i => { if (i < 280 || sp[i] == null) return null; let a = 0, k = 0; for (let j = i - 279; j <= i; j++) if (sp[j] != null) { a += sp[j]; k++; } return k > 200 ? (sp[i] / (a / k) - 1) * 100 : null; };
  const dl = (a, i, k) => i < k || a[i] == null || a[i - k] == null ? null : a[i] - a[i - k], pc = (a, i, k) => i < k || a[i] == null || a[i - k] == null ? null : (a[i] / a[i - k] - 1) * 100;
  const S = [
    ['mm200', 'tendance', 'Prix vs moyenne 200 jours', i => m200[i] && (c[i] / m200[i] - 1) * 100, -20, 20, '%'],
    ['croix', 'tendance', 'Moyenne 50 j vs 200 j', i => m200[i] && (m50[i] / m200[i] - 1) * 100, -15, 15, '%'],
    ['mom', 'tendance', 'Élan sur 90 jours (en écarts-types)', i => i < 90 ? null : Math.log(c[i] / c[i - 90]) / Math.sqrt(90 * moy(V.slice(i - 89, i + 1))), -1, 1, 'σ'],
    ['stables', 'liquidite', 'Stablecoins, variation 30 j', i => pc(st, i, 30), -2, 2, '%'],
    ['etf', 'liquidite', 'ETF, flux sur 20 séances', i => et[i], -(SEUIL_ETF[D.actif] || 3), SEUIL_ETF[D.actif] || 3, 'Md$'],
    ['net', 'liquidite', 'Liquidité nette de la Fed, 13 semaines', i => pc(net, i, 91), -4, 4, '%'],
    ['reel', 'macro', 'Taux réel US 10 ans, variation 60 j', i => dl(re, i, 60), .4, -.4, 'pt'],
    ['dollar', 'macro', 'Dollar (indice large), variation 60 j', i => pc(dx, i, 60), 3, -3, '%'],
    ['vix', 'macro', 'VIX, la peur des actions', i => vx[i], 30, 14, ''],
    ['credit', 'macro', 'Prime de risque crédit, variation 60 j', i => dl(hy, i, 60), .8, -.8, 'pt'],
    ['sp', 'macro', 'S&P 500 vs sa moyenne 200 jours', sp200, -8, 8, '%'],
    ['mvrv', 'valeur', "MVRV : prix / prix d'achat moyen", i => mv[i], 2.8, 1, ''],
    ['peur', 'valeur', 'Peur et avidité (lu à contre-pied)', i => fg[i], 85, 15, '/100'],
  ];
  const L = S.map(([id, fam, nom, f, neg, pos, u]) => { const x = f(n - 1); return { id, fam, nom, f, neg, pos, u, x, note: note(x, neg, pos) }; });
  const lev = (id, nom, x, neg, pos, u) => L.push({ id, fam: 'levier', nom, x, neg, pos, u, note: note(x, neg, pos) });
  const fu = D.financement && moy(D.financement.slice(-21).map(x => x[1])) * 3 * 365;
  lev('fund', 'Financement moyen 7 j, annualisé', fu, 40, -20, '%/an');
  lev('oi', 'Positions à levier, variation 30 j', D.oi && D.oi.length > 100 ? (D.oi[D.oi.length - 1][1] / D.oi[0][1] - 1) * 100 : null, 25, -25, '%');
  lev('ls', 'Comptes acheteurs pour 1 vendeur', D.ls && D.ls.length ? D.ls[D.ls.length - 1][1] : null, 3, .8, '');
  const agr = l => { const f = {}; l.forEach(x => { if (x.note != null) (f[x.fam] = f[x.fam] || []).push(x.note); }); for (const k in f) f[k] = moy(f[k]); return f; };
  const fam = agr(L), score = moy(Object.values(fam)) || 0;
  /* score reconstitué dans le passé (sans la famille levier, dont l'historique public est trop court) */
  const hist = Array(n).fill(null); for (let i = 280; i < n; i++) { const f = agr(L.filter(x => x.f).map(x => ({ fam: x.fam, note: note(x.f(i), x.neg, x.pos) }))); if (Object.keys(f).length >= 3) hist[i] = moy(Object.values(f)); }
  const reg = [fam.tendance, fam.macro, fam.liquidite].filter(x => x != null), r = moy(reg);
  return { liste: L, fam, score, hist, regime: { note: r, nom: r == null ? 'inconnu' : r > .25 ? 'Risk ON' : r < -.25 ? 'Risk OFF' : 'Neutre', n: reg.length }, net: net.map((x, i) => [d[i], x]).filter(x => x[1] != null) };
}
/* le score a-t-il eu une valeur prédictive ? */
function testScore(s, hist, H) {
  const c = [['défavorable (< -0,2)', -9, -.2], ['neutre', -.2, .2], ['favorable (> 0,2)', .2, 9]].map(([nom, a, b]) => ({ nom, a, b, r: [] }));
  for (let i = 0; i < s.c.length - H; i++) if (hist[i] != null) c.find(k => hist[i] >= k.a && hist[i] < k.b).r.push(Math.log(s.c[i + H] / s.c[i]));
  return c.map(k => { const r = k.r.sort((a, b) => a - b), n = r.length, e = Math.floor(n / H), p = n ? r.filter(x => x > 0).length / n : null; return { nom: k.nom, n, ep: e, hausse: p, marge: n ? marge(p, e) : null, mediane: n ? Math.exp(r[n >> 1]) - 1 : null }; });
}

/* ---------- 7. CONTRÔLE : le modèle dit-il vrai ? ---------- */
function calibration(s, H = 30, pas = 10, drift = 0) {
  const pts = [], n = s.c.length;
  for (let t = 700; t < n - H; t += pas) { const P = preparer(s, H, t), w = poids(P.fin, drift ? moy(P.fin) * drift : 0), p0 = s.c[t]; let a = 0, b = 1e99; for (let j = t + 1; j <= t + H; j++) { a = Math.max(a, s.h[j]); b = Math.min(b, s.l[j]); }
    for (const z of [-1.6, -1, -.5, .5, 1, 1.6]) { const L = p0 * Math.exp(z * P.sd); pts.push({ p: toucher(P, w, p0, L), y: z > 0 ? +(a >= L) : +(b <= L), z }); } }
  const base = {}; pts.forEach(x => (base[x.z] = base[x.z] || []).push(x.y)); 
  const cl = [0, .1, .2, .3, .4, .5, .6, .7, .85].map((a, i, l) => { const q = pts.filter(x => x.p >= a && x.p < (l[i + 1] || 1.01)); return { a, n: q.length, prevu: moy(q.map(x => x.p)), reel: moy(q.map(x => x.y)) }; }).filter(x => x.n >= 15);
  const g = moy(pts.map(x => x.y));
  return { cl, n: pts.length, dates: pts.length / 6, brier: moy(pts.map(x => (x.p - x.y) ** 2)), ref: g * (1 - g), hausse: moy(pts.filter(x => x.z > 0).map(x => x.p - x.y)), baisse: moy(pts.filter(x => x.z < 0).map(x => x.p - x.y)), ecart: moy(cl.map(x => Math.abs(x.prevu - x.reel))) };
}

/* ---------- 8. LIQUIDATIONS ESTIMÉES (même méthode que ta page actuelle) ---------- */
const LEV = [[3, .1], [5, .15], [10, .3], [25, .25], [50, .13], [100, .07]], MMR = .005;
function liquidations(k, oi, prix) {
  if (!k || !oi) return null; const at = new Map(oi.map(h => [Math.round(h[0] / 72e5), h[1]])); let lv = [], prev = null;
  for (const [t, h, l, c] of k) { lv = lv.filter(x => x.long ? l > x.p : h < x.p); const q = at.get(Math.round(t / 72e5) + 1);
    if (q) { if (prev) { const d = q - prev; if (d > 0) { const e = (h + l + c) / 3; for (const [L, w] of LEV) { const a = e * (1 - 1 / L + MMR), b = e * (1 + 1 / L - MMR); if (l > a) lv.push({ p: a, v: d * e * w, long: true }); if (h < b) lv.push({ p: b, v: d * e * w, long: false }); } } else lv.forEach(x => x.v *= q / prev); } prev = q; } }
  const pas = .01, B = []; for (let z = -.25; z < .2499; z += pas) { const a = prix * (1 + z), b = prix * (1 + z + pas), long = z < -1e-9; B.push({ a, b, long, v: lv.filter(x => x.long === long && x.p >= a && x.p < b).reduce((s, x) => s + x.v, 0) }); }
  const som = (long, r) => B.filter(b => b.long === long && Math.abs((b.a + b.b) / 2 / prix - 1) <= r).reduce((s, b) => s + b.v, 0), top = long => B.filter(b => b.long === long).sort((x, y) => y.v - x.v)[0];
  return { B, bas10: som(true, .1), haut10: som(false, .1), aimantBas: top(true), aimantHaut: top(false) };
}

/* ---------- 9. CORRÉLATIONS ---------- */
function correl(s, pts, mode, k) { // variations quotidiennes, uniquement les jours où les deux marchés cotent
  if (!pts) return null; const m = new Map(s.t.map((t, i) => [t, s.c[i]])), q = pts.filter(x => m.has(x[0])).slice(-k - 1); if (q.length < k * .8) return null;
  const a = [], b = []; for (let i = 1; i < q.length; i++) { a.push(Math.log(m.get(q[i][0]) / m.get(q[i - 1][0]))); b.push(mode === 'pt' ? q[i][1] - q[i - 1][1] : Math.log(q[i][1] / q[i - 1][1])); }
  const A = moy(a), Bm = moy(b); let x = 0, y = 0, z = 0; a.forEach((v, i) => { x += (v - A) * (b[i] - Bm); y += (v - A) ** 2; z += (b[i] - Bm) ** 2; }); return x / Math.sqrt(y * z);
}
return { J, SRC, charger, vider: () => Object.keys(memo).forEach(k => delete memo[k]), analyser, signaux, testScore, calibration, liquidations, correl, duel, preparer, poids, toucher, marge, niveaux, mm, variance, repartition, optionsH, lireOptions, moy, clamp, jour, ord, note, FAM, SCEN };
});
