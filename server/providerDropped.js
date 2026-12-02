// A match still UPCOMING more than an hour after kick-off whose row stopped being refreshed more than 30 minutes BEFORE kick-off:
// the provider dropped it from its list (its usual way of postponing: no flag is sent). A match that really started is refreshed
// right up to kick-off and then goes on under its twin id, so it is not flagged. Only a hint for the owner; nothing is settled.
export function isProviderDropped({ match_status, start_time, fetched_at }, now = Date.now()) {
  const kick = Date.parse(start_time); const seen = fetched_at == null || fetched_at === '' ? NaN : Number(fetched_at);
  return match_status === 'UPCOMING' && Number.isFinite(kick) && Number.isFinite(seen) && kick < now - 3600000 && seen < kick - 1800000;
}

// Wider hint: still UPCOMING more than an hour after kick-off and the match never got any live data or result (not even from a twin
// record, which the rebind would have moved the leg onto). Either postponed after the provider kept listing it up to kick-off
// (Avia Swidnik - Gornik Zabrze 1.12, frozen pitch) or played under a differently named record. The owner has to look.
export function noResultAfterKickoff({ match_status, start_time, has_live }, now = Date.now()) {
  const kick = Date.parse(start_time);
  return match_status === 'UPCOMING' && has_live === false && Number.isFinite(kick) && kick < now - 3600000;
}
// 'dropped' (the provider removed it before kick-off) | 'no_result' | null
export function providerHint(row, now = Date.now()) {
  if (isProviderDropped(row, now)) return 'dropped';
  return noResultAfterKickoff(row, now) ? 'no_result' : null;
}
