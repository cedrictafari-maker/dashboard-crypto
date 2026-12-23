/* Lancé par GitHub Actions deux fois par jour :
   1) télécharge la macro américaine (FRED), que le navigateur n'a pas le droit de lire directement ;
   2) archive les probabilités du jour, pour pouvoir vérifier plus tard si elles étaient justes.
   Test manuel : node DASHBOARD/mise-a-jour.js */
const fs = require('fs'), path = require('path'), M = require('./moteur.js');
const DATA = path.join(__dirname, 'data'), lire = (f, v, d) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(`window.${v}=`, '').replace(/;\s*$/, '')); } catch { return d; } };
const ecrire = (f, v, o) => fs.writeFileSync(path.join(DATA, f), `window.${v}=${JSON.stringify(o)};\n`);
const SERIES = ['DFII10', 'DGS10', 'DGS2', 'T10Y2Y', 'T10YIE', 'DTWEXBGS', 'SP500', 'NASDAQCOM', 'VIXCLS', 'BAMLH0A0HYM2', 'DCOILBRENTEU', 'WALCL', 'WTREGEN', 'RRPONTSYD', 'DFEDTARU', 'CPIAUCSL', 'PCEPILFE', 'UNRATE', 'PAYEMS', 'M2SL', 'ICSA'];
const CLE = (process.env.FRED_API_KEY || '').trim(), pause = ms => new Promise(r => setTimeout(r, ms));
async function serie(id) {
  for (let k = 0; ; k++) try {
    const o = { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'dashboard-crypto/1.0' } };
    if (CLE) { const r = await fetch(`https://api.stlouisfed.org/fred/series/observations?series_id=${id}&api_key=${CLE}&file_type=json&observation_start=2017-01-01`, o); if (!r.ok) throw new Error('HTTP ' + r.status); return (await r.json()).observations.filter(x => x.value !== '.').map(x => [Date.parse(x.date), +x.value]); }
    const r = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=2017-01-01`, o); if (!r.ok) throw new Error('HTTP ' + r.status);
    const l = (await r.text()).trim().split('\n'); if (!/^observation_date/.test(l[0])) throw new Error('réponse inattendue');
    return l.slice(1).map(x => x.split(',')).filter(x => x[1] && x[1] !== '.').map(x => [Date.parse(x[0]), +x[1]]);
  } catch (e) { if (k === 2) throw e; await pause(3000 * (k + 1)); }
}
/* Flux des ETF Ethereum et Solana : API officielle SoSoValue. La clé reste dans les secrets GitHub, jamais dans la page. */
const SOSO = (process.env.SOSOVALUE_API_KEY || '').trim();
async function fluxEtf(sym) {
  for (let k = 0; ; k++) try {
    const r = await fetch(`https://openapi.sosovalue.com/openapi/v1/etfs/summary-history?symbol=${sym}&country_code=US&limit=300`, { headers: { 'x-soso-api-key': SOSO }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('HTTP ' + r.status); const d = await r.json(); if (+d.code !== 0) throw new Error(`code ${d.code} ${d.message}`);
    const l = Array.isArray(d.data) ? d.data : (d.data || {}).list || [], n = x => x == null || x === '' ? null : +x;
    return l.filter(x => x.date && x.total_net_inflow != null && isFinite(+x.total_net_inflow)).map(x => [Math.round(Date.parse(x.date.slice(0, 10)) / M.J), Math.round(+x.total_net_inflow), n(x.total_net_assets), n(x.cum_net_inflow)]);
  } catch (e) { if (k === 2) throw e; await pause(4000 * (k + 1)); }
}
async function etf() {
  const o = lire('etf.js', 'ETF', { s: {} }); o.err = {}; if (!SOSO) { console.log('ETF ETH et SOL : pas de clé SOSOVALUE_API_KEY, étape ignorée'); return o; }
  for (const a of ['ETH', 'SOL']) { try { const l = await fluxEtf(a); if (!l.length) throw new Error('réponse vide'); const m = new Map((o.s[a] || []).map(x => [x[0], x])); l.forEach(x => m.set(x[0], x)); o.s[a] = [...m.values()].sort((x, y) => x[0] - y[0]); /* l'historique s'accumule à chaque passage */ o.maj = Date.now(); }
    catch (e) { o.err[a] = String(e.message).split(SOSO).join('***').slice(0, 120); } await pause(3500); }
  console.log('ETF :', Object.entries(o.s).map(([a, l]) => a + ' ' + l.length + ' séances').join(', '), JSON.stringify(o.err)); return o;
}
async function main() {
  fs.mkdirSync(DATA, { recursive: true });
  const ech = (s, f) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.map(p => [f(p[0]), p[1]])])); // dates stockées en jours : fichier plus léger
  const anc = lire('macro.js', 'MACRO', { s: {} }); anc.s = ech(anc.s, x => x * M.J); const mac = { maj: Date.now(), err: {}, s: {} }; 
  for (const id of SERIES) { try { const s = await serie(id); if (s.length < 20) throw new Error('série vide'); mac.s[id] = s; } catch (e) { mac.err[id] = String(e.message).replace(CLE || '\0', '***').slice(0, 120); if (anc.s[id]) mac.s[id] = anc.s[id]; } await pause(400); }
  ecrire('macro.js', 'MACRO', { ...mac, s: ech(mac.s, x => Math.round(x / M.J)) }); console.log('FRED :', Object.keys(mac.s).length, 'séries,', JSON.stringify(mac.err));
  globalThis.ETF = await etf(); ecrire('etf.js', 'ETF', globalThis.ETF);
  const J = lire('journal.js', 'JOURNAL', []), auj = M.jour(Date.now()), r = x => +x.toPrecision(4);
  for (const a of ['BTC', 'ETH', 'SOL']) try {
    const D = await M.charger(a); if (!D.bougies) throw new Error('prix indisponibles'); const S = M.signaux(D, mac.s), A = M.analyser(D, 30);
    const e = { j: auj, a, H: 30, prix: A.prix, b: ['s2', 's1', 'r1', 'r2'].map(k => r(A.B[k].v)), p: A.scen.map(x => +x.p.toFixed(3)), h: A.scen.map(x => +x.hist.toFixed(3)), o: A.O ? A.scen.map(x => +x.opt.toFixed(3)) : null, reg: S.regime.nom, sc: +S.score.toFixed(2) };
    const i = J.findIndex(x => x.j === auj && x.a === a); if (i >= 0) J[i] = e; else J.push(e); console.log(a, JSON.stringify(e), JSON.stringify(D.err));
  } catch (e) { console.log(a, 'non archivé :', e.message); }
  ecrire('journal.js', 'JOURNAL', J.slice(-3300));
  if (!Object.keys(mac.s).length) process.exitCode = 1;
}
main();
