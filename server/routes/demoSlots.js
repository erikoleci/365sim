import express from 'express';
import { requireAuth } from './auth.js';
import { isSuperAdmin } from '../roles.js';
import { getCasinoAccess, canOpenCasino, CASINO_MODES } from '../casinoAccess.js';
import { logAudit } from '../auditLog.js';
import { demoGames, demoProviders, getDemoAccess, setDemoAccess } from '../demoslots/catalog.js';

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const visible = canOpenCasino(await getCasinoAccess(), req.user.role) && canOpenCasino(await getDemoAccess(), req.user.role);
  res.json(visible ? { visible, providers: demoProviders, games: demoGames } : { visible, providers: [], games: [] });
});

const superOnly = (req, res, next) => (isSuperAdmin(req.user.role) ? next() : res.status(403).json({ error: 'Super admin only' }));
router.get('/admin', superOnly, async (_req, res) => res.json({ access: await getDemoAccess(), casinoAccess: await getCasinoAccess(), games: demoGames.length }));
router.put('/admin/access', superOnly, async (req, res) => {
  const { mode } = req.body || {};
  if (!CASINO_MODES.includes(mode)) return res.status(400).json({ error: 'mode must be off, super or all' });
  await setDemoAccess(mode);
  await logAudit(req.user, 'SETTING_DEMO_SLOTS_ACCESS', null, { mode });
  return res.json({ access: mode });
});
export default router;
