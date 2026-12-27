// "Live TV": the provider's live detail rows carry a `stream_url` for some in-play matches. It is kept only in
// memory (match id -> url), refreshed on every live tick and dropped when it goes stale, so nothing is stored in
// the database and nothing extra is fetched. LIVE_TV=0 in .env switches the whole feature off.
const streams = new Map(); // 'l365-<gameId>' -> { url, at }
const MAX_AGE_MS = 6 * 3600 * 1000;
const MAX_ENTRIES = 2000;

export const liveTvEnabled = () => String(process.env.LIVE_TV ?? '1') !== '0';

// https only, a real public host, no credentials in the address.
export function safeStreamUrl(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 400) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.endsWith('.local') || h.endsWith('.internal')) return null;
  return u.toString();
}

export function rememberStream(gameId, rawUrl, now = Date.now()) {
  if (!liveTvEnabled() || gameId == null) return false;
  const url = safeStreamUrl(rawUrl);
  if (!url) return false;
  if (streams.size >= MAX_ENTRIES) {
    for (const [k, v] of streams) if (now - v.at > MAX_AGE_MS) streams.delete(k);
    if (streams.size >= MAX_ENTRIES) return false;
  }
  streams.set('l365-' + String(gameId), { url, at: now });
  return true;
}

export function getStreamUrl(matchId, now = Date.now()) {
  if (!liveTvEnabled()) return null;
  const e = streams.get(String(matchId));
  if (!e) return null;
  if (now - e.at > MAX_AGE_MS) { streams.delete(String(matchId)); return null; }
  return e.url;
}

export const _clearStreams = () => streams.clear();
