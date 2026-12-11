// Which provider markets does the system fail to recognise? Reads the database only; changes nothing.
// Usage on the server:  docker exec sim365-app-1 node /app/scripts/market-audit.mjs
// For every distinct market name (matches from 12 h ago to 48 h ahead) it says:
//   [PA RREGULL]  no settlement rule -> the market is never offered (before or during the match)
//   [VETEM PARA]  has a rule but is closed once the match starts ("not verifiable live")
//   [OK]          has a rule and can be offered in play
// Typical use: a new spelling of a known market ("Pjesën e 1re") shows up here as PA RREGULL / VETEM PARA.
import fs from 'fs';
const ROOT = process.env.AUDIT_ROOT || (fs.existsSync('/app/server') ? '/app' : process.cwd());
const { describeMarket, getBetBlockReason } = await import(ROOT + '/server/marketRules.js');

export function classifyName(name, sampleOption) {
  const autoSettles = describeMarket('x-' + name, name).autoSettles;
  if (!autoSettles) return 'PA RREGULL';
  // A generic mid-first-half situation: if every sample selection is closed as "not verifiable", the market is pre-match only.
  const row = { id: 'audit', status: 'LIVE', live_minute: '20:00', live_home_score: 0, live_away_score: 0, live_minute_updated_at: Date.now() - 1000,
    start_time: new Date(Date.now() - 21 * 60000).toISOString(), home_team: 'A', away_team: 'B' };
  const reasons = sampleOption.map((o) => getBetBlockReason(row, { id: 'x', name }, { id: o, name: o }));
  return reasons.length && reasons.every((r) => r === 'NOT_VERIFIABLE_LIVE') ? 'VETEM PARA' : 'OK';
}

if (!process.env.VITEST) {
  const { pool } = await import(ROOT + '/server/db.js');
  const { rows } = await pool.query(`
    SELECT m->>'label' AS name, count(DISTINCT t.id)::int AS matches,
           (array_agg(DISTINCT o->>'name') FILTER (WHERE o->>'name' IS NOT NULL))[1:4] AS options
    FROM matches_cache t, jsonb_array_elements(t.raw_json::jsonb->'bookmakers') b, jsonb_array_elements(b->'markets') m,
         jsonb_array_elements(m->'outcomes') o
    WHERE t.id LIKE 'l365-%' AND t.start_time::timestamptz BETWEEN now() - interval '12 hours' AND now() + interval '48 hours'
      AND m->>'label' IS NOT NULL
    GROUP BY 1 ORDER BY 2 DESC`);
  await pool.end();
  const out = { 'PA RREGULL': [], 'VETEM PARA': [], OK: [] };
  for (const r of rows) out[classifyName(r.name, r.options || [])].push(r);
  for (const k of ['PA RREGULL', 'VETEM PARA']) {
    console.log(`\n== [${k}] (${out[k].length} emra, renditur sipas numrit te ndeshjeve) ==`);
    out[k].slice(0, 80).forEach((r) => console.log(String(r.matches).padStart(4) + '  ' + r.name));
  }
  console.log(`\nOK (te hapura): ${out.OK.length} emra`);
}
