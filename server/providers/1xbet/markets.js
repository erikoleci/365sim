// 1xBet -> 365sim: pure functions (no I/O), unit tested.
//
// What is filled: ONLY markets the existing settlement rules decide by themselves from the corner / card counters
// (matchSettlement.statsOutcome), and only when LondonPro365 has no such market for the match:
//   Corners      "Total" / "Total 1" / "Total 2"  -> "Kornera Lart/Poshtë", "Pritesi Total Korneve", "Udhetuesi Total Korneve"
//   Yellow Cards "Total" / "Total 1" / "Total 2"  -> "Kartona të Verdhë Lart/Poshtë", "Pritesi Kartona të Verdhë", "Udhetuesi Kartona të Verdhë"
// 1xBet's "Yellow Cards" counts YELLOW cards only, while our plain "Kartona" markets count yellow + red (a second-yellow red = 2,
// cardCount.js). So 1xBet card prices are offered as their own yellow-only market, which settlement already counts with the
// yellow counters (statsOutcome: a name with "verdh" uses yellowHome / yellowAway). They never price a plain "Kartona" market.
// Only .5 lines (no push / refund cases). Corner handicaps, 1st-half and 1X2 corner markets are NOT filled: the rules leave those
// for manual settlement (STATS_UNDECIDABLE), and with BET_REQUIRE_SETTLEMENT_RULE=1 they would be refused anyway.
import { providerSameTeam as sameTeam } from '../teamMatch.js';

export const XBET_KEY_PREFIX = 'x1x_';
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// ---------------- championships ----------------
export function parseChampionships(data) {
  const out = [];
  const seen = new Set();
  (function walk(o, country) {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const x of o) walk(x, country); return; }
    const isChamp = o.id != null && typeof o.name === 'string' && ('totalMatches' in o || 'matchesCount' in o);
    if (isChamp && !seen.has(Number(o.id))) { seen.add(Number(o.id)); out.push({ id: Number(o.id), name: o.name, country: country || null, total: Number(o.totalMatches ?? o.matchesCount) || 0 }); }
    const nextCountry = !isChamp && typeof o.name === 'string' && (Array.isArray(o.championships) || Array.isArray(o.items)) ? o.name : country;
    for (const k of Object.keys(o)) if (o[k] && typeof o[k] === 'object') walk(o[k], nextCountry);
  })(data, null);
  return out;
}

// Our league key ("l365_spain__copa_del_rey") -> { country: 'spain', name: 'copa del rey' }
export function leagueParts(leagueKey) {
  const s = String(leagueKey || '').replace(/^l365_/, '');
  const [c, ...rest] = s.split('__');
  if (!rest.length) return { country: null, name: norm(c.replace(/_/g, ' ')) };
  return { country: norm(c.replace(/_/g, ' ')), name: norm(rest.join(' ').replace(/_/g, ' ')) };
}

const SIDE_COMP = /\b(alternative|statistics|special|winner|outright|specials|fantasy|corners|cards|bookings)\b/;
const QUALIFIED = /\b(women|w|u\d{2}|youth|reserves?|amateur)\b/;
// The 1xBet championship(s) that can hold this league's matches: same country, every word of our league name present, none of
// the side competitions ("Alternative Matches", "Statistics Round", "Winner"), and no women / youth tag unless ours has it.
export function pickChampionships(champs, leagueKey, max = 2) {
  const { country, name } = leagueParts(leagueKey);
  if (!name) return [];
  const words = name.split(' ').filter(Boolean);
  const squash = (x) => x.replace(/ /g, '');
  const ourQualified = QUALIFIED.test(name);
  const scored = [];
  for (const ch of champs) {
    const n = norm(ch.name);
    if (SIDE_COMP.test(n)) continue;
    if (QUALIFIED.test(n) !== ourQualified) continue;
    const c = norm(ch.country || '');
    if (country && !(n.startsWith(country) || c === country || c.startsWith(country))) continue;
    const rest = country && n.startsWith(country) ? n.slice(country.length).trim() : n;
    const restWords = rest.split(' ');
    // every word present ("copa del rey"), or the same words written together / apart ("laliga" = "La Liga")
    if (!words.every((w) => restWords.includes(w)) && squash(rest) !== squash(name)) continue;
    scored.push({ ch, extra: restWords.length - words.length });
  }
  return scored.sort((a, b) => a.extra - b.extra || b.ch.total - a.ch.total).slice(0, max).map((x) => x.ch);
}

// ---------------- matches ----------------
export function parseChampionshipMatches(data) {
  const arr = Array.isArray(data) ? data : (data && typeof data === 'object' ? Object.values(data).find(Array.isArray) : null) || [];
  const out = [];
  for (const e of arr) {
    if (!e || e.id == null) continue;
    const home = e.team1 && e.team1.name, away = e.team2 && e.team2.name;
    if (!home || !away || /special bets|^home$|^away$/i.test(home + '|' + away) || /^home$/i.test(home)) continue;
    const startMs = Number(e.startTimestamp) * 1000;
    if (!Number.isFinite(startMs) || startMs <= 0) continue;
    out.push({ id: Number(e.id), home, away, startMs });
  }
  return out;
}

// Same safety rules as the 365Scores matcher: both clubs in the SAME order, kick-off within the tolerance, exactly one candidate.
export function findXbetMatch(row, list, toleranceMin = 15) {
  const t = Date.parse(row.start_time);
  if (!Number.isFinite(t)) return null;
  const c = list.filter((m) => Math.abs(m.startMs - t) <= toleranceMin * 60000 && sameTeam(row.home_team, m.home) && sameTeam(row.away_team, m.away));
  return c.length === 1 ? c[0] : null;
}

// ---------------- odds ----------------
const TARGETS = {
  corners: { tab: /^corners$/i, category: 'Korne', names: { 4: ['x1x_corners_total', 'Kornera Lart/Poshtë'], 5: ['x1x_corners_home', 'Pritesi Total Korneve'], 6: ['x1x_corners_away', 'Udhetuesi Total Korneve'] } },
  yellow: { tab: /^yellow cards$/i, category: 'Kartona', names: { 4: ['x1x_yellow_total', 'Kartona të Verdhë Lart/Poshtë'], 5: ['x1x_yellow_home', 'Pritesi Kartona të Verdhë'], 6: ['x1x_yellow_away', 'Udhetuesi Kartona të Verdhë'] } },
};
export const FILLED_LABELS = Object.values(TARGETS).flatMap((t) => Object.values(t.names).map(([, label]) => label));

function ouOutcome(o) {
  const m = String(o && o.name || '').match(/^(over|under)\b/i);
  const point = Number(o && o.parameter);
  const price = Number(o && o.odd);
  if (!m || !Number.isFinite(point) || !Number.isFinite(price) || price <= 1.01 || price > 100) return null;
  if (Math.abs((point % 1) - 0.5) > 1e-9) return null; // .5 lines only
  return { side: m[1].toLowerCase() === 'over' ? 'Lart' : 'Poshtë', point, price };
}

// tabs (the /v1/match/odds answer) -> { corners: [market...], yellow: [market...] } in the raw_json market shape
export function convertOdds(tabs, kinds = ['corners', 'yellow']) {
  const out = { corners: [], yellow: [] };
  if (!Array.isArray(tabs)) return out;
  for (const kind of kinds) {
    const t = TARGETS[kind];
    const tab = tabs.find((x) => x && t.tab.test(String(x.name || '').trim()));
    if (!tab || !Array.isArray(tab.odds)) continue;
    for (const mk of tab.odds) {
      const target = t.names[Number(mk && mk.groupId)];
      if (!target || !/^total( [12])?$/i.test(String(mk.name || '').trim())) continue;
      const byLine = new Map();
      for (const o of mk.outcomes || []) {
        const x = ouOutcome(o);
        if (!x) continue;
        if (!byLine.has(x.point)) byLine.set(x.point, {});
        byLine.get(x.point)[x.side] = x.price;
      }
      const outcomes = [];
      for (const [point, sides] of [...byLine.entries()].sort((a, b) => a[0] - b[0])) {
        if (sides.Lart == null || sides['Poshtë'] == null) continue; // both sides or nothing (a one-sided line is a stale half)
        outcomes.push({ name: 'Lart', price: sides.Lart, point }, { name: 'Poshtë', price: sides['Poshtë'], point });
      }
      if (outcomes.length) out[kind].push({ key: target[0], label: target[1], category: t.category, outcomes, source: '1xbet' });
    }
  }
  return out;
}

// ---------------- what LondonPro365 already offers ----------------
const isOwn = (m) => String(m && m.key || '').startsWith(XBET_KEY_PREFIX);
const totalsLike = (m) => (m.outcomes || []).some((o) => o.point != null || /^(lart|poshte|over|under|mbi|nen)\b|fiks|\+$/.test(norm(o.name)));
export function providerHas(ev, kind) {
  for (const b of (ev && ev.bookmakers) || []) {
    for (const m of b.markets || []) {
      if (isOwn(m)) continue;
      const label = norm(m.label || m.key);
      if (kind === 'corners' && /korn|corner/.test(label) && !/karton|card/.test(label) && totalsLike(m)) return true;
      if (kind === 'yellow' && /karton|card|booking/.test(label) && totalsLike(m)) return true;
    }
  }
  return false;
}

// Puts the 1xBet markets of `kinds` into the event (replacing earlier 1xBet ones of those kinds); returns a NEW event object.
// A kind LondonPro365 now covers is removed instead (its own market wins, never two prices for the same thing).
export function injectMarkets(ev, converted, kinds = ['corners', 'yellow']) {
  const copy = JSON.parse(JSON.stringify(ev || {}));
  if (!Array.isArray(copy.bookmakers) || !copy.bookmakers.length) copy.bookmakers = [{ title: 'LondonPro365', markets: [] }];
  const b0 = copy.bookmakers[0];
  b0.markets = Array.isArray(b0.markets) ? b0.markets : [];
  const kindOf = (m) => (/^x1x_corners/.test(m.key) ? 'corners' : /^x1x_yellow/.test(m.key) ? 'yellow' : null);
  const summary = { added: 0, removed: 0, skippedProviderHas: [] };
  for (const kind of kinds) {
    const before = b0.markets.length;
    b0.markets = b0.markets.filter((m) => kindOf(m) !== kind);
    summary.removed += before - b0.markets.length;
    if (providerHas(copy, kind)) { summary.skippedProviderHas.push(kind); continue; }
    for (const m of converted[kind] || []) { b0.markets.push(m); summary.added++; }
  }
  return { ev: copy, summary };
}
