import { describe, it, expect, vi } from 'vitest';
vi.mock('../server/db.js', () => ({ pool: { query: async () => ({ rows: [] }) }, default: { query: async () => ({ rows: [] }) } }));
const { normalizeMatchList, normalizeMatchDetails, statusKind, compactJson } = await import('../server/providers/365scores/normalize.js');
const { mergeMatch } = await import('../server/providers/365scores/merge.js');
const { matchRows, scoreCandidate } = await import('../server/providers/365scores/matcher.js');
const { compareMatch } = await import('../server/providers/365scores/verify.js');
const { shouldFetchDetails, localDate } = await import('../server/providers/365scores/sync.js');
const { providerHealth } = await import('../server/providers/365scores/index.js');

// A match list in the shape of the public 365Scores web API.
const g365 = (o = {}) => ({
  id: 4627856, sportId: 1, competitionId: 7, competitionDisplayName: 'Premier League', startTime: '2026-12-16T20:00:00+01:00',
  statusGroup: 3, statusText: '2nd Half', shortStatusText: '', gameTime: 67,
  homeCompetitor: { id: 110, name: 'Manchester City', score: 2 }, awayCompetitor: { id: 105, name: 'Arsenal', score: 1 }, ...o,
});
const list365 = (games) => ({ competitions: [{ id: 7, name: 'Premier League', countryId: 1 }], countries: [{ id: 1, name: 'England' }], games });

describe('365Scores normalisation (defensive, shape unverified)', () => {
  it('reads the 365Scores web shape', () => {
    const { matches, shape } = normalizeMatchList(list365([g365(), g365({ id: 2, homeCompetitor: { id: 1, name: 'A', score: -1 }, awayCompetitor: { id: 2, name: 'B', score: -1 }, statusGroup: 2, statusText: 'Scheduled' })]));
    expect(shape).toMatchObject({ gamesPath: 'games', rawCount: 2, usable: 2 });
    expect(matches[0]).toMatchObject({ externalId: 4627856, competitionId: 7, competitionName: 'Premier League', countryName: 'England', homeTeamId: 110, homeTeam: 'Manchester City', awayTeam: 'Arsenal', homeScore: 2, awayScore: 1, statusKind: 'LIVE', minute: '67', startTime: '2026-12-16T19:00:00.000Z' });
    expect(matches[1]).toMatchObject({ statusKind: 'SCHEDULED', homeScore: null, awayScore: null }); // -1 = no score
  });
  it('reads re-shaped answers inside an envelope', () => {
    const { matches, shape } = normalizeMatchList({ success: true, data: { matches: [{ matchId: 9, startDate: '2026-12-16T18:00:00Z', homeTeam: { id: 3, name: 'X' }, awayTeam: { id: 4, name: 'Y' }, status: { short: 'FT' }, score: { home: 0, away: 0 } }] } });
    expect(shape.gamesPath).toBe('matches');
    expect(matches[0]).toMatchObject({ externalId: 9, homeTeam: 'X', awayTeam: 'Y', statusKind: 'FINISHED', homeScore: 0, awayScore: 0 });
  });
  it('drops rows it cannot identify instead of guessing', () => {
    const { matches, shape } = normalizeMatchList({ games: [{ id: 1 }, { homeCompetitor: { name: 'A' } }, 'x'] });
    expect(matches).toHaveLength(0);
    expect(shape.dropped).toBe(2);
    expect(normalizeMatchList(null).matches).toEqual([]);
    expect(normalizeMatchList({ unrelated: 1 }).shape.gamesPath).toBeNull();
  });
  it('classifies statuses, including extra time, penalties and abnormal endings', () => {
    const k = (text, short, group) => statusKind({ text, short, group }).kind;
    expect(k('Ended', 'FT')).toBe('FINISHED');
    expect(k('After Penalties', 'Pen')).toBe('FINISHED_PEN');
    expect(k('After Extra Time', 'AET')).toBe('FINISHED_AET');
    expect(k('Halftime', 'HT')).toBe('HALFTIME');
    expect(k('Extra Time')).toBe('EXTRA_TIME');
    expect(k('Penalties')).toBe('PENALTIES');
    expect(k('Postponed')).toBe('POSTPONED');
    expect(k('Cancelled')).toBe('CANCELLED');
    expect(k('Abandoned')).toBe('ABANDONED');
    expect(k('Interrupted')).toBe('SUSPENDED');
    expect(k('1st Half')).toBe('LIVE');
    expect(k('Not Started')).toBe('SCHEDULED');
    expect(k(null, null, 4)).toBe('FINISHED');
    expect(statusKind({ group: 4 }).source).toBe('group');
    expect(k('Something new')).toBe('UNKNOWN');
    expect(k('2nd Half', 'FT')).toBe('LIVE'); // the long text wins over a stale short code
    expect(k(null, 'HT')).toBe('HALFTIME');
  });
  it('turns details into a match plus stable, de-duplicated incidents', () => {
    const details = { game: { ...g365({ statusText: 'Ended', statusGroup: 4 }), members: [{ id: 77, name: 'E. Haaland' }], events: [
      { competitorId: 110, gameTime: 12, eventType: { name: 'Goal' }, playerId: 77 },
      { competitorId: 105, gameTime: 30, eventType: { name: 'Goal', subTypeName: 'Penalty' }, playerName: 'B. Saka' },
      { competitorId: 110, gameTime: 55, eventType: { name: 'Yellow Card' } },
      { competitorId: 110, gameTime: 55, eventType: { name: 'Yellow Card' } },
      { competitorId: 105, gameTime: 80, eventType: { name: 'Goal', subTypeName: 'Own Goal' } },
    ] } };
    const a = normalizeMatchDetails(details);
    const b = normalizeMatchDetails(details);
    expect(a.match.statusKind).toBe('FINISHED');
    expect(a.events.map((e) => [e.type, e.side, e.minute])).toEqual([['GOAL', 'home', 12], ['PENALTY_GOAL', 'away', 30], ['YELLOW_CARD', 'home', 55], ['YELLOW_CARD', 'home', 55], ['OWN_GOAL', 'away', 80]]);
    expect(a.events[0].player).toBe('E. Haaland');
    expect(new Set(a.events.map((e) => e.key)).size).toBe(5); // two identical-looking cards keep two keys
    expect(b.events.map((e) => e.key)).toEqual(a.events.map((e) => e.key)); // same answer -> same keys -> no duplicates on re-sync
    expect(normalizeMatchDetails({}).match).toBeNull();
  });
  it('caps stored JSON', () => {
    expect(compactJson({ data: { a: 1 } })).toBe('{"a":1}');
    expect(JSON.parse(compactJson({ big: 'x'.repeat(100) }, 50))).toMatchObject({ truncated: true });
    expect(compactJson(null)).toBeNull();
  });
});

describe('365Scores merge rules', () => {
  const stored = { external_id: 1, status_kind: 'LIVE', status_source: 'text', home_score: 1, away_score: 0, home_team: 'A', minute: '60' };
  it('never overwrites stored data with null', () => {
    const { row, changed } = mergeMatch(stored, { externalId: 1, statusKind: 'LIVE', statusSource: 'text', homeScore: null, awayScore: null, homeTeam: null, minute: '61' });
    expect(row.home_score).toBe(1);
    expect(row.home_team).toBe('A');
    expect(changed).toEqual(['minute']);
  });
  it('writes nothing when nothing changed', () => {
    expect(mergeMatch(stored, { statusKind: 'LIVE', statusSource: 'text', homeScore: 1, awayScore: 0, minute: '60' }).changed).toEqual([]);
  });
  it('UNKNOWN never replaces a known status', () => {
    const { row, changed } = mergeMatch(stored, { statusKind: 'UNKNOWN', homeScore: 5, awayScore: 5 });
    expect(row.status_kind).toBe('LIVE');
    expect(row.home_score).toBe(1);
    expect(changed).toEqual([]);
  });
  it('does not walk a finished match back to live, and reports the conflict', () => {
    const { row, conflict } = mergeMatch({ ...stored, status_kind: 'FINISHED', home_score: 2, away_score: 0 }, { statusKind: 'LIVE', homeScore: 1, awayScore: 0 });
    expect(row.status_kind).toBe('FINISHED');
    expect(row.home_score).toBe(2);
    expect(conflict).toMatch(/FINISHED/);
  });
  it('accepts normal progress (live -> finished, VAR-corrected score)', () => {
    expect(mergeMatch(stored, { statusKind: 'FINISHED', homeScore: 1, awayScore: 0 }).row.status_kind).toBe('FINISHED');
    expect(mergeMatch({ ...stored, home_score: 2 }, { statusKind: 'LIVE', homeScore: 1, awayScore: 0 }).row.home_score).toBe(1);
  });
});

describe('365Scores match identification', () => {
  const row = (o = {}) => ({ id: 'l365-1', league: 'l365_england__premier_league', home_team: 'Manchester City', away_team: 'Arsenal FC', start_time: '2026-12-16T19:00:00Z', status: 'LIVE', ...o });
  const game = (o = {}) => ({ externalId: 100, competitionId: 7, homeTeamId: 110, homeTeam: 'Manchester City', awayTeamId: 105, awayTeam: 'Arsenal', startTime: '2026-12-16T19:00:00.000Z', statusKind: 'LIVE', ...o });

  it('links same clubs, same order, same kick-off, unique', () => {
    const r = matchRows([row()], [game()], []);
    expect(r.linked).toEqual([expect.objectContaining({ matchId: 'l365-1', externalId: 100 })]);
    expect(r.linked[0].confidence).toBeGreaterThanOrEqual(0.8);
  });
  it('never links on similar names alone: kick-off must agree', () => {
    expect(matchRows([row()], [game({ startTime: '2026-12-16T21:00:00Z' })], []).linked).toHaveLength(0);
  });
  it('never trusts a swapped home/away pair', () => {
    expect(matchRows([row()], [game({ homeTeam: 'Arsenal', awayTeam: 'Manchester City', homeTeamId: 105, awayTeamId: 110 })], []).linked).toHaveLength(0);
  });
  it('keeps youth / women / B sides apart from the senior team', () => {
    expect(matchRows([row()], [game({ homeTeam: 'Manchester City U21' })], []).linked).toHaveLength(0);
    expect(matchRows([row()], [game({ awayTeam: 'Arsenal Women' })], []).linked).toHaveLength(0);
  });
  it('refuses when two provider matches fit', () => {
    const r = matchRows([row()], [game(), game({ externalId: 101 })], []);
    expect(r.linked).toHaveLength(0);
    expect(r.ambiguous[0]).toMatchObject({ matchId: 'l365-1', candidates: [100, 101] });
  });
  it('refuses when one provider match fits two different internal matches', () => {
    const r = matchRows([row(), row({ id: 'x-2', home_team: 'Man City', away_team: 'Arsenal' , start_time: '2026-12-16T19:20:00Z' })], [game()], [], { toleranceMin: 30 });
    // the two rows are twins of one fixture (same clubs, 20 min apart > 10 min twin window) -> not twins -> ambiguous
    expect(r.linked).toHaveLength(0);
  });
  it('allows twin records of the same fixture to share one provider match', () => {
    const r = matchRows([row(), row({ id: 'l365-2', start_time: '2026-12-16T19:02:00Z' })], [game()], []);
    expect(r.linked.map((l) => l.matchId).sort()).toEqual(['l365-1', 'l365-2']);
  });
  it('a competition already mapped elsewhere rules a candidate out', () => {
    const compMap = new Map([['l365_england__premier_league', new Set([8])]]);
    expect(matchRows([row()], [game()], [], { compMap }).linked).toHaveLength(0);
    const ok = matchRows([row()], [game()], [], { compMap: new Map([['l365_england__premier_league', new Set([7])]]) });
    expect(ok.linked[0].method).toMatch(/competition/);
  });
  it('kick-off 10 min apart with names only is a proposal, not a link; known team ids make it a link', () => {
    const late = game({ startTime: '2026-12-16T19:10:00Z' });
    const p = matchRows([row()], [late], []);
    expect(p.linked).toHaveLength(0);
    expect(p.proposals).toHaveLength(1);
    const teamMap = new Map([[110, new Set(['manchester city'])], [105, new Set(['arsenal'])]]);
    expect(matchRows([row()], [late], [], { teamMap }).linked).toHaveLength(1);
  });
  it('keeps existing and manual links, skips rejected pairs, does not re-link a taken provider match', () => {
    const links = [{ match_id: 'l365-1', external_id: 999, state: 'MANUAL' }];
    expect(matchRows([row()], [game()], links).kept).toEqual([{ matchId: 'l365-1', externalId: 999, state: 'MANUAL' }]);
    const rejected = [{ match_id: 'l365-1', external_id: 100, state: 'REJECTED' }];
    expect(matchRows([row()], [game()], rejected).linked).toHaveLength(0);
    const taken = [{ match_id: 'other', external_id: 100, state: 'AUTO' }];
    expect(matchRows([row()], [game()], taken).linked).toHaveLength(0);
  });
  it('confidence grows with independent evidence', () => {
    const plain = scoreCandidate(row(), game({ startTime: '2026-12-16T19:04:00Z' }));
    const withIds = scoreCandidate(row(), game({ startTime: '2026-12-16T19:04:00Z' }), { teamMap: new Map([[110, new Set(['manchester city'])]]) });
    expect(withIds.confidence).toBeGreaterThan(plain.confidence);
  });
});

describe('365Scores settlement verification (never settles)', () => {
  const prov = (o = {}) => ({ status_kind: 'FINISHED', status_source: 'text', home_score: 2, away_score: 1, updated_at: Date.now(), ...o });
  it('agrees / mismatches on the final score', () => {
    expect(compareMatch({ status: 'FINISHED', result_home: 2, result_away: 1 }, prov()).verdict).toBe('SCORE_AGREES');
    expect(compareMatch({ status: 'FINISHED', result_home: 1, result_away: 1 }, prov())).toMatchObject({ verdict: 'SCORE_MISMATCH', actionable: true });
  });
  it('flags a match finished at the provider but still open here (stuck tickets)', () => {
    expect(compareMatch({ status: 'LIVE' }, prov())).toMatchObject({ verdict: 'PROVIDER_FINISHED_INTERNAL_OPEN', actionable: true });
  });
  it('reports postponed / cancelled / abandoned', () => {
    expect(compareMatch({ status: 'UPCOMING' }, prov({ status_kind: 'POSTPONED' })).verdict).toBe('PROVIDER_POSTPONED');
    expect(compareMatch({ status: 'UPCOMING' }, prov({ status_kind: 'CANCELLED' })).verdict).toBe('PROVIDER_CANCELLED');
    expect(compareMatch({ status: 'LIVE' }, prov({ status_kind: 'ABANDONED' })).verdict).toBe('PROVIDER_ABANDONED');
  });
  it('does not compare an after-extra-time total with a regular-time result', () => {
    const v = compareMatch({ status: 'FINISHED', result_home: 1, result_away: 1 }, prov({ status_kind: 'FINISHED_AET' }));
    expect(v.verdict).toBe('PROVIDER_FINISHED_AFTER_EXTRA_TIME');
  });
  it('status mismatches and weak (group-only) evidence', () => {
    expect(compareMatch({ status: 'FINISHED' }, prov({ status_kind: 'LIVE' })).verdict).toBe('STATUS_MISMATCH');
    expect(compareMatch({ status: 'LIVE', live_home_score: 1, live_away_score: 0 }, prov({ status_kind: 'LIVE' })).verdict).toBe('LIVE_SCORE_DIFFERS');
    expect(compareMatch({ status: 'LIVE' }, prov({ status_source: 'group' })).strength).toBe('weak');
    expect(compareMatch({}, null).verdict).toBe('NO_PROVIDER_DATA');
  });
});

describe('365Scores sync helpers', () => {
  const now = Date.parse('2026-12-16T20:00:00Z');
  it('fetches details only when something can have changed', () => {
    const base = { kind: 'LIVE', scoreNow: '1-0', now, hasTickets: true, finishedConfirmed: false };
    expect(shouldFetchDetails({ ...base, prevScore: undefined })).toBe(true);
    expect(shouldFetchDetails({ ...base, prevScore: '1-0', lastAt: now - 3 * 60000 })).toBe(false);
    expect(shouldFetchDetails({ ...base, prevScore: '0-0', lastAt: now - 3 * 60000 })).toBe(true);
    expect(shouldFetchDetails({ ...base, prevScore: '0-0', lastAt: now - 30000 })).toBe(false); // min gap
    expect(shouldFetchDetails({ ...base, prevScore: '1-0', lastAt: now - 11 * 60000 })).toBe(true);
    expect(shouldFetchDetails({ ...base, kind: 'FINISHED', finishedConfirmed: false })).toBe(true);
    expect(shouldFetchDetails({ ...base, kind: 'FINISHED', finishedConfirmed: true })).toBe(false);
    expect(shouldFetchDetails({ ...base, kind: 'SCHEDULED' })).toBe(false);
    expect(shouldFetchDetails({ ...base, kind: 'POSTPONED' })).toBe(true);
  });
  it('local date in the configured timezone', () => {
    expect(localDate(Date.parse('2026-12-16T23:30:00Z'), 'Europe/Berlin')).toBe('2026-12-17');
    expect(localDate(Date.parse('2026-12-16T23:30:00Z'), 'Bad/Zone')).toBe('2026-12-16');
  });
  it('health levels', () => {
    const cfg = { hasToken: true };
    const client = { breakerOpen: false, usedToday: 0, dailyMax: 10 };
    expect(providerHealth({ cfg: { hasToken: false }, enabled: false, sync: {}, client }).level).toBe('unconfigured');
    expect(providerHealth({ cfg, enabled: false, sync: {}, client }).level).toBe('disabled');
    expect(providerHealth({ cfg, enabled: true, sync: {}, client: { ...client, breakerOpen: true } }).level).toBe('down');
    expect(providerHealth({ cfg, enabled: true, sync: { lastSuccessAt: Date.now() }, client }).level).toBe('ok');
  });
});
