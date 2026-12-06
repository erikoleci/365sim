import React, { useState } from 'react';
import * as api from '../services/api';
import { useI18n } from '../i18n';
import type { TicketView } from './TicketDetailModal';

type Leg = TicketView['legs'][number];

// A match the feed never listed live (Honved - Ferencvaros 06.12: no live data at all, its legs stayed PENDING after the match was over).
// Only offered once the kick-off is this long ago, so a match still being played can never be closed from here.
const OVER_AFTER_MS = 150 * 60000;

/** Super admin: close a match that has no result at all (the feed never listed it) with the real score; its pending legs are then decided by the normal rules. */
const MatchSettleNow: React.FC<{ legs: Leg[] }> = ({ legs }) => {
  const { t } = useI18n();
  const matches = new Map<string, Leg>();
  for (const l of legs || []) {
    const kickoff = Date.parse(l.matchStartTime || '');
    if (l.status === 'PENDING' && !l.matchFinal && l.matchId && Number.isFinite(kickoff) && Date.now() - kickoff >= OVER_AFTER_MS && !matches.has(l.matchId)) matches.set(l.matchId, l);
  }
  const [open, setOpen] = useState(false);
  const [matchId, setMatchId] = useState('');
  const [home, setHome] = useState('');
  const [away, setAway] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ autoSettledLegs: number; leftPendingForManualReview: number } | null>(null);
  const [error, setError] = useState(false);
  if (!matches.size) return null;
  const h = Number(home); const a = Number(away);
  const valid = Boolean(matchId) && home !== '' && away !== '' && Number.isInteger(h) && Number.isInteger(a) && h >= 0 && a >= 0;

  const apply = async () => {
    setBusy(true); setError(false);
    try { setDone(await api.adminSettleMatch(matchId, h, a)); setConfirm(false); } catch { setError(true); } finally { setBusy(false); }
  };

  return (
    <div className="w-full">
      <button onClick={() => setOpen(!open)} className="w-full px-3 py-2 rounded bg-[#222] text-brand-yellow text-xs font-bold uppercase">{t('Mbyll ndeshjen pa rezultat')}</button>
      {open && (
        <div className="mt-2 space-y-2 text-xs">
          <select value={matchId} onChange={(e) => { setMatchId(e.target.value); setConfirm(false); setDone(null); }} className="w-full bg-[#161616] border border-[#333] rounded p-2">
            <option value="">{t('Zgjidh ndeshjen')}</option>
            {[...matches.values()].map((l) => <option key={l.matchId} value={l.matchId}>{l.matchHome} - {l.matchAway}</option>)}
          </select>
          {matchId && (
            <div className="flex items-center gap-2">
              <span className="text-brand-textMuted">{t('Rezultati i vërtetë')}:</span>
              <input value={home} onChange={(e) => { setHome(e.target.value); setConfirm(false); }} inputMode="numeric" className="w-14 bg-[#161616] border border-[#333] rounded p-2 text-center" />
              <span>-</span>
              <input value={away} onChange={(e) => { setAway(e.target.value); setConfirm(false); }} inputMode="numeric" className="w-14 bg-[#161616] border border-[#333] rounded p-2 text-center" />
              <button onClick={() => setConfirm(true)} disabled={!valid || busy} className="px-3 py-2 rounded bg-[#222] text-brand-yellow font-bold uppercase disabled:opacity-50">{t('Mbyll')}</button>
            </div>
          )}
          {confirm && valid && (
            <div className="bg-[#161616] border border-orange-700 rounded p-2 space-y-2">
              <div>{t('Do të mbyllet me')} {h}-{a}. {t('Të gjitha biletat me këtë ndeshje vendosen sipas këtij rezultati.')}</div>
              <button onClick={apply} disabled={busy} className="w-full px-3 py-2 rounded bg-green-900/40 text-green-300 font-bold uppercase disabled:opacity-50">{t('Po, mbylle')}</button>
            </div>
          )}
          {error && <div className="text-red-400">{t('Mbyllja deshtoi.')}</div>}
          {done && <div className="text-green-400">{t('U mbyll.')} {done.autoSettledLegs} {t('kemba u vendosën')}{done.leftPendingForManualReview ? `, ${done.leftPendingForManualReview} ${t('mbeten për kontroll me dorë')}` : ''}. {t('Mbylle biletën dhe hape përsëri.')}</div>}
        </div>
      )}
    </div>
  );
};

export default MatchSettleNow;
