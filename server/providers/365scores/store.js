// PostgreSQL persistence for the 365Scores provider. Only its own tables (migrations/0027_scores365_provider.sql) are written.
import pool from '../../db.js';
import { mergeMatch, MATCH_FIELDS } from './merge.js';
import { FINISHED_KINDS } from './normalize.js';

// Upserts normalised matches. Reads the stored rows in ONE query, merges in memory (merge.js), and writes only rows that
// actually changed. Returns { inserted, updated, unchanged, conflicts: [...] }.
export async function upsertMatches(matches, { now = Date.now(), source = 'list', db = pool } = {}) {
  const out = { inserted: 0, updated: 0, unchanged: 0, conflicts: [] };
  const list = (matches || []).filter((m) => m && m.externalId != null);
  if (!list.length) return out;
  const ids = [...new Set(list.map((m) => m.externalId))];
  const { rows } = await db.query('SELECT * FROM scores365_matches WHERE external_id = ANY($1::bigint[])', [ids]);
  const byId = new Map(rows.map((r) => [Number(r.external_id), r]));
  for (const m of list) {
    const existing = byId.get(m.externalId) || null;
    const { row, changed, conflict } = mergeMatch(existing, m);
    if (conflict) out.conflicts.push({ externalId: m.externalId, conflict });
    const seenCol = source === 'details' ? 'details_synced_at' : 'list_seen_at';
    const becameFinished = row.status_kind && FINISHED_KINDS.has(row.status_kind) && !(existing && existing.finished_seen_at);
    if (!existing) {
      const cols = ['external_id', ...MATCH_FIELDS.map(([, c]) => c).filter((c) => row[c] !== undefined), 'first_seen_at', 'updated_at', seenCol];
      const vals = [m.externalId, ...MATCH_FIELDS.map(([, c]) => c).filter((c) => row[c] !== undefined).map((c) => row[c]), now, now, now];
      if (becameFinished) { cols.push('finished_seen_at'); vals.push(now); }
      await db.query(
        `INSERT INTO scores365_matches (${cols.join(', ')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(', ')})
         ON CONFLICT (external_id) DO NOTHING`, vals);
      byId.set(m.externalId, { ...row, external_id: m.externalId });
      out.inserted++;
      continue;
    }
    if (!changed.length && !becameFinished) {
      out.unchanged++;
      continue; // no write at all: the "seen" timestamp lives in memory (sync.js) for unchanged rows
    }
    const sets = changed.map((c, i) => `${c} = $${i + 2}`);
    const vals = [m.externalId, ...changed.map((c) => row[c])];
    sets.push(`updated_at = $${vals.length + 1}`); vals.push(now);
    sets.push(`${seenCol} = $${vals.length + 1}`); vals.push(now);
    if (becameFinished) { sets.push(`finished_seen_at = $${vals.length + 1}`); vals.push(now); }
    await db.query(`UPDATE scores365_matches SET ${sets.join(', ')} WHERE external_id = $1`, vals);
    byId.set(m.externalId, { ...existing, ...row });
    out.updated++;
  }
  return out;
}

// Idempotent: the UNIQUE (external_id, event_key) constraint makes a repeated sync add nothing.
export async function insertEvents(externalId, events, { now = Date.now(), db = pool } = {}) {
  let added = 0;
  for (const e of events || []) {
    const r = await db.query(
      `INSERT INTO scores365_events (external_id, event_key, type, side, minute, player, detail, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (external_id, event_key) DO NOTHING`,
      [externalId, e.key, e.type, e.side, e.minute, e.player, e.detail != null ? String(e.detail).slice(0, 200) : null, now]
    );
    added += r.rowCount || 0;
  }
  return added;
}

// Stats / lineups JSON: written only when the content changed (IS DISTINCT FROM), never replaced by null.
export async function saveJsonColumn(externalId, column, json, { now = Date.now(), db = pool } = {}) {
  if (!['stats_json', 'lineups_json'].includes(column) || json == null) return false;
  const stamp = column === 'stats_json' ? 'stats_synced_at' : 'lineups_synced_at';
  const r = await db.query(
    `UPDATE scores365_matches SET ${column} = $2::jsonb, ${stamp} = $3, updated_at = $3
      WHERE external_id = $1 AND ${column} IS DISTINCT FROM $2::jsonb`,
    [externalId, json, now]
  );
  if (!r.rowCount) await db.query(`UPDATE scores365_matches SET ${stamp} = $2 WHERE external_id = $1`, [externalId, now]);
  return (r.rowCount || 0) > 0;
}

// ---------------- links ----------------
export async function loadLinks({ db = pool } = {}) {
  const { rows } = await db.query('SELECT * FROM scores365_links');
  return rows.map((r) => ({ ...r, external_id: Number(r.external_id), competition_id: r.competition_id == null ? null : Number(r.competition_id) }));
}

export async function saveAutoLink(link, { now = Date.now(), db = pool } = {}) {
  // Never touches a MANUAL or REJECTED row (an admin decision always wins).
  const r = await db.query(
    `INSERT INTO scores365_links (match_id, external_id, state, method, confidence, league, competition_id, linked_at, linked_by)
     VALUES ($1,$2,'AUTO',$3,$4,$5,$6,$7,'matcher')
     ON CONFLICT (match_id) DO UPDATE SET external_id = EXCLUDED.external_id, method = EXCLUDED.method, confidence = EXCLUDED.confidence,
       competition_id = EXCLUDED.competition_id, linked_at = EXCLUDED.linked_at
     WHERE scores365_links.state = 'AUTO' AND scores365_links.external_id IS DISTINCT FROM EXCLUDED.external_id`,
    [link.matchId, link.externalId, link.method, link.confidence, link.league || null, link.competitionId ?? null, now]
  );
  return (r.rowCount || 0) > 0;
}

export async function saveManualLink({ matchId, externalId, state = 'MANUAL', league = null, competitionId = null, actor = 'admin' }, { now = Date.now(), db = pool } = {}) {
  await db.query(
    `INSERT INTO scores365_links (match_id, external_id, state, method, confidence, league, competition_id, linked_at, linked_by)
     VALUES ($1,$2,$3,'manual',1,$4,$5,$6,$7)
     ON CONFLICT (match_id) DO UPDATE SET external_id = EXCLUDED.external_id, state = EXCLUDED.state, method = 'manual', confidence = 1,
       league = COALESCE(EXCLUDED.league, scores365_links.league), competition_id = COALESCE(EXCLUDED.competition_id, scores365_links.competition_id),
       linked_at = EXCLUDED.linked_at, linked_by = EXCLUDED.linked_by`,
    [matchId, externalId, state, league, competitionId, now, actor]
  );
}

export async function deleteLink(matchId, { db = pool } = {}) {
  const r = await db.query('DELETE FROM scores365_links WHERE match_id = $1', [matchId]);
  return (r.rowCount || 0) > 0;
}

export async function learnIdentifiers({ league, competitionId, homeTeamId, homeNorm, awayTeamId, awayNorm }, { now = Date.now(), db = pool } = {}) {
  if (league && competitionId != null) {
    await db.query(
      `INSERT INTO scores365_competition_map (league, competition_id, hits, updated_at) VALUES ($1,$2,1,$3)
       ON CONFLICT (league, competition_id) DO UPDATE SET hits = scores365_competition_map.hits + 1, updated_at = EXCLUDED.updated_at`,
      [league, competitionId, now]
    );
  }
  for (const [tid, norm] of [[homeTeamId, homeNorm], [awayTeamId, awayNorm]]) {
    if (tid == null || !norm) continue;
    await db.query(
      `INSERT INTO scores365_team_map (team_id, norm_name, hits, updated_at) VALUES ($1,$2,1,$3)
       ON CONFLICT (team_id, norm_name) DO UPDATE SET hits = scores365_team_map.hits + 1, updated_at = EXCLUDED.updated_at`,
      [tid, norm, now]
    );
  }
}

export async function loadIdentifierMaps({ db = pool } = {}) {
  const [teams, comps] = await Promise.all([
    db.query('SELECT team_id, norm_name FROM scores365_team_map'),
    db.query('SELECT league, competition_id FROM scores365_competition_map'),
  ]);
  const teamMap = new Map(); // team_id -> Set(norm names)
  for (const r of teams.rows) { const k = Number(r.team_id); if (!teamMap.has(k)) teamMap.set(k, new Set()); teamMap.get(k).add(r.norm_name); }
  const compMap = new Map(); // league -> Set(competition ids)
  for (const r of comps.rows) { if (!compMap.has(r.league)) compMap.set(r.league, new Set()); compMap.get(r.league).add(Number(r.competition_id)); }
  return { teamMap, compMap };
}

// Bounded storage: provider rows of old matches (and their events) are removed; links are kept 90 days for verification history.
export async function cleanupOld({ retentionDays = 14, now = Date.now(), db = pool } = {}) {
  const cutoff = new Date(now - retentionDays * 86400000).toISOString();
  const ev = await db.query('DELETE FROM scores365_events WHERE external_id IN (SELECT external_id FROM scores365_matches WHERE start_time < $1::timestamptz)', [cutoff]);
  const m = await db.query('DELETE FROM scores365_matches WHERE start_time < $1::timestamptz', [cutoff]);
  const l = await db.query('DELETE FROM scores365_links WHERE linked_at < $1', [now - 90 * 86400000]);
  return { events: ev.rowCount || 0, matches: m.rowCount || 0, links: l.rowCount || 0 };
}
