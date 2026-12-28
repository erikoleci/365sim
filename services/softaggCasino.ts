// SoftAggregator preview (super admin only, free play). The browser never sees keys or the aggregator's address.
import { request } from './api';

export interface SoftStatus { visible: boolean; ready: boolean; missing: string[]; demoOnly: boolean; wallet?: boolean }
export interface SoftGame { hash: string; name: string; provider: string; providerName: string; type: string; category: string; image: string | null; demo: boolean }
export interface SoftPage { total: number; page: number; pageSize: number; providers: { code: string; name: string }[]; games: SoftGame[] }

export const softStatus = () => request<SoftStatus>('/casino/softagg/status');
export const softGames = (p: { q?: string; provider?: string; page?: number }) => {
  const s = new URLSearchParams();
  if (p.q) s.set('q', p.q); if (p.provider) s.set('provider', p.provider); if (p.page) s.set('page', String(p.page));
  return request<SoftPage>(`/casino/softagg/games?${s}`);
};
export const softDemo = (hash: string, device: 'desktop' | 'mobile') =>
  request<{ url: string; name: string; host: string }>('/casino/softagg/demo', { method: 'POST', body: JSON.stringify({ hash, device }) });
export const softReal = (hash: string, currency: 'ALL' | 'EUR', device: 'desktop' | 'mobile') =>
  request<{ url: string; name: string; host: string }>('/casino/softagg/real', { method: 'POST', body: JSON.stringify({ hash, currency, device }) });
