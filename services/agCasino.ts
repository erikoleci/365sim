// Client of the external casino provider's section (/api/casino/ag). The browser never sees keys, signatures or AG's address.
import { request } from './api';

export interface AgStatus { visible: boolean; canLaunch: boolean; preview: boolean; catalogDate?: string | null; environment?: 'test' | 'production'; currencies: ('ALL' | 'EUR')[] }
export interface AgGame { code: string; name: string; vendor: string; vendorName: string | null; category: string | null; image: string | null }
export interface AgProvider { code: string; name: string; logo: string | null; games: number }
export interface AgLobbyData { providers: AgProvider[]; categories: { name: string; games: number }[]; recent: AgGame[]; favorites: AgGame[]; total: number }
export interface AgPage { games: AgGame[]; total: number; page: number; pageSize: number }
export interface AgHistoryRow { id: number; action: 'bet' | 'settle' | 'cancel'; game: string | null; currency: 'ALL' | 'EUR'; debit: number; credit: number; balance_after: number; created_at: number }

const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });
export const agStatus = () => request<AgStatus>('/casino/ag/status');
export const agLobby = () => request<AgLobbyData>('/casino/ag/lobby');
export const agGames = (p: { q?: string; provider?: string | null; category?: string | null; page?: number }) => {
  const s = new URLSearchParams();
  if (p.q) s.set('q', p.q); if (p.provider) s.set('provider', p.provider); if (p.category) s.set('category', p.category); if (p.page) s.set('page', String(p.page));
  return request<AgPage>(`/casino/ag/games?${s}`);
};
export const agToggleFavorite = (code: string) => request<{ favorited: boolean }>('/casino/ag/favorites/toggle', post({ code }));
export const agLaunch = (code: string, currency: 'ALL' | 'EUR', terminal: 'PC' | 'PHONE') => request<{ url: string; name: string; expireTime: string | null }>('/casino/ag/launch', post({ code, currency, terminal }));
export const agBalance = () => request<{ balance: number; balanceEur: number }>('/casino/ag/balance', {}, { retry: false });
export const agHistory = (before?: number) => request<{ rows: AgHistoryRow[] }>(`/casino/ag/transactions${before ? `?before=${before}` : ''}`);

// Super admin
export type AgMode = 'off' | 'super' | 'all';
export interface AgAdminStatus {
  access: AgMode; casinoAccess: AgMode; environment: string; enabled: boolean; ready: boolean; canSync: boolean; canLaunch: boolean; missing: string[]; missingCatalog: string[]; missingLaunch: string[];
  callbacks: string[]; currencies: Record<string, string>; games: number; vendors: number; syncedAt: number | null; publicCatalog: { date: string; providers: number; games: number };
  coverage: { total: number; ALL: { country: string; code: string }[]; EUR: { country: string; code: string }[] }; unlistedCurrencies: string[];
  totals: { currency: 'ALL' | 'EUR'; applied: number; rejected: number; debit: number; credit: number }[];
}
export interface AgAdminTx extends AgHistoryRow { transaction_id: string; bet_id: string; username: string; status: string; reject_reason: string | null }
export interface AgLogRow { id: number; endpoint: string; trace_id: string | null; transaction_id: string | null; code: string; detail: string | null; duration_ms: number; created_at: number }
export interface AgReconcile { complete: boolean; agRecords: number; siteRounds: number; differences: number; rows: { roundId: string; ag: { bet: number; win: number } | null; site: { bet: number; win: number } | null }[] }
export const agAdminStatus = () => request<AgAdminStatus>('/casino/ag/admin/status');
export const agAdminAccess = (mode: AgMode) => request<{ access: AgMode }>('/casino/ag/admin/access', { method: 'PUT', body: JSON.stringify({ mode }) });
export const agAdminSync = () => request<{ vendors: number; games: number }>('/casino/ag/admin/sync', post({}));
export const agAdminProbe = (endpoint: string, body: object) => request<{ traceId: string; answer: string }>('/casino/ag/admin/probe', post({ endpoint, body }));
export const agAdminTransactions = () => request<{ rows: AgAdminTx[] }>('/casino/ag/admin/transactions');
export const agAdminLog = () => request<{ rows: AgLogRow[] }>('/casino/ag/admin/callback-log');
export const agAdminReconcile = () => request<AgReconcile>('/casino/ag/admin/reconcile');
