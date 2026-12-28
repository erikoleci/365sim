// Client of the free demo slots (/api/casino/demo). Their play money is the studio's own and never touches a 365sim balance.
import { request } from './api';

export type DemoMode = 'off' | 'super' | 'all';
export interface DemoGame { id: string; provider: string; name: string; image: string; url: string }
export interface DemoData { visible: boolean; providers: { code: string; name: string; games: number }[]; games: DemoGame[] }
export const demoSlots = () => request<DemoData>('/casino/demo');
export const demoAdmin = () => request<{ access: DemoMode; casinoAccess: DemoMode; games: number }>('/casino/demo/admin');
export const demoAdminAccess = (mode: DemoMode) => request<{ access: DemoMode }>('/casino/demo/admin/access', { method: 'PUT', body: JSON.stringify({ mode }) });
