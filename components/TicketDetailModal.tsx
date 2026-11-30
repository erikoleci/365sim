import React, { useEffect, useState } from 'react';
import MatchupLabel from './MatchupLabel';
import LegWhen from './LegWhen';
import { useI18n } from '../i18n';
import { fetchMatchLiveDetail, fetchMatchById, prefetchLiveDetail, MatchEvent } from '../services/api';
import { isHalftime } from '../utils/liveStatus';
import { MatchStatus } from '../types';
import MatchTimeline, { TimelineState } from './MatchTimeline';
import MatchDetail from './MatchDetail';
import type { Match } from '../types';

// A ticket can be closed early (lost for sure) while its match is still being played: keep asking the server for the
// live minute, score and events of such a leg until the match is surely over (3 h after kick-off).
const isPlayingNow = (start?: string | null) => {
  const t = start ? Date.parse(start) : NaN;
  return Number.isFinite(t) && Date.now() >= t && Date.now() - t < 3 * 3600 * 1000;
};

// The match page opened ON TOP of the ticket (the ticket stays open underneath; back returns to it).
// Read-only: statistics and events, no betting. Refreshes the match itself every 10 s while it is live.
const MatchOverlay: React.FC<{ matchId: string; onClose: () => void }> = ({ matchId, onClose }) => {
  const { t } = useI18n();
  const [match, setMatch] = useState<Match | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try { const m = await fetchMatchById(matchId); if (!stop) { setMatch(m); setFailed(false); } }
      catch { if (!stop) setFailed(true); }
    };
    load();
    const timer = window.setInterval(load, 10000);
    return () => { stop = true; window.clearInterval(timer); };
  }, [matchId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[65] bg-brand-bg overflow-y-auto" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
      {match ? (
        <MatchDetail key={match.id} match={match} leagueLabel="" onClose={onClose} onBetClick={() => {}} selectedIds={[]} readOnly />
      ) : (
        <div className="p-6 text-center text-sm text-brand-textMuted">
          <button onClick={onClose} className="mb-4 bg-brand-yellow text-black font-bold px-4 min-h-[44px] rounded">← {t('Kthehu')}</button>
          <div>{failed ? t("S'u ngarkua ndeshja") : t('Duke ngarkuar...')}</div>
        </div>
      )}
    </div>
  );
};

// One ticket in a shape every screen can fill: the user's own bets, the admin's table, the agent's lists.
export interface TicketView {
  id: string;
  ticketNo?: number | null;
  createdAt: number;
  status: string;
  type?: string;
  stake: number;
  totalOdds: number;
  potentialReturn: number;
  currency?: 'ALL' | 'EUR';
  user?: string;
  legs: { matchStartTime?: string; matchFinal?: { home: number; away: number }; matchId?: string; matchHome: string; matchAway: string; marketName: string; selectionName: string; odds: number; status: string; placedState?: { minute: number | null; h: number | null; a: number | null } }[];
}

const legStyle = (s: string) => (s === 'WON' || s === 'HALF_WON' ? 'text-brand-accent' : s === 'LOST' || s === 'HALF_LOST' ? 'text-red-400' : s === 'VOID' ? 'text-gray-400' : 'text-brand-yellow');


// Tap-to-open timeline under each leg of a ticket. While the ticket is still open (PENDING) it
// refreshes by itself every few seconds; the match status decides the half / full-time markers.
const LegTimeline: React.FC<{ matchId: string; home: string; away: string; live: boolean }> = ({ matchId, home, away, live }) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<MatchEvent[] | null>(null);
  const [state, setState] = useState<TimelineState>({});
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let stop = false;
    // The events are shown as soon as THEY arrive; the match row (score, half-time / full-time markers) is a second
    // request that used to hold the whole timeline back until it was also done.
    const load = async () => {
      const matchP = fetchMatchById(matchId).catch(() => null);
      try {
        const d = await fetchMatchLiveDetail(matchId);
        if (stop) return;
        setEvents(d.events || []);
        setState((prev) => ({
          ...prev,
          minuteNow: Number(d.statistics?.minute ?? NaN),
          homeScore: prev.homeScore ?? d.statistics?.home_score ?? null,
          awayScore: prev.awayScore ?? d.statistics?.away_score ?? null,
        }));
        setFailed(false);
        const m = await matchP;
        if (stop || !m) return;
        setState({
          halftime: isHalftime(m),
          finished: m.status === MatchStatus.FINISHED,
          liveStatus: m.liveStatus,
          minuteNow: Number(d.statistics?.minute ?? String(m.currentMinute ?? '').match(/^\d+/)?.[0] ?? NaN),
          homeScore: m.liveHomeScore ?? d.statistics?.home_score ?? null,
          awayScore: m.liveAwayScore ?? d.statistics?.away_score ?? null,
        });
      } catch { if (!stop) setFailed(true); }
    };
    load();
    const timer = live ? window.setInterval(load, 8000) : undefined;
    return () => { stop = true; if (timer) window.clearInterval(timer); };
  }, [open, matchId, live]);

  return (
    <div className="mt-2">
      <button onClick={() => setOpen((v) => !v)} className="text-[11px] font-bold text-brand-accent flex items-center gap-1">
        <span>{open ? '▲' : '▼'}</span> {t('Kronologjia e ndeshjes')}
      </button>
      {open && (
        <div className="mt-2 rounded bg-[#282828] p-2">
          {events == null && !failed ? (
            <div className="text-center text-brand-textMuted text-xs py-3">{t('Duke ngarkuar ngjarjet...')}</div>
          ) : events == null ? (
            <div className="text-center text-red-400 text-xs py-3">{t("S'u ngarkuan ngjarjet")}</div>
          ) : (
            <MatchTimeline events={events} home={home} away={away} state={state} />
          )}
        </div>
      )}
    </div>
  );
};

const TicketDetailModal: React.FC<{ ticket: TicketView | null; onClose: () => void; actions?: React.ReactNode; onReport?: (betId: string) => void }> = ({ ticket, onClose, actions, onReport }) => {
  const { t, locale } = useI18n();
  const [matchOpen, setMatchOpen] = useState<string | null>(null);
  useEffect(() => { setMatchOpen(null); }, [ticket]);
  // Start downloading every leg's events the moment the ticket opens, so the timeline is already there when it is tapped.
  useEffect(() => { if (ticket) for (const leg of ticket.legs) if (leg.matchId) prefetchLiveDetail(leg.matchId); }, [ticket]);
  useEffect(() => {
    if (!ticket) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !matchOpen) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ticket, onClose, matchOpen]);
  if (!ticket) return null;

  const label = (s: string) => (s === 'PENDING' ? t('Hapur') : s === 'WON' ? t('Fituar') : s === 'HALF_WON' ? t('Gjysmë fitore') : s === 'HALF_LOST' ? t('Gjysmë humbje') : s === 'VOID' ? t('Rimbursuar') : s === 'CANCELLED' ? t('ANULUAR') : t('Humbur'));
  const partialLoss = ticket.status === 'WON' && Number(ticket.potentialReturn) < Number(ticket.stake);
  const when = new Date(ticket.createdAt).toLocaleString(locale, { timeZone: 'Europe/Tirane', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const sym = ticket.currency === 'EUR' ? '€' : 'L';
  const kind = ticket.legs.length > 1 ? t('{n}-Fish', { n: ticket.legs.length }) : t('Bast i Thjeshtë');
  const returnLabel = ticket.status === 'PENDING' ? t('Fitimi i Mundshëm') : ticket.status === 'LOST' ? t('Humbur') : ticket.status === 'VOID' ? t('Rimbursuar') : ticket.status === 'CANCELLED' ? t('ANULUAR') : t('Paguar');

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-3" onClick={onClose} role="dialog" aria-modal="true">
      <div className="bg-brand-panel border border-brand-divider rounded-lg shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 p-4 border-b border-brand-divider">
          <div className="min-w-0">
            <div className="font-bold text-white">{kind} <span className="text-brand-textMuted font-normal text-xs">#{ticket.ticketNo ?? ticket.id.slice(-8)}</span></div>
            <div className="text-xs text-brand-textMuted tabular-nums">{when}{ticket.user ? ` · ${ticket.user}` : ''}</div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <span className={`font-bold uppercase text-[10px] px-2 py-0.5 rounded bg-black/30 ${legStyle(ticket.status)}`}>{partialLoss ? t('Humbje e pjesshme') : label(ticket.status)}</span>
            <button onClick={onClose} aria-label={t('Mbyll')} className="text-brand-textMuted hover:text-white text-lg leading-none">✕</button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto space-y-2 flex-1 min-h-[9rem]">
          {ticket.legs.map((leg, i) => (
            <div key={i} className="bg-brand-bg rounded p-2.5 text-sm flex gap-2.5">
              <div className="w-5 flex-shrink-0 text-brand-yellow font-bold text-xs pt-0.5">{i + 1}</div>
              <div className="min-w-0 flex-1">
                <div className="text-xs text-brand-textMuted flex flex-wrap items-center gap-x-2 gap-y-0.5">{leg.matchId ? (
                    <button type="button" onClick={() => setMatchOpen(leg.matchId!)} className="text-left underline decoration-dotted underline-offset-2 hover:text-white" title={t('Hap faqen e ndeshjes')}><MatchupLabel home={leg.matchHome} away={leg.matchAway} size="xs" /></button>
                  ) : <MatchupLabel home={leg.matchHome} away={leg.matchAway} size="xs" />}<LegWhen placedState={leg.placedState} matchStartTime={leg.matchStartTime} matchFinal={leg.matchFinal} matchId={leg.matchId} watch={(ticket.status === 'PENDING' && leg.status === 'PENDING') || isPlayingNow(leg.matchStartTime)} className="text-[11px]" /></div>
                <div className="text-xs text-brand-textMuted truncate">{leg.marketName}</div>
                <div className="font-bold text-white">{leg.selectionName} <span className="text-brand-yellow font-normal tabular-nums">@{Number(leg.odds).toFixed(2)}</span></div>
                {leg.matchId && <LegTimeline matchId={leg.matchId} home={leg.matchHome} away={leg.matchAway} live={ticket.status === 'PENDING'} />}
              </div>
              <div className={`text-[11px] font-bold flex-shrink-0 ${legStyle(leg.status)}`}>{label(leg.status)}</div>
            </div>
          ))}
        </div>

        <div className="p-4 border-t border-dashed border-brand-divider text-sm space-y-1 tabular-nums">
          <div className="flex justify-between"><span className="text-brand-textMuted">{t('Kuota totale')}</span><span className="text-brand-yellow font-bold">@{Number(ticket.totalOdds).toFixed(2)}</span></div>
          <div className="flex justify-between"><span className="text-brand-textMuted">Stake</span><span className="text-white font-bold">{Number(ticket.stake).toFixed(2)} {sym}</span></div>
          <div className="flex justify-between"><span className="text-brand-textMuted">{returnLabel}</span><span className="text-white font-bold">{Number(ticket.potentialReturn).toFixed(2)} {sym}</span></div>
        </div>
        {onReport && (
          <div className="px-4 pb-3 flex-shrink-0">
            <button onClick={() => onReport(ticket.id)} className="w-full py-2 rounded bg-brand-bg border border-brand-divider text-xs font-bold text-brand-textMuted hover:text-white hover:border-brand-yellow/60">
              Raporto një problem me këtë biletë
            </button>
          </div>
        )}
        {actions ? <div className="p-4 pt-2 flex flex-wrap gap-2 max-h-[40vh] overflow-y-auto flex-shrink-0">{actions}</div> : null}
      </div>
      {matchOpen && <MatchOverlay matchId={matchOpen} onClose={() => setMatchOpen(null)} />}
    </div>
  );
};

export default TicketDetailModal;
