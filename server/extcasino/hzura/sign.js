import { createHmac, timingSafeEqual } from 'crypto';

// Documented: lowercase hex HMAC-SHA256 of `${timestamp}.${raw body}` with the shared signing secret. The timestamp is Unix seconds.
export const sign = (secret, timestamp, rawBody) => createHmac('sha256', secret).update(`${timestamp}.`, 'utf8').update(rawBody).digest('hex');
export function signatureMatches(given, expected) {
  if (typeof given !== 'string' || !/^[0-9a-f]{64}$/i.test(given)) return false;
  return timingSafeEqual(Buffer.from(given.toLowerCase(), 'hex'), Buffer.from(expected, 'hex'));
}
