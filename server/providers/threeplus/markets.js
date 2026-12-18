// 1-3plus.org -> 365sim: pure functions (no I/O), unit tested.
//
// Shapes seen on 16.12.2026 (account session, GET /app/api/page-content and /app/api/odds-batch):
//   page-content.fixtureIndex = { "<fixtureId>": { h, a, k: ISO kick-off, il: is live, l: { i: leagueId, n, c: country } } }
//   odds-batch.oddsIndex["<fixtureId>"].bets = [{ id, name, code, displayName, grp, values: [{ value: "over|s9.5", odd: "2.27" }], _b365, _model, _engine, ... }]
// Their board is NOT one bookmaker: every market carries a flag of where it came from. `_b365` = taken from Bet365;
// `_model` / `_engine` / `_csDerived` / `_copy` = computed by their own model. Bet365 markets are always taken; model markets
// only while the admin setting "model markets" is on (THREEPLUS_MODEL_MARKETS); every market says where it came from (`source`).
// We never compute a price ourselves: what 1-3plus shows is copied as it is.
//
// Filled only when LondonPro365 has no market of the same kind (see injectTp), and only markets our settlement decides by
// itself (MARKET_SPECS below + corners / cards):
//   TGK_L/P     Totali Goditjeve Këndore - Lart / Poshtë   -> "Kornera Lart/Poshtë"
//   E1_TGK_L/P  Ekipi 1 - Totali Goditjeve Këndore         -> "Pritesi Total Korneve"
//   E2_TGK_L/P  Ekipi 2 - Totali Goditjeve Këndore         -> "Udhetuesi Total Korneve"
//   full-match card totals (when they carry one: a "Kartona ... Lart / Poshtë" market, not a half, not booking points)
//                                                          -> "Lart/Poshtë Kartona" / "Pritesi Kartona" / "Udhetuesi Kartona"
//     (counted by the project's card rule, cardCount.js; not seen on 16.12 -- recognised by name, so only exact matches pass)
import { providerSameTeam as sameTeam, linkByOneClub, sameCountry } from '../teamMatch.js';
import { sameTeam as strictSameTeam } from '../../fixtureDedupe.js';
import { classifyMarket } from '../../marketRules.js';
import { isUnsignedHomeLineHandicap } from '../../oddsUtils.js';

export const TP_KEY_PREFIX = 'x3p_';
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const MODEL_FLAGS = ['_model', '_engine', '_csDerived', '_copy', '_derived', '_generated'];

export const isRealBet365 = (bet) => Boolean(bet && bet._b365) && !MODEL_FLAGS.some((f) => bet[f]);

// ---------------- fixtures ----------------
export function parseFixtureIndex(data) {
  const fi = (data && data.fixtureIndex) || {};
  const out = [];
  for (const [id, f] of Object.entries(fi)) {
    if (!f || !f.h || !f.a || !f.k) continue;
    const startMs = Date.parse(f.k);
    if (!Number.isFinite(startMs)) continue;
    out.push({ id: String(id), home: String(f.h), away: String(f.a), startMs, live: Boolean(f.il), leagueId: f.l && f.l.i != null ? String(f.l.i) : null, league: f.l ? f.l.n : null, country: f.l ? f.l.c : null });
  }
  return out;
}

// Both clubs in the SAME order, kick-off within the tolerance, exactly one candidate (same rules as the other providers).
export function findTpMatch(row, all, toleranceMin = 15) {
  const t = Date.parse(row.start_time);
  if (!Number.isFinite(t)) return null;
  // the competition's country must agree when both sides know it (France = France)
  const list = all.filter((m) => sameCountry(row, m.country));
  const c = list.filter((m) => Math.abs(m.startMs - t) <= toleranceMin * 60000 && sameTeam(row.home_team, m.home) && sameTeam(row.away_team, m.away));
  if (c.length) return c.length === 1 ? c[0] : null;
  // the other club spelled too differently: one club + kick-off (providers/teamMatch.js linkByOneClub)
  return linkByOneClub(row, list, { strict: strictSameTeam, toleranceMin, pick: (m) => ({ start: m.startMs, home: m.home, away: m.away }) });
}

// ---------------- odds ----------------
const CORNER_TARGETS = {
  'TGK_L/P': ['x3p_corners_total', 'Kornera Lart/Poshtë'],
  'E1_TGK_L/P': ['x3p_corners_home', 'Pritesi Total Korneve'],
  'E2_TGK_L/P': ['x3p_corners_away', 'Udhetuesi Total Korneve'],
};
// Card totals: recognised by their Albanian display name; anything about a half, minutes, booking points or players is out.
function cardTarget(bet) {
  const d = norm(bet.displayName || bet.name);
  if (!/karton/.test(d) || !/lart ?\/ ?poshte/.test(d)) return null;
  if (/pjes|minut|pike|booking|lojtar|player|interval|deri ne/.test(d)) return null;
  // yellow cards only ("Totali Kartonave Të Verdhë"): its own market, our settlement counts yellows only for "verdh" names
  if (/verdh/.test(d)) return /^ekipi [12]\b|vendas|pritesi|udhetues/.test(d) ? null : ['x3p_yellow_total', 'Kartona të Verdhë Lart/Poshtë'];
  if (/^ekipi 1\b|vendas|pritesi/.test(d)) return ['x3p_cards_home', 'Pritesi Kartona'];
  if (/^ekipi 2\b|udhetues/.test(d)) return ['x3p_cards_away', 'Udhetuesi Kartona'];
  return ['x3p_cards_total', 'Lart/Poshtë Kartona'];
}

// Every other market 1-3plus shows, by its code (only codes seen in their real answers, 16.12.2026). The label is one our
// settlement already decides by itself (checked market by market in tests/threeplusMarkets.test.js through mapEventToMatch +
// determineLegOutcome); `vals` maps their value to our selection text. Nothing about minutes, order of events, players.
const SIGNS = { 1: '1', x: 'X', 2: '2' };
const MARKET_SPECS = {
  '1x2': { key: 'x3p_1x2', label: 'Rezultat Final', cat: 'Kryesore', vals: SIGNS, complete: true },
  'P1_1x2': { key: 'x3p_p1_1x2', label: 'Rezultat Final Pjesa 1', cat: '45/90', vals: SIGNS, complete: true },
  'P2_1x2': { key: 'x3p_p2_1x2', label: 'Rezultat Final Pjesa 2', cat: '45/90', vals: SIGNS, complete: true },
  'DSh': { key: 'x3p_dc', label: 'Dopio Shans', cat: 'Kryesore', vals: { '1x': '1X', 12: '12', x2: 'X2' }, complete: true },
  'BSB': { key: 'x3p_dnb', label: 'Barazimi = Rimbursim', cat: 'Kryesore', vals: { 1: '1', 2: '2' }, complete: true },
  'TG_L/P': { key: 'x3p_totals', label: 'Totali i Golave', cat: 'Gola V/U', ou: true },
  'P1_TG_L/P': { key: 'x3p_p1_totals', label: 'Totali i Golave Pjesa 1', cat: '45/90', ou: true },
  'E1_TG_L/P': { key: 'x3p_totals_home', label: 'Totali i Golave Pritesi', cat: 'Gola V/U', ou: true },
  'E2_TG_L/P': { key: 'x3p_totals_away', label: 'Totali i Golave Udhetuesi', cat: 'Gola V/U', ou: true },
  'ShDE': { key: 'x3p_btts', label: 'Gol/JoGol', cat: 'Gol/JoGol', vals: { yes: 'Gol', no: 'JoGol' }, complete: true },
  'P1_ShDE': { key: 'x3p_p1_btts', label: 'Gol/JoGol Pjesa 1', cat: '45/90', vals: { yes: 'Gol', no: 'JoGol' }, complete: true },
  'P2_ShDE': { key: 'x3p_p2_btts', label: 'Gol/JoGol Pjesa 2', cat: '45/90', vals: { yes: 'Gol', no: 'JoGol' }, complete: true },
  'TG_T/Ç': { key: 'x3p_odd_even', label: 'Totali Golave - Tek / Çift', cat: 'Golat', vals: { odd: 'Tek', even: 'Çift' }, complete: true },
  'RS': { key: 'x3p_cs', label: 'Rezultati i Sakte', cat: 'RS/DSH', score: true },
  'RSP1': { key: 'x3p_p1_cs', label: 'Rezultati i Sakte Pjesa 1', cat: 'RS/DSH', score: true },
  'P1/KP': { key: 'x3p_htft', label: 'HT/FT', cat: '45/90', htft: true },
  'HA': { key: 'x3p_ah', label: 'Handikap', cat: 'Azian', ah: true },
  '1x2&ShDE': { key: 'x3p_1x2_btts', label: 'Rezultat Final & Gol/JoGol', cat: 'Kryesore', combo: true },
};
export const TP_MARKET_CODES = Object.keys(MARKET_SPECS);

const priceOf = (v) => { const p = Number(v && v.odd); return v && !v.missing && !v.locked && Number.isFinite(p) && p > 1.01 && p <= 1001 ? p : null; };

function ouLines(values) {
  const byLine = new Map();
  for (const v of values || []) {
    const m = String(v && v.value || '').match(/^(over|under)\|s(-?\d+(?:\.\d+)?)$/i);
    const price = priceOf(v);
    if (!m || price == null) continue;
    const point = Number(m[2]);
    if (Math.abs((point % 1) - 0.5) > 1e-9) continue; // .5 lines only (no push / refund cases)
    if (!byLine.has(point)) byLine.set(point, {});
    byLine.get(point)[m[1].toLowerCase() === 'over' ? 'Lart' : 'Poshtë'] = price;
  }
  const outcomes = [];
  for (const [point, s] of [...byLine.entries()].sort((a, b) => a[0] - b[0])) {
    if (s.Lart == null || s['Poshtë'] == null) continue; // both sides or nothing
    outcomes.push({ name: 'Lart', price: s.Lart, point }, { name: 'Poshtë', price: s['Poshtë'], point });
  }
  return outcomes;
}

// "1|s-0.5" -> "1 -0.5" (pre-match only: a live line carries the score, "1|s-0.5 (0-1)", and is skipped). Both sides of a line or nothing.
function ahLines(values) {
  const byLine = new Map();
  for (const v of values || []) {
    const m = String(v && v.value || '').match(/^([12])\|s([+-]?\d+(?:\.\d+)?)$/);
    const price = priceOf(v);
    if (!m || price == null) continue;
    const line = Number(m[2]);
    if (Math.abs(line * 4 - Math.round(line * 4)) > 1e-9) continue;
    if (!byLine.has(line)) byLine.set(line, {});
    byLine.get(line)[m[1]] = price;
  }
  const fmt = (n) => (n > 0 ? `+${n}` : String(n));
  const outcomes = [];
  for (const [line, s] of [...byLine.entries()].sort((a, b) => a[0] - b[0])) {
    if (s[1] == null || s[2] == null) continue;
    // the two sides of one Asian line are opposite: home -0.5 against away +0.5
    outcomes.push({ name: `1 ${fmt(line)}`, price: s[1] }, { name: `2 ${fmt(-line)}`, price: s[2] });
  }
  return outcomes;
}

function convertGeneric(spec, values) {
  if (spec.ou) return ouLines(values);
  if (spec.ah) return ahLines(values);
  const outcomes = [];
  for (const v of values || []) {
    const raw = String(v && v.value || '').trim().toLowerCase();
    let name = null;
    if (spec.vals) name = spec.vals[raw] ?? null;
    else if (spec.score) { const m = raw.match(/^(\d{1,2}):(\d{1,2})$/); name = m ? `${Number(m[1])}:${Number(m[2])}` : null; }
    else if (spec.htft) { const m = raw.match(/^([12x])\/([12x])$/); name = m ? `${SIGNS[m[1]]}/${SIGNS[m[2]]}` : null; }
    else if (spec.combo) { const m = raw.match(/^([12x])&(yes|no)$/); name = m ? `${SIGNS[m[1]]} & ${m[2] === 'yes' ? 'Gol' : 'JoGol'}` : null; }
    if (name == null) { if (spec.complete) return []; continue; } // an unknown value in a fixed market: skip the market
    const price = priceOf(v);
    if (price == null) { if (spec.complete) return []; continue; } // 1X2 with one side closed is not offered at all
    if (!outcomes.some((o) => o.name === name)) outcomes.push({ name, price });
  }
  if (spec.complete && outcomes.length !== new Set(Object.values(spec.vals)).size) return [];
  return outcomes;
}

// Where a market came from: Bet365 (copied by them) or their own model/engine.
export const isModelBet = (bet) => !isRealBet365(bet);

// bets (oddsIndex[id].bets) -> { corners: [...], cards: [...], main: [...] } in the raw_json market shape.
// `allowModel` false = Bet365 prices only (as before); true = also the markets their own model prices (marked source "1-3plus(model)").
export function convertBets(bets, { allowModel = false } = {}) {
  const out = { corners: [], cards: [], main: [] };
  const seen = new Set();
  // Bet365 first: when one key comes both as Bet365 and as model, the Bet365 one is kept.
  const list = (Array.isArray(bets) ? bets : []).filter(Boolean).sort((a, b) => Number(isRealBet365(b)) - Number(isRealBet365(a)));
  for (const bet of list) {
    if (!bet || !Array.isArray(bet.values)) continue;
    const model = !isRealBet365(bet);
    if (model && !allowModel) continue;
    if (model && !(bet._model || bet._engine || bet._gsDirect || bet._b365)) continue; // not from anywhere we know: out
    const source = model ? '1-3plus(model)' : '1-3plus(bet365)';
    const code = String(bet.code || bet.name || '').trim();
    let kind = null, target = null;
    if (CORNER_TARGETS[code]) { kind = 'corners'; target = CORNER_TARGETS[code]; }
    else { const t = cardTarget(bet); if (t) { kind = 'cards'; target = t; } }
    if (kind) {
      if (seen.has(target[0])) continue;
      const outcomes = ouLines(bet.values);
      if (outcomes.length) { seen.add(target[0]); out[kind].push({ key: target[0], label: target[1], category: kind === 'corners' ? 'Korne' : 'Kartona', outcomes, source }); }
      continue;
    }
    const spec = MARKET_SPECS[code];
    if (!spec || seen.has(spec.key)) continue;
    const outcomes = convertGeneric(spec, bet.values);
    if (outcomes.length < 2) continue;
    seen.add(spec.key);
    out.main.push({ key: spec.key, label: spec.label, category: spec.cat, outcomes, source });
  }
  return out;
}

// ---------------- what LondonPro365 already offers ----------------
const own = (m) => /^x3p_|^x1x_/.test(String(m && m.key || '')); // ours (1-3plus) or the 1xBet backup
const totalsLike = (m) => (m.outcomes || []).some((o) => o.point != null || /^(lart|poshte|over|under|mbi|nen)\b|fiks|\+$/.test(norm(o.name)));
export function londonHas(ev, kind) {
  for (const b of (ev && ev.bookmakers) || []) {
    for (const m of b.markets || []) {
      if (own(m)) continue;
      const label = norm(m.label || m.key);
      if (kind === 'corners' && /korn|corner/.test(label) && !/karton|card/.test(label) && totalsLike(m)) return true;
      if (kind === 'cards' && /karton|card|booking/.test(label) && totalsLike(m)) return true;
    }
  }
  return false;
}

// "Family" of a market: same kind + period (+ side for team totals). LondonPro365 having one market of a family = we add none
// of it (never two prices for the same thing). Combos / HT-FT / unknown kinds are compared by their exact name.
export function marketFamily(m, ev = {}) {
  const c = classifyMarket(`x-${m && m.key}`, m && (m.label || m.key), { home: ev.home_team, away: ev.away_team });
  if (['combo', 'htft', 'other', 'first_scorer'].includes(c.kind)) return `name:${norm(m.label || m.key)}`;
  return `${c.kind}|${c.period || ''}|${c.side || ''}`;
}
export function londonFamilies(ev) {
  const fam = new Set();
  for (const b of (ev && ev.bookmakers) || []) for (const m of b.markets || []) {
    if (own(m) || isUnsignedHomeLineHandicap(m)) continue; // not offered (oddsUtils): does not count as LondonPro365 having it
    fam.add(marketFamily(m, ev));
    fam.add(`name:${norm(m.label || m.key)}`);
  }
  return fam;
}

const groupOf = (m) => (/^x3p_corners/.test(m.key) ? 'corners' : /^x3p_cards/.test(m.key) ? 'cards' : /^x3p_/.test(m.key) ? 'main' : null);

// Puts the 1-3plus markets of `kinds` ('corners', 'cards', 'main') into the event. They take precedence over the 1xBet backup of
// the same kind (1-3plus is the second provider, 1xBet the third), never over LondonPro365's own markets. Returns a NEW event.
export function injectTp(ev, converted, kinds = ['corners', 'cards', 'main']) {
  const copy = JSON.parse(JSON.stringify(ev || {}));
  if (!Array.isArray(copy.bookmakers) || !copy.bookmakers.length) copy.bookmakers = [{ title: 'LondonPro365', markets: [] }];
  const b0 = copy.bookmakers[0];
  b0.markets = Array.isArray(b0.markets) ? b0.markets : [];
  const xbetCorners = (m) => /^x1x_corners/.test(m.key);
  const summary = { added: 0, removed: 0, replacedXbet: 0, skippedLondonHas: [], skippedFamilies: 0 };
  for (const kind of kinds) {
    const before = b0.markets.length;
    b0.markets = b0.markets.filter((m) => groupOf(m) !== kind);
    summary.removed += before - b0.markets.length;
    const add = converted[kind] || [];
    if (kind === 'main') {
      const fam = londonFamilies(copy);
      for (const m of add) {
        if (fam.has(marketFamily(m, copy)) || fam.has(`name:${norm(m.label)}`)) { summary.skippedFamilies++; continue; }
        b0.markets.push(m); summary.added++;
      }
      continue;
    }
    if (londonHas(copy, kind)) { summary.skippedLondonHas.push(kind); continue; }
    if (!add.length) continue;
    if (kind === 'corners') { // the second provider replaces the third one's corner markets (same names: never two prices)
      const n = b0.markets.length;
      b0.markets = b0.markets.filter((m) => !xbetCorners(m));
      summary.replacedXbet += n - b0.markets.length;
    }
    for (const m of add) { b0.markets.push(m); summary.added++; }
  }
  return { ev: copy, summary };
}
