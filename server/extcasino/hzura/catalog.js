import defaultPool from '../../db.js';
import { hzuraConfig, PROVIDER, WALLET_CURRENCY } from './config.js';
import { listProviders, listGames, HzuraError } from './client.js';

const text = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const httpsUrl = (v) => { try { const u = new URL(text(v, 1000)); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };
const coverOf = (g) => {
  const imgs = Array.isArray(g.images) ? g.images : [];
  return httpsUrl((imgs.find((i) => i?.type === 'thumbnail' || i?.type === 'cover') || imgs[0])?.url);
};

/** Reads every provider and every game HZURA offers in EUR (most popular first), page by page. */
export async function fetchCatalog({ cfg = hzuraConfig(), providers = listProviders, games: fetchGames = listGames } = {}) {
  if (!cfg.canSync) throw new HzuraError('CONFIG', `Missing: ${cfg.missing.join('; ')}`);
  const pj = await providers({ cfg });
  const vendors = new Map((Array.isArray(pj.data) ? pj.data : []).map((p) => [text(p.id), { code: text(p.id), name: text(p.name) || text(p.id), logo: httpsUrl(p.image) }]).filter(([k]) => k));
  const games = new Map();
  const LIMIT = 100;
  for (let page = 1; ; page += 1) {
    if (page > 500) throw new HzuraError('BAD_RESPONSE', 'games: more than 500 pages');
    const json = await fetchGames({ page, limit: LIMIT, currency: WALLET_CURRENCY.toLowerCase(), language: cfg.language }, { cfg });
    const items = Array.isArray(json.data) ? json.data : null;
    if (!items) throw new HzuraError('BAD_RESPONSE', 'games: no data list in the answer');
    for (const g of items) {
      const code = text(g.id); const name = text(g.name); const vendor = text(g.provider_id);
      if (!code || !name || !vendor) continue;
      if (!vendors.has(vendor)) vendors.set(vendor, { code: vendor, name: text(g.provider_name) || vendor, logo: null });
      if (!games.has(code)) games.set(code, { code, name, vendor, category: text(g.category) || null, image: coverOf(g) });
    }
    const totalPages = Number(json.pagination?.total_pages);
    if (items.length < LIMIT || (Number.isFinite(totalPages) && page >= totalPages)) break;
  }
  if (!games.size) throw new HzuraError('BAD_RESPONSE', 'games: HZURA returned no games');
  return { vendors: [...vendors.values()], games: [...games.values()] };
}

// Replaces the stored catalogue in one transaction, only after every page was read: a half-failed sync never hides games.
export async function syncCatalog({ cfg = hzuraConfig(), pool = defaultPool, ...rest } = {}) {
  const { vendors, games } = await fetchCatalog({ cfg, ...rest });
  const now = Date.now();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(3650037)');
    await client.query('DELETE FROM ext_casino_vendors WHERE provider = $1', [PROVIDER]);
    await client.query(
      `INSERT INTO ext_casino_vendors (provider, code, name, logo_url, position)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::int[])`,
      [PROVIDER, vendors.map((v) => v.code), vendors.map((v) => v.name), vendors.map((v) => v.logo), vendors.map((_, i) => i)]);
    await client.query('UPDATE ext_casino_games SET active = false WHERE provider = $1', [PROVIDER]);
    // 15,000 rows in chunks, so one statement never carries too many parameters.
    for (let i = 0; i < games.length; i += 2000) {
      const part = games.slice(i, i + 2000);
      await client.query(
        `INSERT INTO ext_casino_games (provider, game_code, name, vendor_code, category, image_url, position, synced_at)
         SELECT $1, a, b, c, d, e, f, $8 FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[]) AS t(a,b,c,d,e,f)
         ON CONFLICT (provider, game_code) DO UPDATE SET name = EXCLUDED.name, vendor_code = EXCLUDED.vendor_code, category = EXCLUDED.category,
           image_url = EXCLUDED.image_url, position = EXCLUDED.position, synced_at = EXCLUDED.synced_at, active = true`,
        [PROVIDER, part.map((g) => g.code), part.map((g) => g.name), part.map((g) => g.vendor), part.map((g) => g.category), part.map((g) => g.image), part.map((_, k) => i + k), now]);
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  return { vendors: vendors.length, games: games.length, syncedAt: now };
}
