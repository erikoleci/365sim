// Client of HZURA GAME (/api/casino/hzura). Same shape as services/agCasino.ts, so one lobby component draws both. The browser never sees keys.
import { request } from './api';
import type { AgStatus, AgLobbyData, AgPage, AgHistoryRow, AgMode } from './agCasino';

const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });
export const hzuraApi = {
  lobby: () => request<AgLobbyData>('/casino/hzura/lobby'),
  games: (p: { q?: string; provider?: string | null; category?: string | null; page?: number }) => {
    const s = new URLSearchParams();
    if (p.q) s.set('q', p.q); if (p.provider) s.set('provider', p.provider); if (p.category) s.set('category', p.category); if (p.page) s.set('page', String(p.page));
    return request<AgPage>(`/casino/hzura/games?${s}`);
  },
  toggleFavorite: (code: string) => request<{ favorited: boolean }>('/casino/hzura/favorites/toggle', post({ code })),
  launch: (code: string, _currency: 'ALL' | 'EUR', terminal: 'PC' | 'PHONE') => request<{ url: string; name: string; expireTime: string | null }>('/casino/hzura/launch', post({ code, terminal })),
  history: (before?: number) => request<{ rows: AgHistoryRow[] }>(`/casino/hzura/transactions${before ? `?before=${before}` : ''}`),
};
export const hzuraStatus = () => request<AgStatus>('/casino/hzura/status');

// Super admin
export interface HzuraAdminStatus {
  access: AgMode; casinoAccess: AgMode; enabled: boolean; ready: boolean; canSync: boolean; canLaunch: boolean; missing: string[]; missingLaunch: string[]; baseUrl: string;
  games: number; vendors: number; syncedAt: number | null; totals: { applied: number; rejected: number; debit: number; credit: number };
}
export interface HzuraAdminTx extends AgHistoryRow { transaction_id: string; bet_id: string; username: string; status: string; reject_reason: string | null }
export const hzuraAdminStatus = () => request<HzuraAdminStatus>('/casino/hzura/admin/status');
export const hzuraAdminAccess = (mode: AgMode) => request<{ access: AgMode }>('/casino/hzura/admin/access', { method: 'PUT', body: JSON.stringify({ mode }) });
export const hzuraAdminSync = () => request<{ vendors: number; games: number }>('/casino/hzura/admin/sync', post({}));
export const hzuraAdminTransactions = () => request<{ rows: HzuraAdminTx[] }>('/casino/hzura/admin/transactions');
