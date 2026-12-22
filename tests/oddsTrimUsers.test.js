import { describe, it, expect, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ pool: { query: vi.fn() } }));
vi.mock('../server/db.js', () => ({ default: mocks.pool, pool: mocks.pool }));

const { trimDeltaForUser, forgetOddsTrimCache } = await import('../server/oddsTrim.js');

function setup(settingsRows, users) {
  forgetOddsTrimCache();
  mocks.pool.query.mockReset();
  mocks.pool.query.mockImplementation(async (sql, params) => {
    if (/FROM admin_odds_trim/.test(sql)) return { rows: settingsRows };
    if (/FROM users WHERE id/.test(sql)) return { rows: users[params[0]] ? [{ admin_id: users[params[0]] }] : [] };
    return { rows: [] };
  });
}

describe('which player gets which trim', () => {
  it('players of an admin with level 1 / 2 get -0.03 / -0.06, others nothing', async () => {
    setup([{ admin_id: 'a1', allowed: true, level: 1 }, { admin_id: 'a2', allowed: true, level: 2 }], { u1: 'a1', u2: 'a2', u3: 'a3', u4: null });
    expect(await trimDeltaForUser('u1')).toBe(0.03);
    expect(await trimDeltaForUser('u2')).toBe(0.06);
    expect(await trimDeltaForUser('u3')).toBe(0);
    expect(await trimDeltaForUser('u4')).toBe(0);
    expect(await trimDeltaForUser('nobody')).toBe(0);
    expect(await trimDeltaForUser(null)).toBe(0);
  });
  it('with no trim set anywhere there is not even a user lookup', async () => {
    setup([], { u1: 'a1' });
    expect(await trimDeltaForUser('u1')).toBe(0);
    expect(mocks.pool.query.mock.calls.some((c) => /FROM users/.test(c[0]))).toBe(false);
  });
  it('a database error means no trim, never an error for the player', async () => {
    forgetOddsTrimCache();
    mocks.pool.query.mockRejectedValue(new Error('down'));
    expect(await trimDeltaForUser('u1')).toBe(0);
  });
});
