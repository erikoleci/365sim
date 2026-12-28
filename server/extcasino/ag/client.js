import { randomUUID } from 'crypto';
import { agConfig, PATHS } from './config.js';
import { sign, formatTimestamp } from './sign.js';

/** kind: CONFIG (not set up) | TRANSPORT (no answer) | BAD_RESPONSE (not the agreed envelope) | BUSINESS (AG answered with an error code) */
export class AgError extends Error {
  constructor(kind, message, { code = null, traceId = null, httpStatus = null } = {}) {
    super(message); this.name = 'AgError'; this.kind = kind; this.agCode = code; this.traceId = traceId; this.httpStatus = httpStatus;
  }
}

// One signed POST. Never retried here: whoever calls decides, with a new reqTraceId. Logs only path, trace id, code and time.
export async function agPost(path, payload = {}, { cfg = agConfig(), fetchImpl = fetch } = {}) {
  if (!cfg.ready) throw new AgError('CONFIG', `AG is not configured: ${cfg.missing.join('; ')}`);
  const traceId = randomUUID();
  const body = JSON.stringify({ reqTraceId: traceId, ...payload });
  const timestamp = formatTimestamp(cfg.contract.timestampFormat);
  const nonce = randomUUID().replace(/-/g, '');
  const started = Date.now();
  const log = (result) => console.log(`[ag] ${path} trace=${traceId} result=${result} ms=${Date.now() - started}`);
  let res; let text;
  try {
    res = await fetchImpl(cfg.baseUrl + path, {
      method: 'POST',
      redirect: 'error', // a signed request must never follow a redirect to another host
      signal: AbortSignal.timeout(cfg.timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        'X-MERCHANT-CODE': cfg.merchantCode,
        'X-TIMESTAMP': timestamp,
        'X-NONCE': nonce,
        'X-SIGN': sign({ merchantCode: cfg.merchantCode, timestamp, nonce, body, secretKey: cfg.secretKey }),
        'X-CONTENT-PROCESSING-TYPE': cfg.contentProcessingType,
      },
      body,
    });
    text = await res.text();
  } catch (e) {
    log(e.name === 'TimeoutError' ? 'timeout' : 'network-error');
    throw new AgError('TRANSPORT', e.name === 'TimeoutError' ? 'AG did not answer in time' : 'AG could not be reached', { traceId });
  }
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  if (!json || typeof json !== 'object' || typeof json.code !== 'string') {
    log(`http-${res.status}`);
    throw new AgError('BAD_RESPONSE', `Unexpected answer from AG (HTTP ${res.status})`, { traceId, httpStatus: res.status });
  }
  log(json.code);
  // The business code decides, not the HTTP status (documented).
  if (json.code !== 'C10000') throw new AgError('BUSINESS', String(json.msg || json.code).slice(0, 200), { code: json.code, traceId, httpStatus: res.status });
  return { traceId, json };
}

export function createGameUrl({ gameCode, playerId, currencyCode, terminalType, ipAddress }, opts = {}) {
  const cfg = opts.cfg ?? agConfig();
  return agPost(PATHS.gameUrl, {
    gameCode, playerId, currencyCode, language: cfg.language, terminalType, ...(cfg.returnUrl ? { returnUrl: cfg.returnUrl } : {}), ipAddress,
  }, { ...opts, cfg });
}
export function queryGameRecords({ startTime, endTime, pageNum = 1, pageSize = 50 }, opts = {}) {
  return agPost(PATHS.gameRecord, { pageNum, pageSize, reqData: { startTime, endTime }, sort: 'DESC' }, opts);
}
