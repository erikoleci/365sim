import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// 30.11: ticket #260, leg "Shakhtar - Bukovyna" showed "Fillon 17:00" although the match had ended 0-0: the screen only asked
// the server for the match during the first 3 h after kick-off. The ticket now carries the final result, and the leg shows it.
describe('settled ticket legs show the final result, not the kick-off time', () => {
  it('both ticket queries bring the match status and result with the leg (no extra request)', () => {
    for (const f of ['server/routes/bets.js', 'server/routes/admin.js']) {
      expect(readFileSync(f, 'utf8')).toMatch(/m\.status AS match_status, m\.result_home AS match_result_home, m\.result_away AS match_result_away FROM bet_selections bs/);
    }
  });
  it('the API mapper keeps a final result only for a FINISHED match with both scores (a 0-0 counts)', () => {
    const src = readFileSync('services/api.ts', 'utf8');
    expect(src).toMatch(/matchFinal: s\.match_status === 'FINISHED' && s\.match_result_home != null && s\.match_result_away != null/);
  });
  it('LegWhen shows "Ka Mbaruar h-a" from matchFinal when the match was not fetched', () => {
    const src = readFileSync('components/LegWhen.tsx', 'utf8');
    expect(src).toMatch(/else if \(!match && matchFinal\)/);
    expect(src).toMatch(/matchFinal\.home\}-\{matchFinal\.away\}/);
  });
});
