// READ-ONLY: why did a match show no corner / card markets? Changes nothing.
//   node server/diagnoseCornersCards.js "real madrid"            (matches of the last 2 days whose team names contain the text)
//   node server/diagnoseCornersCards.js l365-123456              (one match id)
//   npm run diagnose:corners -- "real madrid"
// For each match it prints, in order, the places where corner / card markets can be lost:
//   1 STORED      how many corner / card markets LondonPro365 delivered into matches_cache.raw_json (0 = never delivered)
//   2 SPARSE      whether the stored catalogue is only the 1-4 list-level markets (the full detail fetch failed)
//   3 RULE        which of those markets the settlement-rule guard (BET_REQUIRE_SETTLEMENT_RULE) hides from the board
//   4 LIVE        in play: the live corner / card counters and whether they were fresh (a stale counter closes the markets)
//   5 1XBET       corner / card markets added by the 1xBet fill (keys x1x_...)
import 'dotenv/config';
import pool from './db.js';
import { describeMarket, settlementRuleRequired } from './marketRules.js';
import { isSparseEvent } from './london365.js';

const q = String(process.argv[2] || '').trim();
if (!q) { console.log('usage: node server/diagnoseCornersCards.js "<team text>" | <match id>'); process.exit(1); }

const kindOf = (label) => (/korn|corner/i.test(label) && !/karton|card/i.test(label) ? 'corners' : /karton|card|booking/i.test(label) ? 'cards' : null);

const main = async () => {
  const { rows } = await pool.query(
    `SELECT id, league, home_team, away_team, start_time, status, live_status, raw_json, fetched_at FROM matches_cache
      WHERE id = $1 OR ((lower(home_team) LIKE '%' || lower($1) || '%' OR lower(away_team) LIKE '%' || lower($1) || '%')
            AND start_time::timestamptz > now() - interval '3 days')
      ORDER BY start_time DESC LIMIT 10`, [q]);
  if (!rows.length) { console.log('no match found for "' + q + '" in matches_cache (finished matches leave it after ~a week)'); return; }
  console.log('BET_REQUIRE_SETTLEMENT_RULE=' + (settlementRuleRequired() ? '1 (markets without a settlement rule are hidden)' : '0'));
  for (const r of rows) {
    console.log('\n== ' + r.id + '  ' + r.home_team + ' v ' + r.away_team + '  ' + r.start_time + '  [' + r.status + (r.live_status ? '/' + r.live_status : '') + ']  ' + r.league);
    let ev = null;
    try { ev = JSON.parse(r.raw_json); } catch { console.log('  raw_json unreadable'); continue; }
    const markets = (ev.bookmakers || []).flatMap((b) => b.markets || []);
    const own = markets.filter((m) => !String(m.key).startsWith('x1x_'));
    const cc = own.filter((m) => kindOf(m.label || m.key));
    console.log('  1 STORED   markets total ' + own.length + ', corners ' + cc.filter((m) => kindOf(m.label || m.key) === 'corners').length + ', cards ' + cc.filter((m) => kindOf(m.label || m.key) === 'cards').length
      + (cc.length ? '' : '   <- LondonPro365 delivered NO corner / card market for this match'));
    let sparse = null; try { sparse = isSparseEvent(ev); } catch { /* helper shape changed */ }
    console.log('  2 SPARSE   ' + (sparse === null ? 'unknown' : sparse ? 'YES: only list-level markets were stored (detail fetch failed / rate limited)' : 'no (full catalogue)'));
    for (const m of cc) {
      const d = describeMarket(m.key, m.label || m.key);
      const hidden = settlementRuleRequired() && !d.autoSettles;
      console.log('  3 RULE     ' + (hidden ? 'HIDDEN ' : 'shown  ') + (m.label || m.key) + '  [' + (m.outcomes || []).length + ' options]');
    }
    if (r.status === 'LIVE' || r.live_status || r.status === 'FINISHED') {
      const { rows: [st] } = await pool.query('SELECT corners_home, corners_away, cards_home, cards_away, updated_at FROM live_statistics WHERE match_id = $1', [r.id]);
      if (!st) console.log('  4 LIVE     no live_statistics row: no corner / card counter at all -> corner / card markets stay CLOSED in play');
      else {
        const age = Math.round((Date.now() - Number(st.updated_at)) / 1000);
        console.log('  4 LIVE     corners ' + st.corners_home + '-' + st.corners_away + ', cards ' + st.cards_home + '-' + st.cards_away + ', counter last updated ' + age + ' s ago'
          + (r.status === 'LIVE' && age > 60 ? '   <- older than 60 s: the in-play corner / card markets are CLOSED until it moves again' : ''));
      }
      const { rows: ev2 } = await pool.query("SELECT type, COUNT(*)::int AS n FROM match_events WHERE match_id = $1 AND type IN ('CORNER','YELLOW_CARD','RED_CARD') GROUP BY type", [r.id]);
      console.log('             event log: ' + (ev2.length ? ev2.map((x) => x.type + ' ' + x.n).join(', ') : 'no corner / card events logged'));
    }
    const x = markets.filter((m) => String(m.key).startsWith('x1x_'));
    console.log('  5 1XBET    ' + (x.length ? x.map((m) => m.label).join(', ') : 'none'));
  }
};

main().catch((e) => { console.error('failed:', e.message); process.exitCode = 1; }).finally(() => pool.end());
