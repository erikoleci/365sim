// Real-PostgreSQL integration test of the 365Scores provider: migrations, sync cycle, idempotency, duplicate prevention,
// isolation from the betting tables, the admin API and its guard. Needs a throwaway database:
//   SCORES365_TEST_DATABASE_URL=postgresql://postgres:pg@localhost:5432/sim365test pnpm test tests/scores365Db.integration.test.js
// Skipped when the variable is not set (CI has no database).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const URL = process.env.SCORES365_TEST_DATABASE_URL;
const run = URL ? describe : describe.skip;

run('365Scores provider against a real PostgreSQL', () => {
  let pool, sync, client, mod, store, app, server, base, superToken, adminToken;
  const TOKEN = 'apify_api_INTEGRATIONsecret';
  const fetchLog = [];
  let listAnswer;
  let detailsAnswer;
  const now = Date.now();
  const kickoff = new Date(now - 100 * 60000).toISOString(); // started 100 min ago
  const game = (o = {}) => ({ id: 777001, sportId: 1, competitionId: 7, competitionDisplayName: 'Premier League', startTime: kickoff, statusGroup: 4, statusText: 'Ended', shortStatusText: 'FT',
    gameTime: 90, homeCompetitor: { id: 110, name: 'Manchester City', score: 2 }, awayCompetitor: { id: 105, name: 'Arsenal', score: 1 }, ...o });

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    process.env.APIFY_365SCORES_TOKEN = TOKEN;
    process.env.SCORES365_RETRY_BASE_MS = '100';
    process.env.SCORES365_MAX_RETRIES = '1';
    process.env.JWT_SECRET = 'integration-secret';
    const db = await import('../server/db.js');
    pool = db.pool;
    for (const t of ['scores365_events', 'scores365_links', 'scores365_matches', 'scores365_team_map', 'scores365_competition_map', 'bet_selections', 'bets', 'matches_cache', 'audit_log', 'kv_store']) {
      await pool.query(`DROP TABLE IF EXISTS ${t} CASCADE`).catch(() => {});
    }
    await pool.query('DELETE FROM schema_migrations WHERE filename = $1', ['0027_scores365_provider.sql']).catch(() => {});
    const { runMigrations } = await import('../server/migrate.js');
    // On an EMPTY database initDb() stops at the users.admin_id index (that column only comes with migration 0010) --
    // pre-existing behaviour, unrelated to 365Scores; adding that one column first gets a fresh test database to the full schema.
    await db.initDb().catch(() => {});
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_id TEXT');
    await db.initDb();
    await runMigrations(pool);
    const { Scores365Client, __setClientForTests } = await import('../server/providers/365scores/client.js');
    const resp = (body, status = 200) => ({ ok: status < 300, status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    client = new Scores365Client({
      fetchImpl: async (url, init) => {
        fetchLog.push({ url, auth: init.headers.Authorization });
        if (url.includes('/v1/match/list')) return resp(listAnswer);
        if (url.includes('/v1/match/details')) return resp(detailsAnswer);
        if (url.includes('/v1/match/stats')) return resp({ statistics: [{ name: 'Possession', home: 60, away: 40 }] });
        if (url.includes('/v1/match/lineups')) return resp({ lineups: [] });
        if (url.includes('/v1/languages')) return resp({ languages: [{ id: 1, name: 'English' }] });
        return resp({ ok: true });
      },
    });
    __setClientForTests(client);
    mod = await import('../server/providers/365scores/index.js');
    store = await import('../server/providers/365scores/store.js');
    sync = (await import('../server/providers/365scores/sync.js')).__newSyncForTests();

    // internal data: one match with an open ticket, finished at the provider, still open here
    await pool.query(`INSERT INTO users (id, name, username, password_hash, role, created_at) VALUES
      ('u1','U','u1','x','USER',0), ('sa','S','sa','x','SUPER_ADMIN',0), ('ad','A','ad','x','ADMIN',0)`);
    await pool.query(`INSERT INTO matches_cache (id, league, home_team, away_team, start_time, status, raw_json, fetched_at, live_home_score, live_away_score)
      VALUES ('l365-1','l365_england__premier_league','Manchester City','Arsenal FC',$1,'LIVE','{}',$2,2,1),
             ('l365-2','l365_spain__laliga','Real Madrid','Barcelona',$1,'LIVE','{}',$2,0,0)`, [kickoff, now]);
    await pool.query(`INSERT INTO bets (id, user_id, type, stake, total_odds, potential_return, created_at) VALUES ('b1','u1','SINGLE',10,2,20,$1)`, [now]);
    await pool.query(`INSERT INTO bet_selections (bet_id, match_id, match_home, match_away, market_id, market_name, selection_id, selection_name, odds)
      VALUES ('b1','l365-1','Manchester City','Arsenal FC','h2h','1X2','home','1',2)`);
    listAnswer = { games: [game()] };
    detailsAnswer = { game: { ...game(), events: [
      { competitorId: 110, gameTime: 10, eventType: { name: 'Goal' }, playerName: 'Haaland' },
      { competitorId: 105, gameTime: 40, eventType: { name: 'Goal' }, playerName: 'Saka' },
      { competitorId: 110, gameTime: 70, eventType: { name: 'Goal' }, playerName: 'Foden' },
    ] } };

    const jwt = (await import('jsonwebtoken')).default;
    superToken = jwt.sign({ id: 'sa', username: 'sa' }, 'integration-secret');
    adminToken = jwt.sign({ id: 'ad', username: 'ad' }, 'integration-secret');
    const express = (await import('express')).default;
    await import('express-async-errors');
    const router = (await import('../server/routes/scores365.js')).default;
    app = express();
    app.use(express.json());
    app.use('/api/admin/365scores', router);
    app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
    server = app.listen(0);
    base = 'http://127.0.0.1:' + server.address().port + '/api/admin/365scores';
  }, 60000);

  afterAll(async () => {
    if (server) server.close();
    if (pool) await pool.end();
  });

  const snapshotBetting = async () => JSON.stringify([
    (await pool.query('SELECT * FROM matches_cache ORDER BY id')).rows,
    (await pool.query('SELECT * FROM bet_selections ORDER BY id')).rows,
    (await pool.query('SELECT * FROM bets ORDER BY id')).rows,
    (await pool.query("SELECT * FROM match_events")).rows,
  ]);

  it('runs a sync cycle: stores matches, links, events -- and leaves betting tables untouched', async () => {
    const before = await snapshotBetting();
    const r = await sync.run({ force: true });
    expect(r.error).toBeUndefined();
    expect(r).toMatchObject({ listMatches: 1, linksCreated: 1, detailsFetched: 1, eventsAdded: 3 });
    const { rows: m } = await pool.query('SELECT * FROM scores365_matches');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ status_kind: 'FINISHED', home_score: 2, away_score: 1, home_team: 'Manchester City' });
    const { rows: l } = await pool.query('SELECT * FROM scores365_links');
    expect(l).toEqual([expect.objectContaining({ match_id: 'l365-1', state: 'AUTO' })]);
    expect(Number(l[0].external_id)).toBe(777001);
    expect(await snapshotBetting()).toBe(before);
    expect(fetchLog.every((f) => f.auth === 'Bearer ' + TOKEN && !f.url.includes(TOKEN))).toBe(true);
  });

  it('second cycle: no duplicate events, no rewrite of unchanged rows', async () => {
    const { rows: [{ updated_at: u1 }] } = await pool.query('SELECT updated_at FROM scores365_matches');
    client.cache.clear();
    const r = await sync.run({ force: true });
    expect(r.error).toBeUndefined();
    expect(r.upserted).toBe(0);
    expect(r.unchanged).toBe(1);
    expect(r.linksCreated).toBe(0);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM scores365_events')).rows[0].n).toBe(3);
    expect(await store.insertEvents(777001, (await import('../server/providers/365scores/normalize.js')).normalizeMatchDetails(detailsAnswer).events)).toBe(0);
    const { rows: [{ updated_at: u2 }] } = await pool.query('SELECT updated_at FROM scores365_matches');
    expect(u2).toBe(u1);
  });

  it('an incomplete answer never erases stored data, and a finished match is not walked back', async () => {
    client.cache.clear();
    listAnswer = { games: [game({ homeCompetitor: { id: 110, name: 'Manchester City', score: -1 }, awayCompetitor: { id: 105, name: 'Arsenal' }, statusGroup: 3, statusText: '2nd Half' })] };
    const r = await sync.run({ force: true });
    expect(r.conflicts).toBe(1);
    const { rows: [m] } = await pool.query('SELECT * FROM scores365_matches');
    expect(m).toMatchObject({ status_kind: 'FINISHED', home_score: 2, away_score: 1 });
    listAnswer = { games: [game()] };
  });

  it('verification: provider finished, 365sim still open -> flagged, nothing settled', async () => {
    const v = await mod.listVerifications();
    const row = v.find((x) => x.matchId === 'l365-1');
    expect(row).toMatchObject({ verdict: 'PROVIDER_FINISHED_INTERNAL_OPEN', actionable: true, openLegs: 1 });
    const { rows } = await pool.query("SELECT status FROM bet_selections");
    expect(rows[0].status).toBe('PENDING');
    const s = await mod.scores365ForMatches(['l365-1', 'l365-2']);
    expect(s.get('l365-1').verdict).toBe('PROVIDER_FINISHED_INTERNAL_OPEN');
    expect(s.has('l365-2')).toBe(false);
  });

  it('only one sync cycle at a time across processes (lease)', async () => {
    const { acquireLease, releaseLease } = await import('../server/providers/365scores/sync.js');
    expect(await acquireLease(pool, Date.now(), 'other-process')).toBe(true);
    const r = await sync.run({ force: true });
    expect(r.skipped).toMatch(/another process/);
    await releaseLease(pool, 'other-process');
    expect((await sync.run({ force: true })).skipped).toBeUndefined();
    // an expired lease of a dead process is taken over
    expect(await acquireLease(pool, Date.now() - 10 * 60000, 'dead')).toBe(true);
    expect(await acquireLease(pool, Date.now(), 'alive')).toBe(true);
    await releaseLease(pool, 'alive');
  });

  it('admin API: super admin only, no token in any answer, all endpoints reachable, bad params refused for free', async () => {
    const get = (p, tok = superToken) => fetch(base + p, { headers: { Authorization: 'Bearer ' + tok } });
    expect((await get('/status', adminToken)).status).toBe(403);
    expect((await fetch(base + '/status')).status).toBe(401);
    const st = await (await get('/status')).json();
    expect(st).toMatchObject({ configured: true });
    expect(JSON.stringify(st)).not.toContain(TOKEN);
    const eps = await (await get('/endpoints')).json();
    expect(eps.endpoints).toHaveLength(32);
    const n = fetchLog.length;
    const bad = await get('/api/match/details');
    expect(bad.status).toBe(400);
    expect(fetchLog.length).toBe(n);
    const ok = await (await get('/api/match/details?matchId=777001&fresh=1')).json();
    expect(ok.meta).toMatchObject({ endpoint: 'match.details', query: { matchId: 777001, langId: 1, timezone: 'Europe/Berlin' } });
    expect((await get('/api/nope/x')).status).toBe(404);
    const test = await (await fetch(base + '/test', { method: 'POST', headers: { Authorization: 'Bearer ' + superToken } })).json();
    expect(test.ok).toBe(true);
    const rec = await (await get('/inspect/recent')).json();
    expect(rec.responses.length).toBeGreaterThan(0);
    expect(JSON.stringify(rec)).not.toContain(TOKEN);
    const live = await (await get('/live?all=1')).json();
    expect(live.matches[0].links[0].matchId).toBe('l365-1');
  });

  it('admin can switch sync off (persisted), link manually and reject; the matcher respects both', async () => {
    const post = (p, body) => fetch(base + p, { method: 'POST', headers: { Authorization: 'Bearer ' + superToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect(await (await post('/enabled', { enabled: false })).json()).toEqual({ enabled: false });
    expect((await sync.run({})).skipped).toBe('disabled');
    expect((await pool.query("SELECT value FROM kv_store WHERE key = 'scores365_sync_enabled'")).rows[0].value).toBe('false');
    await post('/enabled', { enabled: true });
    expect((await post('/links', { matchId: 'l365-2', externalId: 'x' })).status).toBe(400);
    await post('/links', { matchId: 'l365-1', externalId: 777001, state: 'REJECTED' });
    client.cache.clear();
    await sync.run({ force: true });
    expect((await pool.query("SELECT state FROM scores365_links WHERE match_id = 'l365-1'")).rows[0].state).toBe('REJECTED');
    const del = await fetch(base + '/links/l365-1', { method: 'DELETE', headers: { Authorization: 'Bearer ' + superToken } });
    expect((await del.json()).removed).toBe(true);
    const audit = await pool.query("SELECT action FROM audit_log WHERE action LIKE 'SCORES365%'");
    expect(audit.rows.length).toBeGreaterThan(0);
  });

  it('cleanup removes old provider rows only', async () => {
    const r = await store.cleanupOld({ retentionDays: 1, now: Date.now() + 5 * 86400000 });
    expect(r.matches).toBe(1);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM matches_cache')).rows[0].n).toBe(2);
  });

  it('1xBet fill: writes corner / yellow markets only into an opened pre-match game that lacks them', async () => {
    const { Scores365Client } = await import('../server/providers/365scores/client.js');
    const { xbetConfig } = await import('../server/providers/1xbet/config.js');
    const { XBET_BY_KEY, XBET_BY_PATH } = await import('../server/providers/1xbet/endpoints.js');
    const fill = await import('../server/providers/1xbet/oddsFill.js');
    const kick = new Date(Date.now() + 5 * 3600000);
    const resp = (body) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    const calls = [];
    fill.__setXbetClientForTests(new Scores365Client({ configFn: xbetConfig, endpointsByKey: XBET_BY_KEY, endpointsByPath: XBET_BY_PATH, defaultsFor: (ep, cfg) => ({ lang: cfg.lang }),
      fetchImpl: async (url) => {
        calls.push(url);
        if (url.includes('/championships?')) return resp([{ name: 'Spain', championships: [{ id: 119243, name: 'Spain Copa del Rey', totalMatches: 2 }] }]);
        if (url.includes('/championship-matches')) return resp([{ id: 555, startTimestamp: kick.getTime() / 1000, team1: { name: 'Arosa' }, team2: { name: 'Atletico Madrid' } }]);
        if (url.includes('/match/odds')) return resp([{ name: 'Corners', odds: [{ groupId: 4, name: 'Total', outcomes: [{ name: 'Over (9.5)', parameter: 9.5, odd: 1.87 }, { name: 'Under (9.5)', parameter: 9.5, odd: 1.9 }] }] }]);
        return resp({});
      } }));
    const raw = { id: 'l365-cup', home_team: 'Arosa SC', away_team: 'Atletico Madrid', bookmakers: [{ title: 'LondonPro365', markets: [{ key: 'h2h', outcomes: [] }] }] };
    await pool.query(`INSERT INTO matches_cache (id, league, home_team, away_team, start_time, status, raw_json, fetched_at)
      VALUES ('l365-cup','l365_spain__copa_del_rey','Arosa SC','Atletico Madrid',$1,'UPCOMING',$2,$3)`, [kick.toISOString(), JSON.stringify(raw), Date.now()]);
    const svc = fill.__newXbetFillForTests();
    expect((await svc.run({ force: true })).needed).toBe(0); // nobody opened it: nothing requested
    expect(calls).toHaveLength(0);
    fill.noteXbetDemand('l365-cup');
    const r = await svc.run({ force: true });
    expect(r).toMatchObject({ needed: 1, linked: 1, oddsRequests: 1, filled: 1, marketsAdded: 1 });
    const ev = JSON.parse((await pool.query("SELECT raw_json FROM matches_cache WHERE id = 'l365-cup'")).rows[0].raw_json);
    expect(ev.bookmakers[0].markets.map((m) => m.key)).toEqual(['h2h', 'x1x_corners_total']);
    const n = calls.length;
    expect((await svc.run({ force: true })).needed).toBe(0); // refreshed recently: no new billed request
    expect(calls.length).toBe(n);
    await pool.query("DELETE FROM matches_cache WHERE id = 'l365-cup'");
  });
});

