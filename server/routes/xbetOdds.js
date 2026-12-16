// Admin API for the 1xBet corner / yellow-card odds fill (super admin only). Mounted at /api/admin/1xbet.
import express from 'express';
import { requireAuth } from './auth.js';
import { isSuperAdmin } from '../roles.js';
import { logAudit } from '../auditLog.js';
import { getXbetOddsFill } from '../providers/1xbet/oddsFill.js';

const router = express.Router();
router.use(requireAuth, (req, res, next) => {
  if (!isSuperAdmin(req.user?.role)) return res.status(403).json({ error: 'Super admin access required' });
  next();
});

router.get('/status', async (req, res) => {
  const fill = getXbetOddsFill();
  await fill.settingEnabled();
  res.json(fill.status());
});

// Run one cycle now; optional body { matchIds: [...] } fills exactly those matches (still only when they lack the markets).
router.post('/run', async (req, res) => {
  const ids = Array.isArray(req.body && req.body.matchIds) ? req.body.matchIds.map(String).slice(0, 20) : null;
  const r = await getXbetOddsFill().run({ force: true, matchIds: ids });
  logAudit(req.user, 'XBET_ODDS_FILL_RUN', null, { matchIds: ids, filled: r.filled, error: r.error }).catch(() => {});
  res.json(r);
});

router.post('/enabled', async (req, res) => {
  const v = await getXbetOddsFill().setEnabled(Boolean(req.body && req.body.enabled));
  logAudit(req.user, 'XBET_ODDS_FILL_ENABLED', null, { enabled: v }).catch(() => {});
  res.json({ enabled: v });
});

export default router;
