import express from 'express';
import { requireAuth } from './auth.js';

const router = express.Router();

/**
 * Greyhound feed proxy.
 *
 * The race page can be pointed at any JSON endpoint captured in the browser's Network tab, but a
 * browser cannot read most of them directly: the provider's CORS headers refuse other origins, and
 * a token header cannot be attached cross-origin either. This route performs the same request from
 * the server (where CORS does not apply) and returns the body unchanged.
 *
 * Only signed-in staff/players can use it, and it refuses anything that is not a public http(s)
 * address, so it cannot be turned into a proxy for internal services.
 */
router.use(requireAuth);

const PRIVATE_HOST = /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|::1$|\[::1\])/i;
const PRIVATE_RANGE = /^172\.(1[6-9]|2\d|3[01])\./;

function assertPublicUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new Error('URL e pavlefshme');
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Vetëm http ose https');
  const host = url.hostname.toLowerCase();
  if (PRIVATE_HOST.test(host) || PRIVATE_RANGE.test(host)) throw new Error('Adresë e brendshme e palejuar');
  return url.toString();
}

const OPTIONAL_HEADERS = ['authorization', 'x-api-key', 'x-auth-token', 'cookie', 'x-requested-with', 'referer', 'origin'];

function pickHeaders(input) {
  const headers = { Accept: 'application/json' };
  if (!input || typeof input !== 'object') return headers;
  for (const [name, value] of Object.entries(input)) {
    const key = String(name).toLowerCase();
    if (!OPTIONAL_HEADERS.includes(key)) continue;
    if (typeof value === 'string' && value.trim()) headers[key] = value.trim();
  }
  // Providers usually key their own API on the Origin/Referer of their site.
  if (headers['origin'] && !headers['referer']) headers['referer'] = `${headers['origin']}/`;
  return headers;
}

async function pull(url, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { headers, signal: controller.signal, redirect: 'follow' });
    const body = await response.text();
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

async function handle(req, res) {
  const source = req.method === 'POST' ? req.body?.url : req.query?.url;
  const headerInput = req.method === 'POST' ? req.body?.headers : undefined;

  if (!source) return res.status(400).json({ error: 'url is required' });

  let target;
  try {
    target = assertPublicUrl(source);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  try {
    const { status, body } = await pull(target, pickHeaders(headerInput));
    res.status(status);
    res.set('Cache-Control', 'no-store');
    res.type(body.trimStart().startsWith('{') || body.trimStart().startsWith('[') ? 'application/json' : 'text/plain');
    return res.send(body);
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    return res.status(504).json({ error: aborted ? 'Feed-i nuk u përgjigj në kohë' : `Nuk u lexua feed-i: ${err.message}` });
  }
}

router.get('/feed', handle);
router.post('/feed', handle);

export default router;
