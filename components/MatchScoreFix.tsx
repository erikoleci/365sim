import React, { useState } from 'react';
import * as api from '../services/api';
import { useI18n } from '../i18n';
import type { TicketView } from './TicketDetailModal';

type Leg = TicketView['legs'][number];

/** Super admin: a match closed on a wrong final score (the feed dropped it in stoppage time): put in the real score, look at what changes, apply. */
const MatchScoreFix: React.FC<{ legs: Leg[] }> = ({ legs }) => {
  const { t } = useI18n();
  const matches = new Map<string, Leg>();
  for (const l of legs || []) if (l.matchFinal && l.matchId && !matches.has(l.matchId)) matches.set(l.matchId, l);
  const [open, setOpen] = useState(false);
  const [matchId, setMatchId] = useState('');
  const [home, setHome] = useState('');
  const [away, setAway] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<api.CorrectResultsResponse | null>(null);
  const [error, setError] = useState(false);
  if (!matches.size) return null;
  const current = matches.get(matchId) || null;

  const run = async (apply: boolean) => {
    const h = Number(home); const a = Number(away);
    if (!matchId || home === '' || away === '' || !Number.isInteger(h) || !Number.isInteger(a) || h < 0 || a < 0) return;
    setBusy(true); setError(false);
    try { setRes(await api.adminCorrectResult(matchId, h, a, apply)); } catch { setError(true); } finally { setBusy(false); }
  };

  return (
    <div className="w-full">
      <button onClick={() => setOpen(!open)} className="w-full px-3 py-2 rounded bg-[#222] text-brand-yellow text-xs font-bold uppercase">{t('Korrigjo rezultatin e ndeshjes')}</button>
      {open && (
        <div className="mt-2 space-y-2 text-xs">
          <select value={matchId} onChange={(e) => { setMatchId(e.target.value); setRes(null); }} className="w-full bg-[#161616] border border-[#333] rounded p-2">
            <option value="">{t('Zgjidh ndeshjen')}</option>
            {[...matches.values()].map((l) => <option key={l.matchId} value={l.matchId}>{l.matchHome} - {l.matchAway} ({l.matchFinal!.home}-{l.matchFinal!.away})</option>)}
          </select>
          {current && (
            <div className="flex items-center gap-2">
              <span className="text-brand-textMuted">{t('Rezultati i vërtetë')}:</span>
              <input value={home} onChange={(e) => { setHome(e.target.value); setRes(null); }} inputMode="numeric" className="w-14 bg-[#161616] border border-[#333] rounded p-2 text-center" />
              <span>-</span>
              <input value={away} onChange={(e) => { setAway(e.target.value); setRes(null); }} inputMode="numeric" className="w-14 bg-[#161616] border border-[#333] rounded p-2 text-center" />
              <button onClick={() => run(false)} disabled={busy} className="px-3 py-2 rounded bg-[#222] text-brand-yellow font-bold uppercase disabled:opacity-50">{t('Shiko ndryshimet')}</button>
            </div>
          )}
          {error && <div className="text-red-400">{t('Kontrolli deshtoi.')}</div>}
          {res && res.error && <div className="text-red-400">{res.error}</div>}
          {res && !res.error && (
            <div className="space-y-2">
              {(res.matches || []).flatMap((m) => m.rows.filter((r) => r.action !== 'keep').map((r) => (
                <div key={r.legId} className="bg-[#161616] border border-[#333] rounded p-2">
                  <div>{r.market}: {r.selection}</div>
                  <div className="text-brand-textMuted">{r.current} → {r.action === 'manual' ? t('manual (nuk e vendos dot vetë)') : r.atNewScore}</div>
                </div>
              )))}
              {(res.tickets || []).map((tk) => (
                <div key={tk.betId} className="bg-[#161616] border border-[#333] rounded p-2">
                  {t('Bileta')} {tk.from} → {tk.to}{tk.to === 'WON' ? ` (${tk.payout.toFixed(2)})` : ''}{tk.blocked ? ` · ${tk.blocked}` : ''}
                </div>
              ))}
              {res.dryRun && (res.legChanges || 0) > 0 && !res.blocked && (
                <button onClick={() => run(true)} disabled={busy} className="w-full px-3 py-2 rounded bg-green-900/40 text-green-300 font-bold uppercase disabled:opacity-50">{t('Apliko')}</button>
              )}
              {res.dryRun && (res.legChanges || 0) === 0 && <div className="text-brand-textMuted">{t('Asgjë nuk ndryshon me këtë rezultat.')}</div>}
              {res.dryRun && !!res.blocked && <div className="text-orange-300">{t('Disa bileta të paguara do të humbisnin: nuk aplikohet, vendose me dorë.')}</div>}
              {res.applied && <div className="text-green-400">{t('U korrigjua. Mbylle biletën dhe hape përsëri.')}</div>}
              {res.applied === false && res.reason && <div className="text-orange-300">{res.reason}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default MatchScoreFix;
