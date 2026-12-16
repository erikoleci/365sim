// Match identification: which 365Scores match is which internal (matches_cache) match. Pure functions, unit tested.
//
// A link is never made from similar names alone. A candidate must pass ALL of:
//   - both clubs, in the SAME home/away order (a swapped pair is never trusted with money -- same rule as apiFootball.js),
//     identified by a 365Scores team id already confirmed for that name (learned map) or by the project's strict club
//     comparison sameTeam() (qualifier-aware: U19 / women / B teams never join the senior side);
//   - kick-off within SCORES365_MATCH_KICKOFF_TOLERANCE_MIN (default 15 min);
//   - competition consistency: if our league is already mapped to 365Scores competition ids, the candidate must be in one of them;
//   - uniqueness both ways: exactly one candidate for the internal match, and the 365Scores match is not claimed by another
//     internal match (except twin records of the SAME fixture, which this project has: one fixture, two provider records);
//   - not previously REJECTED by an admin for this internal match.
// Confidence then grows with independent evidence (kick-off closeness, team ids, competition id, exact names). Only links at or
// above SCORES365_AUTOLINK_MIN_CONFIDENCE (0.8) are made automatically; the rest are listed as proposals for the admin.
import { sameTeam, normTeam } from '../../fixtureDedupe.js';

const MIN = 60000;

export function sideEvidence(internalName, provId, provName, teamMap) {
  const norm = normTeam(internalName);
  const known = provId != null && teamMap ? teamMap.get(provId) : null;
  const byId = Boolean(known && known.has(norm));
  const byName = Boolean(provName) && sameTeam(internalName, provName);
  const exact = Boolean(provName) && norm !== '' && norm === normTeam(provName);
  return { ok: byId || byName, byId, byName, exact };
}

export function scoreCandidate(row, game, { teamMap = new Map(), compMap = new Map(), toleranceMin = 15 } = {}) {
  const t = Date.parse(row.start_time);
  const g = Date.parse(game.startTime);
  if (!Number.isFinite(t) || !Number.isFinite(g)) return null;
  const diffMin = Math.abs(t - g) / MIN;
  if (diffMin > toleranceMin) return null;
  const home = sideEvidence(row.home_team, game.homeTeamId, game.homeTeam, teamMap);
  const away = sideEvidence(row.away_team, game.awayTeamId, game.awayTeam, teamMap);
  if (!home.ok || !away.ok) return null;
  const leagueComps = row.league ? compMap.get(row.league) : null;
  let compAgrees = false;
  if (leagueComps && leagueComps.size && game.competitionId != null) {
    if (!leagueComps.has(game.competitionId)) return null; // our league is mapped elsewhere: not this match
    compAgrees = true;
  }
  let confidence = 0.55;
  if (diffMin <= 5) confidence += 0.25; else confidence += 0.1;
  if (home.byId) confidence += 0.1;
  if (away.byId) confidence += 0.1;
  if (compAgrees) confidence += 0.1;
  if (home.exact && away.exact) confidence += 0.05;
  confidence = Math.min(1, Math.round(confidence * 100) / 100);
  const method = ['teams' + (home.byId || away.byId ? '+ids' : ''), 'kickoff' + Math.round(diffMin) + 'm', compAgrees ? 'competition' : null].filter(Boolean).join('+');
  return { externalId: game.externalId, confidence, method, diffMin, competitionId: game.competitionId };
}

const twins = (a, b) => sameTeam(a.home_team, b.home_team) && sameTeam(a.away_team, b.away_team)
  && Math.abs(Date.parse(a.start_time) - Date.parse(b.start_time)) <= 10 * MIN;

// rows: internal matches; games: normalised 365Scores matches; links: stored scores365_links rows.
export function matchRows(rows, games, links = [], { teamMap = new Map(), compMap = new Map(), toleranceMin = 15, minConfidence = 0.8 } = {}) {
  const linkByMatch = new Map(links.map((l) => [l.match_id, l]));
  const rejected = new Set(links.filter((l) => l.state === 'REJECTED').map((l) => l.match_id + '|' + Number(l.external_id)));
  const takenBy = new Map(); // external id -> [internal ids] already linked (AUTO / MANUAL)
  for (const l of links) {
    if (l.state === 'REJECTED') continue;
    const k = Number(l.external_id);
    if (!takenBy.has(k)) takenBy.set(k, []);
    takenBy.get(k).push(l.match_id);
  }
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const out = { linked: [], kept: [], proposals: [], ambiguous: [], unmatched: 0 };
  const claims = new Map(); // external id -> [{ row, cand }]
  // Games sorted by kick-off: each internal match only looks at the games inside its time window (binary search), so a day
  // with thousands of matches on both sides stays cheap (sameTeam is the expensive part).
  const sorted = games.map((g) => ({ g, t: Date.parse(g.startTime) })).filter((x) => Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
  const windowOf = (t) => {
    let lo = 0, hi = sorted.length;
    const from = t - toleranceMin * MIN;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid].t < from) lo = mid + 1; else hi = mid; }
    const res = [];
    for (let i = lo; i < sorted.length && sorted[i].t <= t + toleranceMin * MIN; i++) res.push(sorted[i].g);
    return res;
  };
  for (const row of rows) {
    const existing = linkByMatch.get(row.id);
    if (existing && existing.state !== 'REJECTED') { out.kept.push({ matchId: row.id, externalId: Number(existing.external_id), state: existing.state }); continue; }
    const cands = [];
    const rt = Date.parse(row.start_time);
    if (!Number.isFinite(rt)) { out.unmatched++; continue; }
    for (const g of windowOf(rt)) {
      if (rejected.has(row.id + '|' + g.externalId)) continue;
      const c = scoreCandidate(row, g, { teamMap, compMap, toleranceMin });
      if (c) cands.push(c);
    }
    if (!cands.length) { out.unmatched++; continue; }
    if (cands.length > 1) { out.ambiguous.push({ matchId: row.id, candidates: cands.map((c) => c.externalId), reason: 'several 365Scores matches fit' }); continue; }
    const cand = cands[0];
    if (!claims.has(cand.externalId)) claims.set(cand.externalId, []);
    claims.get(cand.externalId).push({ row, cand });
  }
  for (const [extId, list] of claims) {
    const alreadyLinked = (takenBy.get(extId) || []).map((id) => rowById.get(id) || { id, home_team: '', away_team: '', start_time: '' });
    const all = [...list.map((x) => x.row), ...alreadyLinked];
    const allTwins = all.every((a) => all.every((b) => a === b || (a.home_team && b.home_team && twins(a, b))));
    if (!allTwins) {
      for (const { row } of list) out.ambiguous.push({ matchId: row.id, candidates: [extId], reason: '365Scores match also fits another internal match' });
      continue;
    }
    for (const { row, cand } of list) {
      const entry = { matchId: row.id, externalId: extId, confidence: cand.confidence, method: cand.method, competitionId: cand.competitionId, league: row.league || null };
      if (cand.confidence >= minConfidence) out.linked.push(entry); else out.proposals.push(entry);
    }
  }
  return out;
}
