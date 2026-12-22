// Early warning for a hang like 17.12.2026 (CPU 128%, site frozen): every 15 s the process CPU share and the event-loop delay are
// measured; when the CPU stays above CPU_WATCH_PCT (default 80) for 4 samples in a row (about a minute) one line says so, with the
// numbers that explain it (loop delay, memory, open handles). Cheap: two numbers per sample, no profiling, nothing is changed.
// CPU_WATCH=0 switches it off.
import { monitorEventLoopDelay } from 'node:perf_hooks';

const EVERY_MS = 15000;
export function cpuLevel(deltaCpuMicros, elapsedMs, cores = 1) {
  return elapsedMs > 0 ? (deltaCpuMicros / 1000 / (elapsedMs * cores)) * 100 : 0;
}
export function startCpuWatch({ log = console.warn, threshold = Number(process.env.CPU_WATCH_PCT) || 80 } = {}) {
  if (process.env.CPU_WATCH === '0') return null;
  const h = monitorEventLoopDelay({ resolution: 20 });
  h.enable();
  let last = process.cpuUsage();
  let lastAt = Date.now();
  let hot = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    const u = process.cpuUsage(last);
    const pct = cpuLevel(u.user + u.system, now - lastAt);
    last = process.cpuUsage();
    lastAt = now;
    if (pct >= threshold) hot++; else hot = 0;
    if (hot === 4 || (hot > 4 && hot % 20 === 0)) {
      const handles = typeof process._getActiveHandles === 'function' ? process._getActiveHandles().length : -1;
      log('[cpu-watch] CPU ' + pct.toFixed(0) + '% for ' + (hot * EVERY_MS / 1000) + ' s | loop delay p99 ' + Math.round(h.percentile(99) / 1e6) + ' ms max ' + Math.round(h.max / 1e6)
        + ' ms | rss ' + Math.round(process.memoryUsage().rss / 1048576) + ' MB | handles ' + handles);
    }
    h.reset();
  }, EVERY_MS);
  timer.unref?.();
  return timer;
}
