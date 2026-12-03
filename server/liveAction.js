// Decodes the gamedetails `VC` attribute into "what is happening on the pitch
// right now" (the line the provider shows inside its green pitch widget, e.g.
// "Hapoel Tel Aviv - Korne").
//
// VERIFIED ONLY AGAINST CAPTURES the site owner labelled by hand while
// watching the provider's pitch (Hapoel Tel Aviv v Hapoel Haifa). The first
// digit is the team (1 = home, 2 = away; confirmed against the per-team
// counters that moved together with each event: C1 for a home corner, H2 for
// a home offside, H4 for a home dangerous attack, A3 / A4 for away attacks /
// dangerous attacks). The rest is the action code.
//
// Anything not in this table returns null on purpose -- an unknown code must
// show nothing rather than a guessed label (no fabricated live data).
//
//   captured VC  -> owner's label
//   11000 / 21000  sulm i rrezikshem   (dangerous attack)
//   21001          sulm                (attack)
//   21002          zoterin topin       (holding the ball)
//   21007          rivene fundore
//   11004          korne               (corner)
//   11234          pozicion jashte loje (offside)
//   21024          rivenje anesore     (throw-in)
//   21011          goditje ne porte    (shot on target)
//   11013          nderrim             (substitution)
//   21003          gol                 (away goal, SC 0-2 -> 0-3)
//   11010          gjuajtje e lirë     (free kick, confirmed by the owner)
//   1015           pushim              (end of first half; seen with T=2700, SC=2-1,
//                                       Odd 2 v Viking 2, no team digit)
//   1017           ndeshja mbaroi      (full time; seen with T=5400, TT=0, SC=3-3,
//                                       Central Stallions v Deren FC, no team digit)
//   11236          goditje denimi      (= gjuajtje e lirë / faull, same thing: owner-confirmed 2026-11-04; NOT a penalty)
// NOTE: the side of 21002 and 21007 is taken from the same first-digit rule;
// no counter moved with those two to double-check it.

const ACTIONS = {
  '1000': { kind: 'dangerous_attack', label: 'Sulm i rrezikshëm' },
  '1001': { kind: 'attack', label: 'Sulm' },
  '1002': { kind: 'possession', label: 'Zotëron topin' },
  '1003': { kind: 'goal', label: 'Gol' },
  '1004': { kind: 'corner', label: 'Korne' },
  '1010': { kind: 'free_kick', label: 'Gjuajtje e lirë' },
  '1007': { kind: 'back_line_restart', label: 'Rivënie fundore' },
  '1011': { kind: 'shot_on_target', label: 'Goditje në portë' },
  '1013': { kind: 'substitution', label: 'Ndërrim' },
  '1015': { kind: 'half_time', label: 'Pushim' },
  '1017': { kind: 'full_time', label: 'Ndeshja mbaroi' },
  // Penalty (owner-observed 2026-11-12, Ghana v Somalia: penalty missed at minute 14; the panel showed ONE new code, 1023,
  // first seen at T=839 s = 13:59, home side, score stayed 0-0). One sighting: confirm with the next penalty (vc-penalty-candidates).
  '1023': { kind: 'penalty', label: 'Penallti' },
  // Owner-confirmed 2026-11-26 on Marseille v Levski Sofia, two penalties: 1008 came first both times (scored one: 11008 -89s, 21005 = away
  // yellow card, 11008 -33s, then the goal 11003; missed one at 51': 11008 at 48:20, 11333 at 49:14, 11023 at 50:22, nothing else 11008 in
  // 25 minutes). So 1008 = penalty awarded, 1023 = the penalty itself (seen when it was MISSED: Ghana v Somalia and this one). Both pause betting.
  '1008': { kind: 'penalty', label: 'Penallti' },
  // 1333 is seen only around penalties, and it is NOT known which step it is: Marseille v Levski 26.11 (11333 at 49:14, between the 11008 and
  // the 11023 of the missed one) and Juventus v Sassuolo 3.12 (a VAR check, then a penalty and the goal at 42:16; 11333 was the ONLY unlabelled code in
  // the 3 minutes before it, at -140 s, and no 1008 / 1023 came; the owner is not sure whether it is the VAR check or the penalty). So it carries a
  // neutral label and its own kind: it pauses betting (see penaltyLock.js) but is never shown as "Penallti" and never logs a PENALTY event.
  '1333': { kind: 'review', label: 'Kontroll' },
  '1024': { kind: 'throw_in', label: 'Rivënie anësore' },
  '1025': { kind: 'injury', label: 'Dëmtim' }, // player injured (owner-confirmed; seen VC="1025", FC Van v Gandzasar Kapan, T=3717)
  '1234': { kind: 'offside', label: 'Pozicion jashtë loje' },
  // "Goditje dënimi" is the same as a free kick / foul (owner-confirmed 2026-11-04), so it is NOT a penalty: no betting pause,
  // no PENALTY event. The penalty code is 1023 (see above).
  '1236': { kind: 'free_kick', label: 'Gjuajtje e lirë' }, // VC="11236", Central Stallions v Deren FC, T=4827
};

const LABELS = Object.fromEntries(Object.values(ACTIONS).map((a) => [a.kind, a.label]));
// Build an action from a side and a kind (used by the counter-derived path).
export function makeAction(side, kind) {
  return LABELS[kind] ? { side, kind, label: LABELS[kind] } : null;
}

export function decodeLiveAction(vc) {
  const s = String(vc ?? '').trim();
  // A 4-digit code carries no team digit (seen: VC="1007", labelled "rivene
  // fundore" by the owner): same action table, side unknown.
  if (/^\d{4}$/.test(s) && ACTIONS[s]) return { side: null, kind: ACTIONS[s].kind, label: ACTIONS[s].label };
  if (!/^[12]\d+$/.test(s)) return null;
  const entry = ACTIONS[s.slice(1)];
  if (!entry) return null;
  // The break / the final whistle belong to neither team, whatever the first digit says.
  const side = entry.kind === 'half_time' || entry.kind === 'full_time' ? null : s[0] === '1' ? 'home' : 'away';
  return { side, kind: entry.kind, label: entry.label };
}
