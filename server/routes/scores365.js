// Admin API for the 365Scores provider (super admin only, like every other feed / settlement tool).
// Mounted at /api/admin/365scores. Every 365Scores endpoint is reachable through GET /api/:group/:name; the Apify token stays on
// the server (the browser never sees it, and no response contains it).
import express from 'express';
import pool from '../db.js';
import { requireAuth } from './auth.js';
import { isSuperAdmin } from '../roles.js';
import { logAudit } from '../auditLog.js';
import { ENDPOINT_BY_KEY, Scores365ParamError } from '../providers/365scores/endpoints.js';
import {
  describeEndpoints, getScores365Client, getScores365Sync, getScores365Status, testScores365Connection,
  listVerifications, verifyMatchNow,
} from '../providers/365scores/index.js';
import { saveManualLink, deleteLink } from '../providers/365scores/store.js';

const router = express.Router();
router.use(requireAuth, (req, res, next) => {
  if (!isSuperAdmin(req.user?.role)) return res.status(403).json({ error: 'Super admin access required' });
  next();
});

function sendError(res, err) {
  if (err instanceof Scores365ParamError) return res.status(400).json({ error: err.message, code: 'BAD_PARAMS' });
  const code = err && err.code;
  const status = code === 'NO_TOKEN' ? 503 : code === 'BUDGET_EXHAUSTED' || code === 'LOCAL_RATE_LIMIT' ? 429 : code === 'UNKNOWN_ENDPOINT' ? 404 : 502;
  res.status(status).json({ error: (err && err.message) || 'provider error', code: code || null, providerStatus: (err && err.status) || null });
}

router.get('/status', async (req, res) => { res.json(await getScores365Status()); });

router.get('/endpoints', (req, res) => { res.json({ endpoints: describeEndpoints() }); });

router.post('/test', async (req, res) => {
  const r = await testScores365Connection();
  logAudit(req.user, 'SCORES365_TEST', null, r).catch(() => {});
  res.json(r);
});

// Manual synchronisation: runs one cycle now, even when the scheduled sync is switched off.
router.post('/sync', async (req, res) => {
  const r = await getScores365Sync().run({ reason: 'admin', force: true });
  logAudit(req.user, 'SCORES365_SYNC', null, { linksCreated: r.linksCreated, error: r.error, skipped: r.skipped }).catch(() => {});
  res.json(r);
});

// Same, but today's match list is re-read from the provider instead of the 20 s cache.
router.post('/refresh-live', async (req, res) => {
  const r = await getScores365Sync().run({ reason: 'admin-refresh', refreshLive: true, force: true });
  res.json(r);
});

router.post('/enabled', async (req, res) => {
  const enabled = Boolean(req.body && req.body.enabled);
  const value = await getScores365Sync().setEnabled(enabled);
  logAudit(req.user, 'SCORES365_SYNC_ENABLED', null, { enabled: value }).catch(() => {});
  res.json({ enabled: value });
});

router.get('/live', async (req, res) => {
  const all = req.query.all === '1';
  const { rows } = await pool.query(
    `SELECT s.external_id, s.competition_name, s.country_name, s.home_team, s.away_team, s.start_time, s.status_kind, s.status_text, s.minute,
            s.home_score, s.away_score, s.updated_at, s.details_synced_at,
            (SELECT json_agg(json_build_object('matchId', l.match_id, 'state', l.state, 'confidence', l.confidence)) FROM scores365_links l WHERE l.external_id = s.external_id AND l.state IN ('AUTO','MANUAL')) AS links
       FROM scores365_matches s
      WHERE ${all ? "s.start_time > now() - interval '30 hours'" : "s.status_kind IN ('LIVE','HALFTIME','EXTRA_TIME','PENALTIES')"}
      ORDER BY (SELECT COUNT(*) FROM scores365_links l WHERE l.external_id = s.external_id) DESC, s.start_time
      LIMIT 300`
  );
  res.json({ count: rows.length, matches: rows.map((r) => ({ ...r, external_id: Number(r.external_id) })) });
});

router.get('/matches/:externalId/events', async (req, res) => {
  const id = Number(req.params.externalId);
  if (!Number.isInteger(id) || id < 0) return res.status(400).json({ error: 'externalId must be an integer' });
  const { rows } = await pool.query('SELECT event_key, type, side, minute, player, detail, created_at FROM scores365_events WHERE external_id = $1 ORDER BY minute NULLS LAST, id', [id]);
  res.json({ externalId: id, events: rows });
});

router.get('/verify', async (req, res) => {
  res.json({ note: 'Verification only: 365Scores never settles or changes a ticket.', matches: await listVerifications({ q: req.query.q, limit: req.query.limit }) });
});

router.post('/verify/:matchId', async (req, res) => {
  try { res.json(await verifyMatchNow(req.params.matchId)); } catch (err) { sendError(res, err); }
});

router.get('/links', async (req, res) => {
  const state = String(req.query.state || '').toUpperCase();
  const { rows } = await pool.query(
    `SELECT l.*, m.home_team, m.away_team, m.start_time, s.home_team AS p_home, s.away_team AS p_away, s.start_time AS p_start, s.competition_name AS p_competition
       FROM scores365_links l
       LEFT JOIN matches_cache m ON m.id = l.match_id
       LEFT JOIN scores365_matches s ON s.external_id = l.external_id
      WHERE ($1 = '' OR l.state = $1)
      ORDER BY l.linked_at DESC LIMIT 300`, [state]);
  res.json({ links: rows.map((r) => ({ ...r, external_id: Number(r.external_id) })) });
});

// Manual link / confirm (state MANUAL) or "not the same match" (state REJECTED). The matcher never overrides either.
router.post('/links', async (req, res) => {
  const matchId = String((req.body && req.body.matchId) || '').trim();
  const externalId = Number(req.body && req.body.externalId);
  const state = String((req.body && req.body.state) || 'MANUAL').toUpperCase();
  if (!matchId || !Number.isInteger(externalId) || externalId <= 0) return res.status(400).json({ error: 'matchId and a positive integer externalId are required' });
  if (!['MANUAL', 'REJECTED'].includes(state)) return res.status(400).json({ error: 'state must be MANUAL or REJECTED' });
  const { rows } = await pool.query('SELECT league FROM matches_cache WHERE id = $1', [matchId]);
  await saveManualLink({ matchId, externalId, state, league: rows[0] ? rows[0].league : null, actor: req.user.username });
  logAudit(req.user, 'SCORES365_LINK', matchId, { externalId, state }).catch(() => {});
  res.json({ ok: true, matchId, externalId, state });
});

router.delete('/links/:matchId', async (req, res) => {
  const removed = await deleteLink(req.params.matchId);
  logAudit(req.user, 'SCORES365_UNLINK', req.params.matchId, { removed }).catch(() => {});
  res.json({ ok: true, removed });
});

// Inspect: the last raw answers (token-scrubbed, size-capped) the client received.
router.get('/inspect/recent', (req, res) => {
  res.json({ responses: getScores365Client().recentResponses() });
});

// Generic access to every documented endpoint: GET /api/match/details?matchId=4627856 ; add fresh=1 to skip the cache.
router.get('/api/:group/:name', async (req, res) => {
  const key = req.params.group + '.' + req.params.name;
  if (!ENDPOINT_BY_KEY.has(key)) return res.status(404).json({ error: 'unknown 365Scores endpoint ' + key, endpoints: describeEndpoints().map((e) => e.key) });
  const { fresh, ...params } = req.query;
  try {
    const r = await getScores365Client().call(key, params, { bypassCache: fresh === '1' });
    res.json({ meta: r.meta, data: r.data });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
