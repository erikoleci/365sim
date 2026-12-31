import React, { useCallback, useEffect, useState } from 'react';
import * as api from '../services/api';

/**
 * Admin tab "Pezull": legs of finished matches that the rules cannot decide (penalties, markets
 * with an unknown meaning...). One row = one match + market + selection; the buttons decide every
 * ticket leg of that row at once (the tickets are then paid / closed exactly like automatic ones).
 */
const when = (ms: number) => new Date(ms).toLocaleString('sq-AL', { timeZone: 'Europe/Tirane', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const PendingLegsPanel: React.FC<{ canReopen?: boolean }> = ({ canReopen = false }) => {
  const [rows, setRows] = useState<api.AdminPendingLeg[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(() => {
    api.adminFetchPendingLegs().then((r) => setRows(r.legs)).catch((e) => setError(e?.message || 'Nuk u ngarkua'));
  }, []);
  useEffect(load, [load]);

  const decide = async (r: api.AdminPendingLeg, outcome: 'WON' | 'LOST' | 'VOID') => {
    const label = outcome === 'WON' ? 'FITUES' : outcome === 'LOST' ? 'HUMBËS' : 'RIMBURSIM';
    if (!window.confirm(`${r.match_home} - ${r.match_away}\n${r.market_name}: ${r.selection_name}\n${r.legs} bileta → ${label}. Vazhdo?`)) return;
    const key = `${r.match_id}|${r.market_name}|${r.selection_name}`;
    setBusy(key);
    try {
      await api.adminSettleLegs({ matchId: r.match_id, marketName: r.market_name, selectionName: r.selection_name, outcome });
      load();
    } catch (e: any) {
      setError(e?.message || 'Dështoi');
    } finally {
      setBusy('');
    }
  };

  const reopen = async (r: api.AdminPendingLeg) => {
    if (!window.confirm(`${r.match_home} - ${r.match_away}\nNdeshja do të rihapet si LIVE dhe sistemi e merr sërish nga ofruesi. Biletat nuk preken. Vazhdo?`)) return;
    setBusy('reopen|' + r.match_id);
    try {
      const out = await api.adminReopenMatch(r.match_id);
      setNote(`U rihap: ${out.home} - ${out.away} (${out.pendingLegs} bileta në pritje)${out.note ? '. ' + out.note : ''}`);
      load();
    } catch (e: any) {
      setError(e?.message || 'Dështoi');
    } finally {
      setBusy('');
    }
  };

  if (error) return <div className="text-red-400 text-sm">{error}</div>;
  if (!rows) return <div className="text-brand-textMuted text-sm">Loading...</div>;
  if (rows.length === 0) return <div className="text-brand-textMuted text-sm">Asnjë bilet pezull për ndeshje të mbaruara.</div>;

  return (
    <div className="space-y-3">
      <div className="text-xs text-brand-textMuted">
        Këto janë tregje që sistemi nuk i mbyll dot vetë. Zgjidh rezultatin për çdo rresht (p.sh. penallti: "Po" fitues dhe "Jo" humbës).
      </div>
      {note && <div className="text-xs text-brand-accent">{note}</div>}
      {rows.map((r) => {
        const key = `${r.match_id}|${r.market_name}|${r.selection_name}`;
        return (
          <div key={key} className="border border-brand-divider rounded p-3 bg-brand-bg">
            <div className="text-sm text-white font-bold">{r.match_home} - {r.match_away}
              {r.result_home != null && <span className="text-brand-textMuted font-normal"> ({r.result_home}:{r.result_away})</span>}
            </div>
            {r.played && (
              <div className="mt-1 text-sm rounded bg-emerald-900/50 border border-emerald-500 text-emerald-100 px-2 py-1">
                <b>U luajt dhe mbaroi {r.played.homeScore}-{r.played.awayScore}</b>, më {when(r.played.start)} ({r.played.home} - {r.played.away}).
                <span className="block text-xs mt-0.5">Ofruesi e kishte me datë tjetër: {when(Date.parse(r.start_time))}. Kontrollo që është e njëjta ndeshje, pastaj mbylle me dorë.</span>
              </div>
            )}
            {r.provider_hint && !r.played && (
              <div className="mt-1 text-xs rounded bg-yellow-900/40 border border-yellow-600 text-yellow-300 px-2 py-1">
                {r.provider_hint === 'dropped'
                  ? 'Ofruesi e ka hequr ndeshjen para nisjes: mundësisht e shtyrë. Prit datën e re ose kontrollo, mos e rimburso pa e konfirmuar.'
                  : 'Nuk ka rezultat nga ofruesi, 1+ orë pas nisjes: mund të jetë shtyrë ose të ketë ndryshuar emri. Kontrollo para se ta vendosësh, mos e rimburso pa e konfirmuar.'}
              </div>
            )}
            <div className="text-sm text-brand-text mt-1">{r.market_name}: <b>{r.selection_name}</b></div>
            <div className="text-xs text-brand-textMuted">{r.legs} bileta · {r.bets} fletë</div>
            {r.tickets && r.tickets.length > 0 && (
              <div className="mt-2 space-y-1">
                {r.tickets.map((t, i) => {
                  const d = new Date(Number(t.createdAt));
                  const placed = Number.isFinite(d.getTime()) ? d.toLocaleString('sq-AL', { timeZone: 'Europe/Tirane', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '';
                  return (
                    <div key={t.betId + i} className="text-xs bg-black/30 rounded px-2 py-1 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span className="text-white font-bold">#{t.ticketNo ?? t.betId.slice(-8)}</span>
                      <span className="text-brand-text">{t.name} <span className="text-brand-textMuted">@{t.username}</span>{t.agent && <span className="text-brand-textMuted"> · agjenti @{t.agent}</span>}</span>
                      <span className="text-brand-textMuted">{placed}</span>
                      {r.played && Number(t.createdAt) >= r.played.start && <span className="text-red-300 font-bold">E vendosur PAS nisjes së vërtetë</span>}
                      <span className="text-brand-textMuted">{Number(t.stake)} {t.currency} · kuota {Number(t.odds)}</span>
                    </div>
                  );
                })}
              </div>
            )}
            {canReopen && r.match_status === 'FINISHED' && r.result_home == null && (
              <button disabled={busy === 'reopen|' + r.match_id} onClick={() => reopen(r)} className="mt-2 w-full min-h-[40px] rounded border border-brand-accent text-brand-accent font-bold text-sm">
                Rihap ndeshjen (u mbyll pa rezultat)
              </button>
            )}
            <div className="flex gap-2 mt-2">
              <button disabled={busy === key} onClick={() => decide(r, 'WON')} className="flex-1 min-h-[44px] rounded bg-brand-accent text-black font-bold text-sm">Fitues</button>
              <button disabled={busy === key} onClick={() => decide(r, 'LOST')} className="flex-1 min-h-[44px] rounded bg-red-600 text-white font-bold text-sm">Humbës</button>
              <button disabled={busy === key} onClick={() => decide(r, 'VOID')} className="flex-1 min-h-[44px] rounded bg-[#555] text-white font-bold text-sm">Rimburso</button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default PendingLegsPanel;
