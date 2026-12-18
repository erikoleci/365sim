// Penalty SHOOTOUT of a cup tie (after the 90 minutes): kick-by-kick state read from the provider's gamedetails codes, and the
// settlement of the shootout markets of London (6 markets seen on Napoli - Fiorentina 16.12).
//
// Codes (VC), VERIFIED against the feed frames of Bologna - Palermo 15.12 (shootout 2-1, nine kicks, owner's livescore as reference):
//   {1|2}0021  a kick is about to be taken   (1 home, 2 away)
//   {1|2}0008  that kick was SCORED
//   {1|2}0009  that kick was MISSED / saved
//   1021       the shootout is over          (no team digit)
// They are read ONLY once the match's final whistle (VC 1017, clock >= 5400 s) has been seen, because the same digits can mean something
// else inside the 90 minutes. A result code counts only after a kick code of the same side (a repeated frame is not counted twice).
//
// Markets (option "1" = Over, "2" = Under: read from the prices, e.g. "Totali i Penalltive te Gjuajtura 10.5": "1" @ 3.00, "2" @ 1.36,
// where Over 10.5 needs sudden death; it is NOT confirmed by the provider, so the three totals are settled by hand unless
// SHOOTOUT_TOTALS_AUTO=1 is set after the owner has checked the first tickets):
//   "Skuadra qe kualifikohet"                      1 / 2          the team that wins the shootout
//   "Rezulat i Sakte me Penallti"                  "H:A"          the final shootout score
//   "Penallti Te Shenuara Total N"                 Over / Under   goals scored by both
//   "Totali i Penalltive te Gjuajtura N"           Over / Under   kicks taken by both
//   "Totali i Penalltive te Shenuara Pritesi|Udhetuesi N"         goals of one side
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// The final whistle of the 90 minutes (VC 1017, clock >= 5400 s) seen for a match: from then on only the shootout markets stay open.
const fullTime = new Set();
export function markFullTime(id, clockSeconds) {
  if (!id || !(Number(clockSeconds) >= 5400)) return;
  if (fullTime.size > 2000) fullTime.clear();
  fullTime.add(id);
}
export const hasFullTime = (id) => fullTime.has(id);
export const clearFullTime = (id) => { fullTime.delete(id); };
const lastKickAt = new Map();
export const SHOOTOUT_PAUSE_MS = Math.max(0, Number(process.env.SHOOTOUT_PAUSE_SECONDS ?? 12)) * 1000;

const states = new Map(); // matchId -> { kicks: [{ side, scored }], pending: side|null, ended: bool }
const get = (id) => { let s = states.get(id); if (!s) { s = { kicks: [], pending: null, ended: false }; states.set(id, s); } return s; };

// Feeds one VC code. Returns true when it was a shootout code that changed the state.
export function applyShootoutCode(matchId, vc) {
  const code = String(vc ?? '').trim();
  const s = get(matchId);
  if (code === '1021') { if (s.ended) return false; s.ended = true; s.pending = null; return true; }
  const m = code.match(/^([12])(0021|0008|0009)$/);
  if (!m || s.ended) return false;
  const side = m[1] === '1' ? 'home' : 'away';
  if (m[2] === '0021') { s.pending = side; return true; }
  if (s.pending !== side) return false; // a result without its kick (repeated frame): ignored
  s.kicks.push({ side, scored: m[2] === '0008' });
  lastKickAt.set(matchId, Date.now());
  s.pending = null;
  return true;
}

export function shootoutSnapshot(matchId) {
  const s = states.get(matchId);
  if (!s || (!s.kicks.length && !s.ended)) return null;
  const n = (side, scoredOnly) => s.kicks.filter((k) => k.side === side && (!scoredOnly || k.scored)).length;
  return {
    homeScored: n('home', true), awayScored: n('away', true), homeTaken: n('home', false), awayTaken: n('away', false),
    kicks: s.kicks.length, ended: s.ended,
  };
}
export const restoreShootout = (matchId, snap) => { // from the database, after a restart
  if (!snap) return;
  const s = get(matchId);
  if (s.kicks.length) return;
  for (let i = 0; i < snap.homeTaken; i++) s.kicks.push({ side: 'home', scored: i < snap.homeScored });
  for (let i = 0; i < snap.awayTaken; i++) s.kicks.push({ side: 'away', scored: i < snap.awayScored });
  s.ended = Boolean(snap.ended);
};
export const lastShootoutActivity = (matchId) => lastKickAt.get(matchId) || 0;
export const forgetShootout = (matchId) => { states.delete(matchId); lastKickAt.delete(matchId); };

export const isShootoutMarket = (name) => {
  const n = norm(name);
  return n === 'skuadra qe kualifikohet' || n === 'rezulat i sakte me penallti' || n === 'rezultat i sakte me penallti'
    || /^penallti te shenuara total [\d.]+$/.test(n) || /^totali i penalltive te gjuajtura [\d.]+$/.test(n)
    || /^totali i penalltive te shenuara (pritesi|udhetuesi) [\d.]+$/.test(n);
};

// 'WON' | 'LOST' | 'VOID' | null (null = left PENDING for the owner). Only once the shootout is over.
export function shootoutLegOutcome(marketName, selectionName, snap, { totalsAuto = process.env.SHOOTOUT_TOTALS_AUTO === '1' } = {}) {
  if (!snap || !snap.ended) return null;
  // A shootout always has a winner and at least three kicks a side (five unless decided earlier): an "over" seen with no kick
  // or with a level score means the kicks were not read (l365-5403445 on 18.12.2026: ended 0-0 with no kick). Nothing is settled.
  if ((snap.homeTaken || 0) + (snap.awayTaken || 0) < 6 || snap.homeScored === snap.awayScored) return null;
  const n = norm(marketName);
  const opt = norm(selectionName);
  const sc = snap.homeScored, aw = snap.awayScored;
  if (n === 'skuadra qe kualifikohet') {
    if (sc === aw) return null; // a shootout always has a winner: no usable result, never guessed
    return (opt === '1') === (sc > aw) && (opt === '1' || opt === '2') ? 'WON' : opt === '1' || opt === '2' ? 'LOST' : null;
  }
  if (n === 'rezulat i sakte me penallti' || n === 'rezultat i sakte me penallti') {
    const m = opt.match(/^(\d+)\s*[:\-]\s*(\d+)$/);
    return m ? (Number(m[1]) === sc && Number(m[2]) === aw ? 'WON' : 'LOST') : null;
  }
  if (!totalsAuto) return null;
  let m = n.match(/^penallti te shenuara total ([\d.]+)$/);
  let value = null; let line = null;
  if (m) { value = sc + aw; line = Number(m[1]); }
  if (!m) { m = n.match(/^totali i penalltive te gjuajtura ([\d.]+)$/); if (m) { value = snap.homeTaken + snap.awayTaken; line = Number(m[1]); } }
  if (!m) { m = n.match(/^totali i penalltive te shenuara (pritesi|udhetuesi) ([\d.]+)$/); if (m) { value = m[1] === 'pritesi' ? sc : aw; line = Number(m[2]); } }
  if (!m || !Number.isFinite(line) || !Number.isFinite(value) || value === line) return null;
  if (opt !== '1' && opt !== '2') return null;
  return (opt === '1') === (value > line) ? 'WON' : 'LOST';
}

const totalsAuto = () => process.env.SHOOTOUT_TOTALS_AUTO === '1';
// Offered to players only when an automatic rule settles it: the two certain markets, and the totals once SHOOTOUT_TOTALS_AUTO=1.
export const isOfferedShootoutMarket = (name) => {
  if (!isShootoutMarket(name)) return false;
  const n = norm(name);
  return n === 'skuadra qe kualifikohet' || n.includes('sakte me penallti') || totalsAuto();
};

// In play, a shootout market is open from the final whistle until the shootout ends, except a few seconds after every kick (the provider
// reprices) and once the kicks so far already decide the line. Returns a block code or null.
export function shootoutBlockReason(matchId, marketName, selectionName, now = Date.now()) {
  if (!hasFullTime(matchId)) return 'SHOOTOUT_NOT_STARTED';
  const snap = shootoutSnapshot(matchId);
  if (snap && snap.ended) return 'MATCH_FINISHED';
  if (SHOOTOUT_PAUSE_MS > 0 && now - (lastKickAt.get(matchId) || 0) < SHOOTOUT_PAUSE_MS) return 'SHOOTOUT_PAUSE';
  if (!snap) return null;
  const n = norm(marketName); const opt = norm(selectionName);
  const exact = opt.match(/^(\d+)\s*[:\-]\s*(\d+)$/);
  if (exact && n.includes('sakte me penallti')) return snap.homeScored > Number(exact[1]) || snap.awayScored > Number(exact[2]) ? 'OUTCOME_DECIDED' : null;
  let value = null; let line = null; let m;
  if ((m = n.match(/^penallti te shenuara total ([\d.]+)$/))) { value = snap.homeScored + snap.awayScored; line = Number(m[1]); }
  else if ((m = n.match(/^totali i penalltive te gjuajtura ([\d.]+)$/))) { value = snap.homeTaken + snap.awayTaken; line = Number(m[1]); }
  else if ((m = n.match(/^totali i penalltive te shenuara (pritesi|udhetuesi) ([\d.]+)$/))) { value = m[1] === 'pritesi' ? snap.homeScored : snap.awayScored; line = Number(m[2]); }
  if (value != null && Number.isFinite(line) && value > line) return 'OUTCOME_DECIDED'; // Over won, Under lost: the line is closed
  return null;
}
