// Matches somebody opened recently (GET /api/matches/:id on a pre-match game). The backup odds providers (1-3plus, 1xBet)
// only ever fetch odds for these, so nothing is requested for matches nobody looks at. In memory, bounded.
const demand = new Map(); // matchId -> last seen ms

export function noteDemand(matchId, now = Date.now()) {
  if (!matchId) return;
  demand.delete(matchId);
  demand.set(matchId, now);
  if (demand.size > 3000) demand.delete(demand.keys().next().value);
}

export function demandedIds(ttlMin, now = Date.now()) {
  for (const [id, at] of demand) if (now - at > ttlMin * 60000) demand.delete(id);
  return [...demand.keys()];
}

export const demandSize = () => demand.size;
export const __demandForTests = demand;
