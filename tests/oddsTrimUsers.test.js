import { describe, it, expect, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ pool: { query: vi.fn() } }));
vi.mock('../server/db.js', () => ({ default: mocks.pool, pool: mocks.pool }));

const { trimDeltaForUser, forgetOddsTrimCache, resolveTrimLevel } = await import('../server/oddsTrim.js');

// admins: [{ admin_id, level }] (allowed ones), targets: [{ target_id, level }], users: { id: { admin_id, agent_id } }
function setup(admins, users, targets = []) {
  forgetOddsTrimCache();
  mocks.pool.query.mockReset();
  mocks.pool.query.mockImplementation(async (sql, params) => {
    if (/FROM admin_odds_trim/.test(sql)) return { rows: admins };
    if (/FROM odds_trim_targets/.test(sql)) return { rows: targets };
    if (/FROM users WHERE id/.test(sql)) return { rows: users[params[0]] ? [users[params[0]]] : [] };
    return { rows: [] };
  });
}

describe('which player gets which trim', () => {
  it('players of an admin with level 1 / 2 get -0.03 / -0.06, others nothing', async () => {
    setup([{ admin_id: 'a1', level: 1 }, { admin_id: 'a2', level: 2 }], { u1: { admin_id: 'a1' }, u2: { admin_id: 'a2' }, u3: { admin_id: 'a3' }, u4: { admin_id: null } });
    expect(await trimDeltaForUser('u1')).toBe(0.03);
    expect(await trimDeltaForUser('u2')).toBe(0.06);
    expect(await trimDeltaForUser('u3')).toBe(0);
    expect(await trimDeltaForUser('u4')).toBe(0);
    expect(await trimDeltaForUser('nobody')).toBe(0);
    expect(await trimDeltaForUser(null)).toBe(0);
  });
  it('with nothing above level 0 there is not even a user lookup', async () => {
    setup([{ admin_id: 'a1', level: 0 }], { u1: { admin_id: 'a1' } });
    expect(await trimDeltaForUser('u1')).toBe(0);
    expect(mocks.pool.query.mock.calls.some((c) => /FROM users/.test(c[0]))).toBe(false);
  });
  it('a database error means no trim, never an error for the player', async () => {
    forgetOddsTrimCache();
    mocks.pool.query.mockReset();
    mocks.pool.query.mockRejectedValue(new Error('down'));
    expect(await trimDeltaForUser('u1')).toBe(0);
  });
});

describe('per agent and per player (admin chooses who)', () => {
  const users = { p1: { admin_id: 'a1', agent_id: 'g1' }, p2: { admin_id: 'a1', agent_id: 'g1' }, p3: { admin_id: 'a1', agent_id: 'g2' } };
  it('admin level off, one agent on: only that agent\'s players', async () => {
    setup([{ admin_id: 'a1', level: 0 }], users, [{ target_id: 'g1', level: 2 }]);
    expect(await trimDeltaForUser('p1')).toBe(0.06);
    expect(await trimDeltaForUser('p2')).toBe(0.06);
    expect(await trimDeltaForUser('p3')).toBe(0);
  });
  it('a player\'s own setting beats his agent, an explicit 0 switches one player off', async () => {
    setup([{ admin_id: 'a1', level: 1 }], users, [{ target_id: 'g1', level: 2 }, { target_id: 'p2', level: 0 }, { target_id: 'p3', level: 2 }]);
    expect(await trimDeltaForUser('p1')).toBe(0.06); // agent
    expect(await trimDeltaForUser('p2')).toBe(0); // own 0
    expect(await trimDeltaForUser('p3')).toBe(0.06); // own 2 (agent g2 has none: admin level would be 0.03)
  });
  it('a player of an admin that is not allowed gets nothing even with a row of his own', async () => {
    setup([], users, [{ target_id: 'p1', level: 2 }]);
    expect(await trimDeltaForUser('p1')).toBe(0);
  });
  it('resolveTrimLevel is the same rule without a database', () => {
    const cfg = { admins: new Map([['a1', 1]]), targets: new Map([['g1', 2], ['p2', 0]]) };
    expect(resolveTrimLevel({ userId: 'p1', adminId: 'a1', agentId: 'g1' }, cfg)).toBe(2);
    expect(resolveTrimLevel({ userId: 'p2', adminId: 'a1', agentId: 'g1' }, cfg)).toBe(0);
    expect(resolveTrimLevel({ userId: 'p9', adminId: 'a1', agentId: 'gx' }, cfg)).toBe(1);
    expect(resolveTrimLevel({ userId: 'p9', adminId: 'zz', agentId: null }, cfg)).toBe(0);
  });
});
