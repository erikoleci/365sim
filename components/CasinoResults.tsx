import React, { useCallback, useEffect, useState } from 'react';
import * as api from '../services/api';
import { useI18n, getLocale } from '../i18n';

const money = (n: number) => Number(n || 0).toLocaleString(getLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tone = (n: number) => (n < 0 ? 'text-red-500' : n > 0 ? 'text-green-500' : 'text-white');
const SYM = { ALL: 'L', EUR: '€' } as const;
type Cur = 'ALL' | 'EUR';
const used = (p: api.ResultsPart, casino = true) => p.bets.tickets > 0 || (casino && p.casino.rounds > 0);

/** Whether the casino is open to this account (the super admin's switch): until it is open for everyone nothing about it is shown. */
export function useCasinoVisible(): boolean {
  const [v, setV] = useState(false);
  useEffect(() => { api.casinoAccess().then((r) => setV(Boolean(r.allowed))).catch(() => setV(false)); }, []);
  return v;
}

const since = (t: (k: string, v?: Record<string, string | number>) => string, at: number) => t('Kazinoja numërohet nga {d}', { d: new Date(at).toLocaleString(getLocale(), { dateStyle: 'short', timeStyle: 'short' }) });

/** The player's own page: result of the bets and result of the casino, side by side (one wallet). This month. */
export const MyResultsCard: React.FC = () => {
  const { t } = useI18n();
  const [d, setD] = useState<(api.ResultsByCur & { month: string; casinoVisible?: boolean; casinoFrom?: number | null }) | null>(null);
  useEffect(() => { api.fetchMyResults().then(setD).catch(() => {}); }, []);
  if (!d) return null;
  const showCasino = d.casinoVisible !== false;
  const curs = (['ALL', 'EUR'] as Cur[]).filter((c) => used(d[c], showCasino));
  if (!curs.length) return null;
  return (
    <div className="bg-brand-panel border border-brand-divider rounded-lg p-3 text-xs space-y-2">
      <div className="font-bold text-brand-textMuted uppercase tracking-wide">{t('Rezultati i muajit')} · {d.month}</div>
      {showCasino && d.casinoFrom ? <div className="text-brand-textMuted">{since(t, d.casinoFrom)}</div> : null}
      {curs.map((c) => (
        <div key={c} className="grid grid-cols-2 gap-2">
          <div className="rounded bg-black/20 p-2">
            <div className="text-brand-textMuted">{t('Bastet')}</div>
            <div className={'text-base font-bold tabular-nums ' + tone(d[c].bets.net)}>{money(d[c].bets.net)} {SYM[c]}</div>
            <div className="text-brand-textMuted tabular-nums">{t('Luajtur')} {money(d[c].bets.stake)} · {t('Fituar')} {money(d[c].bets.won)}</div>
          </div>
          {showCasino && <div className="rounded bg-black/20 p-2">
            <div className="text-brand-textMuted">{t('Kazino')}</div>
            <div className={'text-base font-bold tabular-nums ' + tone(d[c].casino.net)}>{money(d[c].casino.net)} {SYM[c]}</div>
            <div className="text-brand-textMuted tabular-nums">{t('Luajtur')} {money(d[c].casino.stake)} · {t('Fituar')} {money(d[c].casino.payout)}</div>
          </div>}
        </div>
      ))}
    </div>
  );
};

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Agent (his players) and admin (all his agents' players): bets and casino apart, per player, grouped by agent. */
const CasinoResults: React.FC<{ scope: 'owner' | 'agent' }> = ({ scope }) => {
  const { t } = useI18n();
  const n = new Date();
  const [from, setFrom] = useState(ymd(new Date(n.getFullYear(), n.getMonth(), 1)));
  const [to, setTo] = useState(ymd(new Date(n.getFullYear(), n.getMonth() + 1, 0)));
  const [cur, setCur] = useState<Cur>('ALL');
  const [provider, setProvider] = useState<api.ResultsProvider>('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<api.ResultsReportData | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const p = { from, to };
      setData(scope === 'agent' ? await api.agentFetchResults(p, provider) : await api.adminFetchResults(p, provider));
      setError('');
    } catch (e: any) { setError(e?.message || t('Veprimi deshtoi')); }
  }, [from, to, scope, provider, t]);
  useEffect(() => { load(); }, [load]);

  const q = search.trim().toLowerCase();
  const showCasino = data?.casinoVisible !== false;
  const rows = (data?.rows ?? []).filter((r) => used(r[cur], showCasino) && (!q || (r.name + ' ' + r.username + ' ' + (r.agentName ?? '')).toLowerCase().includes(q)));
  const groups = new Map<string, api.ResultsRow[]>();
  for (const r of rows) { const k = r.agentName || (scope === 'agent' ? '' : t('Pa agjent')); groups.set(k, [...(groups.get(k) ?? []), r]); }
  const cells = (p: api.ResultsPart, bold = false) => (
    <>
      <td className="px-2 py-2 text-right tabular-nums">{money(p.bets.stake)}</td>
      <td className="px-2 py-2 text-right tabular-nums">{money(p.bets.won)}</td>
      <td className={'px-2 py-2 text-right tabular-nums ' + (bold ? 'font-bold ' : '') + tone(p.bets.net)}>{money(p.bets.net)}</td>
      {showCasino && <>
        <td className="px-2 py-2 text-right tabular-nums border-l border-brand-divider">{money(p.casino.stake)}</td>
        <td className="px-2 py-2 text-right tabular-nums">{money(p.casino.payout)}</td>
        <td className={'px-2 py-2 text-right tabular-nums ' + (bold ? 'font-bold ' : '') + tone(p.casino.net)}>{money(p.casino.net)}</td>
      </>}
    </>
  );
  const sum = (list: api.ResultsRow[]): api.ResultsPart => list.reduce((a, r) => ({
    bets: { tickets: a.bets.tickets + r[cur].bets.tickets, stake: a.bets.stake + r[cur].bets.stake, won: a.bets.won + r[cur].bets.won, net: a.bets.net + r[cur].bets.net },
    casino: { rounds: a.casino.rounds + r[cur].casino.rounds, stake: a.casino.stake + r[cur].casino.stake, payout: a.casino.payout + r[cur].casino.payout, net: a.casino.net + r[cur].casino.net },
  }), { bets: { tickets: 0, stake: 0, won: 0, net: 0 }, casino: { rounds: 0, stake: 0, payout: 0, net: 0 } });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1 text-xs">
        {([['', 'Të gjitha'], ['ag', 'AG GAME'], ['hzura', 'HZURA GAME'], ['own', 'Lojërat tona']] as [api.ResultsProvider, string][]).map(([k, label]) => (
          <button key={k || 'all'} type="button" onClick={() => setProvider(k)} className={'px-3 py-1.5 rounded font-bold border ' + (provider === k ? 'bg-brand-yellow text-black border-brand-yellow' : 'bg-brand-panel text-white border-brand-divider')}>{t(label)}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="bg-brand-panel border border-brand-divider rounded px-2 py-1 text-white" />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="bg-brand-panel border border-brand-divider rounded px-2 py-1 text-white" />
        <select value={cur} onChange={(e) => setCur(e.target.value as Cur)} className="bg-brand-panel border border-brand-divider rounded px-2 py-1 text-white">
          <option value="ALL">Lek (L)</option><option value="EUR">Euro (€)</option>
        </select>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Kërko lojtar ose agjent')} className="bg-brand-panel border border-brand-divider rounded px-2 py-1 text-white flex-1 min-w-[140px]" />
      </div>
      <p className="text-xs text-brand-textMuted">{t('Neto = nga ana e lojtarit (pozitiv = lojtari fiton, negativ = shtëpia fiton).')}{showCasino && data?.casinoFrom ? <b className="text-brand-yellow"> {since(t, data.casinoFrom)}</b> : null}</p>
      {error && <div className="text-red-500 text-sm">{error}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-brand-textMuted">
              <th className="px-2 py-1 text-left" rowSpan={2}>{t('Lojtari')}</th>
              <th className="px-2 py-1 text-center" colSpan={3}>{t('Bastet')}</th>
              {showCasino && <th className="px-2 py-1 text-center border-l border-brand-divider" colSpan={3}>{t('Kazino')}</th>}
            </tr>
            <tr className="text-brand-textMuted">
              <th className="px-2 py-1 text-right">{t('Luajtur')}</th><th className="px-2 py-1 text-right">{t('Fituar')}</th><th className="px-2 py-1 text-right">Neto</th>
              {showCasino && <><th className="px-2 py-1 text-right border-l border-brand-divider">{t('Luajtur')}</th><th className="px-2 py-1 text-right">{t('Fituar')}</th><th className="px-2 py-1 text-right">Neto</th></>}
            </tr>
          </thead>
          <tbody>
            {[...groups.entries()].map(([agent, list]) => (
              <React.Fragment key={agent || '-'}>
                {(scope === 'owner') && (
                  <tr className="bg-white/5 font-bold"><td className="px-2 py-2">{agent}</td>{cells(sum(list), true)}</tr>
                )}
                {list.map((r) => (
                  <tr key={r.id} className="border-t border-brand-divider/50">
                    <td className="px-2 py-2 pl-4">{r.name || r.username} <span className="text-brand-textMuted">{r.username}</span>{r.self && <span className="ml-1 text-brand-yellow">({t('agjenti')})</span>}</td>
                    {cells(r[cur])}
                  </tr>
                ))}
              </React.Fragment>
            ))}
            {!rows.length && <tr><td colSpan={showCasino ? 7 : 4} className="px-2 py-6 text-center text-brand-textMuted">{t('Asnjë lojtar me lojë në këtë periudhë')}</td></tr>}
            {rows.length > 0 && <tr className="border-t-2 border-brand-divider font-bold"><td className="px-2 py-2">{t('Gjithsej')}</td>{cells(sum(rows), true)}</tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};
export default CasinoResults;
