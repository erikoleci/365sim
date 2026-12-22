import { ensureSuperAdmin } from './superAdmin.js';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { resolveDbConnection } from './dbConfig.js';

const { Pool } = pg;

// Postgres NUMERIC comes back from node-postgres as a STRING by default
// (to avoid silently losing precision on values too big for a JS float).
// This app's money columns are being migrated from DOUBLE PRECISION to
// NUMERIC precisely to remove floating-point drift at the DATABASE/SQL
// level (e.g. `balance = balance + $1` repeated thousands of times no
// longer accumulates binary-float rounding error server-side). The
// application layer here still works with JS numbers throughout (bets.js,
// ledger.js, matchSettlement.js, the API responses), so we parse NUMERIC
// back to a float on read -- this keeps every existing call site working
// unchanged while the underlying storage/arithmetic in Postgres itself is
// now exact. OID 1700 = numeric.
// Guarded: some tests mock the 'pg' module with a minimal { Pool } shape
// (no `types`), since they never touch a real connection/type parser.
pg.types?.setTypeParser(1700, (value) => (value === null ? null : parseFloat(value)));

if (!process.env.DATABASE_URL) {
  console.error(
    'FATAL: DATABASE_URL is not set. This app now uses PostgreSQL (e.g. a free ' +
    'Neon.tech database) instead of a local SQLite file, so data survives ' +
    'redeploys. Set DATABASE_URL in your environment before starting the server.'
  );
}

// TLS settings come from dbConfig.js. The old inline `ssl: { rejectUnauthorized:
// false }` was silently overridden by `?sslmode=require` in DATABASE_URL (pg lets
// the connection string win), which turned on full verification and produced
// SELF_SIGNED_CERT_IN_CHAIN against Aiven's private CA. See dbConfig.js.
const dbConn = resolveDbConnection(process.env);
console.log('[db] ' + dbConn.description);
if (dbConn.warning) console.warn('[db] ' + dbConn.warning);

export const pool = new Pool({
  connectionString: dbConn.connectionString,
  ssl: dbConn.ssl,
  // Without these, a slow/unreachable DB (e.g. Neon free-tier waking from
  // idle-suspend) leaves pool.connect()/pool.query() waiting indefinitely —
  // combined with the missing async-error handling this is what made
  // requests like /api/auth/login sit at "pending" forever instead of
  // failing fast with a 503. 15s (not 8s) because Neon free-tier cold start
  // from full suspend can genuinely take 10+ seconds — too short a timeout
  // just turns "slow" into "fails every time right after idle".
  connectionTimeoutMillis: 15000,
  statement_timeout: 15000,
  idleTimeoutMillis: 30000,
  // Aiven's free Postgres plan caps the WHOLE server at 20 connections
  // total, shared across every client that's ever connected — not just
  // this app. pg's own default (10) already eats half that on its own, and
  // during a Render rolling deploy the OLD instance keeps its pool open
  // for a few seconds while the NEW one starts and opens its own — briefly
  // doubling usage right at the boundary. That's exactly when
  // "remaining connection slots are reserved for roles with the SUPERUSER
  // attribute" showed up in the logs. Capping lower here, plus shorter
  // idle release, leaves headroom for that overlap instead of two
  // instances racing to exhaust the server's entire connection budget.
  //
  // Bumped 6 -> 8 (2026-09-18): with real live traffic (~50 concurrently
  // subscribed live matches, each queued through its own per-match write
  // lock — see dbWriteLocks in london365.js), 6 was queueing requests long
  // enough to blow past queryWithRetry's 8s per-attempt budget under
  // normal load, not just during a brief provider hiccup. 8 * 2 (the
  // double-instance overlap case above) = 16, still 4 short of Aiven's
  // 20-connection ceiling, so the crash this comment describes should stay
  // avoided. If timeouts persist even at 8, the real fix is reducing write
  // volume (batching/throttling per-match updates) rather than pushing the
  // pool size closer to that ceiling — a free-tier single shared vCPU has a
  // real throughput limit no pool size works around.
  // 7 per instance: during a Render deploy the old and new instance overlap, and
  // the Supabase pooler (session mode) allows 15 clients in total -- 2 x 8 = 16
  // tripped EMAXCONNSESSION at boot. 2 x 7 = 14 fits. Override with PG_POOL_MAX
  // (e.g. if the database is switched to a pooler with a higher limit).
  max: Number(process.env.PG_POOL_MAX) || 7,
});

// REQUIRED by node-postgres: an idle client in the pool can be dropped by
// the server at any time (exactly what "Connection terminated unexpectedly"
// is — Neon free-tier closing an idle connection). Without a listener here,
// that error has nowhere to go but an uncaught 'error' event on the Pool,
// which crashes the entire Node process. This does not touch any in-flight
// query — pg already rejects that query's own promise separately; this only
// stops the background/idle-client error from taking the whole server down.
pool.on('error', function (err) {
  console.error('[db] idle client error (pool recovers automatically):', err.message);
});

export async function initDb() {
  await pool.query('SELECT 1');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      balance NUMERIC(14,2) NOT NULL DEFAULT 0,
      role TEXT NOT NULL DEFAULT 'USER',
      avatar TEXT,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches_cache (
      id TEXT PRIMARY KEY,
      league TEXT NOT NULL,
      home_team TEXT NOT NULL,
      away_team TEXT NOT NULL,
      start_time TEXT NOT NULL,
      status TEXT NOT NULL,
      raw_json TEXT NOT NULL,
      fetched_at BIGINT NOT NULL,
      result_home INTEGER,
      result_away INTEGER,
      settled_at BIGINT,
      live_home_score INTEGER,
      live_away_score INTEGER,
      sportmonks_fixture_id BIGINT
    );

    CREATE TABLE IF NOT EXISTS bets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL,
      stake NUMERIC(14,2) NOT NULL,
      total_odds NUMERIC(10,4) NOT NULL,
      potential_return NUMERIC(14,2) NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bet_selections (
      id SERIAL PRIMARY KEY,
      bet_id TEXT NOT NULL REFERENCES bets(id),
      match_id TEXT NOT NULL,
      match_home TEXT NOT NULL,
      match_away TEXT NOT NULL,
      market_id TEXT NOT NULL,
      market_name TEXT NOT NULL,
      selection_id TEXT NOT NULL,
      selection_name TEXT NOT NULL,
      odds NUMERIC(10,4) NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING'
    );

    CREATE INDEX IF NOT EXISTS idx_matches_cache_league_status ON matches_cache (league, status);
    CREATE INDEX IF NOT EXISTS idx_matches_cache_start_time ON matches_cache (start_time);
    CREATE INDEX IF NOT EXISTS idx_bets_user_id ON bets (user_id);
    CREATE INDEX IF NOT EXISTS idx_bet_selections_bet_id ON bet_selections (bet_id);
    CREATE INDEX IF NOT EXISTS idx_bet_selections_match_id ON bet_selections (match_id);

    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id SERIAL PRIMARY KEY,
      actor_id TEXT NOT NULL,
      actor_username TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT,
      details TEXT,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS casino_rounds (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      game TEXT NOT NULL,
      stake NUMERIC(14,2) NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      state TEXT,
      result TEXT,
      payout NUMERIC(14,2) NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      resolved_at BIGINT
    );

    -- Odds Engine: every time a selection's odds change, one row here.
    -- Never overwritten — this is the audit trail for "why did the price
    -- move" (auto refresh vs manual admin override) that Risk/Trading
    -- needs, and what powers an odds-movement chart in the UI.
    CREATE TABLE IF NOT EXISTS odds_history (
      id SERIAL PRIMARY KEY,
      match_id TEXT NOT NULL,
      market_id TEXT NOT NULL,
      selection_id TEXT NOT NULL,
      old_odds NUMERIC(10,4),
      new_odds NUMERIC(10,4) NOT NULL,
      changed_by TEXT NOT NULL DEFAULT 'SYSTEM',
      reason TEXT,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_odds_history_match ON odds_history (match_id, created_at DESC);

    -- Live Match Engine: append-only feed of in-match events (goal, card,
    -- substitution, VAR, corner...). Powers the match timeline and drives
    -- "market suspend for N seconds after a goal".
    CREATE TABLE IF NOT EXISTS match_events (
      id SERIAL PRIMARY KEY,
      match_id TEXT NOT NULL,
      minute INTEGER,
      type TEXT NOT NULL,
      team TEXT,
      player TEXT,
      detail TEXT,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_match_events_match ON match_events (match_id, created_at);

    -- The VC codes the feed sent in the minutes BEFORE each goal (one small row per goal), so a penalty code can be found
    -- afterwards even after a restart: tell which goal was a penalty, read the codes that preceded it.
    CREATE TABLE IF NOT EXISTS goal_vc_log (
      id SERIAL PRIMARY KEY,
      match_id TEXT NOT NULL,
      match_name TEXT,
      minute TEXT,
      score TEXT,
      codes JSONB,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_goal_vc_log_created ON goal_vc_log (created_at);

    -- Live in-play stats snapshot per match (one row per match, overwritten
    -- on each poll) — possession/shots/corners/xG for the live stats panel.
    CREATE TABLE IF NOT EXISTS live_statistics (
      match_id TEXT PRIMARY KEY,
      minute INTEGER,
      home_score INTEGER DEFAULT 0,
      away_score INTEGER DEFAULT 0,
      possession_home INTEGER,
      possession_away INTEGER,
      shots_home INTEGER,
      shots_away INTEGER,
      shots_on_target_home INTEGER,
      shots_on_target_away INTEGER,
      corners_home INTEGER,
      corners_away INTEGER,
      cards_home INTEGER,
      cards_away INTEGER,
      xg_home DOUBLE PRECISION,
      xg_away DOUBLE PRECISION,
      updated_at BIGINT NOT NULL
    );

    -- Cache for the public Wikipedia scraper (server/scrapers/wikipedia.js)
    -- so it hits Wikipedia's infra rarely, not on every page view.
    CREATE TABLE IF NOT EXISTS logo_cache (
      name TEXT PRIMARY KEY,
      logo_url TEXT,
      fetched_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS standings_cache (
      cache_key TEXT PRIMARY KEY,
      rows_json TEXT NOT NULL,
      fetched_at BIGINT NOT NULL
    );

    -- Favorites: a user can favorite a MATCH (by match id), a TEAM (by team name, as it appears in
    -- matches_cache) or a LEAGUE (by league key). No separate teams/leagues
    -- tables exist — those are dynamic, sourced from the odds API — so we
    -- just store the string value the frontend already uses to identify them.
    CREATE TABLE IF NOT EXISTS favorites (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL, -- 'TEAM' | 'LEAGUE' | 'MATCH'
      value TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      UNIQUE(user_id, type, value)
    );
  `);

  // Migration: sportmonks_fixture_id was added after this table already
  // existed on deployed databases (CREATE TABLE IF NOT EXISTS above won't
  // retrofit existing tables), so add it explicitly if missing. (The
  // live_statistics stat columns were already part of the original schema
  // above — no migration needed for those, they've just never been
  // populated by any provider until now.)
  await pool.query(`ALTER TABLE matches_cache ADD COLUMN IF NOT EXISTS sportmonks_fixture_id BIGINT;`);
  // LondonPro365 live detail: in-play minute and provider numeric status code,
  // persisted so the frontend can render a live clock for in-play matches.
  await pool.query(`ALTER TABLE matches_cache ADD COLUMN IF NOT EXISTS live_minute TEXT;`);
  await pool.query(`ALTER TABLE matches_cache ADD COLUMN IF NOT EXISTS live_status TEXT;`);
  // Score at the half-time whistle, captured once when the match is first seen at
  // HT (see halfTime.js). Lets first/second-half markets be settled automatically.
  await pool.query(`ALTER TABLE matches_cache ADD COLUMN IF NOT EXISTS ht_home INTEGER;`);
  await pool.query(`ALTER TABLE matches_cache ADD COLUMN IF NOT EXISTS ht_away INTEGER;`);
  // Added by migrations/0002 too (IF NOT EXISTS makes both safe). It has to exist HERE as well:
  // initDb() runs before the migrations, and the UPDATE below read it, so a brand-new database
  // (e.g. the local Postgres of the docker setup) failed to initialise at this very statement.
  await pool.query(`ALTER TABLE matches_cache ADD COLUMN IF NOT EXISTS live_minute_updated_at BIGINT;`);
  // Rows imported before a match started were stamped with their import time even
  // though they had no minute; that stale stamp made the live clock read days.
  await pool.query(`UPDATE matches_cache SET live_minute_updated_at = NULL WHERE live_minute IS NULL AND live_minute_updated_at IS NOT NULL;`);
  // League/country identity as real provider IDs, not just the slugged
  // `league` display key. Before this, the ONLY handle on a league was a
  // human-derived string (l365_<country>__<competition>), which is exactly
  // why two different spellings/casings of the same league from different
  // provider endpoints (prematch import vs live feed vs socket) kept
  // producing duplicate sidebar entries that purgeExcludedCountries/
  // purgeCountryPrefixedDuplicateLeagues etc. existed only to clean up
  // after the fact. league_id/country_id are the provider's own stable
  // numeric identifiers (league.id / league.country_id from
  // /ajax/leagues/{countryId}) -- once populated, matching/filtering by ID
  // is exact instead of fuzzy-by-name. TEXT (not INTEGER) because they are
  // only ever used as opaque identifiers/lookup keys, never arithmetic.
  await pool.query(`ALTER TABLE matches_cache ADD COLUMN IF NOT EXISTS league_id TEXT;`);
  await pool.query(`ALTER TABLE matches_cache ADD COLUMN IF NOT EXISTS country_id TEXT;`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_matches_cache_league_id ON matches_cache (league_id);`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_matches_cache_country_id ON matches_cache (country_id);`);

  // --- Owner -> Agent -> User hierarchy (additive) ---
  // agent_id: which AGENT this user was created/managed by. NULL for ADMIN
  // (owner) rows and for any pre-existing USER row created before this
  // migration — those keep behaving exactly as before (managed directly by
  // ADMIN, same as today), nothing retroactively changes for them.
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_id TEXT REFERENCES users(id);`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_agent_id ON users (agent_id);`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_admin_id ON users (admin_id);`); // admin dashboards scope every query by admin_id

  // commission_rate: percentage (0-100) of an AGENT's users' net gaming
  // result (house win = losses - wins, i.e. GGR) that the platform owes
  // that agent, e.g. as a real operator's revenue-share arrangement.
  // Meaningless for USER/ADMIN rows (stays 0). Computed on the fly in
  // reports (agent.js /reports/monthly, admin.js /reports/monthly) rather
  // than written to a ledger/transactions row automatically -- this is a
  // simulator, so we surface the number for visibility without moving real
  // balance around unattended; an Owner still uses the existing manual
  // agents/:id/credit endpoint to actually pay it out.
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS commission_rate NUMERIC(5,2) NOT NULL DEFAULT 0;`);
  // The currency a player account was opened in: 'ALL' (lek only), 'EUR' (euro only) or 'BOTH' (default, existing accounts).
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS account_currency TEXT NOT NULL DEFAULT 'BOTH';`);
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE users ADD CONSTRAINT account_currency_values CHECK (account_currency IN ('ALL','EUR','BOTH'));
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
  // Postgres has no `ADD CONSTRAINT IF NOT EXISTS` -- the DO block + catching
  // duplicate_object is the standard idempotent equivalent, safe to run on
  // every boot.
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE users ADD CONSTRAINT commission_rate_range CHECK (commission_rate >= 0 AND commission_rate <= 100);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
  // Enable/disable an AGENT or USER account without deleting it. Defaults to
  // true so every existing row (and every row created by existing code
  // paths that don't know about this column) is unaffected/still active.
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;`);

  // Ledger: append-only record of every balance movement in the
  // Owner->Agent->User chain. This is additive/new — it does NOT replace or
  // intercept the existing `balance` column or any existing
  // `UPDATE users SET balance = balance +/- $1` call site (bets.js,
  // casino.js, matchSettlement.js, existing admin credit endpoint keep
  // working unchanged). Only the new agent-hierarchy endpoints write here.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS transactions (
      id SERIAL PRIMARY KEY,
      actor_id TEXT NOT NULL REFERENCES users(id),
      source_id TEXT REFERENCES users(id),
      target_id TEXT NOT NULL REFERENCES users(id),
      amount NUMERIC(14,2) NOT NULL,
      type TEXT NOT NULL,
      reference TEXT,
      source_balance_before NUMERIC(14,2),
      source_balance_after NUMERIC(14,2),
      target_balance_before NUMERIC(14,2) NOT NULL,
      target_balance_after NUMERIC(14,2) NOT NULL,
      created_at BIGINT NOT NULL
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_transactions_target_id ON transactions (target_id);`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_transactions_source_id ON transactions (source_id);`);

  // Migration: money columns were originally DOUBLE PRECISION (binary
  // float), which can accumulate rounding drift in Postgres itself across
  // thousands of `balance = balance + $1` updates -- not just in JS. The
  // CREATE TABLE statements above already define these as NUMERIC for new
  // databases; for an existing deployed database (where CREATE TABLE IF NOT
  // EXISTS is a no-op) we convert the columns in place. `USING col::numeric`
  // is a safe, value-preserving cast (a float's decimal string form is
  // reparsed as an exact decimal) and runs once -- ALTER COLUMN TYPE is a
  // no-op cost-wise if the column is already NUMERIC, so this is safe to
  // run on every boot.
  await pool.query(`ALTER TABLE users ALTER COLUMN balance TYPE NUMERIC(14,2) USING balance::numeric(14,2);`);
  await pool.query(`ALTER TABLE bets ALTER COLUMN stake TYPE NUMERIC(14,2) USING stake::numeric(14,2);`);
  await pool.query(`ALTER TABLE bets ALTER COLUMN total_odds TYPE NUMERIC(10,4) USING total_odds::numeric(10,4);`);
  await pool.query(`ALTER TABLE bets ALTER COLUMN potential_return TYPE NUMERIC(14,2) USING potential_return::numeric(14,2);`);
  await pool.query(`ALTER TABLE bet_selections ALTER COLUMN odds TYPE NUMERIC(10,4) USING odds::numeric(10,4);`);
  await pool.query(`ALTER TABLE transactions ALTER COLUMN amount TYPE NUMERIC(14,2) USING amount::numeric(14,2);`);
  await pool.query(`ALTER TABLE transactions ALTER COLUMN source_balance_before TYPE NUMERIC(14,2) USING source_balance_before::numeric(14,2);`);
  await pool.query(`ALTER TABLE transactions ALTER COLUMN source_balance_after TYPE NUMERIC(14,2) USING source_balance_after::numeric(14,2);`);
  await pool.query(`ALTER TABLE transactions ALTER COLUMN target_balance_before TYPE NUMERIC(14,2) USING target_balance_before::numeric(14,2);`);
  await pool.query(`ALTER TABLE transactions ALTER COLUMN target_balance_after TYPE NUMERIC(14,2) USING target_balance_after::numeric(14,2);`);
  await pool.query(`ALTER TABLE casino_rounds ALTER COLUMN stake TYPE NUMERIC(14,2) USING stake::numeric(14,2);`);
  await pool.query(`ALTER TABLE casino_rounds ALTER COLUMN payout TYPE NUMERIC(14,2) USING payout::numeric(14,2);`);
  await pool.query(`ALTER TABLE odds_history ALTER COLUMN old_odds TYPE NUMERIC(10,4) USING old_odds::numeric(10,4);`);
  await pool.query(`ALTER TABLE odds_history ALTER COLUMN new_odds TYPE NUMERIC(10,4) USING new_odds::numeric(10,4);`);

  // Expression index for start_time::timestamptz comparisons (used by the
  // bounded /api/matches query in server/routes/matches.js). Postgres
  // refuses a plain `start_time::timestamptz` expression index because the
  // text->timestamptz cast is officially STABLE, not IMMUTABLE (it can, in
  // general, depend on the session's TimeZone setting). Our start_time
  // strings are always explicit UTC ISO-8601 (with a 'Z'/offset suffix),
  // so the result is actually always the same regardless of session
  // timezone — safe to wrap in a genuinely-immutable SQL function so
  // Postgres will accept indexing it.
  try {
    await pool.query(`
      CREATE OR REPLACE FUNCTION start_time_tz(text) RETURNS timestamptz AS $$
        SELECT $1::timestamptz
      $$ LANGUAGE sql IMMUTABLE STRICT;
    `);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_matches_cache_start_time_tz ON matches_cache (start_time_tz(start_time));`);
  } catch (err) {
    console.error('[db] could not create idx_matches_cache_start_time_tz (a legacy row likely has a non-castable start_time) — the bounded /api/matches query will fall back to a slower sequential scan:', err.message);
  }

  const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM users');
  if (rows[0].c === 0) {
    // Three-tier demo seed: Owner (admin/admin) -> Agent (root/root) ->
    // User (user/user), with the user already linked to the agent via
    // agent_id so the Owner->Agent->User hierarchy has real data to show
    // immediately on a fresh install, with no manual setup.
    await pool.query(
      `INSERT INTO users (id, name, username, password_hash, balance, role, avatar, agent_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9), ($10,$11,$12,$13,$14,$15,$16,$17,$18), ($19,$20,$21,$22,$23,$24,$25,$26,$27)`,
      [
        'owner-1', 'Owner', 'admin', bcrypt.hashSync('admin', 10), 1000000, 'ADMIN', '', null, Date.now(),
        'agent-1', 'Agent', 'root', bcrypt.hashSync('root', 10), 100000, 'AGENT', '', null, Date.now(),
        'user-1', 'Test User', 'user', bcrypt.hashSync('user', 10), 1000, 'USER', '', 'agent-1', Date.now(),
      ]
    );
    console.log('Seeded TEST accounts (local use only):');
    console.log('  owner (Owner/Admin) -> username: admin / password: admin');
    console.log('  agent (Agent)       -> username: root  / password: root');
    console.log('  user  (User)        -> username: user  / password: user  (linked to agent "root")');
    console.log('WARNING: these are weak credentials for local testing — do not use in production.');
  }
  // Super admin from the environment (created only when missing; never overwritten on boot)
  try {
    const r = await ensureSuperAdmin(pool, { username: process.env.SUPER_ADMIN_USERNAME, password: process.env.SUPER_ADMIN_PASSWORD, name: process.env.SUPER_ADMIN_NAME });
    if (r.status === 'created') console.log('Super admin created: ' + process.env.SUPER_ADMIN_USERNAME);
    if (r.status === 'username-taken') console.warn('SUPER_ADMIN_USERNAME is already used by a non-super-admin account; use `npm run super-admin` to promote it');
  } catch (err) {
    console.error('Super admin setup failed:', err.message);
  }
}

// Retries a pool.query on TRANSIENT connection failures only (the "timeout
// exceeded when trying to connect" / "Connection terminated unexpectedly"
// class seen against Aiven under load or right after an idle-close) — never
// on a real query error (bad SQL, constraint violation, etc.), which should
// still fail immediately and clearly. Used by read endpoints like
// GET /api/matches so a client sees one slightly-slower-but-successful
// response instead of a 502/503 during a brief DB hiccup, without the
// frontend having to implement its own retry/poll logic.
const TRANSIENT_ERROR_CODES = new Set([
  'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN',
]);
function isTransientDbError(err) {
  if (!err) return false;
  if (TRANSIENT_ERROR_CODES.has(err.code)) return true;
  const msg = String(err.message || '');
  return msg.includes('timeout exceeded when trying to connect')
    || msg.includes('Connection terminated unexpectedly')
    || msg.includes('connection is not open')
    || msg.includes('remaining connection slots');
}
export async function queryWithRetry(text, params, opts = {}) {
  const retries = opts.retries ?? 1; // total of up to 2 attempts
  const delayMs = opts.delayMs ?? 250;
  // FIX (2026-09-17): the original version had NO per-attempt cap, so a
  // slow/stuck DB let each attempt run all the way out to the pool's own
  // 15s connectionTimeoutMillis/statement_timeout before even considering a
  // retry -- with retries=2 that was a worst case of ~45s+ before this
  // function gave up and returned an error, by which point Render's proxy
  // (and the browser) had ALREADY killed the request as a 502, so the
  // caller never even got to see the eventual clean error response. A
  // request-facing read endpoint like GET /api/matches must fail fast and
  // clearly, not hang silently past the point anything upstream is still
  // listening. attemptTimeoutMs bounds EACH attempt independently of the
  // pool's own (deliberately more generous, for background jobs) timeouts,
  // so total worst case here is attemptTimeoutMs * 2 + one short backoff --
  // seconds, not the better part of a minute.
  const attemptTimeoutMs = opts.attemptTimeoutMs ?? 6000;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await Promise.race([
        pool.query(text, params),
        new Promise((_, reject) => setTimeout(
          () => reject(Object.assign(new Error(`queryWithRetry: no response within ${attemptTimeoutMs}ms`), { code: 'QUERY_ATTEMPT_TIMEOUT' })),
          attemptTimeoutMs
        )),
      ]);
    } catch (err) {
      lastErr = err;
      const transient = err.code === 'QUERY_ATTEMPT_TIMEOUT' || isTransientDbError(err);
      if (!transient || attempt === retries) throw err;
      console.warn(`[db] transient error on attempt ${attempt + 1}/${retries + 1}, retrying:`, err.message);
      await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
    }
  }
  throw lastErr;
}

export async function getKV(key, fallback = null) {
  const { rows } = await pool.query('SELECT value FROM kv_store WHERE key = $1', [key]);
  if (!rows[0]) return fallback;
  try {
    return JSON.parse(rows[0].value);
  } catch {
    return fallback;
  }
}

export async function setKV(key, value) {
  await pool.query(
    `INSERT INTO kv_store (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    [key, JSON.stringify(value)]
  );
}

// Storage on the free-tier PG plan is capped (e.g. 1GB on Aiven's free
// service) and several tables are append-only with no natural expiry:
// odds_history grows on every odds tick, match_events on every live event,
// audit_log on every admin/agent action, matches_cache accumulates finished
// matches forever. Left unbounded these eventually fill the disk and the
// whole app stops writing. This prunes rows old enough that nothing in the
// app still reads them (settlement/reports only look at `bets`/`transactions`,
// not at raw odds/event history), then reclaims the freed disk space.
//
// Retention windows are deliberately generous — this is about preventing
// unbounded growth, not about minimizing storage aggressively.
// Retention windows. odds_history/match_events were previously 30 days,
// which is why this table filled Aiven's free 1GB tier and got locked
// read-only: this feed writes an odds_history row on every price move,
// across every imported league, continuously — at that volume 30 days of
// history is easily hundreds of MB. Cut to a week; that's still plenty for
// any "how did this price move" question a person would realistically ask,
// and it keeps ongoing storage growth an order of magnitude smaller.
// Each window can be overridden with an env var (whole days, minimum 1) so
// the footprint can be tuned to the plan's storage cap without a redeploy of
// code. Defaults are unchanged.
const envDays = (name, def) => {
  const n = Math.floor(Number(process.env[name]));
  return Number.isFinite(n) && n >= 1 ? n : def;
};
const RETENTION_MS = {
  oddsHistoryDays: envDays('RETENTION_ODDS_HISTORY_DAYS', 7),
  matchEventsDays: envDays('RETENTION_MATCH_EVENTS_DAYS', 7),
  auditLogDays: envDays('RETENTION_AUDIT_LOG_DAYS', 90), // kept longer: security/audit trail
  finishedMatchesDays: envDays('RETENTION_FINISHED_MATCHES_DAYS', 7),
};
// Catch-all age for any imported match (any status) -- see the
// matches_cache_stale rule in cleanupOldData. Keep it well above the number
// of days a bet can stay unsettled, because deleting a match row that still
// has a pending bet would leave that bet without its match.
const STALE_MATCH_DAYS = envDays('RETENTION_STALE_MATCHES_DAYS', 30);

// Hard safety valve, independent of the day-based windows above: if the
// database is actually getting close to a storage cap (Aiven's free tier,
// or whatever plan is active), age-based retention alone isn't enough --
// a sudden spike in match volume could fill the remaining headroom before
// the normal 7-day window ever gets a chance to catch it. When usage
// crosses DISK_PRESSURE_BYTES, cleanupOldData falls back to a much shorter
// 1-day window for the two fastest-growing tables (odds_history,
// match_events) on that pass, clawing back space quickly instead of
// waiting for tomorrow's normal-window cleanup. Purely a stopgap: it does
// NOT replace watching actual usage on the Aiven/provider dashboard, and
// it can't do anything at all once a database is already read-only (this
// function's own DELETEs need write access, same as any other query) --
// that state has to be cleared from the provider's side first.
// Was hard-coded to 850MB for Aiven's 1GB free tier. Neon's free plan has a much
// lower storage cap, so at 850MB the safety valve would never have fired before
// the database hit its limit. Default is now sized for a ~0.5GB cap (~400MB
// threshold); set DB_DISK_PRESSURE_MB to match your actual plan/limit.
const DISK_PRESSURE_BYTES = Math.max(50, Number(process.env.DB_DISK_PRESSURE_MB || 400)) * 1024 * 1024;
const EMERGENCY_RETENTION_DAYS = 1;

export async function cleanupOldData() {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const results = {};
  try {
    let underPressure = false;
    try {
      const { rows } = await pool.query('SELECT pg_database_size(current_database()) AS bytes');
      const bytes = Number(rows[0]?.bytes || 0);
      underPressure = bytes > DISK_PRESSURE_BYTES;
      console.log(`[cleanupOldData] database size ${(bytes / 1024 / 1024).toFixed(0)}MB (pressure threshold ${(DISK_PRESSURE_BYTES / 1024 / 1024).toFixed(0)}MB)`);
      if (underPressure) {
        console.warn(`[cleanupOldData] disk pressure: database is ${(bytes / 1024 / 1024).toFixed(0)}MB, above the ${(DISK_PRESSURE_BYTES / 1024 / 1024).toFixed(0)}MB threshold — using a ${EMERGENCY_RETENTION_DAYS}-day emergency window for odds_history/match_events this pass`);
      }
    } catch (sizeErr) {
      // pg_database_size can itself fail under the exact read-only/
      // out-of-space conditions this is meant to catch -- don't let that
      // stop the normal day-based cleanup below from at least trying.
      console.warn('[cleanupOldData] could not check database size, continuing with normal retention:', sizeErr.message);
    }
    const oddsHistoryWindow = underPressure ? EMERGENCY_RETENTION_DAYS : RETENTION_MS.oddsHistoryDays;
    const matchEventsWindow = underPressure ? EMERGENCY_RETENTION_DAYS : RETENTION_MS.matchEventsDays;

    results.odds_history = (await pool.query(
      'DELETE FROM odds_history WHERE created_at < $1',
      [now - oddsHistoryWindow * day]
    )).rowCount;

    results.match_events = (await pool.query(
      'DELETE FROM match_events WHERE created_at < $1',
      [now - matchEventsWindow * day]
    )).rowCount;

    results.goal_vc_log = (await pool.query(
      'DELETE FROM goal_vc_log WHERE created_at < $1',
      [now - 14 * day]
    )).rowCount;

    results.audit_log = (await pool.query(
      'DELETE FROM audit_log WHERE created_at < $1',
      [now - RETENTION_MS.auditLogDays * day]
    )).rowCount;

    // Only finished matches, and only once well past their kick-off, so we
    // never touch anything a user could still be looking at (live or
    // upcoming) or that settlement/reports might still need shortly after
    // full-time. BUG FIX: this referenced matches_cache.updated_at, a
    // column that has never existed on this table (see the schema above —
    // only fetched_at/settled_at) — the whole query failed every single
    // time cleanup ran ("column \"updated_at\" does not exist"), silently
    // leaving finished matches to accumulate forever, which is exactly
    // what this function exists to prevent. settled_at is set by
    // matchSettlement.js the moment a match is actually settled, so it's
    // the correct column for "how long ago did this finish".
    results.matches_cache = (await pool.query(
      `DELETE FROM matches_cache
       WHERE status = 'FINISHED'
         AND settled_at IS NOT NULL
         AND settled_at < $1`,
      [now - RETENTION_MS.finishedMatchesDays * day]
    )).rowCount;

    // The archive of final scores that lets the second leg of a tie settle "To qualify" (migration 0019).
    try {
      results.match_results = (await pool.query('DELETE FROM match_results WHERE saved_at < $1', [now - 90 * day])).rowCount;
    } catch { /* archive not migrated yet */ }

    // Results are kept for 48 hours (what Rezultate lists), for EVERY competition: a finished match goes once it is
    // settled and that old, unless a ticket still points at it (the admin ticket views join on it).
    // RETENTION_RESULTS_HOURS changes the 48.
    try {
      const minorHours = Math.max(1, Number(process.env.RETENTION_RESULTS_HOURS) || 48);
      const { rows: finished } = await pool.query(
        `SELECT id, league FROM matches_cache
         WHERE status = 'FINISHED'
           AND ((settled_at IS NOT NULL AND settled_at < $1)
             OR (settled_at IS NULL AND start_time_tz(start_time) < NOW() - INTERVAL '2 days'))
           AND NOT EXISTS (SELECT 1 FROM bet_selections bs WHERE bs.match_id = matches_cache.id)`,
        [now - minorHours * 3600 * 1000]
      );
      const minorRows = finished;
      const minorIds = minorRows.map((r) => r.id);
      if (minorRows.length) {
        // So it can be checked in the logs that the right leagues are going (and no main league is among them).
        const byLeague = {};
        for (const r of minorRows) byLeague[r.league] = (byLeague[r.league] || 0) + 1;
        const top = Object.entries(byLeague).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([l, n]) => `${l}=${n}`).join(', ');
        console.log(`[cleanupOldData] finished matches older than the results window removed: ${minorRows.length} (${top})`);
      }
      results.matches_cache_minor_finished = minorIds.length
        ? (await pool.query('DELETE FROM matches_cache WHERE id = ANY($1::text[])', [minorIds])).rowCount
        : 0;
    } catch (minorErr) {
      console.warn('[cleanupOldData] minor finished-match cleanup failed:', minorErr.message);
    }

    // CATCH-ALL, closing a real gap in the rule above: it only ever
    // touched matches that both reached FINISHED *and* got settled.
    // Anything that never got settled (nobody bet on it, or a settlement
    // bug) stayed FINISHED with settled_at NULL forever; anything the
    // source feed abandoned mid-way (postponed/cancelled fixture that
    // never came back with a final score) stayed UPCOMING/LIVE forever.
    // Neither case was ever deleted by anything — exactly the kind of
    // unbounded growth this function exists to prevent, and each row
    // carries a full raw_json odds blob (9-30KB+), so this was the likely
    // real driver of the DB filling up. GET /api/matches (server/routes/
    // matches.js) only ever shows a -2 day/+21 day window anyway, so
    // nothing in the app needs a row this old regardless of its status —
    // a single time-based rule on start_time, independent of status/
    // settled_at, is both simpler and safer than trying to special-case
    // every way a match can go stale. 30 days is generous headroom well
    // beyond that display window.
    results.matches_cache_stale = (await pool.query(
      `DELETE FROM matches_cache
       WHERE id LIKE 'l365-%'
         AND start_time_tz(start_time) < NOW() - ($1 || ' days')::interval
         -- a match a ticket leg is still waiting on (postponed for weeks) is never removed: the owner decides that ticket
         AND NOT EXISTS (SELECT 1 FROM bet_selections bs WHERE bs.match_id = matches_cache.id AND bs.status = 'PENDING')`,
      [String(STALE_MATCH_DAYS)]
    )).rowCount;

    // A match that is still UPCOMING 3 days after its kick-off was never played in our feed (the pre-match catalogue record of a fixture whose
    // in-play twin carried the game, or one the provider dropped): nobody can bet on it and the page never lists it, but each row keeps its full
    // odds blob (9-30 KB), 8,000+ of them filled the table (22.12 audit: 59 over 30 days, 6,774 of 7-30 days, 1,621 of 1-7 days; none with a ticket).
    // Never one that any ticket leg points at, whatever its status.
    results.matches_cache_old_upcoming = (await pool.query(
      `DELETE FROM matches_cache
       WHERE id LIKE 'l365-%'
         AND status = 'UPCOMING'
         AND start_time_tz(start_time) < NOW() - INTERVAL '3 days'
         AND NOT EXISTS (SELECT 1 FROM bet_selections bs WHERE bs.match_id = matches_cache.id)`
    )).rowCount;

    // live_statistics is keyed by match_id (PRIMARY KEY, one row per match,
    // overwritten in place) — clean up rows whose match no longer exists in
    // matches_cache so it doesn't grow unbounded either.
    results.live_statistics = (await pool.query(
      `DELETE FROM live_statistics ls
       WHERE NOT EXISTS (SELECT 1 FROM matches_cache mc WHERE mc.id = ls.match_id)`
    )).rowCount;

    const totalDeleted = Object.values(results).reduce((a, b) => a + b, 0);
    if (totalDeleted > 0) {
      // VACUUM can't run inside a transaction/prepared statement in some
      // pooled setups; ANALYZE alone is safe and still updates planner
      // stats. Actual disk reclaim happens on Postgres's own autovacuum —
      // this just keeps stats fresh so queries stay fast as tables churn.
      await pool.query('ANALYZE odds_history, match_events, audit_log, matches_cache, live_statistics');
    }
    console.log('[cleanupOldData]', results);
  } catch (err) {
    console.error('[cleanupOldData] failed:', err.message);
  }
  return results;
}

export default pool;
