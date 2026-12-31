import React, { useCallback, useEffect, useState } from 'react';
import * as api from '../services/api';
import CasinoHub from './CasinoHub';
import CasinoProfilesPanel from './CasinoProfilesPanel';
import SiteRtpPanel from './SiteRtpPanel';
import AgAdminPanel from './casino/ag/AgAdminPanel';
import HzuraAdminPanel from './casino/ag/HzuraAdminPanel';
import GreyhoundAdminPanel from './casino/GreyhoundAdminPanel';
import DemoAdminPanel from './casino/demo/DemoAdminPanel';

const MODES: { value: api.CasinoMode; label: string; hint: string }[] = [
  { value: 'off', label: 'Hidden', hint: 'Nobody can see the casino' },
  { value: 'super', label: 'Super admin only', hint: 'Only you can see it' },
  { value: 'all', label: 'Everyone', hint: 'Players can see it and play with their own money' },
];
const money = (n: number) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Super admin: preview the casino on demo money, choose who may open it, and see what the players played.
interface CasinoAdminProps { userBalance: number; userBalanceEur?: number; onSetBalance: (balance: number, balanceEur?: number) => void }
const CasinoAdmin: React.FC<CasinoAdminProps> = ({ userBalance, userBalanceEur = 0, onSetBalance }) => {
  const [mode, setMode] = useState<api.CasinoMode | null>(null);
  const [report, setReport] = useState<api.CasinoReportRow[]>([]);
  const [history, setHistory] = useState<api.CasinoHistory>({ from: null, canUndo: false });
  const [zeroing, setZeroing] = useState(false);
  const [error, setError] = useState('');
  const [disabledGames, setDisabledGames] = useState<string[]>([]);
  const [gameKeys, setGameKeys] = useState<string[]>([]);
  const [ownOpen, setOwnOpen] = useState(true);

  const load = useCallback(async () => {
    try {
      const st = await api.adminFetchSettings();
      setMode(st.casinoAccess ?? 'super'); setDisabledGames(st.casinoDisabledGames ?? []); setGameKeys(st.casinoGameKeys ?? []); setOwnOpen(st.casinoOwnOpen !== false);
      const r = await api.adminCasinoReport(); setReport(r.rows); setHistory(r.history ?? { from: null, canUndo: false });
    } catch (e: any) { setError(e?.message || 'Error'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const change = async (m: api.CasinoMode) => {
    if (m === mode) return;
    if (m === 'all' && !window.confirm('The casino will open to ALL players, who play with their own money. Continue?')) return;
    try { setMode((await api.adminSetCasinoAccess(m)).casinoAccess); } catch (e: any) { alert(e?.message || 'Error'); }
  };

  const changeOwn = async (open: boolean) => {
    if (open === ownOpen) return;
    try { setOwnOpen((await api.adminSetCasinoOwn(open)).casinoOwnOpen); } catch (e: any) { alert(e?.message || 'Error'); }
  };

  const toggleGame = async (key: string) => {
    const next = disabledGames.includes(key) ? disabledGames.filter((g) => g !== key) : [...disabledGames, key];
    try { setDisabledGames((await api.adminSetCasinoGames(next)).casinoDisabledGames); } catch (e: any) { alert(e?.message || 'Error'); }
  };

  const zero = async (undo: boolean) => {
    if (zeroing || !window.confirm(undo ? 'Të kthehen raundet që u zeruan herën e fundit?' : 'Të fillojë kazinoja nga zero?\n\nRaportet e kazinosë (të tuat, të agjentëve dhe të lojtarëve), statistikat dhe lojërat popullore do të numërojnë vetëm nga tani.\nBalancat e lojtarëve NUK ndryshojnë. Mund ta kthesh mbrapsht.')) return;
    setZeroing(true);
    try { await (undo ? api.adminUndoCasinoHistory() : api.adminResetCasinoHistory()); await load(); } catch (e: any) { alert(e?.message || 'Error'); } finally { setZeroing(false); }
  };

  const [addL, setAddL] = useState('');
  const [addE, setAddE] = useState('');
  const [adding, setAdding] = useState(false);
  const addCredit = async (l: number, e: number) => {
    if (adding || (l <= 0 && e <= 0)) return;
    setAdding(true);
    try { const r = await api.adminSelfCredit(l, e); onSetBalance(r.balance, r.balanceEur); setAddL(''); setAddE(''); }
    catch (err: any) { alert(err?.message || 'Error'); }
    finally { setAdding(false); }
  };

  return (
    <div className="space-y-4">
      <div className="bg-brand-panel border border-brand-yellow/40 rounded p-4">
        <div className="text-sm font-bold mb-1">Shto kredit vetes</div>
        <div className="text-xs text-gray-400 mb-3">Kredia jote tani: <b className="text-brand-yellow">{money(userBalance)} L</b> · <b className="text-brand-yellow">{money(userBalanceEur)} €</b>. Kjo shton vetëm te llogaria jote.</div>
        <div className="flex flex-wrap gap-2 mb-3">
          {[1000, 10000, 100000].map((v) => <button key={`l${v}`} disabled={adding} onClick={() => addCredit(v, 0)} className="px-3 py-1.5 rounded bg-black/30 border border-[#444] text-xs hover:border-brand-yellow/60">+{v.toLocaleString()} L</button>)}
          {[100, 1000, 10000].map((v) => <button key={`e${v}`} disabled={adding} onClick={() => addCredit(0, v)} className="px-3 py-1.5 rounded bg-black/30 border border-[#444] text-xs hover:border-brand-yellow/60">+{v.toLocaleString()} €</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="number" min="0" inputMode="decimal" value={addL} onChange={(e) => setAddL(e.target.value)} placeholder="Lek" className="w-28 bg-black/40 border border-[#444] rounded px-2 py-1.5 text-sm" />
          <input type="number" min="0" inputMode="decimal" value={addE} onChange={(e) => setAddE(e.target.value)} placeholder="Euro" className="w-28 bg-black/40 border border-[#444] rounded px-2 py-1.5 text-sm" />
          <button disabled={adding || (!(Number(addL) > 0) && !(Number(addE) > 0))} onClick={() => addCredit(Number(addL) || 0, Number(addE) || 0)} className="px-4 py-1.5 rounded bg-brand-yellow text-black text-sm font-bold disabled:opacity-40">Shto</button>
        </div>
      </div>
      <div className="bg-brand-panel border border-[#444] rounded p-4">
        <div className="text-sm font-bold mb-2">Who can see the casino</div>
        <div className="flex flex-wrap gap-2">
          {MODES.map((m) => (
            <button key={m.value} onClick={() => change(m.value)}
              className={`px-3 py-2 rounded text-xs text-left border ${mode === m.value ? 'bg-brand-yellow text-black border-brand-yellow font-bold' : 'bg-black/30 text-gray-200 border-[#444] hover:border-brand-yellow/50'}`}>
              <div>{m.label}</div><div className="text-[10px] opacity-70">{m.hint}</div>
            </button>
          ))}
        </div>
        {error && <div className="text-red-400 text-xs mt-2">{error}</div>}
      </div>

      <div className="bg-brand-panel border border-[#444] rounded p-4">
        <div className="text-sm font-bold mb-1">Games allowed for players</div>
        <div className="text-[11px] text-brand-textMuted mb-2">Close a game and players can no longer enter it. You can still open it to test.</div>
        <div className="flex flex-wrap gap-2">
          {gameKeys.map((g) => (
            <button key={g} onClick={() => toggleGame(g)}
              className={`px-3 py-1.5 rounded text-xs border ${disabledGames.includes(g) ? 'bg-red-900/40 text-red-300 border-red-700' : 'bg-green-900/30 text-green-300 border-green-700'}`}>
              {g} · {disabledGames.includes(g) ? 'CLOSED' : 'OPEN'}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-brand-panel border border-[#444] rounded p-4">
        <div className="text-sm font-bold mb-1">Lojërat tona (seksioni)</div>
        <div className="text-[11px] text-brand-textMuted mb-2">Hap ose mbyll të gjitha lojërat tona për lojtarët me një klikim. Slotet nga ofruesit (AG) kanë çelësin e vet më poshtë. Ti mund t'i hapësh gjithmonë për prova.</div>
        <div className="flex gap-2">
          <button onClick={() => changeOwn(true)} className={`px-3 py-2 rounded text-xs border ${ownOpen ? 'bg-green-900/30 text-green-300 border-green-700 font-bold' : 'bg-black/30 text-gray-200 border-[#444]'}`}>HAPUR</button>
          <button onClick={() => changeOwn(false)} className={`px-3 py-2 rounded text-xs border ${!ownOpen ? 'bg-red-900/40 text-red-300 border-red-700 font-bold' : 'bg-black/30 text-gray-200 border-[#444]'}`}>MBYLLUR</button>
        </div>
      </div>

      <GreyhoundAdminPanel />
      <AgAdminPanel />
      <HzuraAdminPanel />
      <DemoAdminPanel />

      <SiteRtpPanel />

      <CasinoProfilesPanel />

      <div className="bg-brand-panel border border-[#444] rounded p-4">
        <div className="flex justify-between items-center mb-2"><div className="text-sm font-bold">What has been played</div><button className="text-xs text-brand-textMuted hover:text-white" onClick={load}>↻</button></div>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <button disabled={zeroing} onClick={() => zero(false)} className="px-4 py-2 rounded bg-red-700 text-white text-sm font-bold hover:bg-red-600 disabled:opacity-40">Zero kazinonë, fillo nga e para</button>
          {history.canUndo && <button disabled={zeroing} onClick={() => zero(true)} className="px-3 py-2 rounded bg-black/30 border border-[#555] text-sm disabled:opacity-40">Ktheje mbrapsht</button>}
          <span className="text-xs text-brand-textMuted">{history.from ? `Numërohet nga ${new Date(history.from).toLocaleString('sq-AL')}` : 'Numërohen të gjitha raundet'}. Balancat nuk preken.</span>
        </div>
        {report.length === 0 ? <div className="text-xs text-brand-textMuted">No rounds from players yet.</div> : (
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead><tr className="text-brand-textMuted text-left"><th>Game</th><th>Currency</th><th className="text-right">Rounds</th><th className="text-right">Staked</th><th className="text-right">Paid</th><th className="text-right">House result</th></tr></thead>
            <tbody>{report.map((r) => (
              <tr key={r.game + r.currency} className="border-t border-[#333]">
                <td className="py-1">{r.game}</td><td>{r.currency === 'EUR' ? '€' : 'L'}</td><td className="text-right">{r.rounds}</td>
                <td className="text-right">{money(r.staked)}</td><td className="text-right">{money(r.paid)}</td>
                <td className={`text-right font-bold ${r.houseResult >= 0 ? 'text-green-400' : 'text-red-400'}`}>{money(r.houseResult)}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>

      <CasinoHub userBalance={userBalance} userBalanceEur={userBalanceEur} onSetBalance={onSetBalance} showAllGames />
    </div>
  );
};

export default CasinoAdmin;
