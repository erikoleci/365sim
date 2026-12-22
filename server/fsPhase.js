// What Flashscore says about the phase of a LIVE match of ours, kept in memory (nothing is stored, nothing is decided here).
// The link to the Flashscore fixture is made once (names + kick-off + country, flashscore.js) and then kept by its ID, so a later cycle reads
// the same fixture, never a look-alike. A phase counts only after it was seen in two cycles in a row ("verified") and only while it is fresh.
//   phase: '1H' | 'HT' | '2H' | 'ET' | 'PEN' | 'FT' (finished: after 90', after extra time or after penalties) | 'OTHER' (interrupted, abandoned, awaiting...)
const FRESH_MS = 5 * 60000; // the Flashscore cycle runs every ~90 s: older than this = no information
const seen = new Map(); // matchId -> { fsId, phase, count, at, since, home, away, stageId }
const links = new Map(); // matchId -> Flashscore fixture id

export const fsLinkOf = (matchId) => links.get(matchId);
export const rememberFsLink = (matchId, fsId) => { if (links.size > 5000) links.clear(); links.set(matchId, String(fsId)); };

// One observation per cycle. 'BREAK' (the pause between the two halves of extra time) keeps the extra-time phase.
export function noteFsPhase(matchId, obs, now = Date.now()) {
  if (!matchId || !obs || !obs.phase) return;
  const prev = seen.get(matchId);
  let phase = obs.phase;
  if (phase === 'BREAK') phase = prev && (prev.phase === 'ET') ? 'ET' : 'OTHER';
  if (seen.size > 5000) seen.clear();
  const same = prev && prev.phase === phase && prev.fsId === obs.fsId;
  seen.set(matchId, {
    fsId: obs.fsId, phase, count: same ? prev.count + 1 : 1, at: now, since: same ? prev.since : now, home: obs.home ?? null, away: obs.away ?? null,
    stageId: obs.stageId ?? null, start: obs.start ?? null,
    sawEt: Boolean((prev && prev.sawEt) || phase === 'ET'), sawPen: Boolean((prev && prev.sawPen) || phase === 'PEN'),
  });
}
// The phase, or null when unknown / stale. `verified` (default) = seen in two cycles in a row.
export function getFsPhase(matchId, now = Date.now(), { verified = true } = {}) {
  const v = seen.get(matchId);
  if (!v || now - v.at > FRESH_MS) return null;
  if (verified && v.count < 2) return null;
  return v;
}
export const forgetFsPhase = (matchId) => { seen.delete(matchId); links.delete(matchId); };
export const __resetFsPhaseForTests = () => { seen.clear(); links.clear(); };
