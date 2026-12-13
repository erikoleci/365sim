// How cards are counted in the card COUNT markets ("Lart/Poshtë Kartona", team card totals, exact / range). Owner's decision 13.12:
//   yellow = 1 card, a straight red = 1 card, a red that ends a player's second yellow = 2 cards (so Comuzzo, yellow 62' then sent off 84':
//   1 + 2 = 3, and Inter - Torino with Abate 1 and Spence 1 makes 5).
// The London365 feed logs a second-yellow dismissal as a plain RED_CARD after the player's YELLOW_CARD (no flag), so it is recognised by the
// name: a red of a player who already has a yellow of the same team in this match (surname match, "Comuzzo P." = "Pietro Comuzzo"), or a
// detail that says so (API-Football / Flashscore fills). Without names a red stays a straight red (1): never invented.
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const surname = (s) => norm(s).replace(/\(.*?\)/g, ' ').split(/[^a-z0-9]+/).filter((t) => t.length >= 3).sort((a, b) => b.length - a.length)[0] || '';
const SECOND_YELLOW_DETAIL = /second yellow|2nd yellow|yellow.?red|e dyte e verdhe/i;
const SECOND_YELLOW_MARK = /\(\s*2nd yellow\s*\)/i; // written into the player field by the Flashscore fill (flashscore.js)

// events: [{ type, team: 'home' | 'away', player?, detail? }] in the order they happened ->
//   home / away          = reds that were a second yellow for sure (same player's earlier yellow, or the detail says so)
//   possibleHome / Away  = reds that are a second yellow OR could be one: no earlier yellow of that team can be ruled out because a name is
//                          missing (a yellow or the red without a name). possible - home = the unsure ones, which settlement judges both ways.
export function secondYellowReds(events) {
  const out = { home: 0, away: 0, possibleHome: 0, possibleAway: 0 };
  const yellows = { home: [], away: [] };
  for (const e of events || []) {
    if (!e || (e.team !== 'home' && e.team !== 'away')) continue;
    const side = e.team === 'home' ? 'Home' : 'Away';
    if (e.type === 'YELLOW_CARD') yellows[e.team].push({ s: surname(e.player), used: false });
    else if (e.type === 'RED_CARD') {
      const s = surname(e.player);
      const y = s ? yellows[e.team].find((x) => !x.used && x.s === s) : null;
      if (y) y.used = true;
      if (y || SECOND_YELLOW_DETAIL.test(String(e.detail || '')) || SECOND_YELLOW_MARK.test(String(e.player || ''))) { out[e.team]++; out['possible' + side]++; continue; }
      const maybe = yellows[e.team].find((x) => !x.used && (!x.s || !s)); // an earlier yellow whose owner we cannot rule out
      if (maybe) { maybe.used = true; out['possible' + side]++; }
    }
  }
  return out;
}

// Cards of one side for the count markets. `plain` = the feed's own yellow + red total, used only when the colour split is missing;
// `redSecond` = how many of the reds were second yellows (0 / undefined when not known).
export function cardsCounted(yellow, red, plain, redSecond) {
  if (!Number.isFinite(yellow) || !Number.isFinite(red)) return plain;
  return yellow + red + (Number.isFinite(redSecond) ? redSecond : 0);
}
