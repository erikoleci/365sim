// How cards are counted in the card COUNT markets ("Lart/Poshtë Kartona", team card totals, exact / range). Owner's decision 20.12 (it replaces
// the 13.12 one, which counted a straight red as 1 and only a second-yellow red as 2):
//   yellow = 1 card, a red card of ANY kind (straight red or the one that ends a second yellow) = 2 cards.
// So a player with a yellow and then a second-yellow dismissal still makes 1 + 2 = 3, and a straight red is 2. Nothing is guessed from names any
// more: the yellow and red rows alone decide. secondYellowReds() below is kept only for the vote against Flashscore, which counts a second yellow
// in BOTH its "Yellow cards" and "Red cards" (statVote / applyStatVote).
// The London365 feed logs a second-yellow dismissal as a plain RED_CARD after the player's YELLOW_CARD (no flag), recognised by the name.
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

// Cards of one side for the count markets. `plain` = the feed's own yellow + red total, used only when the colour split is missing
// (then a red can only count 1: the split is what makes it 2). `redSecond` is no longer needed and is ignored.
export function cardsCounted(yellow, red, plain, _redSecond) {
  if (!Number.isFinite(yellow) || !Number.isFinite(red)) return plain;
  return yellow + 2 * red;
}
