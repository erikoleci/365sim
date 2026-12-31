import 'dotenv/config';
import { readGitVersion } from './gitVersion.js';
import express from 'express';
// MUST be imported before any router: patches Express 4 so a rejected
// promise inside an `async (req, res) => {...}` route handler is forwarded
// to the error-handling middleware below, instead of silently hanging the
// request forever (client sees "pending" with no response, no error, no
// timeout — this was happening on /api/auth/login and any other route
// whenever a DB query was slow/failed, e.g. Render/Neon free-tier cold
// starts or connection drops).
import 'express-async-errors';
import cors from 'cors';
import compression from 'compression';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import authRouter, { JWT_SECRET } from './routes/auth.js';
import matchesRouter from './routes/matches.js';
import betsRouter from './routes/bets.js';
import adminRouter from './routes/admin.js';
import agentRouter from './routes/agent.js';
import casinoRouter from './routes/casino.js';
import agCasinoRouter from './routes/agCasino.js';
import hzuraCasinoRouter from './routes/hzuraCasino.js';
import { createHzuraCallbackRouter } from './extcasino/hzura/callbacks.js';
import demoSlotsRouter from './routes/demoSlots.js';
import { DEMO_FRAME_SOURCES } from './demoslots/catalog.js';
import { createAgCallbackRouter } from './extcasino/ag/callbacks.js';
import { agConfig, frameSources } from './extcasino/ag/config.js';
import { hzuraConfig, frameSources as hzuraFrameSources } from './extcasino/hzura/config.js';
import softaggCasinoRouter from './routes/softaggCasino.js';
import { createSoftaggCallbackRouter } from './softagg/callbacks.js';
import { softaggConfig, softaggFrameSources } from './softagg/config.js';
import scrapeRouter from './routes/scrape.js';
import favoritesRouter from './routes/favorites.js';
import supportRouter from './routes/support.js';
import pushRouter from './routes/push.js';
import scores365Router from './routes/scores365.js';
import { startScores365, stopScores365 } from './providers/365scores/index.js';
import xbetOddsRouter from './routes/xbetOdds.js';
import { getXbetOddsFill } from './providers/1xbet/oddsFill.js';
import { startCommissionCreditLoop } from './agentCommissionCredit.js';
import threePlusRouter from './routes/threeplus.js';
import { greyhoundAdmin, greyhoundGame, greyhoundMedia } from './routes/greyhounds.js';
import { settle as settleGreyhounds } from './greyhounds/store.js';
import { getThreePlusFill } from './providers/threeplus/fill.js';
import { initDb, cleanupOldData } from './db.js';
import { runMigrations } from './migrate.js';
import { pool } from './db.js';
import { mapDbError } from './dbErrors.js';
import { recordRouteError } from './recentErrors.js';
import { initWebSocket } from './ws.js';
import { refreshLiveTracker, logLondon365FilterConfig, startLondon365LiveLoop, ensureLondon365Import, repairSparseEvents, purgeExcludedCountries, purgeStaleLeagues, purgeLegacyLeagueKeyFormat, purgeCountryPrefixedDuplicateLeagues, purgeCrossCountryMisclassifiedLeagues, purgeCountriesNotInOnlyList, purgeYouthTeamMatches, wipeLondon365Data, loadPersistedLeagueMap, startGameDetailsSubscriptionReconcileLoop, getLondon365MemoryDiagnostics } from './london365.js';
import { startLondon365Socket, startLondon365GameDetailsSocket, getSocketMemoryDiagnostics } from './london365Socket.js';
import { getGameDetailsMemoryDiagnostics } from './london365GameDetails.js';
import { getMatchesResponseCacheSize } from './routes/matches.js';
import { startKeepAliveSelfPing } from './keepAlive.js';
import { startFeedStatsLog } from './feedStats.js';
import { hydrateBetMatchIds } from './oddsHistoryPolicy.js';
import { settleStuckBets, recoverFinishedWithoutResult, settleNextEventLegs, settleFirstHalfLegs, settleLostLiveLegs, rebindLegsToLiveRecord, rebindLegsToLiveTwin, rebindDatalessLegsToLiveTwin, settleOpenLegsOfFinishedMatches } from './matchSettlement.js';
import { settleFromFallback } from './resultsFallback.js';
import { installCpuProfileSignal } from './cpuProfiler.js';
import { startTicketedFixtureLoop } from './london365/ticketedFixtures.js';
import { startApiFootballLoop } from './apiFootball.js';
import { startFlashscoreLoop } from './flashscore.js';
import { captureHalfTimeFromGoalLog } from './halfTime.js';
import { startClockWriteFlusher } from './clockWrites.js';
import { startCpuWatch } from './cpuWatch.js';

let dbReady = false;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distPath = path.join(__dirname, '..', 'dist');

const app = express();
// Render (and most PaaS hosts) sit behind a reverse proxy that sets
// X-Forwarded-For. Without this, express-rate-limit throws
// ERR_ERL_UNEXPECTED_X_FORWARDED_FOR because it can't safely trust that
// header. `1` = trust exactly one hop (Render's own proxy), not arbitrary
// client-supplied headers.
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3001;

// Same defaults as helmet(), except images may come from any https host: the provider's team crests
// (the fallback when a club is not in the local logo collection) live on the provider's CDN and the
// default policy (img-src 'self' data:) blocked them, so those clubs showed initials instead of a crest.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'data:', 'https:'],
      // Games of the external casino provider open in a frame: only from the hosts in AG_GAME_HOSTS (none while AG is off).
      'frame-src': ["'self'", ...DEMO_FRAME_SOURCES, ...frameSources(agConfig()), ...hzuraFrameSources(hzuraConfig()), ...softaggFrameSources(softaggConfig())],
    },
  },
}));
// Bandwidth is metered on Render's free tier (5 GB/month) — the API
// responses here are JSON (matches list, odds, live ticks), which
// compresses very well. Cuts outbound bytes ~70-80% at negligible CPU
// cost, so it's on for every response, not just the biggest ones.
app.use(compression());
// Restrict cross-origin requests to known frontend origin(s). Falls back to
// allowing all origins only when FRONTEND_ORIGIN is unset (e.g. local dev
// where frontend and API are served together on one origin anyway).
const allowedOrigins = (process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

// Wallet callbacks of AG GAME (server to server). Before cors / json / the general limiter on purpose: the signature is checked on the
// raw bytes, and every player's rounds arrive from the provider's few addresses. Closed (404) until AG is configured.
app.use('/api/ag-wallet', createAgCallbackRouter());
// HZURA GAME wallet (one address, signed with HMAC-SHA256 of timestamp.body); closed (404) until HZURA_ENABLED=1 and the keys are set.
app.use('/api/hzura-wallet', createHzuraCallbackRouter());
// Same for SoftAggregator (GET, signed with md5(timestamp+salt); closed until SOFTAGG_WALLET=1 and the keys are set).
app.use('/api/softagg-wallet', createSoftaggCallbackRouter()); // called by SoftAggregator, signed; off unless SOFTAGG_WALLET=1

app.use('/api', cors(
  allowedOrigins.length
    ? {
        origin: (origin, callback) => {
          // Allow same-origin/non-browser requests (no Origin header) and
          // any explicitly whitelisted origin.
          if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
          callback(new Error('Not allowed by CORS'));
        },
      }
    : undefined
));
app.use(express.json());

// Brute-force protection on auth endpoints: 20 attempts / 15 min per IP.
// Skipped entirely in local development (NODE_ENV !== 'production'): dev
// hot-reload (vite restarting on every .env/file change), React StrictMode
// double-invoking effects, and this app's own retry-on-failure client logic
// can easily rack up requests fast enough to trip a limiter meant for real
// abuse — that's dev workflow noise, not abuse, and production (where abuse
// is an actual concern) still enforces both limiters below normally.
const isProduction = process.env.NODE_ENV === 'production';

const authLimiter = isProduction
  ? rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 20,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Shumë përpjekje. Provo përsëri pas disa minutash.' },
    })
  : (req, res, next) => next();

// Key by the AUTHENTICATED USER when the request carries a valid JWT,
// falling back to IP only for logged-out requests. Keying by IP alone (the
// old behavior) meant every device sharing a public IP — same WiFi/office,
// or a mobile carrier's shared/CGNAT IP, which is common — drew from the
// SAME 120-req/min bucket. In practice that meant a second admin (or any
// second user) opening the site could exhaust the shared bucket and make
// the FIRST person's session appear to silently stop working, even though
// nothing was wrong with their own usage. Per-user keys mean one person's
// traffic can never count against another's, no matter how many people
// share a network.
function keyByUserOrIp(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (token) {
    try {
      const { id } = jwt.verify(token, JWT_SECRET);
      if (id) return 'user:' + id;
    } catch {
      // invalid/expired token — fall through to IP-based keying below
    }
  }
  return req.ip;
}

// General API protection: generous enough for normal browsing/polling, but
// stops scripted abuse (e.g. spam bet placement, scraping matches on a tight
// loop) from one identity.
const apiLimiter = isProduction
  ? rateLimit({
      windowMs: 60 * 1000,
      max: 600,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: keyByUserOrIp,
      message: { error: 'Shumë kërkesa. Provo përsëri pas pak.' },
    })
  : (req, res, next) => next();

app.use('/api', apiLimiter);
// Only the password check is rate limited: GET /api/auth/me runs on every page load and must not use up the 20 tries.
app.use('/api/auth/login', authLimiter);
app.use('/api/auth', authRouter);
app.use('/api/matches', matchesRouter);
app.use('/api/bets', betsRouter);
// 365Scores provider tools (super admin). Mounted before the general admin router so its own auth guard answers first.
app.use('/api/admin/365scores', scores365Router);
app.use('/api/admin/1xbet', xbetOddsRouter);
app.use('/api/admin/1-3plus', threePlusRouter);
app.use('/api/admin/greyhounds', greyhoundAdmin);
app.use('/media/greyhounds', greyhoundMedia);
app.use('/api/admin', adminRouter);
app.use('/api/agent', agentRouter);
app.use('/api/casino/demo', demoSlotsRouter);
app.use('/api/casino/softagg', softaggCasinoRouter); // SoftAggregator preview (super admin, demo only)
app.use('/api/casino/ag', agCasinoRouter); // before the general casino router: it has its own switch
app.use('/api/casino/hzura', hzuraCasinoRouter); // HZURA GAME, its own switch too
app.use('/api/casino/greyhounds', greyhoundGame); // Dog Race: a section of its own, with its own switch
app.use('/api/casino', casinoRouter);
app.use('/api/scrape', scrapeRouter);
app.use('/api/favorites', favoritesRouter);
app.use('/api/support', supportRouter);
app.use('/api/push', pushRouter);

// Catch-all error handler: any unhandled error thrown/rejected inside a route
// (e.g. Postgres unreachable, quota exceeded) returns a clean 503 instead of
// crashing the entire Node process (which was causing full 502s + restart
// loops on transient DB issues).
app.use((err, req, res, next) => {
  recordRouteError(err, req);
  console.error('[unhandled route error]', (err && err.code ? '[' + err.code + '] ' : '') + (err && err.message), req.method, req.originalUrl);
  if (res.headersSent) return next(err);
  const mapped = mapDbError(err);
  res.status(mapped.status).json(mapped.body);
});

process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err);
});

// Without this, a synchronous throw ANYWHERE outside a promise chain (a bad
// property access in a socket/timer callback, a bug in a library) has
// nowhere to go but Node's default handler, which kills the entire process
// immediately with no useful log beyond a bare stack trace, and Render then
// has to fully cold-boot a replacement. Logging and staying up mirrors the
// posture already taken for unhandledRejection and the DB pool's own
// 'error' listener above (in db.js) — this app treats an unexpected error
// in one code path as something to survive and report, not a reason to take
// every live match/bet/socket connection down with it. Node's process state
// can in theory be left inconsistent after an uncaughtException, but for
// this app (no in-memory financial state that isn't also durably in
// Postgres) that risk is far smaller than the cost of an avoidable full
// restart on every transient bug.
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});

// `commit`/`branch` mirror the '[boot] commit=... branch=...' log line below --
// RENDER_GIT_COMMIT and RENDER_GIT_BRANCH are set automatically by Render on
// every deploy. Exposed here (no secret, same info as the boot log) so
// "is this deploy actually running the latest code?" is a single public GET,
// not a trip through the Render dashboard/logs -- which matters because the
// catalogue filter and its boot-time purges only run once, at startup: a
// process that never restarted after a code change has applied neither.
const version = readGitVersion(path.join(__dirname, '..'));
const bootedAt = new Date().toISOString();
app.get('/api/health', (req, res) => res.status(dbReady ? 200 : 503).json({
  ok: true,
  db: dbReady ? 'up' : 'down',
  commit: version.commit,
  branch: version.branch,
  startedAt: bootedAt,
}));

// Mobile-friendly, no-login diagnostic: open this URL directly in any
// browser address bar (no console, no fetch, no CORS, no Bearer token) to
// see the same data as /api/admin/london365/status. Protected by a static
// key (LONDON365_STATUS_KEY env var) instead of a JWT specifically so it can
// be a plain URL. Disabled entirely (404) unless that env var is set.
app.get('/api/london365-status', async (req, res) => {
  const key = process.env.LONDON365_STATUS_KEY;
  if (!key) return res.status(404).json({ error: 'not enabled — set LONDON365_STATUS_KEY to use this' });
  if (req.query.key !== key) return res.status(403).json({ error: 'wrong key' });
  const { getLondon365Status } = await import('./london365.js');
  res.json(await getLondon365Status());
});

// Serve the built frontend (npm run build -> dist/) from the same origin/process
// as the API. This avoids CORS and cross-domain /api URL issues in production.
// If dist/ doesn't exist (e.g. pure API-only deploy), this is skipped silently.
// Lets the Android app (the installable APK) open the site full-screen, without an address bar: Android checks this file
// against the app's signing key. (express.static skips dot-folders, so it has its own route.)
app.get('/.well-known/assetlinks.json', (req, res) => {
  res.type('application/json').sendFile(path.join(__dirname, 'assetlinks.json'));
});

if (fs.existsSync(distPath)) {
  const indexHtmlPath = path.join(distPath, 'index.html');
  console.log(`[static] Serving frontend from ${distPath} (index.html present: ${fs.existsSync(indexHtmlPath)})`);
  // Built files have a hash in their name (assets/index-ab12cd.js): they never change, so the browser keeps them for a
  // year and does not even ask the server on the next visit. Only index.html (which points at the current hashes) is
  // always re-checked. Before, every file was re-validated on every page load: a round trip each.
  app.use('/assets', express.static(path.join(distPath, 'assets'), { maxAge: '1y', immutable: true }));
  app.use(express.static(distPath, {
    maxAge: '1d',
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      // The one-tap iPhone install profile and the Android package must be served with their real types, or the phones just show them as text.
      if (filePath.endsWith('.mobileconfig')) res.setHeader('Content-Type', 'application/x-apple-aspen-config');
      if (filePath.endsWith('.apk')) res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    },
  }));
  app.get(/^(?!\/api\/).*/, (req, res) => {
    if (!fs.existsSync(indexHtmlPath)) {
      console.error(`[static] index.html missing at ${indexHtmlPath} — did "npm run build" actually run?`);
      return res.status(500).send('Frontend build not found on server (dist/index.html missing). Check build logs.');
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtmlPath);
  });
} else if (process.env.PUBLIC_FRONTEND_URL) {
  // Expected/intentional in an API-only deploy (Build Command skips
  // "vite build" on purpose so this service never serves the JS/CSS
  // bundle itself -- see the bandwidth note above PUBLIC_FRONTEND_URL in
  // .env.example). Anyone still landing on this bare API URL for a page
  // (not an /api or /ws request) gets sent to wherever the frontend
  // actually lives (e.g. the Netlify deploy) instead of a raw 404/500.
  const frontendUrl = process.env.PUBLIC_FRONTEND_URL.replace(/\/$/, '');
  console.log(`[static] No local dist/ -- redirecting non-API requests to ${frontendUrl}`);
  app.get(/^(?!\/api\/|\/ws).*/, (req, res) => res.redirect(302, frontendUrl));
} else {
  console.error(`[static] dist/ not found at ${distPath} — run "npm run build" before starting the server, or check your Build Command, or set PUBLIC_FRONTEND_URL to redirect instead.`);
}

async function start() {
  console.log(
    '[boot] commit=' + (version.commit || 'unknown') +
    ' branch=' + (version.branch || 'unknown') +
    ' service=' + (process.env.RENDER_SERVICE_NAME || 'unknown')
  );
  if (process.env.DATABASE_URL) {
    try {
      const u = new URL(process.env.DATABASE_URL);
      console.log('[boot] DATABASE_URL -> host=' + u.hostname + ' port=' + (u.port || '5432') + ' database=' + u.pathname.replace(/^\//, ''));
    } catch (err) {
      console.error('[boot] DATABASE_URL is set but failed to parse:', err.message);
    }
  } else {
    console.error('[boot] DATABASE_URL is NOT set — every DB query will fail.');
  }

  try {
    await initDb();
    // Any NEW schema changes from now on live as numbered files in
    // migrations/ (see server/migrate.js) instead of another inline ALTER
    // TABLE in initDb() -- this gives a real, reviewable schema history
    // going forward without touching/replaying the history initDb() above
    // already handles safely.
    await runMigrations(pool);
    dbReady = true;
    console.log('[db] connected and initialized');
  } catch (err) {
    dbReady = false;
    console.error('[db] init failed; starting server without database:', err);
  }

  const httpServer = app.listen(PORT, () => {
    console.log(`365sim backend listening on http://localhost:${PORT}`);
    startCpuWatch();
    if (!process.env.JWT_SECRET) {
      console.error(
        'SECURITY WARNING: JWT_SECRET is not set. Using an insecure hardcoded fallback ' +
        'means ANYONE can forge a valid admin login token. Set JWT_SECRET in your ' +
        'environment (Render: Environment tab -> Generate) before letting real users in.'
      );
    }
  });
  initWebSocket(httpServer);

  // LondonPro365 provider: seed the full catalog in the background (throttled,
  // never blocks startup), start the in-play REST safety-net loop, and open the
  // native Socket.IO feed for sub-second odds/score/lifecycle updates.
  //
  // LONDON365_FORCE_RESET=1 wipes every l365 row + cursor/cache BEFORE any of
  // that starts, so the next import is a genuinely clean slate instead of
  // layering on top of however much has accumulated across every past fix.
  // Remove the env var again after one successful deploy with it set — it's
  // not meant to run on every boot.
  // Print the EFFECTIVE catalogue filter once at boot (whitelist, MAJOR_ONLY,
  // FULL, cap...) so what is actually being imported is never a guess.
  logLondon365FilterConfig();
  const bootPurges = [];
  (async () => {
    if (process.env.LONDON365_FORCE_RESET === '1') {
      try {
        await wipeLondon365Data();
      } catch (err) {
        console.error('[server] wipeLondon365Data failed:', err.message);
      }
    }
    // Load "which matches do we hold / which are live / which have bets" into
    // memory BEFORE the sockets start filtering on it. Until each finishes the
    // corresponding check is fail-open (old behaviour), so a slow/failed load
    // can never cause updates to be dropped.
    await refreshLiveTracker().catch((err) => console.error('[server] refreshLiveTracker failed:', err.message));
    await hydrateBetMatchIds().catch((err) => console.error('[server] hydrateBetMatchIds failed:', err.message));
    ensureLondon365Import();
    loadPersistedLeagueMap().catch((err) => console.error('[server] loadPersistedLeagueMap failed:', err.message));
    bootPurges.push(
      purgeExcludedCountries().catch((err) => console.error('[server] purgeExcludedCountries failed:', err.message)),
      purgeStaleLeagues().catch((err) => console.error('[server] purgeStaleLeagues failed:', err.message)),
      purgeLegacyLeagueKeyFormat().catch((err) => console.error('[server] purgeLegacyLeagueKeyFormat failed:', err.message))
    );
    // Legacy rows from before the catalogue filter (Zambia, India, youth...) were
    // loaded into the in-memory tracker above; once the boot purges have removed
    // them, reload it so the global GameDetails / odds feeds stop treating them as
    // "ours" (they would otherwise still cost a lookup until the next import).
    await Promise.allSettled(bootPurges);
    await refreshLiveTracker().catch((err) => console.error('[server] refreshLiveTracker (post-purge) failed:', err.message));
  })();
  // Runs against whatever leagueById the persisted map just restored — a
  // second, fuller pass happens automatically at the end of every completed
  // import (once leagueNameIndex has this run's real data), this is just
  // for immediate cleanup right after boot using last run's saved map.
  bootPurges.push(
    purgeCountryPrefixedDuplicateLeagues().catch((err) => console.error('[server] purgeCountryPrefixedDuplicateLeagues failed:', err.message)),
    purgeCrossCountryMisclassifiedLeagues().catch((err) => console.error('[server] purgeCrossCountryMisclassifiedLeagues failed:', err.message)),
    purgeCountriesNotInOnlyList().catch((err) => console.error('[server] purgeCountriesNotInOnlyList failed:', err.message)),
    purgeYouthTeamMatches().catch((err) => console.error('[server] purgeYouthTeamMatches failed:', err.message))
  );
  startFeedStatsLog();
  startLondon365LiveLoop();
  startApiFootballLoop();
  startFlashscoreLoop();
  // 365Scores (Apify Actor): additional verification / data-recovery provider. Off unless APIFY_365SCORES_TOKEN is set; writes only
  // its own scores365_* tables, never matches_cache or tickets. Runs on its own timer, never blocks a request.
  startScores365();
  // 1xBet (Apify Actor): fills corner / yellow-card markets LondonPro365 lacks, only for opened / listed pre-match games.
  // Off unless XBET_ODDS_FILL=1 (it is billed per request).
  // 1-3plus.org: second provider for corner / card markets LondonPro365 lacks (Bet365 prices only). Off unless THREEPLUS_FILL=1.
  getThreePlusFill().start();
  getXbetOddsFill().start();
  // Every night after 00:00 (Europe/Tirane) the agents' commission of the day is added to their credit (agentCommissionCredit.js).
  startCommissionCreditLoop();
  startTicketedFixtureLoop();
  installCpuProfileSignal();
  startLondon365Socket();
  startLondon365GameDetailsSocket();
  // Fix for the "purge*() orphans a LIVE gamedetails subscription -> fast
  // runaway feed -> heap OOM within ~10 minutes" bug. See the comment on
  // startGameDetailsSubscriptionReconcileLoop in london365.js.
  startGameDetailsSubscriptionReconcileLoop();
  // Periodically restore full market detail for events whose initial detail
  // fetch failed (provider rate limits on hosting). Without this, most
  // LondonPro365 matches on Render only show the sparse 1-4 list-level
  // markets instead of the full catalog.
  setTimeout(function () { repairSparseEvents({ limit: 40 }).catch(function (e) { console.error('[job] repairSparseEvents failed:', (e && e.message) || e); }); }, 45 * 1000);
  setInterval(function () { repairSparseEvents({ limit: 40 }).catch(function (e) { console.error('[job] repairSparseEvents failed:', (e && e.message) || e); }); }, 3 * 60 * 1000);

  startClockWriteFlusher(); // batched persistence of the derived live clock

  // Verification pass for open tickets: any PENDING leg whose match is
  // already FINISHED (score known) gets settled, so a ticket can never sit
  // "HAPUR" after the game ended. First run 20s after boot, then every 2 min.
  const runStuckBetSweep = function () {
    // Settle everything a rule can decide; what no rule can decide stays open for the admin (no automatic refund).
    rebindLegsToLiveTwin()
      .then(function (r) { if (r.reboundLegs) console.log('[settle] rebind sweep: ' + JSON.stringify(r)); })
      .then(function () { return rebindDatalessLegsToLiveTwin(); })
      .then(function (r) { if (r && r.reboundLegs) console.log('[settle] dataless rebind sweep: ' + JSON.stringify(r)); })
      .then(function () { return settleOpenLegsOfFinishedMatches(); })
      .then(function () { return settleFromFallback(); })
      .then(function () { return recoverFinishedWithoutResult(); })
      .then(function (r) { if (r.recoveredMatches || r.recoverFailed) console.log('[settle] recovery sweep: ' + JSON.stringify(r)); })
      .then(function () { return settleStuckBets(); })
      .then(function (r) { if (r.settledLegs || r.recomputedBets || r.closedUnsettled) console.log('[settle] stuck-bet sweep: ' + JSON.stringify(r)); })
      .catch(function (err) { console.error('[settle] stuck-bet sweep failed:', err.message); });
  };
  setTimeout(runStuckBetSweep, 20 * 1000);
  setInterval(runStuckBetSweep, 2 * 60 * 1000);
  // First-half tickets are decided at the half-time whistle, not at the end of the match.
  let firstHalfBusy = false;
  setInterval(function () {
    if (firstHalfBusy) return;
    firstHalfBusy = true;
    captureHalfTimeFromGoalLog().catch(function (e) { console.error('[halftime] goal-log capture failed:', e.message); })
      .then(function () { return settleFirstHalfLegs(); })
      .then(function (r) { if (r.settledLegs) console.log('[settle] first-half sweep: ' + JSON.stringify(r)); })
      .catch(function (e) { console.error('[settle] first-half sweep failed:', e.message); })
      .finally(function () { firstHalfBusy = false; });
  }, 15 * 1000);
  // One fixture, two provider records: tickets follow the record that really receives the score and events.
  let rebindLiveBusy = false;
  setInterval(function () {
    if (rebindLiveBusy) return;
    rebindLiveBusy = true;
    rebindLegsToLiveRecord()
      .then(function (r) { if (r.movedLegs) console.log('[settle] legs moved to the in-play record: ' + r.movedLegs); })
      .catch(function (e) { console.error('[settle] move-to-live-record sweep failed:', e.message); })
      .finally(function () { rebindLiveBusy = false; });
  }, 15 * 1000);
  // A leg that can no longer win is closed as LOST during the match (EARLY_LOSS_SETTLE=1), not at the final whistle.
  let earlyLossBusy = false;
  setInterval(function () {
    if (earlyLossBusy) return;
    earlyLossBusy = true;
    settleLostLiveLegs()
      .then(function (r) { if (r.settledLegs) console.log('[settle] early-loss sweep: ' + JSON.stringify(r)); })
      .catch(function (e) { console.error('[settle] early-loss sweep failed:', e.message); })
      .finally(function () { earlyLossBusy = false; });
  }, 15 * 1000);
  // Greyhound bets of players who closed the game before the race ended.
  let greyBusy = false;
  setInterval(function () {
    if (greyBusy) return;
    greyBusy = true;
    settleGreyhounds().catch(function (e) { console.error('[greyhounds] settle failed:', e.message); }).finally(function () { greyBusy = false; });
  }, 20 * 1000);
  // "Next goal / corner / card" tickets are decided as soon as the next such event has happened.
  let nextEventBusy = false;
  setInterval(function () {
    if (nextEventBusy) return;
    nextEventBusy = true;
    settleNextEventLegs().catch(function (e) { console.error('[settle] next-event sweep failed:', e.message); }).finally(function () { nextEventBusy = false; });
  }, 10 * 1000);
  // A finished match must settle its tickets right away: every 5s, close the pending legs of every match that is
  // FINISHED with a stored result (cheap query; the 2-minute sweep above stays as the safety net). Idempotent.
  let finishedBusy = false;
  setInterval(function () {
    if (finishedBusy) return;
    finishedBusy = true;
    settleOpenLegsOfFinishedMatches()
      .then(function (r) { if (r.settledMatches) console.log('[settle] finished-match sweep: ' + JSON.stringify(r)); })
      .catch(function (err) { console.error('[settle] finished-match sweep failed:', err.message); })
      .finally(function () { finishedBusy = false; });
  }, 5 * 1000);
  // A match the feed has just closed whose result was not trustworthy YET (clock still short of the
  // end) becomes settleable within seconds, so re-check those every 30s instead of waiting for the
  // 2-minute sweep: a finished game should not leave its tickets open for minutes. Idempotent.
  setInterval(function () {
    recoverFinishedWithoutResult()
      .then(function (r) { if (r.recoveredMatches || r.recoverFailed) console.log('[settle] fast recovery: ' + JSON.stringify(r)); })
      .catch(function (err) { console.error('[settle] fast recovery failed:', err.message); });
  }, 10 * 1000);

  // Diagnostic visibility requested after the OOM crash investigation:
  // logs process memory alongside every known unbounded-risk in-memory
  // cache's current size, so a future leak shows up in Render logs as a
  // steadily growing number long before it crashes the process, instead
  // of only being discoverable after the fact from a heap dump.
  setInterval(function () {
    const mem = process.memoryUsage();
    const toMB = (n) => Math.round(n / 1024 / 1024);
    console.log('[memory] rss=' + toMB(mem.rss) + 'MB heapUsed=' + toMB(mem.heapUsed) + 'MB heapTotal=' + toMB(mem.heapTotal) + 'MB' +
      ' | london365=' + JSON.stringify(getLondon365MemoryDiagnostics()) +
      ' | gamedetails=' + JSON.stringify(getGameDetailsMemoryDiagnostics()) +
      ' | socket=' + JSON.stringify(getSocketMemoryDiagnostics()) +
      ' | matchesResponseCache=' + getMatchesResponseCacheSize());
  }, 60 * 1000);
  // Prevent the free-tier PG storage cap from filling up with unbounded
  // append-only history (odds_history, match_events, audit_log) and stale
  // finished matches. First run 2 min after boot, then every 6 hours.
  setTimeout(function () { cleanupOldData().catch(function (e) { console.error('[job] cleanupOldData failed:', (e && e.message) || e); }); }, 2 * 60 * 1000);
  setInterval(function () { cleanupOldData().catch(function (e) { console.error('[job] cleanupOldData failed:', (e && e.message) || e); }); }, 6 * 60 * 60 * 1000);
  // See server/keepAlive.js — stops the free-tier "S'arritem te lidhemi me
  // serverin" / stuck-on-"Duke ngarkuar..." symptom by keeping Render from
  // ever spinning the service down in the first place, instead of only
  // retrying through the wait once someone's already hit it.
  startKeepAliveSelfPing();
}

// Graceful shutdown (docker stop / restart sends SIGTERM): stop the 365Scores timer and abort its in-flight provider requests,
// then exit. Everything else keeps its previous behaviour (the process exits; Postgres holds all durable state).
let shuttingDown = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('[shutdown] ' + sig + ' received, stopping background providers');
    const hardExit = setTimeout(() => process.exit(0), 8000);
    hardExit.unref();
    Promise.allSettled([stopScores365({ timeoutMs: 5000 }), getXbetOddsFill().stop(), getThreePlusFill().stop()]).finally(() => process.exit(0));
  });
}

start().catch((err) => {
  console.error('FATAL: failed to start server:', err);
  process.exit(1);
});
