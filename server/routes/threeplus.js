// Admin API for the 1-3plus.org second provider (super admin only). Mounted at /api/admin/1-3plus.
// The session token can be written here but is NEVER returned (only whether one is set and when it expires).
import express from 'express';
import { requireAuth } from './auth.js';
import { isSuperAdmin } from '../roles.js';
import { logAudit } from '../auditLog.js';
import { getThreePlusFill } from '../providers/threeplus/fill.js';

const router = express.Router();
router.use(requireAuth, (req, res, next) => {
  if (!isSuperAdmin(req.user?.role)) return res.status(403).json({ error: 'Super admin access required' });
  next();
});

router.get('/status', async (req, res) => { res.json(await getThreePlusFill().status()); });

router.post('/run', async (req, res) => {
  const ids = Array.isArray(req.body && req.body.matchIds) ? req.body.matchIds.map(String).slice(0, 15) : null;
  const r = await getThreePlusFill().run({ force: true, matchIds: ids });
  logAudit(req.user, 'THREEPLUS_FILL_RUN', null, { matchIds: ids, filled: r.filled, error: r.error }).catch(() => {});
  res.json(r);
});

router.post('/enabled', async (req, res) => {
  const v = await getThreePlusFill().setEnabled(Boolean(req.body && req.body.enabled));
  logAudit(req.user, 'THREEPLUS_FILL_ENABLED', null, { enabled: v }).catch(() => {});
  res.json({ enabled: v });
});

// Log in now with THREEPLUS_USER / THREEPLUS_PASS (server env). Answers only whether it worked and when the new session expires.
router.post('/login', async (req, res) => {
  const svc = getThreePlusFill();
  try {
    await svc.login({ force: true });
    const st = await svc.status();
    logAudit(req.user, 'THREEPLUS_LOGIN', null, { ok: true }).catch(() => {});
    res.json({ ok: true, expiresAt: st.tokenExpiresAt });
  } catch (err) {
    logAudit(req.user, 'THREEPLUS_LOGIN', null, { ok: false, code: err.code }).catch(() => {});
    res.json({ ok: false, error: String(err.message || err).slice(0, 200) });
  }
});

router.post('/model', async (req, res) => {
  const v = await getThreePlusFill().setModelEnabled(Boolean(req.body && req.body.enabled));
  logAudit(req.user, 'THREEPLUS_MODEL_MARKETS', null, { enabled: v }).catch(() => {});
  res.json({ modelMarkets: v });
});

router.post('/token', async (req, res) => {
  const token = String((req.body && req.body.token) || '').trim();
  if (token && !/^[A-Za-z0-9._=-]{20,4000}$/.test(token.replace(/^token=/, ''))) return res.status(400).json({ error: 'that does not look like a token' });
  const r = await getThreePlusFill().setToken(token);
  logAudit(req.user, 'THREEPLUS_TOKEN_SET', null, { saved: r.saved, expiresAt: r.expiresAt }).catch(() => {});
  res.json(r);
});

export default router;
