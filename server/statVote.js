// Final corner / card totals of a finished match are written by several sources that can disagree: the stored live counter of the in-play
// record, its event log, the same two on the catalogue twin, and Flashscore. "The highest value wins" is wrong whenever one of them took
// a phantom event (Madryn - Colon 19.12: counter 9, Flashscore 9, log 10 -> "over 9.5" paid). So the value that at least TWO sources agree on
// (and that more sources back than any other) settles; with no such majority the totals are "disputed" and the legs stay open for the owner.
// Pure: no database, no clock. candidates = [{ src, vals: [[home, away], ...] }]. A candidate with several vals (Flashscore cards, whose
// yellow count includes a second yellow that our log keeps as a red) backs a group only when exactly one of its vals matches one.
const ok = (c) => c && Array.isArray(c.vals) && c.vals.length > 0 && c.vals.every((v) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n)));
const key = (v) => v[0] + ':' + v[1];

export function voteCounters(candidates) {
  const list = (candidates || []).filter(ok);
  if (!list.length) return { status: 'none' };
  if (list.length === 1) return { status: 'single', value: list[0].vals[0], groups: [{ value: list[0].vals[0], srcs: [list[0].src] }] };
  const groups = new Map();
  const add = (v, src) => { const k = key(v); if (!groups.has(k)) groups.set(k, { value: v, srcs: [] }); groups.get(k).srcs.push(src); };
  for (const c of list.filter((x) => x.vals.length === 1)) add(c.vals[0], c.src);
  for (const c of list.filter((x) => x.vals.length > 1)) {
    const hits = c.vals.filter((v) => groups.has(key(v)));
    if (hits.length === 1) add(hits[0], c.src); // matches exactly one existing group: it backs it
    else if (hits.length === 0) add(c.vals[0], c.src); // matches none: its own opinion
    // matches several groups: it cannot tell them apart, so it abstains (never breaks a tie by accident)
  }
  const sorted = [...groups.values()].sort((a, b) => b.srcs.length - a.srcs.length);
  if (sorted.length === 1) return { status: 'agreed', value: sorted[0].value, groups: sorted };
  if (sorted[0].srcs.length >= 2 && sorted[0].srcs.length > sorted[1].srcs.length) return { status: 'agreed', value: sorted[0].value, groups: sorted };
  return { status: 'disputed', groups: sorted };
}
