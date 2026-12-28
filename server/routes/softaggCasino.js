import express from 'express';
import { requireAuth } from './auth.js';
import { isSuperAdmin } from '../roles.js';
import { softaggConfig, hostAllowed } from '../softagg/config.js';
import { loadGames, demoLaunchUrl, SoftaggError } from '../softagg/client.js';

// SoftAggregator preview: super admin only, free play only (getGameDemo). No wallet, no callbacks, no real money.
const router = express.Router();
router.use(requireAuth);
router.use((req, res, next) => (isSuperAdmin(req.user.role) ? next() : res.status(403).json({ error: 'Super admin only' })));

const PAGE = 48;
function sendError(res, e) {
  if (!(e instanceof SoftaggError)) throw e;
  return res.status(e.kind === 'CONFIG' ? 409 : 502).json({ error: e.message, code: `SOFTAGG_${e.kind}` });
}

router.get('/status', (req, res) => {
  const cfg = softaggConfig();
  res.json({ visible: cfg.enabled, ready: cfg.ready, missing: cfg.missing, demoOnly: true });
});

router.get('/games', async (req, res) => {
  try {
    const games = await loadGames();
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
    const provider = String(req.query.provider || '').trim();
    const page = Math.max(1, Math.min(500, parseInt(String(req.query.page), 10) || 1));
    const filtered = games.filter((g) => g.demo && (!provider || g.provider === provider) && (!q || g.name.toLowerCase().includes(q)));
    const providers = [...new Map(games.map((g) => [g.provider, g.providerName])).entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
    res.json({ total: filtered.length, page, pageSize: PAGE, providers, games: filtered.slice((page - 1) * PAGE, page * PAGE) });
  } catch (e) { return sendError(res, e); }
});

router.post('/demo', async (req, res) => {
  try {
    const hash = String(req.body?.hash || '');
    const games = await loadGames();
    const game = games.find((g) => g.hash === hash);
    if (!game) return res.status(404).json({ error: 'Unknown game' });
    const cfg = softaggConfig();
    const url = await demoLaunchUrl({ userId: req.user.id, hash, device: req.body?.device === 'mobile' ? 'mobile' : 'desktop' }, { cfg });
    const host = new URL(url).hostname.toLowerCase();
    // The frame is only allowed for the hosts in SOFTAGG_GAME_HOSTS: tell the super admin which one to add instead of showing an empty box.
    if (!hostAllowed(cfg, host)) return res.status(409).json({ error: `Add ${host} to SOFTAGG_GAME_HOSTS in .env (or use *)`, code: 'SOFTAGG_HOST_NOT_ALLOWED', host });
    return res.json({ url, name: game.name, host });
  } catch (e) { return sendError(res, e); }
});

export default router;
