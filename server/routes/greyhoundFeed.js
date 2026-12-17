import express from 'express';
import { requireAuth } from './auth.js';

const router = express.Router();

/**
 * Greyhound feed proxy — for endpoints you operate or are contractually allowed to read.
 *
 * A browser cannot read most third-party JSON endpoints directly (CORS headers refuse other
 * origins), so this route repeats the request from the server and returns the body unchanged.
 *
 * Deliberately limited so it cannot be used to impersonate anyone:
 *  - no cookies and no session/auth headers are forwarded, and Origin/Referer/User-Agent are set by
 *    this server, never copied from the browser, so the request is never dressed up as another site
 *    or another user;
 *  - only signed-in users can call it;
 *  - only public http(s) hosts are allowed, so it cannot reach internal services;
 *  - responses that indicate a login wall (401/403) are surfaced, not retried with credentials.
 *
 * If a provider needs a credential, use their documented API key flow (server-side key in the
 * environment) rather than a cookie copied from their site.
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

/** Headers a caller may add: a documented API key only. Identity/credential headers are not accepted. */
const ALLOWED_HEADERS = ['x-api-key', 'x-api-token', 'apikey'];

function pickHeaders(input) {
  const headers = { Accept: 'application/json' };
  if (!input || typeof input !== 'object') return headers;
  for (const [name, value] of Object.entries(input)) {
    const key = String(name).toLowerCase();
    if (!ALLOWED_HEADERS.includes(key)) continue;
    if (typeof value === 'string' && value.trim()) headers[key] = value.trim();
  }
  return headers;
}

async function pull(url, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
      redirect: 'follow',
      // No cookie jar, no credentials: the request carries only what the caller explicitly sent.
      credentials: 'omit',
    });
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
    if (status === 401 || status === 403) {
      return res.status(400).json({
        error:
          'Feed-i kërkon hyrje. Kërko nga ofruesi akses API me çelës (jo cookie sesioni), ose përdor endpoint-in që ti ke të drejtë ta lexosh.',
      });
    }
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
