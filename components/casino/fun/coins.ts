import { useSyncExternalStore } from 'react';

// Free coins of the "Lojera falas" section. They live only in this browser: they are not the lek / euro balance, cannot be
// bought, sent or paid out, and the server never sees them. Kept in hundredths (100 = 1 coin).
const KEY = 'fun_coins_v1';
export const START_COINS = 1_000_000; // 10,000 coins
let coins = START_COINS;
try { const v = Number(localStorage.getItem(KEY) ?? NaN); if (Number.isFinite(v) && v >= 0) coins = Math.floor(v); } catch { /* private mode */ }
const subs = new Set<() => void>();
export const getCoins = () => coins;
export function setCoins(v: number) {
  coins = Math.max(0, Math.round(v));
  try { localStorage.setItem(KEY, String(coins)); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
export const refillCoins = () => setCoins(START_COINS);
export const useCoins = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getCoins, getCoins);
export const fmtCoins = (c: number) => (c / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
