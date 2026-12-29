import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../server/db.js', () => ({ default: { query }, pool: {} }));
const { getOwnGamesOpen, setOwnGamesOpen } = await import('../server/casinoAccess.js');

describe('own games section switch', () => {
  beforeEach(() => { query.mockClear(); });

  it('is open by default (nothing stored)', async () => {
    query.mockResolvedValue({ rows: [] });
    expect(await getOwnGamesOpen()).toBe(true);
  });
  it('is closed only when the stored value is 0', async () => {
    query.mockResolvedValue({ rows: [{ value: '0' }] });
    expect(await getOwnGamesOpen()).toBe(false);
    query.mockResolvedValue({ rows: [{ value: '1' }] });
    expect(await getOwnGamesOpen()).toBe(true);
  });
  it('stays open when the database cannot be read, so the casino never changes by accident', async () => {
    query.mockImplementation(async () => { throw new Error('down'); });
    expect(await getOwnGamesOpen()).toBe(true);
  });
  it('stores 1 or 0 in kv_store', async () => {
    query.mockResolvedValue({ rows: [] });
    expect(await setOwnGamesOpen(false)).toBe(false);
    expect(query.mock.calls[0][1]).toEqual(['casino_own_open', '0']);
    await setOwnGamesOpen(true);
    expect(query.mock.calls[1][1]).toEqual(['casino_own_open', '1']);
  });
});
