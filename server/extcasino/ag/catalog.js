import defaultPool from '../../db.js';
import { agConfig, PATHS, PROVIDER } from './config.js';
import { agPost, AgError } from './client.js';
import { readFileSync } from 'node:fs';

// Game covers supplied by AG (public/ag-img/<category>/<gameCode>.webp). Only games that have a file get one.
const MANIFEST = JSON.parse(readFileSync(new URL('./imageManifest.json', import.meta.url), 'utf8'));
const HAS_IMAGE = Object.fromEntries(Object.entries(MANIFEST).map(([k, v]) => [k, new Set(v)]));
export const imageFor = (category, code) => (HAS_IMAGE[category]?.has(code) ? `/ag-img/${encodeURIComponent(category)}/${encodeURIComponent(code)}.webp` : null);

export function at(obj, path) {
  if (path === '.') return obj;
  return String(path).split('.').reduce((o, k) => (o === null || o === undefined || !Object.hasOwn(Object(o), k) ? undefined : o[k]), obj);
}
const text = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const httpsUrl = (v) => { try { const u = new URL(text(v, 1000)); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };

function readList(json, map, label) {
  const items = at(json, map.list);
  if (!Array.isArray(items)) throw new AgError('BAD_RESPONSE', `${label}: no list at "${map.list}" (check AG_CONTRACT.${label})`);
  return items;
}

// AG V5: the games are listed per category (pageIndex, a page has no size parameter); a category such as HOT_PG is the vendor.
async function fetchByCategory({ cfg, post }) {
  const { contract: c } = cfg;
  const extra = (k) => c.requests?.[k] || {};
  const { json: cj } = await post(PATHS.categories, extra('categories'), { cfg });
  const cats = readList(cj, c.categories, 'categories').map((x) => ({ code: text(at(x, c.categories.code)), name: text(at(x, c.categories.name)) })).filter((x) => x.code);
  const games = new Map();
  for (const cat of cats) {
    let total = Infinity; let seen = 0;
    for (let page = 1; seen < total; page += 1) {
      if (page > 1000) throw new AgError('BAD_RESPONSE', 'games: more than 1000 pages');
      const { json } = await post(PATHS.games, { categoryCode: cat.code, pageIndex: page, ...extra('games') }, { cfg });
      const items = readList(json, c.games, 'games');
      const t = Number(at(json, 'data.totalSize'));
      if (Number.isFinite(t)) total = t;
      if (!items.length) break;
      const before = games.size;
      for (const g of items) {
        const code = text(at(g, c.games.code)); const name = text(at(g, c.games.name));
        if (!code || !name) throw new AgError('BAD_RESPONSE', 'games: an item has no code or name (check AG_CONTRACT.games)');
        if (c.games.status && Number(at(g, c.games.status)) !== 1) continue; // 0 offline, 2 maintenance
        games.set(code, { code, name, vendor: cat.code, category: cat.name || cat.code, image: (c.games.image ? httpsUrl(at(g, c.games.image)) : null) || imageFor(cat.code, code) });
      }
      seen += items.length;
      if (games.size === before && page > 1) break; // the page added nothing new: do not loop
    }
  }
  if (!games.size) throw new AgError('BAD_RESPONSE', 'games: AG returned no games');
  const used = new Set([...games.values()].map((g) => g.vendor));
  return { vendors: cats.filter((x) => used.has(x.code)).map((x) => ({ code: x.code, name: x.name || x.code, logo: null })), games: [...games.values()] };
}

export async function fetchCatalog({ cfg = agConfig(), post = agPost } = {}) {
  if (!cfg.canSync) throw new AgError('CONFIG', `Missing: ${[...cfg.missing, ...cfg.missingCatalog].join('; ')}`);
  const { contract: c } = cfg;
  const extra = (k) => c.requests?.[k] || {};
  if (c.categoryPaging) return fetchByCategory({ cfg, post });
  const { json: pj } = await post(PATHS.providers, extra('providers'), { cfg });
  const vendors = readList(pj, c.providers, 'providers').map((v) => ({ code: text(at(v, c.providers.code)), name: text(at(v, c.providers.name)), logo: c.providers.logo ? httpsUrl(at(v, c.providers.logo)) : null })).filter((v) => v.code && v.name);

  const categoryName = new Map();
  if (c.categories) {
    const { json } = await post(PATHS.categories, extra('categories'), { cfg });
    for (const x of readList(json, c.categories, 'categories')) categoryName.set(text(at(x, c.categories.code)), text(at(x, c.categories.name)));
  }

  const games = new Map();
  for (let page = 1; ; page += 1) {
    if (page > 1000) throw new AgError('BAD_RESPONSE', 'games: more than 1000 pages');
    const { json } = await post(PATHS.games, { pageNum: page, pageSize: c.gamesPageSize, ...extra('games') }, { cfg });
    const items = readList(json, c.games, 'games');
    const before = games.size;
    for (const g of items) {
      const code = text(at(g, c.games.code)); const name = text(at(g, c.games.name)); const vendor = text(at(g, c.games.provider));
      if (!code || !name || !vendor) throw new AgError('BAD_RESPONSE', 'games: an item has no code, name or provider (check AG_CONTRACT.games)');
      const cat = c.games.category ? text(at(g, c.games.category)) : '';
      games.set(code, { code, name, vendor, category: categoryName.get(cat) || cat || null, image: c.games.image ? httpsUrl(at(g, c.games.image)) : null });
    }
    if (items.length < c.gamesPageSize) break;
    if (games.size === before) throw new AgError('BAD_RESPONSE', 'games: a page repeated, pagination does not work as expected');
  }
  if (!games.size) throw new AgError('BAD_RESPONSE', 'games: AG returned no games');
  return { vendors, games: [...games.values()] };
}

// Replaces the stored catalogue in one transaction, only after every page was read: a half-failed sync never hides games.
export async function syncCatalog({ cfg = agConfig(), post = agPost, pool = defaultPool } = {}) {
  const { vendors, games } = await fetchCatalog({ cfg, post });
  const now = Date.now();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(3650036)');
    await client.query('DELETE FROM ext_casino_vendors WHERE provider = $1', [PROVIDER]);
    const known = new Map(vendors.map((v) => [v.code, v]));
    for (const g of games) if (!known.has(g.vendor)) known.set(g.vendor, { code: g.vendor, name: g.vendor, logo: null });
    const vs = [...known.values()];
    await client.query(
      `INSERT INTO ext_casino_vendors (provider, code, name, logo_url, position)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::int[])`,
      [PROVIDER, vs.map((v) => v.code), vs.map((v) => v.name), vs.map((v) => v.logo), vs.map((_, i) => i)]);
    await client.query('UPDATE ext_casino_games SET active = false WHERE provider = $1', [PROVIDER]);
    await client.query(
      `INSERT INTO ext_casino_games (provider, game_code, name, vendor_code, category, image_url, position, synced_at)
       SELECT $1, a, b, c, d, e, f, $8 FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[]) AS t(a,b,c,d,e,f)
       ON CONFLICT (provider, game_code) DO UPDATE SET name = EXCLUDED.name, vendor_code = EXCLUDED.vendor_code, category = EXCLUDED.category,
         image_url = EXCLUDED.image_url, position = EXCLUDED.position, synced_at = EXCLUDED.synced_at, active = true`,
      [PROVIDER, games.map((g) => g.code), games.map((g) => g.name), games.map((g) => g.vendor), games.map((g) => g.category), games.map((g) => g.image), games.map((_, i) => i), now]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  return { vendors: vendors.length, games: games.length, syncedAt: now };
}
