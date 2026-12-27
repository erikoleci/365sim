import express from 'express';
import { requireAuth } from './auth.js';
import { getStreamUrl } from '../liveTv.js';

const router = express.Router();
router.use(requireAuth);

// { url } when the provider gave a stream for this live match, 404 otherwise (the button then stays hidden).
router.get('/:matchId', (req, res) => {
  const url = getStreamUrl(String(req.params.matchId));
  if (!url) return res.status(404).json({ error: 'No live video for this match' });
  res.set('Cache-Control', 'no-store');
  res.json({ url });
});

export default router;
