import React, { useState, useEffect, useCallback } from 'react';
import { User, Bet } from '../types';
import * as api from '../services/api';
import AdminPanel from './AdminPanel';
import VcCodesPanel from './VcCodesPanel';
import FeedFramesPanel from './FeedFramesPanel';
import SupportInbox from './SupportInbox';
import HierarchyPanel from './HierarchyPanel';
import CommissionReport from './CommissionReport';
import CasinoResults, { useCasinoVisible } from './CasinoResults';
import SiteRtpPrompt from './SiteRtpPrompt';
import CasinoAdmin from './CasinoAdmin';
import Greyhounds from './casino/Greyhounds';
import GreyhoundAdminPanel from './casino/GreyhoundAdminPanel';
import AdminCreditLedger from './AdminCreditLedger';
import MyCredits from './MyCredits';
import AgentCredit from './AgentCredit';
import OddsTrimPanel from './OddsTrimPanel';
import TabBoundary from './TabBoundary';
import CancellationsPanel from './CancellationsPanel';
import { useI18n, getLocale } from '../i18n';

interface OwnerDashboardProps {
  currentUser: User;
  onLogout: () => void;
  users: User[];
  allBets: Bet[];
  /** Real number of tickets (the list holds the newest ones plus whatever was loaded on request). */
  betsTotal?: number;
  onLoadOlderBets?: () => void;
  loadingOlderBets?: boolean;
  onCreateUser: (u: { name: string; username: string; password: string; balance: number; role: 'USER' | 'AGENT' | 'ADMIN' }) => void;
  onDeleteUser: (userId: string) => void;
  onAddCredit: (userId: string, amount: number, amountEur?: number) => void;
  onResetPassword: (userId: string, newPass: string) => void;
  onCancelBet: (betId: string, origin: 'USER' | 'ADMIN') => void;
  onResolveBet?: (betId: string, outcome: 'WON' | 'LOST', currentStatus?: string) => void;
  onResolveLeg?: (legId: number, outcome: 'WON' | 'LOST') => Promise<void> | void;
  onSetCurrency?: (userId: string, currency: 'ALL' | 'EUR' | 'BOTH') => void;
  // Super admin only: the casino tab plays on the super admin's own balance.
  onSetBalance?: (balance: number, balanceEur?: number) => void;
}

// The dashboard paints at once from the last copy kept on this device, then refreshes it from the server.
const readOwnerCache = <T,>(userId: string, key: string): T | null => {
  try { return JSON.parse(localStorage.getItem(`ownerCache:${userId}:${key}`) || 'null'); } catch { return null; }
};
const writeOwnerCache = (userId: string, key: string, value: unknown) => {
  try { localStorage.setItem(`ownerCache:${userId}:${key}`, JSON.stringify(value)); } catch { /* storage unavailable */ }
};

const money = (n: number) => Number(n || 0).toLocaleString(getLocale(), { maximumFractionDigits: 2 });
// Lek and euro are always shown side by side and never added together: lek on the first line, euro under it.
const dual = (lek: any, eur: any) => (<>{money(lek)} L<br />€{money(eur ?? 0)}</>);

// Owner/Admin never places bets or plays casino — this is a standalone,
// read-focused page: aggregate reports first, with the existing full
// AdminPanel (user/ticket/audit management) tucked in a second tab for
// when actual changes (create agent, credit, reset password) are needed.
const OwnerDashboard: React.FC<OwnerDashboardProps> = ({
  currentUser, onLogout, users, allBets, betsTotal, onLoadOlderBets, loadingOlderBets,
  onCreateUser, onDeleteUser, onAddCredit, onResetPassword, onCancelBet, onResolveBet, onResolveLeg, onSetCurrency, onSetBalance,
}) => {
  const { t } = useI18n();
  const isSuper = currentUser.role === 'SUPER_ADMIN';
  const casinoVisible = useCasinoVisible();
  const [tab, setTab] = useState<'reports' | 'admins' | 'credit' | 'mycredit' | 'agentcredit' | 'hierarchy' | 'monthly' | 'manage' | 'vc' | 'feed' | 'commission' | 'casino' | 'dogs' | 'casinoresults' | 'support' | 'cancels' | 'oddstrim'>('reports');
  const [trimAllowed, setTrimAllowed] = useState(false);
  useEffect(() => { if (!isSuper) api.myOddsTrim().then((r) => setTrimAllowed(r.allowed)).catch(() => {}); }, [isSuper]);
  // Unread messages from players (the red number on the Support tab), checked every 20 s.
  const [supportUnread, setSupportUnread] = useState(0);
  const refreshSupportUnread = useCallback(() => { api.supportInboxUnread().then((r) => setSupportUnread(r.unread)).catch(() => {}); }, []);
  // Super admin: tickets cancelled by admins that he has not read yet (red number on the Anulime tab).
  const [cancelsUnread, setCancelsUnread] = useState(0);
  const refreshCancelsUnread = useCallback(() => { if (isSuper) api.adminCancellationsUnread().then((r) => setCancelsUnread(r.unread)).catch(() => {}); }, [isSuper]);
  useEffect(() => {
    refreshSupportUnread(); refreshCancelsUnread();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') { refreshSupportUnread(); refreshCancelsUnread(); } }, 20000);
    return () => window.clearInterval(timer);
  }, [refreshSupportUnread, refreshCancelsUnread]);
  // Super admin only: what every admin did, and the tickets of the admin he opened.
  const [adminsReport, setAdminsReport] = useState<api.AdminsReport | null>(() => (currentUser.role === 'SUPER_ADMIN' ? readOwnerCache<api.AdminsReport>(currentUser.id, 'adminsReport') : null));
  const [openAdminId, setOpenAdminId] = useState<string | null>(null);
  const [openAdminBets, setOpenAdminBets] = useState<any[] | null>(null);
  const [overview, setOverview] = useState<api.AdminOverview | null>(() => readOwnerCache<api.AdminOverview>(currentUser.id, 'overview'));
  const [agents, setAgents] = useState<User[]>(() => readOwnerCache<User[]>(currentUser.id, 'agents') ?? []);
  const [loading, setLoading] = useState(false);
  const [expandedAgent, setExpandedAgent] = useState<string | null>(null);
  const [agentDetail, setAgentDetail] = useState<Record<string, api.AgentUserPerformance[]>>({});

  const [monthly, setMonthly] = useState<api.AdminMonthlyReport | null>(null);
  const [monthInput, setMonthInput] = useState('');
  // Admins tab filters: one admin or all, a day range or every date.
  const [fromDay, setFromDay] = useState('');
  const [toDay, setToDay] = useState('');
  const [allDates, setAllDates] = useState(false);
  const [adminSel, setAdminSel] = useState('');
  const [adminOptions, setAdminOptions] = useState<{ id: string; name: string; username: string }[]>([]);
  const filtered = !!(fromDay || toDay || allDates || adminSel);

  const [showCreateAgent, setShowCreateAgent] = useState(false);
  const [newAgent, setNewAgent] = useState({ name: '', username: '', password: '', balance: 0 });
  const [agentAmount, setAgentAmount] = useState<Record<string, string>>({});
  const [agentActionBusy, setAgentActionBusy] = useState<string | null>(null);
  const [agentCommissionInput, setAgentCommissionInput] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, ag] = await Promise.all([api.adminFetchOverview(), api.adminFetchAgents()]);
      setOverview(ov);
      setAgents(ag);
      writeOwnerCache(currentUser.id, 'overview', ov);
      writeOwnerCache(currentUser.id, 'agents', ag);
    } catch (e) {
      console.error('Failed to load owner overview', e);
    } finally {
      setLoading(false);
    }
  }, [currentUser.id]);

  useEffect(() => { if (tab === 'reports') load(); }, [tab, load]);

  useEffect(() => {
    if (tab !== 'monthly') return;
    api.adminFetchMonthlyReport(monthInput || undefined).then(setMonthly).catch((e) => console.error(e));
  }, [tab, monthInput]);

  useEffect(() => {
    if (tab !== 'admins' || !isSuper) return;
    if (monthInput || filtered) setAdminsReport(null); // another period / admin: do not show the old numbers under the new label
    api.adminFetchAdminsReport(monthInput || undefined, { from: fromDay || undefined, to: toDay || undefined, all: allDates, adminId: adminSel || undefined }).then((r) => {
      setAdminsReport(r);
      if (!monthInput && !filtered) writeOwnerCache(currentUser.id, 'adminsReport', r);
      if (!adminSel) setAdminOptions(r.admins.map((a) => ({ id: a.id, name: a.name, username: a.username })));
    }).catch((e) => console.error(e));
  }, [tab, monthInput, fromDay, toDay, allDates, adminSel, filtered, isSuper, currentUser.id]);

  // The super admin's admins report is fetched right away (in parallel with the overview), so that tab opens ready.
  useEffect(() => {
    if (!isSuper) return;
    api.adminFetchAdminsReport().then((r) => { setAdminsReport((cur) => (monthInput ? cur : r)); writeOwnerCache(currentUser.id, 'adminsReport', r); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuper, currentUser.id]);

  const toggleAdminTickets = async (adminId: string) => {
    if (openAdminId === adminId) { setOpenAdminId(null); setOpenAdminBets(null); return; }
    setOpenAdminId(adminId);
    setOpenAdminBets(null);
    try { setOpenAdminBets(await api.adminFetchBetsOfAdmin(adminId)); } catch (e) { console.error(e); setOpenAdminBets([]); }
  };

  const toggleAgent = async (agentId: string) => {
    if (expandedAgent === agentId) { setExpandedAgent(null); return; }
    setExpandedAgent(agentId);
    if (!agentDetail[agentId]) {
      try {
        const detail = await api.adminFetchAgentPerformance(agentId);
        setAgentDetail((prev) => ({ ...prev, [agentId]: detail.users }));
      } catch (e) {
        console.error('Failed to load agent performance', e);
      }
    }
  };

  const submitCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAgent.name || !newAgent.username || !newAgent.password) return;
    try {
      await api.adminCreateAgent(newAgent);
      setNewAgent({ name: '', username: '', password: '', balance: 0 });
      setShowCreateAgent(false);
      await load();
    } catch (err: any) {
      alert(err.message || t('Krijimi i agjentit deshtoi'));
    }
  };

  const fundAgent = async (agentId: string, direction: 'credit' | 'debit') => {
    const amount = Number(agentAmount[agentId]);
    if (!amount || amount <= 0) return;
    setAgentActionBusy(agentId);
    try {
      if (direction === 'credit') await api.adminCreditAgent(agentId, amount);
      else await api.adminDebitAgent(agentId, amount);
      setAgentAmount((p) => ({ ...p, [agentId]: '' }));
      await load();
    } catch (err: any) {
      alert(err.message || t('Veprimi deshtoi'));
    } finally {
      setAgentActionBusy(null);
    }
  };

  const saveAgentCommission = async (agentId: string) => {
    const raw = agentCommissionInput[agentId];
    const rate = Number(raw);
    if (raw === undefined || raw === '' || Number.isNaN(rate) || rate < 0 || rate > 100) {
      alert(t('Komisioni duhet te jete nje numer 0-100'));
      return;
    }
    setAgentActionBusy(agentId);
    try {
      await api.adminSetAgentCommission(agentId, rate);
      await load();
    } catch (err: any) {
      alert(err.message || t('Ndryshimi i komisionit deshtoi'));
    } finally {
      setAgentActionBusy(null);
    }
  };

  return (
    <div className="min-h-screen bg-brand-bg text-brand-text font-sans">
      <header className="bg-brand-header border-b border-[#444] px-3 sm:px-4 py-3 flex items-center justify-between gap-2 sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <span className="text-brand-yellow font-extrabold text-base sm:text-lg tracking-wide">365SIM - OWNER</span>
          <span className="text-xs text-brand-textMuted hidden sm:inline">{currentUser.name}{currentUser.role === 'SUPER_ADMIN' ? ' · SUPER ADMIN' : ''}</span>
        </div>
        <button onClick={onLogout} className="text-xs px-3 py-1.5 rounded bg-brand-panel hover:bg-[#444] border border-[#444]">
          {t('Dil')}
        </button>
      </header>

      {!isSuper && <SiteRtpPrompt />}
      <nav className="flex gap-1 px-2 sm:px-4 pt-3 border-b border-[#333] overflow-x-auto whitespace-nowrap">
        {(isSuper ? ['reports', 'admins', 'credit', 'agentcredit', 'hierarchy', 'commission', 'casinoresults', 'monthly', 'manage', 'support', 'cancels', 'oddstrim', 'vc', 'feed', 'casino', 'dogs'] as const : ['reports', 'mycredit', 'agentcredit', 'commission', 'casinoresults', 'monthly', 'manage', 'support', 'oddstrim'] as const).filter((k) => (k !== 'casinoresults' || casinoVisible) && (k !== 'oddstrim' || isSuper || trimAllowed)).map((tabKey) => (
          <button
            key={tabKey}
            onClick={() => setTab(tabKey)}
            className={`px-3 sm:px-4 py-2 text-xs sm:text-sm font-bold rounded-t uppercase tracking-wide shrink-0 ${tab === tabKey ? 'bg-brand-panel text-brand-yellow border border-b-0 border-[#444]' : 'text-brand-textMuted hover:text-white'}`}
          >
            {tabKey === 'reports' ? t('Raporte') : tabKey === 'admins' ? t('Adminët') : tabKey === 'credit' ? t('Kredia') : tabKey === 'mycredit' ? t('Kredia ime') : tabKey === 'agentcredit' ? t('Kredia e agjentëve') : tabKey === 'hierarchy' ? t('Struktura') : tabKey === 'commission' ? t('Komisioni') : tabKey === 'casinoresults' ? t('Bastet / Kazino') : tabKey === 'monthly' ? t('Raporti Mujor') : tabKey === 'vc' ? t('Kodet live') : tabKey === 'feed' ? 'Feed' : tabKey === 'support' ? 'Support' : tabKey === 'cancels' ? t('Anulime') : tabKey === 'oddstrim' ? t('Kuotat') : tabKey === 'casino' ? 'Casino' : tabKey === 'dogs' ? 'Dog Race' : t('Menaxho')}
            {tabKey === 'cancels' && cancelsUnread > 0 && <span className="ml-1.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 bg-red-500 text-white rounded-full text-[11px] font-extrabold">{cancelsUnread}</span>}
            {tabKey === 'support' && supportUnread > 0 && <span className="ml-1.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 bg-red-500 text-white rounded-full text-[11px] font-extrabold">{supportUnread}</span>}
          </button>
        ))}
      </nav>

      <main className="p-2 sm:p-4 max-w-[1300px] mx-auto">
        {tab === 'reports' && (
          <div className="space-y-6">
            {loading && !overview ? (
              <div className="text-brand-textMuted text-sm py-10 text-center">{t('Duke ngarkuar...')}</div>
            ) : overview ? (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <KpiCard label={t('Agjente (aktive)')} value={overview.agents.total + ' (' + overview.agents.active + ')'} />
                  <KpiCard label={t('Balanca e Agjenteve')} value={money(overview.agents.totalBalance)} eur={money(overview.agents.totalBalanceEur)} />
                  <KpiCard label={t('Usera (aktive)')} value={overview.users.total + ' (' + overview.users.active + ')'} />
                  <KpiCard label={t('Balanca e Userave')} value={money(overview.users.totalBalance)} eur={money(overview.users.totalBalanceEur)} />
                  <KpiCard label={t('Kupona gjithsej')} value={String(overview.tickets.total)} />
                  <KpiCard label={t('Xhiro (Turnover)')} value={money(overview.tickets.turnover)} eur={money(overview.tickets.turnoverEur)} />
                  <KpiCard label="Pending" value={overview.tickets.pendingCount + ' (' + money(overview.tickets.pending) + ')'} eur={money(overview.tickets.pendingEur)} />
                  <KpiCard label={t('Rezultati Neto')} value={money(overview.netResult)} positive={overview.netResult >= 0} eur={money(overview.netResultEur)} eurPositive={overview.netResultEur >= 0} />
                </div>

                <div className="bg-brand-panel border border-[#444] rounded">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-[#444]">
                    <h2 className="font-bold text-sm uppercase tracking-wide text-brand-textMuted">{t('Agjentet')}</h2>
                    <button
                      onClick={() => setShowCreateAgent((s) => !s)}
                      className="text-xs px-3 py-1.5 rounded bg-brand-yellow text-black font-bold hover:brightness-95"
                    >
                      {t('+ Agjent i ri')}
                    </button>
                  </div>

                  {showCreateAgent && (
                    <form onSubmit={submitCreateAgent} className="p-4 border-b border-[#444] grid grid-cols-2 md:grid-cols-5 gap-2 items-end">
                      <Field label={t('Emri')}><input value={newAgent.name} onChange={(e) => setNewAgent((p) => ({ ...p, name: e.target.value }))} className="input" /></Field>
                      <Field label="Username"><input value={newAgent.username} onChange={(e) => setNewAgent((p) => ({ ...p, username: e.target.value }))} className="input" /></Field>
                      <Field label="Password"><input type="password" value={newAgent.password} onChange={(e) => setNewAgent((p) => ({ ...p, password: e.target.value }))} className="input" /></Field>
                      <Field label={t('Balanca fillestare')}><input type="number" value={newAgent.balance} onChange={(e) => setNewAgent((p) => ({ ...p, balance: Number(e.target.value) }))} className="input" /></Field>
                      <button type="submit" className="text-xs px-3 py-2 rounded bg-green-700 hover:bg-green-600 font-bold h-fit">{t('Krijo')}</button>
                    </form>
                  )}

                  <div className="divide-y divide-[#333]">
                    {agents.length === 0 && <div className="px-4 py-6 text-sm text-brand-textMuted">{t("Ende s'ka agjente.")}</div>}
                    {agents.map((a) => (
                      <div key={a.id}>
                        <div className="w-full flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 sm:px-4 py-3 hover:bg-[#333]">
                          <button onClick={() => toggleAgent(a.id)} className="flex items-center gap-2 text-left flex-1">
                            <span className={'w-2 h-2 rounded-full ' + (a.isActive === false ? 'bg-red-500' : 'bg-green-500')} />
                            <span className="font-semibold">{a.name}</span>
                            <span className="text-xs text-brand-textMuted">@{a.username}</span>
                          </button>
                          <div className="flex flex-wrap items-center gap-2 text-sm" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="number" placeholder={t('Shuma')} value={agentAmount[a.id] || ''}
                              onChange={(e) => setAgentAmount((p) => ({ ...p, [a.id]: e.target.value }))}
                              className="input !w-24 text-xs"
                            />
                            <button
                              disabled={agentActionBusy === a.id}
                              onClick={() => fundAgent(a.id, 'credit')}
                              title={t('Shto fonde nga balanca e Owner-it')}
                              className="text-xs px-2 py-1.5 rounded bg-green-700 hover:bg-green-600 font-bold disabled:opacity-50"
                            >+</button>
                            <button
                              disabled={agentActionBusy === a.id}
                              onClick={() => fundAgent(a.id, 'debit')}
                              title={t('Terhiq fonde te balanca e Owner-it')}
                              className="text-xs px-2 py-1.5 rounded bg-red-800 hover:bg-red-700 font-bold disabled:opacity-50"
                            >−</button>
                            <span className="text-brand-yellow font-bold w-28 text-right">{dual(a.balance, a.balanceEur)}</span>
                            <button onClick={() => toggleAgent(a.id)} className="text-brand-textMuted text-xs w-4">{expandedAgent === a.id ? '−' : '+'}</button>
                          </div>
                        </div>
                        {expandedAgent === a.id && (
                          <div className="bg-[#2a2a2a] px-4 py-3">
                            <div className="flex items-center gap-2 text-xs mb-3 pb-3 border-b border-[#444]">
                              <span className="text-brand-textMuted">{t('Komisioni (% e rezultatit neto te agjentit):')}</span>
                              <input
                                type="number" min={0} max={100} step="0.1"
                                placeholder={String(a.commissionRate ?? 0)}
                                value={agentCommissionInput[a.id] ?? ''}
                                onChange={(e) => setAgentCommissionInput((p) => ({ ...p, [a.id]: e.target.value }))}
                                className="input !w-20"
                              />
                              <span>%</span>
                              <button
                                disabled={agentActionBusy === a.id}
                                onClick={() => saveAgentCommission(a.id)}
                                className="px-2 py-1 rounded bg-brand-yellow text-black font-bold disabled:opacity-50"
                              >{t('Ruaj')}</button>
                              <span className="text-brand-textMuted ml-2">{t('Aktual: {rate}%', { rate: a.commissionRate ?? 0 })}</span>
                            </div>
                            {!agentDetail[a.id] ? (
                              <div className="text-xs text-brand-textMuted">{t('Duke ngarkuar userat...')}</div>
                            ) : agentDetail[a.id].length === 0 ? (
                              <div className="text-xs text-brand-textMuted">{t("Ky agjent s'ka usera ende.")}</div>
                            ) : (
                              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-xs">
                                <thead>
                                  <tr className="text-brand-textMuted text-left border-b border-[#444]">
                                    <th className="py-1.5 pr-2">User</th>
                                    <th className="py-1.5 pr-2">Balance</th>
                                    <th className="py-1.5 pr-2">{t('Kupona')}</th>
                                    <th className="py-1.5 pr-2">{t('Xhiro')}</th>
                                    <th className="py-1.5 pr-2">{t('Fitime')}</th>
                                    <th className="py-1.5 pr-2">{t('Humbje')}</th>
                                    <th className="py-1.5 pr-2">Pending</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {agentDetail[a.id].map((u) => (
                                    <tr key={u.id} className="border-b border-[#333]">
                                      <td className="py-1.5 pr-2">{u.name} <span className="text-brand-textMuted">@{u.username}</span></td>
                                      <td className="py-1.5 pr-2 text-brand-yellow">{dual(u.balance, u.balanceEur)}</td>
                                      <td className="py-1.5 pr-2">{u.tickets}</td>
                                      <td className="py-1.5 pr-2">{dual(u.turnover, u.turnover_eur)}</td>
                                      <td className="py-1.5 pr-2 text-green-400">{dual(u.wins, u.wins_eur)}</td>
                                      <td className="py-1.5 pr-2 text-red-400">{dual(u.losses, u.losses_eur)}</td>
                                      <td className="py-1.5 pr-2">{dual(u.pending, u.pending_eur)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table></div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="text-red-400 text-sm">{t('Ngarkimi deshtoi.')}</div>
            )}
          </div>
        )}

        {tab === 'credit' && isSuper && <TabBoundary><AdminCreditLedger /></TabBoundary>}
        {tab === 'mycredit' && !isSuper && <TabBoundary><MyCredits /></TabBoundary>}
        {tab === 'agentcredit' && <TabBoundary><AgentCredit isSuper={isSuper} /></TabBoundary>}

        {tab === 'admins' && isSuper && (
          <div className="bg-brand-panel border border-[#444] rounded p-4">
            <div className="flex items-center gap-2 mb-4">
              <label className="text-xs text-brand-textMuted">{t('Muaji:')}</label>
              <input type="month" value={monthInput} onChange={(e) => { setMonthInput(e.target.value); setFromDay(''); setToDay(''); setAllDates(false); }} className="input w-40" />
            </div>
            <div className="flex flex-wrap items-end gap-2 mb-4 text-xs">
              <label className="text-brand-textMuted">Admin
                <select value={adminSel} onChange={(e) => setAdminSel(e.target.value)} className="input block mt-1 w-44">
                  <option value="">{t('Të gjithë')}</option>
                  {adminOptions.map((a) => <option key={a.id} value={a.id}>{a.name} (@{a.username})</option>)}
                </select>
              </label>
              <label className="text-brand-textMuted">{t('Nga data')}
                <input type="date" value={fromDay} onChange={(e) => { setFromDay(e.target.value); setAllDates(false); setMonthInput(''); }} className="input block mt-1" />
              </label>
              <label className="text-brand-textMuted">{t('Deri më')}
                <input type="date" value={toDay} onChange={(e) => { setToDay(e.target.value); setAllDates(false); setMonthInput(''); }} className="input block mt-1" />
              </label>
              <button onClick={() => { setAllDates(true); setFromDay(''); setToDay(''); setMonthInput(''); }} className={'px-3 py-2 rounded font-bold border ' + (allDates ? 'bg-brand-yellow text-black border-brand-yellow' : 'border-[#444] text-brand-textMuted hover:text-white')}>{t('Të gjitha datat')}</button>
              {(filtered || monthInput) && <button onClick={() => { setFromDay(''); setToDay(''); setAllDates(false); setAdminSel(''); setMonthInput(''); }} className="px-3 py-2 rounded border border-[#444] text-brand-textMuted hover:text-white">{t('Pastro')}</button>}
            </div>
            {!adminsReport ? (
              <div className="text-sm text-brand-textMuted">{t('Duke ngarkuar...')}</div>
            ) : (() => {
              const rows = adminsReport.admins;
              const sum = (k: 'tickets' | 'turnover' | 'wins' | 'losses' | 'turnover_eur' | 'wins_eur' | 'losses_eur') => rows.reduce((a, r) => a + Number(r[k] || 0), 0) + Number(adminsReport.unowned[k] || 0);
              const net = sum('losses') - sum('wins');
              const netEur = sum('losses_eur') - sum('wins_eur');
              return (
                <>
                  <div className="text-xs text-brand-textMuted mb-2">{t('Muaji: {month}', { month: adminsReport.month === 'all' ? t('Të gjitha datat') : adminsReport.month })}</div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
                    <KpiCard label={t('Kupona')} value={String(sum('tickets'))} />
                    <KpiCard label={t('Xhiro (vënë)')} value={money(sum('turnover'))} eur={money(sum('turnover_eur'))} />
                    <KpiCard label={t('Kanë fituar bastorët')} value={money(sum('wins'))} positive eur={money(sum('wins_eur'))} />
                    <KpiCard label={t('Kanë humbur bastorët')} value={money(sum('losses'))} positive={false} eur={money(sum('losses_eur'))} />
                    <KpiCard label={t('Neto (fitimi yt)')} value={money(net)} positive={net >= 0} eur={money(netEur)} eurPositive={netEur >= 0} />
                  </div>
                  <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-xs">
                    <thead>
                      <tr className="text-brand-textMuted text-left border-b border-[#444]">
                        <th className="py-1.5 pr-2">Admin</th>
                        <th className="py-1.5 pr-2">{t('Kredia')}</th>
                        <th className="py-1.5 pr-2">{t('Agjente')}</th>
                        <th className="py-1.5 pr-2">{t('Usera')}</th>
                        <th className="py-1.5 pr-2">{t('Kupona')}</th>
                        <th className="py-1.5 pr-2">{t('Fituar')}</th>
                        <th className="py-1.5 pr-2">{t('Humbur')}</th>
                        <th className="py-1.5 pr-2">{t('Xhiro')}</th>
                        <th className="py-1.5 pr-2">{t('Kanë fituar')}</th>
                        <th className="py-1.5 pr-2">{t('Kanë humbur')}</th>
                        <th className="py-1.5 pr-2">{t('Neto')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <React.Fragment key={r.id}>
                          <tr className="border-b border-[#333] cursor-pointer hover:bg-brand-bg/50" onClick={() => toggleAdminTickets(r.id)}>
                            <td className="py-1.5 pr-2">{r.name} <span className="text-brand-textMuted">@{r.username}</span></td>
                            <td className="py-1.5 pr-2">{dual(r.balance, r.balanceEur)}</td>
                            <td className="py-1.5 pr-2">{r.agents}</td>
                            <td className="py-1.5 pr-2">{r.users}</td>
                            <td className="py-1.5 pr-2">{r.tickets}</td>
                            <td className="py-1.5 pr-2 text-green-400">{r.won_tickets}</td>
                            <td className="py-1.5 pr-2 text-red-400">{r.lost_tickets}</td>
                            <td className="py-1.5 pr-2">{dual(r.turnover, r.turnover_eur)}</td>
                            <td className="py-1.5 pr-2 text-green-400">{dual(r.wins, r.wins_eur)}</td>
                            <td className="py-1.5 pr-2 text-red-400">{dual(r.losses, r.losses_eur)}</td>
                            <td className={'py-1.5 pr-2 font-bold ' + (r.netResult >= 0 ? 'text-green-400' : 'text-red-400')}>{dual(r.netResult, r.netResultEur)}</td>
                          </tr>
                          {openAdminId === r.id && (
                            <tr><td colSpan={11} className="bg-brand-bg/40 p-3">
                              {!openAdminBets ? (
                                <div className="text-brand-textMuted">{t('Duke ngarkuar...')}</div>
                              ) : openAdminBets.length === 0 ? (
                                <div className="text-brand-textMuted">{t("S'ka kupona.")}</div>
                              ) : (
                                <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-xs">
                                  <thead><tr className="text-brand-textMuted text-left">
                                    <th className="py-1 pr-2">{t('Data')}</th><th className="py-1 pr-2">User</th><th className="py-1 pr-2">{t('Vënë')}</th><th className="py-1 pr-2">{t('Statusi')}</th><th className="py-1 pr-2">{t('Fitim i mundshëm')}</th>
                                  </tr></thead>
                                  <tbody>
                                    {openAdminBets.map((b: any) => (
                                      <tr key={b.id} className="border-t border-[#333]">
                                        <td className="py-1 pr-2">{new Date(Number(b.created_at)).toLocaleString(getLocale())}</td>
                                        <td className="py-1 pr-2">{b.user?.username || '-'}</td>
                                        <td className="py-1 pr-2">{b.currency === 'EUR' ? '€' + money(b.stake) : money(b.stake) + ' L'}</td>
                                        <td className={'py-1 pr-2 font-bold ' + (b.status === 'WON' ? 'text-green-400' : b.status === 'LOST' ? 'text-red-400' : 'text-brand-yellow')}>{b.status}</td>
                                        <td className="py-1 pr-2">{b.currency === 'EUR' ? '€' + money(b.potential_return) : money(b.potential_return) + ' L'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table></div>
                              )}
                            </td></tr>
                          )}
                        </React.Fragment>
                      ))}
                      {rows.length === 0 && (
                        <tr><td colSpan={11} className="py-4 text-center text-brand-textMuted">{t("S'ka admina.")}</td></tr>
                      )}
                    </tbody>
                  </table></div>
                  {(adminsReport.unowned.users > 0 || adminsReport.unowned.tickets > 0) && (
                    <div className="mt-3 text-xs text-brand-textMuted">
                      {t('Pa pronar (asnjë admin): {users} usera, {tickets} kupona, xhiro {turnover}', { users: adminsReport.unowned.users, tickets: adminsReport.unowned.tickets, turnover: money(adminsReport.unowned.turnover) + ' L / €' + money(adminsReport.unowned.turnover_eur) })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {tab === 'commission' && <CommissionReport scope="owner" />}
        {tab === 'casinoresults' && <CasinoResults scope="owner" />}
        {tab === 'vc' && isSuper && <VcCodesPanel />}
        {tab === 'feed' && isSuper && <FeedFramesPanel />}
        {tab === 'cancels' && isSuper && <TabBoundary><CancellationsPanel onChanged={() => setCancelsUnread(0)} /></TabBoundary>}
        {tab === 'oddstrim' && <TabBoundary><OddsTrimPanel isSuper={isSuper} /></TabBoundary>}
        {tab === 'support' && <SupportInbox isSuper={isSuper} onChanged={refreshSupportUnread} />}
        {tab === 'casino' && isSuper && onSetBalance && <CasinoAdmin userBalance={currentUser.balance} userBalanceEur={currentUser.balanceEur ?? 0} onSetBalance={onSetBalance} />}
        {tab === 'dogs' && isSuper && onSetBalance && <TabBoundary><div className="space-y-4"><Greyhounds userBalance={currentUser.balance} userBalanceEur={currentUser.balanceEur ?? 0} onSetBalance={onSetBalance} /><GreyhoundAdminPanel /></div></TabBoundary>}
        {tab === 'hierarchy' && isSuper && <HierarchyPanel />}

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
                <div className="text-xs text-brand-textMuted mb-2">
                  {t('Muaji: {month} - {agents} agjente, {users} usera', { month: monthly.month, agents: monthly.totals.totalAgents, users: monthly.totals.totalUsers })}
                </div>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
                  <KpiCard label={t('Kupona')} value={monthly.totals.totalTickets + ' (' + (monthly.totals.wonTickets ?? 0) + ' ' + t('fituar') + ' / ' + (monthly.totals.lostTickets ?? 0) + ' ' + t('humbur') + ')'} />
                  <KpiCard label={t('Xhiro')} value={money(monthly.totals.turnover)} eur={money(monthly.totals.turnoverEur)} />
                  <KpiCard label={t('Fitime')} value={money(monthly.totals.wins)} positive eur={money(monthly.totals.winsEur)} />
                  <KpiCard label={t('Humbje')} value={money(monthly.totals.losses)} positive={false} eur={money(monthly.totals.lossesEur)} />
                  <KpiCard label={t('Neto')} value={money(monthly.totals.netResult)} positive={monthly.totals.netResult >= 0} eur={money(monthly.totals.netResultEur)} eurPositive={monthly.totals.netResultEur >= 0} />
                </div>
                <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-xs">
                  <thead>
                    <tr className="text-brand-textMuted text-left border-b border-[#444]">
                      <th className="py-1.5 pr-2">{t('Agjenti')}</th>
                      <th className="py-1.5 pr-2">{t('Usera')}</th>
                      <th className="py-1.5 pr-2">{t('Kupona')}</th>
                      <th className="py-1.5 pr-2">{t('Xhiro')}</th>
                      <th className="py-1.5 pr-2">{t('Fitime')}</th>
                      <th className="py-1.5 pr-2">{t('Humbje')}</th>
                      <th className="py-1.5 pr-2">Pending</th>
                      <th className="py-1.5 pr-2">{t('Komision')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthly.agents.map((a) => (
                      <tr key={a.id} className="border-b border-[#333]">
                        <td className="py-1.5 pr-2">{a.name} <span className="text-brand-textMuted">@{a.username}</span></td>
                        <td className="py-1.5 pr-2">{a.total_users}</td>
                        <td className="py-1.5 pr-2">{a.tickets} <span className="text-brand-textMuted">({a.won_tickets}/{a.lost_tickets})</span></td>
                        <td className="py-1.5 pr-2">{dual(a.turnover, a.turnover_eur)}</td>
                        <td className="py-1.5 pr-2 text-green-400">{dual(a.wins, a.wins_eur)}</td>
                        <td className="py-1.5 pr-2 text-red-400">{dual(a.losses, a.losses_eur)}</td>
                        <td className="py-1.5 pr-2">{dual(a.pending, a.pending_eur)}</td>
                        <td className="py-1.5 pr-2 text-brand-yellow" title={t('{rate}% e rezultatit neto', { rate: a.commissionRate })}>
                          {dual(a.commissionOwed, a.commissionOwedEur)}
                        </td>
                      </tr>
                    ))}
                    {monthly.agentsOwn && monthly.agentsOwn.tickets > 0 && (
                      <tr className="border-b border-[#333]">
                        <td className="py-1.5 pr-2 text-brand-textMuted">{t('Agjentët vetë (bileta të veta)')}</td>
                        <td className="py-1.5 pr-2">{monthly.agentsOwn.total_users}</td>
                        <td className="py-1.5 pr-2">{monthly.agentsOwn.tickets} <span className="text-brand-textMuted">({monthly.agentsOwn.won_tickets}/{monthly.agentsOwn.lost_tickets})</span></td>
                        <td className="py-1.5 pr-2">{dual(monthly.agentsOwn.turnover, monthly.agentsOwn.turnover_eur)}</td>
                        <td className="py-1.5 pr-2 text-green-400">{dual(monthly.agentsOwn.wins, monthly.agentsOwn.wins_eur)}</td>
                        <td className="py-1.5 pr-2 text-red-400">{dual(monthly.agentsOwn.losses, monthly.agentsOwn.losses_eur)}</td>
                        <td className="py-1.5 pr-2">{dual(monthly.agentsOwn.pending, monthly.agentsOwn.pending_eur)}</td>
                        <td className="py-1.5 pr-2">-</td>
                      </tr>
                    )}
                    {monthly.direct && (monthly.direct.total_users > 0 || monthly.direct.tickets > 0) && (
                      <tr className="border-b border-[#333]">
                        <td className="py-1.5 pr-2 text-brand-textMuted">{t('Userat direkt (pa agjent)')}</td>
                        <td className="py-1.5 pr-2">{monthly.direct.total_users}</td>
                        <td className="py-1.5 pr-2">{monthly.direct.tickets} <span className="text-brand-textMuted">({monthly.direct.won_tickets}/{monthly.direct.lost_tickets})</span></td>
                        <td className="py-1.5 pr-2">{dual(monthly.direct.turnover, monthly.direct.turnover_eur)}</td>
                        <td className="py-1.5 pr-2 text-green-400">{dual(monthly.direct.wins, monthly.direct.wins_eur)}</td>
                        <td className="py-1.5 pr-2 text-red-400">{dual(monthly.direct.losses, monthly.direct.losses_eur)}</td>
                        <td className="py-1.5 pr-2">{dual(monthly.direct.pending, monthly.direct.pending_eur)}</td>
                        <td className="py-1.5 pr-2">-</td>
                      </tr>
                    )}
                    {monthly.agents.length === 0 && (
                      <tr><td colSpan={8} className="py-4 text-center text-brand-textMuted">{t("S'ka te dhena per kete muaj.")}</td></tr>
                    )}
                  </tbody>
                </table></div>
              </>
            )}
          </div>
        )}

        {tab === 'manage' && (
          <AdminPanel
            viewerRole={currentUser.role}
            users={users} allBets={allBets}
            betsTotal={betsTotal} onLoadOlderBets={onLoadOlderBets} loadingOlderBets={loadingOlderBets}
            onCreateUser={onCreateUser} onDeleteUser={onDeleteUser}
            onAddCredit={onAddCredit} onResetPassword={onResetPassword}
            onCancelBet={onCancelBet}
            onResolveBet={onResolveBet}
            onResolveLeg={onResolveLeg}
            onSetCurrency={onSetCurrency}
          />
        )}
      </main>

      <style>{'.input { background:#1f1f1f; border:1px solid #444; border-radius:4px; padding:6px 8px; font-size:12px; color:#eee; width:100%; }'}</style>
    </div>
  );
};

const KpiCard: React.FC<{ label: string; value: string; positive?: boolean; eur?: string; eurPositive?: boolean }> = ({ label, value, positive, eur, eurPositive }) => (
  <div className="bg-brand-panel border border-[#444] rounded p-3">
    <div className="text-[10px] uppercase tracking-wider text-brand-textMuted mb-1">{label}</div>
    <div className={'text-lg font-extrabold ' + (positive === undefined ? 'text-white' : positive ? 'text-green-400' : 'text-red-400')}>{value}{eur !== undefined && <span className="text-xs font-bold ml-1">L</span>}</div>
    {eur !== undefined && (
      <div className={'text-lg font-extrabold ' + ((eurPositive ?? positive) === undefined ? 'text-white' : (eurPositive ?? positive) ? 'text-green-400' : 'text-red-400')}>€{eur}</div>
    )}
  </div>
);

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="text-[10px] text-brand-textMuted uppercase tracking-wide flex flex-col gap-1">
    {label}
    {children}
  </label>
);

export default OwnerDashboard;
