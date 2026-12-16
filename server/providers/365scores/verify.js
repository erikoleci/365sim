// Settlement SUPPORT: compares what 365Scores reports with what 365sim has stored for a match. Pure (no I/O), unit tested.
// It NEVER settles, voids or changes a ticket or a match: the existing settlement rules and the admin's manual tools stay the only
// way a ticket is decided. The verdict is information for the admin (admin panel + settle-diagnose).
import { LIVE_KINDS } from './normalize.js';

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

export function compareMatch(internal, provider, { now = Date.now() } = {}) {
  if (!provider) return { verdict: 'NO_PROVIDER_DATA', actionable: false, message: 'No 365Scores data stored for the linked match yet' };
  const kind = provider.status_kind || 'UNKNOWN';
  const ph = num(provider.home_score), pa = num(provider.away_score);
  const provScore = ph != null && pa != null ? ph + '-' + pa : null;
  const updatedAt = Number(provider.updated_at) || null;
  const seenAt = Math.max(updatedAt || 0, Number(provider.details_synced_at) || 0, Number(provider.list_seen_at) || 0) || null;
  const base = {
    provider: { status: kind, statusText: provider.status_text || null, score: provScore, minute: provider.minute || null,
      penalties: provider.home_penalties != null && provider.away_penalties != null ? provider.home_penalties + '-' + provider.away_penalties : null },
    strength: provider.status_source === 'text' ? 'strong' : 'weak', // 'weak' = status taken from the numeric statusGroup only
    dataAgeMin: seenAt ? Math.round((now - seenAt) / 60000) : null,
  };
  const ih = num(internal.result_home), ia = num(internal.result_away);
  const hasResult = ih != null && ia != null;
  const internalScore = hasResult ? ih + '-' + ia : null;
  const st = String(internal.status || '');
  const v = (verdict, actionable, message) => ({ verdict, actionable, message, internal: { status: st, result: internalScore }, ...base });

  if (kind === 'POSTPONED') return v('PROVIDER_POSTPONED', true, '365Scores reports the match as postponed');
  if (kind === 'CANCELLED') return v('PROVIDER_CANCELLED', true, '365Scores reports the match as cancelled');
  if (kind === 'ABANDONED') return v('PROVIDER_ABANDONED', true, '365Scores reports the match as abandoned');
  if (kind === 'SUSPENDED') return v('PROVIDER_SUSPENDED', true, '365Scores reports the match as suspended / interrupted');
  if (kind === 'FINISHED_AET' || kind === 'FINISHED_PEN') {
    return v('PROVIDER_FINISHED_AFTER_EXTRA_TIME', !hasResult,
      `365Scores: ended after ${kind === 'FINISHED_PEN' ? 'penalties' : 'extra time'}${provScore ? ' (' + provScore + ' incl. extra time)' : ''}; the regular-time score must come from the event log, not from this total`);
  }
  if (kind === 'FINISHED') {
    if (!provScore) return v('PROVIDER_FINISHED_NO_SCORE', true, '365Scores says finished but gave no score');
    if (!hasResult) return v('PROVIDER_FINISHED_INTERNAL_OPEN', true, `365Scores: finished ${provScore}; 365sim has no final result yet`);
    if (internalScore === provScore) return v('SCORE_AGREES', false, `Final score agrees (${provScore})`);
    return v('SCORE_MISMATCH', true, `365Scores final ${provScore} differs from stored result ${internalScore}`);
  }
  if (LIVE_KINDS.has(kind)) {
    if (st === 'FINISHED') return v('STATUS_MISMATCH', true, `365Scores still shows the match live (${provScore || 'no score'}), 365sim has it finished`);
    const lh = num(internal.live_home_score), la = num(internal.live_away_score);
    const liveScore = lh != null && la != null ? lh + '-' + la : null;
    if (st !== 'LIVE') return v('PROVIDER_LIVE_INTERNAL_NOT_LIVE', true, `365Scores shows it live (${provScore || 'no score'}), 365sim status ${st || 'unknown'}`);
    if (liveScore && provScore && liveScore !== provScore) return v('LIVE_SCORE_DIFFERS', true, `Live score differs: 365Scores ${provScore}, 365sim ${liveScore}`);
    return v('LIVE_AGREES', false, `Live ${provScore || ''}`.trim());
  }
  if (kind === 'SCHEDULED' || kind === 'DELAYED') {
    if (st === 'LIVE' || st === 'FINISHED' || hasResult) return v('STATUS_MISMATCH', true, `365Scores has not started the match (${kind}), 365sim status ${st}`);
    return v('NOT_STARTED', false, kind === 'DELAYED' ? 'Kick-off delayed' : 'Not started');
  }
  return v('PROVIDER_STATUS_UNKNOWN', false, `Unrecognised 365Scores status "${provider.status_text || ''}"`);
}
