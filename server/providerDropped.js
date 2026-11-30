// A match still UPCOMING more than an hour after kick-off whose row stopped being refreshed more than 30 minutes BEFORE kick-off:
// the provider dropped it from its list (its usual way of postponing: no flag is sent). A match that really started is refreshed
// right up to kick-off and then goes on under its twin id, so it is not flagged. Only a hint for the owner; nothing is settled.
export function isProviderDropped({ match_status, start_time, fetched_at }, now = Date.now()) {
  const kick = Date.parse(start_time); const seen = fetched_at == null || fetched_at === '' ? NaN : Number(fetched_at);
  return match_status === 'UPCOMING' && Number.isFinite(kick) && Number.isFinite(seen) && kick < now - 3600000 && seen < kick - 1800000;
}
