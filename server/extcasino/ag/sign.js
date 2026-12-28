import { createHmac, timingSafeEqual } from 'crypto';
import { SIGN_TYPE } from './config.js';

// Documented formula: merchantCode + timestamp + nonce + signType + body, HMAC-SHA256, hex. `body` is the exact text sent.
export function sign({ merchantCode, timestamp, nonce, body, secretKey }) {
  return createHmac('sha256', secretKey).update(merchantCode + timestamp + nonce + SIGN_TYPE, 'utf8').update(body).digest('hex');
}
export function signatureMatches(given, expected) {
  if (typeof given !== 'string' || !/^[0-9a-f]{64}$/i.test(given)) return false;
  return timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
}
export function formatTimestamp(format, now = Date.now()) {
  if (format === 'iso') return new Date(now).toISOString();
  return String(format === 's' ? Math.floor(now / 1000) : now);
}
/** -> milliseconds, or null when the text is not in the agreed format. */
export function parseTimestamp(format, text) {
  if (typeof text !== 'string') return null;
  if (format === 'iso') { const t = /^\d{4}-\d\d-\d\dT/.test(text) ? Date.parse(text) : NaN; return Number.isFinite(t) ? t : null; }
  if (format === 'ms' && /^\d{13}$/.test(text)) return Number(text);
  if (format === 's' && /^\d{10}$/.test(text)) return Number(text) * 1000;
  return null;
}
