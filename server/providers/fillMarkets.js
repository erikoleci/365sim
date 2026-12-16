// Markets added by the fill providers (1-3plus: key x3p_*, 1xBet: key x1x_*) living next to LondonPro365's own markets in one
// raw_json. LondonPro365's refresh (london365/persist.js) must neither wipe them every few minutes nor count them as its own:
//   - its "is the new answer smaller than what we have?" check and its merge only look at LondonPro365's markets;
//   - before kick-off the fill markets are carried over to the fresh event, except a kind LondonPro365 now offers itself
//     (never two prices for one thing; the provider's next cycle rewrites them anyway);
//   - once the match is not UPCOMING any more they are dropped: they are pre-match prices (marketRules also refuses them in play).
import { londonHas, londonFamilies, marketFamily } from './threeplus/markets.js';

export const isFillMarket = (m) => /^x3p_|^x1x_/.test(String((m && m.key) || ''));
const marketsOf = (ev) => (ev && Array.isArray(ev.bookmakers) && ev.bookmakers[0] && Array.isArray(ev.bookmakers[0].markets) ? ev.bookmakers[0].markets : []);

// -> { clean: event without fill markets (a copy only when there were some), fill: [markets] }
export function splitFill(ev) {
  const all = marketsOf(ev);
  const fill = all.filter(isFillMarket);
  if (!fill.length) return { clean: ev, fill: [] };
  const clean = { ...ev, bookmakers: ev.bookmakers.map((b, i) => (i === 0 ? { ...b, markets: all.filter((m) => !isFillMarket(m)) } : b)) };
  return { clean, fill };
}

const groupOf = (m) => (/corners/.test(m.key) ? 'corners' : /cards|yellow/.test(m.key) ? 'cards' : 'main');

// Puts the fill markets back into LondonPro365's fresh event (pre-match only). Returns the event to store.
export function carryFill(ev, fill, { upcoming }) {
  if (!upcoming || !fill || !fill.length || !ev || !Array.isArray(ev.bookmakers) || !ev.bookmakers.length) return ev;
  const fam = londonFamilies(ev);
  const keep = fill.filter((m) => {
    const g = groupOf(m);
    if (g === 'main') return !fam.has(marketFamily(m, ev));
    return !londonHas(ev, g);
  });
  if (!keep.length) return ev;
  const own = marketsOf(ev).filter((m) => !isFillMarket(m));
  return { ...ev, bookmakers: ev.bookmakers.map((b, i) => (i === 0 ? { ...b, markets: [...own, ...keep] } : b)) };
}
