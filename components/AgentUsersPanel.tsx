import React, { useState, useEffect, useCallback, useRef } from 'react';
import { User } from '../types';
import * as api from '../services/api';
import CommissionReport from './CommissionReport';
import CasinoResults, { useCasinoVisible } from './CasinoResults';
import AgentCommissionCredits from './AgentCommissionCredits';
import { useI18n, getLocale } from '../i18n';
import TicketDetailModal, { TicketView } from './TicketDetailModal';
import MatchupLabel from './MatchupLabel';

const money = (n: number) => Number(n || 0).toLocaleString(getLocale(), { maximumFractionDigits: 2 });
const dateFmt = (ms: number) => new Date(ms).toLocaleString(getLocale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const statusColor: Record<string, string> = {
  WON: 'text-green-400', LOST: 'text-red-400', PENDING: 'text-brand-yellow', CANCELLED: 'text-gray-400 line-through',
};

interface AgentUsersPanelProps {
  currentUser: User;
  onBalanceChanged?: (balance: number, balanceEur?: number) => void;
}

// Entirely self-contained: fetches its own data from /api/agent/* so it
// doesn't need to plug into App.tsx's big shared state tree -- lowest-risk
// way to add Agent management on top of the existing sportsbook shell the
// Agent already plays through unchanged.
const AgentUsersPanel: React.FC<AgentUsersPanelProps> = ({ onBalanceChanged }) => {
  const { t } = useI18n();
  const casinoVisible = useCasinoVisible();
  const [tab, setTab] = useState<'users' | 'tickets' | 'monthly' | 'commission' | 'casino'>('users');
  const [me, setMe] = useState<User | null>(null);
  const [users, setUsers] = useState<api.AgentUserPerformance[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [expanded, setExpanded] = useState<string | null>(null);
  const [openTicket, setOpenTicket] = useState<TicketView | null>(null);
  const [tickets, setTickets] = useState<Record<string, api.AgentTicket[]>>({});

  const [allTickets, setAllTickets] = useState<(api.AgentTicket & { userName: string })[] | null>(null);
  const [tkFilter, setTkFilter] = useState<string>('ALL');
  useEffect(() => {
    if (tab !== 'tickets') return;
    let on = true;
    const run = async () => { try { const l = await api.agentFetchAllTickets(); if (on) setAllTickets(l); } catch { if (on) setAllTickets((p) => p ?? []); } };
    run();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') run(); }, 10000);
    return () => { on = false; window.clearInterval(timer); };
  }, [tab]);

  const [showCreate, setShowCreate] = useState(false);
  const [newUser, setNewUser] = useState<{ name: string; username: string; password: string; initialBalance: number; initialBalanceEur: number; currency: 'ALL' | 'EUR' | 'BOTH' }>({ name: '', username: '', password: '', initialBalance: 0, initialBalanceEur: 0, currency: 'ALL' });

  const [amountDraft, setAmountDraft] = useState<Record<string, string>>({});
  const [amountEurDraft, setAmountEurDraft] = useState<Record<string, string>>({});

  const [monthly, setMonthly] = useState<api.AgentMonthlyReport | null>(null);
  const [monthInput, setMonthInput] = useState('');

  // Keep the latest callback in a ref so load() has a STABLE identity. It used
  // to depend on `onBalanceChanged`, an inline arrow that App recreates on every
  // render; load changed -> the effect below re-ran -> load() ran again ->
  // onBalanceChanged -> App re-rendered -> new callback ... an infinite request
  // loop (agent/me + agent/performance, plus every App effect keyed on
  // currentUser) that hit the rate limit and made every call answer 429.
  const onBalanceChangedRef = useRef(onBalanceChanged);
  useEffect(() => { onBalanceChangedRef.current = onBalanceChanged; }, [onBalanceChanged]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [meRes, perf] = await Promise.all([api.agentFetchMe(), api.agentFetchPerformance()]);
      setMe(meRes.agent);
      setUsers(perf);
      if (onBalanceChangedRef.current) onBalanceChangedRef.current(meRes.agent.balance, meRes.agent.balanceEur ?? 0);
    } catch (e: any) {
      setError(e.message || t('Ngarkimi deshtoi'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (tab === 'users') load(); }, [tab, load]);

  // Live refresh (no spinner, no flicker): the user list every 15 s and the tickets of the expanded user every 8 s,
  // only while this tab is visible and the previous request has finished.
  useEffect(() => {
    if (tab !== 'users') return;
    let busy = false;
    const silent = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const [meRes, perf] = await Promise.all([api.agentFetchMe(), api.agentFetchPerformance()]);
        setMe(meRes.agent); setUsers(perf);
        if (onBalanceChangedRef.current) onBalanceChangedRef.current(meRes.agent.balance, meRes.agent.balanceEur ?? 0);
      } catch { /* the next tick tries again */ } finally { busy = false; }
    };
    const timer = window.setInterval(silent, 15000);
    return () => window.clearInterval(timer);
  }, [tab]);

  useEffect(() => {
    if (tab !== 'users' || !expanded) return;
    let busy = false;
    const userId = expanded;
    const timer = window.setInterval(async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const list = await api.agentFetchUserTickets(userId);
        setTickets((prev) => ({ ...prev, [userId]: list }));
        setOpenTicket((cur) => {
          if (!cur) return cur;
          const tk = list.find((x) => x.id === cur.id);
          return tk ? { ...cur, status: tk.status, potentialReturn: tk.potentialReturn, legs: tk.selections as any } : cur;
        });
      } catch { /* the next tick tries again */ } finally { busy = false; }
    }, 8000);
    return () => window.clearInterval(timer);
  }, [tab, expanded]);

  useEffect(() => {
    if (tab !== 'monthly') return;
    api.agentFetchMonthlyReport(monthInput || undefined).then(setMonthly).catch((e) => setError(e.message));
  }, [tab, monthInput]);

  const toggleExpand = async (userId: string) => {
    if (expanded === userId) { setExpanded(null); return; }
    setExpanded(userId);
    if (!tickets[userId]) {
      try {
        const list = await api.agentFetchUserTickets(userId);
        setTickets((prev) => ({ ...prev, [userId]: list }));
      } catch (e: any) {
        setError(e.message);
      }
    }
  };

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUser.name || !newUser.username || !newUser.password) return;
    try {
      await api.agentCreateUser({
        ...newUser,
        initialBalance: newUser.currency === 'EUR' ? 0 : newUser.initialBalance,
        initialBalanceEur: newUser.currency === 'ALL' ? 0 : newUser.initialBalanceEur,
      });
      setNewUser({ name: '', username: '', password: '', initialBalance: 0, initialBalanceEur: 0, currency: 'ALL' });
      setShowCreate(false);
      await load();
    } catch (err: any) {
      setError(err.message || t('Krijimi deshtoi'));
    }
  };

  // Lek and euro can be given / taken back together: fill one box or both, then press the button once.
  const readAmounts = (userId: string) => ({
    lek: Number(amountDraft[userId]) || 0,
    eur: Number(amountEurDraft[userId]) || 0,
  });
  const clearAmounts = (userId: string) => {
    setAmountDraft((p) => ({ ...p, [userId]: '' }));
    setAmountEurDraft((p) => ({ ...p, [userId]: '' }));
  };

  const doCredit = async (userId: string) => {
    const { lek, eur } = readAmounts(userId);
    if (lek < 0 || eur < 0 || (!lek && !eur)) return;
    try {
      await api.agentCreditUser(userId, lek, eur);
      clearAmounts(userId);
      await load();
    } catch (err: any) {
      setError(err.message || t('Kredituar deshtoi'));
    }
  };

  const doDebit = async (userId: string) => {
    const { lek, eur } = readAmounts(userId);
    if (lek < 0 || eur < 0 || (!lek && !eur)) return;
    try {
      await api.agentDebitUser(userId, lek, eur);
      clearAmounts(userId);
      await load();
    } catch (err: any) {
      setError(err.message || t('Terheqja deshtoi'));
    }
  };

  const doDelete = async (userId: string, username: string) => {
    if (!window.confirm(t("Fshi userin @{username}? Kjo veprim s'kthehet mbrapa.", { username }))) return;
    try {
      await api.agentDeleteUser(userId);
      await load();
    } catch (err: any) {
      setError(err.message || t('Fshirja deshtoi'));
    }
  };

  const toggleActive = async (userId: string, active: boolean) => {
    try {
      await api.agentSetUserActive(userId, active);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="p-3 md:p-4 max-w-[1200px] mx-auto">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex gap-1">
          {(['users', 'tickets', 'monthly', 'commission', 'casino'] as const).filter((k) => k !== 'casino' || casinoVisible).map((tabKey) => (
            <button
              key={tabKey}
              onClick={() => setTab(tabKey)}
              className={'px-4 py-2 text-xs font-bold rounded uppercase tracking-wide ' + (tab === tabKey ? 'bg-brand-yellow text-black' : 'bg-brand-panel text-brand-textMuted hover:text-white border border-[#444]')}
            >
              {tabKey === 'users' ? t('Userat e Mi') : tabKey === 'tickets' ? t('Biletat') : tabKey === 'commission' ? t('Komisioni') : tabKey === 'casino' ? t('Bastet / Kazino') : t('Raporti Mujor')}
            </button>
          ))}
        </div>
        {me && (
          <div className="text-xs text-brand-textMuted">
            {t('Balanca ime:')} <span className="text-brand-yellow font-bold text-sm">{money(me.balance)} L · {money(me.balanceEur ?? 0)} €</span>
          </div>
        )}
      </div>

      {error && (
        <div className="bg-red-900/40 border border-red-500/50 text-red-300 text-xs px-3 py-2 rounded mb-3 flex justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="font-bold">x</button>
        </div>
      )}

      {tab === 'users' && (
        <div className="bg-brand-panel border border-[#444] rounded">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#444]">
            <h2 className="font-bold text-sm uppercase tracking-wide text-brand-textMuted">{t('Userat e Mi ({n})', { n: users.length })}</h2>
            <button onClick={() => setShowCreate((s) => !s)} className="text-xs px-3 py-1.5 rounded bg-brand-yellow text-black font-bold hover:brightness-95">
              {t('+ User i ri')}
            </button>
          </div>

          {showCreate && (
            <form onSubmit={submitCreate} className="p-4 border-b border-[#444] grid grid-cols-2 md:grid-cols-5 gap-2 items-end">
              <label className="text-[10px] text-brand-textMuted uppercase flex flex-col gap-1">{t('Emri')}
                <input value={newUser.name} onChange={(e) => setNewUser((p) => ({ ...p, name: e.target.value }))} className="input" />
              </label>
              <label className="text-[10px] text-brand-textMuted uppercase flex flex-col gap-1">Username
                <input value={newUser.username} onChange={(e) => setNewUser((p) => ({ ...p, username: e.target.value }))} className="input" />
              </label>
              <label className="text-[10px] text-brand-textMuted uppercase flex flex-col gap-1">Password
                <input type="password" value={newUser.password} onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))} className="input" />
              </label>
              <label className="text-[10px] text-brand-textMuted uppercase flex flex-col gap-1">{t('Monedha e llogarisë')}
                <select value={newUser.currency} onChange={(e) => setNewUser((p) => ({ ...p, currency: e.target.value as 'ALL' | 'EUR' | 'BOTH' }))} className="input">
                  <option value="ALL">Lek (L)</option>
                  <option value="EUR">Euro (€)</option>
                  <option value="BOTH">{t('Lek dhe Euro')}</option>
                </select>
              </label>
              {newUser.currency !== 'EUR' && (
                <label className="text-[10px] text-brand-textMuted uppercase flex flex-col gap-1">{t('Balanca fillestare')} (Lek)
                  <input type="number" min={0} value={newUser.initialBalance} onChange={(e) => setNewUser((p) => ({ ...p, initialBalance: Number(e.target.value) }))} className="input" />
                </label>
              )}
              {newUser.currency !== 'ALL' && (
                <label className="text-[10px] text-brand-textMuted uppercase flex flex-col gap-1">{t('Balanca fillestare')} (Euro €)
                  <input type="number" min={0} value={newUser.initialBalanceEur} onChange={(e) => setNewUser((p) => ({ ...p, initialBalanceEur: Number(e.target.value) }))} className="input" />
                </label>
              )}
              <button type="submit" className="text-xs px-3 py-2 rounded bg-green-700 hover:bg-green-600 font-bold h-fit">{t('Krijo')}</button>
            </form>
          )}

          {loading && users.length === 0 ? (
            <div className="px-4 py-8 text-sm text-brand-textMuted text-center">{t('Duke ngarkuar...')}</div>
          ) : users.length === 0 ? (
            <div className="px-4 py-8 text-sm text-brand-textMuted text-center">{t("Ende s'ke usera. Krijo te parin me buton siper.")}</div>
          ) : (
            <div className="divide-y divide-[#333]">
              {users.map((u) => (
                <div key={u.id}>
                  <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <button onClick={() => toggleExpand(u.id)} className="flex items-center gap-2 flex-1 min-w-[160px] text-left">
                      <span className={'w-2 h-2 rounded-full ' + (u.is_active === false ? 'bg-red-500' : 'bg-green-500')} />
                      <span className="font-semibold">{u.name}</span>
                      <span className="text-xs text-brand-textMuted">@{u.username}</span>
                    </button>

                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-brand-yellow font-bold">{u.accountCurrency !== 'EUR' && <>{money(u.balance)} L</>}{(!u.accountCurrency || u.accountCurrency === 'BOTH') && ' · '}{u.accountCurrency !== 'ALL' && <>{money(u.balanceEur ?? 0)} €</>}</span>
                      <span title={t('Kupona')}>{t('Kupona: {n}', { n: u.tickets })}</span>
                      <span title={t('Xhiro')}>{t('Xhiro: {n}', { n: money(u.turnover) })}</span>
                      <span className="text-green-400" title={t('Fitime')}>+{money(u.wins)}</span>
                      <span className="text-red-400" title={t('Humbje')}>-{money(u.losses)}</span>
                      {Number(u.pending) > 0 && <span className="text-brand-yellow" title="Pending">Pending: {money(u.pending)}</span>}
                    </div>

                    <div className="flex items-center gap-1">
                      <input
                        type="number" placeholder="L" value={amountDraft[u.id] || ''}
                        onChange={(e) => setAmountDraft((p) => ({ ...p, [u.id]: e.target.value }))}
                        className="input w-20"
                      />
                      <input
                        type="number" placeholder="€" value={amountEurDraft[u.id] || ''}
                        onChange={(e) => setAmountEurDraft((p) => ({ ...p, [u.id]: e.target.value }))}
                        className="input w-16"
                      />
                      <button onClick={() => doCredit(u.id)} className="text-[10px] px-2 py-1.5 rounded bg-green-700 hover:bg-green-600 font-bold">{t('+ Krediton')}</button>
                      <button onClick={() => doDebit(u.id)} className="text-[10px] px-2 py-1.5 rounded bg-orange-700 hover:bg-orange-600 font-bold">{t('- Terheq')}</button>
                      <button
                        onClick={() => toggleActive(u.id, u.is_active === false)}
                        className={'text-[10px] px-2 py-1.5 rounded font-bold ' + (u.is_active === false ? 'bg-green-800 hover:bg-green-700' : 'bg-[#444] hover:bg-[#555]')}
                      >
                        {u.is_active === false ? t('Aktivizo') : t('Ç-aktivizo')}
                      </button>
                      <button
                        onClick={() => doDelete(u.id, u.username)}
                        title={t("Fshi (vetem nese balanca=0 dhe s'ka kupona)")}
                        className="text-[10px] px-2 py-1.5 rounded font-bold bg-red-900 hover:bg-red-800"
                      >
                        {t('Fshi')}
                      </button>
                    </div>
                  </div>

                  {expanded === u.id && (
                    <div className="bg-[#2a2a2a] px-4 py-3">
                      {!tickets[u.id] ? (
                        <div className="text-xs text-brand-textMuted">{t('Duke ngarkuar kuponat...')}</div>
                      ) : tickets[u.id].length === 0 ? (
                        <div className="text-xs text-brand-textMuted">{t("Ky user s'ka vendosur ende kupon.")}</div>
                      ) : (
                        <div className="space-y-2 max-h-[420px] overflow-y-auto">
                          {tickets[u.id].map((tk) => (
                            <div key={tk.id} className="border border-[#444] rounded p-2 bg-brand-panel cursor-pointer hover:border-brand-yellow/60" title={t('Hap biletën')}
                              onClick={() => setOpenTicket({ id: tk.id, ticketNo: tk.ticketNo, createdAt: tk.createdAt, status: tk.status, type: tk.type, stake: tk.stake, totalOdds: tk.totalOdds, potentialReturn: tk.potentialReturn, currency: tk.currency, user: u.name || u.username, legs: tk.selections })}>
                              <div className="flex justify-between text-xs mb-1">
                                <span className="text-brand-textMuted">{tk.ticketNo != null ? <b className="text-brand-yellow mr-1">#{tk.ticketNo}</b> : null}{t('{date} - Stake: {stake} - Kuota: {odds}', { date: dateFmt(tk.createdAt), stake: money(tk.stake) + (tk.currency === 'EUR' ? ' €' : ' L'), odds: tk.totalOdds })}</span>
                                <span className={'font-bold ' + (statusColor[tk.status] || '')}>{tk.status}</span>
                              </div>
                              <div className="space-y-0.5">
                                {tk.selections.map((s, i) => (
                                  <div key={i} className="flex justify-between text-[11px] text-brand-textMuted">
                                    <span><MatchupLabel home={s.matchHome} away={s.matchAway} separator="vs" /> - {s.marketName}: <span className="text-white">{s.selectionName}</span> @{s.odds}</span>
                                    <span className={statusColor[s.status] || ''}>{s.status}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'tickets' && (
        <div className="space-y-2">
          <div className="flex gap-1.5 flex-wrap">
            {['ALL', 'PENDING', 'WON', 'LOST'].map((f) => (
              <button key={f} onClick={() => setTkFilter(f)} className={'px-3 py-1 text-xs font-bold rounded border ' + (tkFilter === f ? 'bg-brand-yellow text-black border-brand-yellow' : 'bg-brand-panel text-brand-textMuted border-[#444]')}>{f === 'ALL' ? t('Të gjitha') : f}</button>
            ))}
          </div>
          {allTickets == null && <div className="text-xs text-brand-textMuted py-4">{t('Duke ngarkuar kuponat...')}</div>}
          {allTickets && allTickets.length === 0 && <div className="text-xs text-brand-textMuted py-4">{t("Userat e tu s'kanë vendosur ende kupon.")}</div>}
          <div className="space-y-2">
            {(allTickets || []).filter((tk) => tkFilter === 'ALL' || tk.status === tkFilter).map((tk) => (
              <div key={tk.id} className="border border-[#444] rounded p-2 bg-brand-panel cursor-pointer hover:border-brand-yellow/60"
                onClick={() => setOpenTicket({ id: tk.id, ticketNo: tk.ticketNo, createdAt: tk.createdAt, status: tk.status, type: tk.type, stake: tk.stake, totalOdds: tk.totalOdds, potentialReturn: tk.potentialReturn, currency: tk.currency, user: tk.userName, legs: tk.selections })}>
                <div className="flex justify-between text-xs mb-1 gap-2">
                  <span className="text-brand-textMuted">{tk.ticketNo != null ? <b className="text-brand-yellow mr-1">#{tk.ticketNo}</b> : null}<b className="text-white mr-1">{tk.userName}</b>{dateFmt(tk.createdAt)} · {money(tk.stake) + (tk.currency === 'EUR' ? ' €' : ' L')} · @{tk.totalOdds}</span>
                  <span className={'font-bold ' + (statusColor[tk.status] || '')}>{tk.status}</span>
                </div>
                <div className="space-y-0.5">
                  {tk.selections.map((s, i) => (
                    <div key={i} className="flex justify-between text-[11px] text-brand-textMuted gap-2">
                      <span><MatchupLabel home={s.matchHome} away={s.matchAway} separator="vs" /> - {s.marketName}: <span className="text-white">{s.selectionName}</span> @{s.odds}</span>
                      <span className={statusColor[s.status] || ''}>{s.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'casino' && <CasinoResults scope="agent" />}
      {tab === 'commission' && <><AgentCommissionCredits /><CommissionReport scope="agent" /></>}

      {tab === 'monthly' && (
        <div className="bg-brand-panel border border-[#444] rounded p-4">
          <div className="flex items-center gap-2 mb-4">
            <label className="text-xs text-brand-textMuted">{t('Muaji:')}</label>
            <input type="month" value={monthInput} onChange={(e) => setMonthInput(e.target.value)} className="input w-40" />
          </div>

          {!monthly ? (
            <div className="text-sm text-brand-textMuted">{t('Duke ngarkuar...')}</div>
          ) : (
            <>
              <div className="text-xs text-brand-textMuted mb-2">{t('Muaji: {month} - {n} usera', { month: monthly.month, n: monthly.totals.totalUsers })}</div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
                <StatBox label={t('Kupona')} value={String(monthly.totals.totalTickets)} />
                <StatBox label={t('Xhiro')} value={money(monthly.totals.turnover)} />
                <StatBox label={t('Fitime')} value={money(monthly.totals.wins)} tone="pos" />
                <StatBox label={t('Humbje')} value={money(monthly.totals.losses)} tone="neg" />
                <StatBox label={t('Neto')} value={money(monthly.totals.netResult)} tone={monthly.totals.netResult >= 0 ? 'pos' : 'neg'} />
                <StatBox label={t('Komisioni im ({rate}%)', { rate: monthly.commissionRate })} value={money(monthly.commissionOwed)} tone="pos" />
              </div>

              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-xs">
                <thead>
                  <tr className="text-brand-textMuted text-left border-b border-[#444]">
                    <th className="py-1.5 pr-2">User</th>
                    <th className="py-1.5 pr-2">{t('Kupona')}</th>
                    <th className="py-1.5 pr-2">{t('Xhiro')}</th>
                    <th className="py-1.5 pr-2">{t('Fitime')}</th>
                    <th className="py-1.5 pr-2">{t('Humbje')}</th>
                    <th className="py-1.5 pr-2">Pending</th>
                  </tr>
                </thead>
                <tbody>
                  {monthly.users.map((u) => (
                    <tr key={u.id} className="border-b border-[#333]">
                      <td className="py-1.5 pr-2">{u.name} <span className="text-brand-textMuted">@{u.username}</span></td>
                      <td className="py-1.5 pr-2">{u.tickets}</td>
                      <td className="py-1.5 pr-2">{money(u.turnover)}</td>
                      <td className="py-1.5 pr-2 text-green-400">{money(u.wins)}</td>
                      <td className="py-1.5 pr-2 text-red-400">{money(u.losses)}</td>
                      <td className="py-1.5 pr-2">{money(u.pending)}</td>
                    </tr>
                  ))}
                  {monthly.users.length === 0 && (
                    <tr><td colSpan={6} className="py-4 text-center text-brand-textMuted">{t("S'ka te dhena per kete muaj.")}</td></tr>
                  )}
                </tbody>
              </table></div>
            </>
          )}
        </div>
      )}

      <style>{'.input { background:#1f1f1f; border:1px solid #444; border-radius:4px; padding:6px 8px; font-size:12px; color:#eee; }'}</style>
      <TicketDetailModal ticket={openTicket} onClose={() => setOpenTicket(null)} />
    </div>
  );
};

const StatBox: React.FC<{ label: string; value: string; tone?: 'pos' | 'neg' }> = ({ label, value, tone }) => (
  <div className="bg-[#2a2a2a] border border-[#444] rounded p-3">
    <div className="text-[10px] uppercase tracking-wider text-brand-textMuted mb-1">{label}</div>
    <div className={'text-base font-extrabold ' + (tone === 'pos' ? 'text-green-400' : tone === 'neg' ? 'text-red-400' : 'text-white')}>{value}</div>
  </div>
);

export default AgentUsersPanel;
