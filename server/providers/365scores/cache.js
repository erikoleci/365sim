// Bounded in-memory TTL cache for 365Scores answers.
//  - LRU eviction at maxEntries, so it can never grow without limit (the process runs with a 400 MB heap cap).
//  - single-flight: concurrent callers of the same key share ONE upstream request (each request is billed).
//  - stale-on-error: when the provider fails, a recently expired copy is served (flagged stale) instead of nothing.
// Only successful, validated answers are stored; errors are never cached.

export class TtlCache {
  constructor({ maxEntries = 500, staleGraceMs = 30 * 60 * 1000, now = () => Date.now() } = {}) {
    this.maxEntries = maxEntries;
    this.staleGraceMs = staleGraceMs;
    this.now = now;
    this.map = new Map(); // key -> { value, storedAt, expiresAt, bytes }
    this.inflight = new Map(); // key -> Promise
    this.stats = { hits: 0, misses: 0, staleServed: 0, evictions: 0, sharedInflight: 0, sets: 0 };
  }

  get(key) {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.expiresAt <= this.now()) return undefined;
    // refresh LRU position
    this.map.delete(key);
    this.map.set(key, e);
    return e;
  }

  getStale(key) {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (this.now() - e.expiresAt > this.staleGraceMs) return undefined;
    return e;
  }

  set(key, value, ttlMs, bytes = 0) {
    if (!(ttlMs > 0)) return;
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, storedAt: this.now(), expiresAt: this.now() + ttlMs, bytes });
    this.stats.sets++;
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
      this.stats.evictions++;
    }
  }

  delete(key) { this.map.delete(key); }

  clear() { this.map.clear(); }

  // Runs `loader` at most once per key at a time; returns { value, cached, stale, storedAt }.
  async wrap(key, ttlMs, loader, { bypass = false } = {}) {
    if (!bypass) {
      const hit = this.get(key);
      if (hit) { this.stats.hits++; return { value: hit.value, cached: true, stale: false, storedAt: hit.storedAt }; }
    }
    this.stats.misses++;
    const running = this.inflight.get(key);
    if (running) { this.stats.sharedInflight++; return running; }
    const p = (async () => {
      try {
        const { value, bytes } = await loader();
        this.set(key, value, ttlMs, bytes);
        return { value, cached: false, stale: false, storedAt: this.now() };
      } catch (err) {
        const stale = this.getStale(key);
        if (stale && err && err.retryable !== false) {
          this.stats.staleServed++;
          return { value: stale.value, cached: true, stale: true, storedAt: stale.storedAt, error: err.message };
        }
        throw err;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, p);
    return p;
  }

  snapshot() {
    let bytes = 0;
    let live = 0;
    const now = this.now();
    for (const e of this.map.values()) { bytes += e.bytes || 0; if (e.expiresAt > now) live++; }
    const lookups = this.stats.hits + this.stats.misses;
    return { entries: this.map.size, fresh: live, approxBytes: bytes, maxEntries: this.maxEntries, inflight: this.inflight.size, ...this.stats, hitRate: lookups ? Math.round((this.stats.hits / lookups) * 1000) / 1000 : null };
  }
}
