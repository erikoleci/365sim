import { ApiError, getToken, request } from './api';

// Greyhound races on recorded videos (server/greyhounds).
export type GreyCur = 'ALL' | 'EUR';
export type GreyTicket = { id: string; currency: GreyCur; round: number; bets: Record<string, number>; odds: Record<string, number>; stake: number; payout: number; open: boolean; order: number[] | null; at: number };
export type GreyState = { ready: false; serverNow: number; balance: number; balanceEur: number } | {
  ready: true; preview?: boolean; serverNow: number; round: number; startAt: number; closeAt: number; nextAt: number; betting: boolean; rtp: number; minBet: number;
  odds: Record<string, number>; balance: number; balanceEur: number; minBetEur: number; results: { round: number; order: number[] }[];
  video: { url: string; from: number; to: number; cover: number } | null; order: number[] | null; tickets: GreyTicket[];
};
export const greyState = () => request<GreyState>('/casino/greyhounds/state');
export const greyBet = (round: number, rtp: number, bets: Record<string, number>, currency: GreyCur) => request<{ ok: boolean; balance: number; balanceEur: number }>('/casino/greyhounds/bet', { method: 'POST', body: JSON.stringify({ round, rtp, bets, currency }) });

export type GreyVideo = { id: number; url: string; title: string; source: string; finish: number[]; startMs: number; endMs: number; coverTop: number; active: boolean; known: '' | 'yes' | 'skip'; size: number };
export type GreyMode = 'off' | 'super' | 'all';
export type GreyLibrary = { rtp: number; videos: GreyVideo[]; access: GreyMode; ready: boolean; minVideos: number; minWinners: number; maxLenMs: number };
const A = '/admin/greyhounds';
const post = <T,>(p: string, body: unknown = {}) => request<T>(A + p, { method: 'POST', body: JSON.stringify(body) });
export const greyLibrary = () => request<GreyLibrary>(A);
export const greySave = (id: number, v: Partial<Pick<GreyVideo, 'title' | 'source' | 'finish' | 'startMs' | 'endMs' | 'coverTop' | 'active'>>) => request<GreyVideo>(`${A}/videos/${id}`, { method: 'PATCH', body: JSON.stringify(v) });
export const greyRtp = (rtp: number) => post<GreyLibrary>('/rtp', { rtp });
export const greyKnown = () => post<GreyLibrary>('/known');
export const greyDelete = (id: number) => request<{ ok: boolean }>(`${A}/videos/${id}`, { method: 'DELETE' });
export const greyAccess = (mode: GreyMode) => post<GreyLibrary>('/access', { mode });

const API_BASE = (import.meta as any).env?.VITE_API_URL || '';
export const mediaUrl = (url: string) => API_BASE + url;
/** Sends the file as it is (no form), with progress 0-1. */
export function greyUpload(file: File, onProgress: (p: number) => void): Promise<GreyVideo> {
  if (file.size > 90 * 1024 * 1024) return Promise.reject(new ApiError('Video > 90 MB'));
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${API_BASE}/api${A}/videos?name=${encodeURIComponent(file.name)}`);
    x.setRequestHeader('Content-Type', 'video/mp4'); x.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => { let b: any = null; try { b = JSON.parse(x.responseText); } catch { /* not json */ } if (x.status < 300 && b) resolve(b); else reject(new ApiError(b?.error || `Error ${x.status}`)); };
    x.onerror = () => reject(new ApiError('Network error')); x.send(file);
  });
}
