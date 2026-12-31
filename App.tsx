import { isAdminRole, isSuperAdminRole } from './utils/roles';
import React, { useCallback, useEffect, useMemo, useRef, useState, startTransition } from 'react';
import Navbar from './components/Navbar';
import MatchDetail from './components/MatchDetail';
const OwnerDashboard = React.lazy(() => import('./components/OwnerDashboard'));
const AgentUsersPanel = React.lazy(() => import('./components/AgentUsersPanel'));
import Login from './components/Login';
const Greyhounds = React.lazy(() => import('./components/casino/Greyhounds'));
const CasinoHub = React.lazy(() => import('./components/CasinoHub'));
import BetSlipPanels from './components/sportsbook/BetSlipPanels';
import SlipBlockedToast from './components/SlipBlockedToast';
import BetAcceptedToast from './components/BetAcceptedToast';
import SportsbookHome from './components/sportsbook/SportsbookHome';
import SportsSidebar from './components/sportsbook/SportsSidebar';
import { MatchRowActions } from './components/sportsbook/types';
import { User, UserRole } from './types';
import * as api from './services/api';
import { withBalance } from './utils/withBalance';
import { ALL_LEAGUES } from './utils/leagueFilters';
import { useAuth } from './hooks/useAuth';
import { useFavorites } from './hooks/useFavorites';
import { useMatchesFeed } from './hooks/useMatchesFeed';
import { useMatchDetail } from './hooks/useMatchDetail';
import { useLiveSocket } from './hooks/useLiveSocket';
import { useScreenNav } from './hooks/useScreenNav';
import { useSportsbookViews } from './hooks/useSportsbookViews';
import { useBetSlip } from './hooks/useBetSlip';
import { useMyBets } from './hooks/useMyBets';
import { useAdminActions } from './hooks/useAdminActions';
import { useDismissOnOutsideClick } from './hooks/useDismissOnOutsideClick';
import { useAppUpdate } from './hooks/useAppUpdate';
import { useI18n } from './i18n';

const ROW_SLICE = 60; // match rows drawn per step of the "load more" list

const FullScreenSpinner: React.FC = () => (
  <div className="min-h-screen bg-brand-bg flex items-center justify-center">
    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand-yellow"></div>
  </div>
);

/**
 * App shell: decides what to show (login, owner dashboard, or the sportsbook/casino) and wires the
 * hooks together. The state and behaviour live in hooks/, the screens in components/.
 */
const App: React.FC = () => {
  const { currentUser, setCurrentUser, authChecked } = useAuth();
  const [currentView, setCurrentView] = useState<'sports' | 'casino' | 'dogs'>('sports');
  const [showAdmin, setShowAdmin] = useState(false);
  // Football menu drawer on small screens (opened from the Navbar, rendered by SportsSidebar).
  const [menuDrawerOpen, setMenuDrawerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDate, setSelectedDate] = useState('ALL'); // 'ALL' or 'YYYY-MM-DD' (Albania's calendar)
  const [navTab, setNavTab] = useState<'home' | 'soccer'>('home'); // which top tab was chosen last
  const [rowBudget, setRowBudget] = useState(ROW_SLICE);

  const nav = useScreenNav();
  const sportsEnabled = !!currentUser && currentView === 'sports';

  const feed = useMatchesFeed(sportsEnabled, currentUser?.id ?? null);
  const { detailMatch, setDetailMatchFull } = useMatchDetail(nav.detailMatchId, feed.matches);
  const { myBets, loadMyBets, reset: resetMyBets } = useMyBets(currentUser);
  useLiveSocket({ enabled: sportsEnabled, setMatches: feed.setMatches, setDetailMatchFull, reloadMatches: feed.loadMatches, reloadLive: feed.loadLive, matches: feed.matches, onMatchEnded: loadMyBets });

  const { favoriteTeams, favoriteLeagues, favoriteMatches, toggleFavorite } = useFavorites(currentUser);
  const appUpdate = useAppUpdate();
  const { t } = useI18n();
  // The staff panels are separate chunks (a player never downloads them). As soon as somebody signs in, fetch the one
  // they will open in the background, so it opens instantly instead of after a download.
  useEffect(() => {
    if (!currentUser) return;
    const role = String(currentUser.role);
    const run = () => {
      if (role === 'AGENT') void import('./components/AgentUsersPanel');
      else if (isAdminRole(currentUser.role)) void import('./components/OwnerDashboard');
      else void import('./components/CasinoHub');
    };
    const w = window as any;
    const id = w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 1500 }) : window.setTimeout(run, 300);
    return () => { if (w.cancelIdleCallback && w.requestIdleCallback) w.cancelIdleCallback(id); else window.clearTimeout(id); };
  }, [currentUser?.id, currentUser?.role]);

  const slip = useBetSlip({
    currentUser,
    setCurrentUser,
    onPlaced: useCallback(async () => { nav.setIsMobileSlipOpen(false); await loadMyBets(); }, [nav.setIsMobileSlipOpen, loadMyBets]),
  });

  const [casinoAllowed, setCasinoAllowed] = useState(false);
  const [dogsAllowed, setDogsAllowed] = useState(false); // Dog Race has its own switch
  useEffect(() => {
    if (!currentUser || isAdminRole(currentUser.role)) { setCasinoAllowed(false); setDogsAllowed(false); return; }
    api.casinoAccess().then((r) => { setCasinoAllowed(r.allowed); setDogsAllowed(r.greyhounds === true); }).catch(() => { setCasinoAllowed(false); setDogsAllowed(false); });
  }, [currentUser?.id, currentUser?.role, currentUser?.accountCurrency]);
  const applyBalance = useCallback((balance: number, balanceEur?: number) => setCurrentUser((u) => withBalance(u, balance, balanceEur)), [setCurrentUser]);
  const admin = useAdminActions({
    currentUser,
    setCurrentUser,
    panelOpen: showAdmin,
    reloadMatches: feed.loadMatches,
    reloadMyBets: loadMyBets,
    applyBalance,
  });

  const views = useSportsbookViews({
    matches: feed.matches,
    leagueNames: feed.leagueNames,
    searchQuery,
    currentLeague: nav.currentLeague,
    selectedDate,
    rowBudget,
    favoriteTeams,
    favoriteLeagues,
    favoriteMatches,
    showLiveOnly: nav.showLiveOnly,
    showResults: nav.showResults,
  });

  // A new filter starts the list from its first slice again.
  useEffect(() => { setRowBudget(ROW_SLICE); }, [nav.currentLeague, selectedDate, nav.showLiveOnly, searchQuery]);

  // The agent panel closes on a click outside <main> (the admin toggle button is exempt).
  const mainRef = useRef<HTMLElement | null>(null);
  useDismissOnOutsideClick(showAdmin, mainRef, useCallback(() => setShowAdmin(false), []), '[data-admin-toggle]');

  const handleLogout = () => {
    api.logout();
    setCurrentUser(null);
    slip.reset();
    resetMyBets();
    admin.reset();
    feed.reset();
    nav.resetForLogout();
    setShowAdmin(false);
    setCurrentView('sports');
  };

  const onToggleFavoriteTeam = useCallback((team: string) => toggleFavorite('TEAM', team), [toggleFavorite]);
  const onToggleFavoriteMatch = useCallback((id: string) => toggleFavorite('MATCH', id), [toggleFavorite]);
  const onToggleFavoriteLeague = useCallback((league: string) => toggleFavorite('LEAGUE', league), [toggleFavorite]);
  const openMatchById = nav.openMatch;
  const rowActions: MatchRowActions = useMemo(() => ({
    onBetClick: slip.toggleSelection,
    onOpenDetail: (match) => openMatchById(match.id),
    isAdmin: isSuperAdminRole(currentUser?.role), // manual settle / simulate on a match: super admin only
    onSettleMatch: admin.settleMatch,
    simulatingMatchId: admin.simulatingMatchId,
    selectedIds: slip.selectedIds,
    favoriteTeams,
    onToggleFavoriteTeam,
    favoriteMatches,
    onToggleFavoriteMatch,
    favoriteLeagues,
    onToggleFavoriteLeague,
  }), [slip.toggleSelection, slip.selectedIds, openMatchById, currentUser?.role, admin.settleMatch, admin.simulatingMatchId, favoriteTeams, onToggleFavoriteTeam, favoriteMatches, onToggleFavoriteMatch, favoriteLeagues, onToggleFavoriteLeague]);

  // Any path on 365sim.uk (e.g. /koeficientet) behaves like the front door: sign-in first, and the address stays a clean 365sim.uk
  if (!currentUser && authChecked && window.location.pathname !== '/') { try { window.history.replaceState(null, '', '/'); } catch { /* ignore */ } }
  if (!authChecked) return <FullScreenSpinner />;
  if (!currentUser) return <Login onAuthenticated={(user: User) => setCurrentUser(user)} />;

  // The owner (ADMIN) gets a separate, read-first page and never the sportsbook/casino shell, so
  // the owner has no way to place a bet or play. Reports first; management is one tab away.
  if (isAdminRole(currentUser.role)) {
    return (
      <React.Suspense fallback={<div className="min-h-screen bg-brand-bg" />}>
      <OwnerDashboard
        currentUser={currentUser}
        onLogout={handleLogout}
        users={admin.adminUsers}
        allBets={admin.adminAllBets}
        betsTotal={admin.adminBetsTotal}
        onLoadOlderBets={admin.loadOlderBets}
        loadingOlderBets={admin.loadingOlderBets}
        onCreateUser={admin.createUser}
        onDeleteUser={admin.deleteUser}
        onAddCredit={admin.addCredit}
        onResetPassword={admin.resetPassword}
        onCancelBet={admin.cancelBet}
        onResolveBet={admin.resolveBet}
        onResolveLeg={admin.resolveLeg}
        onSetCurrency={admin.setAccountCurrency}
        onSetBalance={applyBalance}
      />
      </React.Suspense>
    );
  }

  const goHome = () => {
    startTransition(() => { setNavTab('home'); nav.goToOdds(); setSelectedDate('ALL'); });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const goSoccer = () => {
    startTransition(() => { setNavTab('soccer'); nav.goToOdds(); });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const activeTab = nav.showLiveOnly ? 'live' : nav.showResults ? 'results' : nav.currentLeague === ALL_LEAGUES ? navTab : 'soccer';

  return (
    <div className="min-h-screen bg-brand-bg text-brand-text flex flex-col font-sans selection:bg-brand-header selection:text-white pb-16 md:pb-0">
      {appUpdate.updateReady && (
        <button onClick={appUpdate.reload} className="fixed top-2 left-1/2 -translate-x-1/2 z-[60] flex items-center gap-2 bg-brand-yellow text-black text-xs font-bold rounded-full px-4 py-2 shadow-2xl">
          <span aria-hidden="true">⟳</span> {t('Version i ri — shtyp për ta përditësuar')}
        </button>
      )}
      <Navbar
        currentUser={currentUser}
        onLogout={handleLogout}
        onOpenAdmin={() => setShowAdmin(!showAdmin)}
        currentView={currentView}
        casinoEnabled={casinoAllowed}
        dogsEnabled={dogsAllowed}
        onNavigate={setCurrentView}
        activeTab={activeTab}
        onGoHome={goHome}
        onGoLive={nav.goToLive}
        onGoSoccer={goSoccer}
        onGoResults={nav.goToResults}
        resultsCount={views.resultsList.length}
        liveCount={views.liveMatches.length}
        onOpenMenu={() => setMenuDrawerOpen(true)}
      />

      <div className="flex-1 flex w-full pt-4 px-2 lg:px-4 gap-2 relative">
        {currentView === 'sports' && (
          <SportsSidebar
            currentLeague={nav.currentLeague}
            showLiveOnly={nav.showLiveOnly}
            showResults={nav.showResults}
            liveCount={views.liveMatches.length}
            resultsCount={views.resultsList.length}
            leaguesByCountry={views.leaguesByCountry}
            leagueText={views.leagueText}
            goToOdds={nav.goToOdds}
            goToLeague={nav.goToLeague}
            goToLive={nav.goToLive}
            goToResults={nav.goToResults}
            drawerOpen={menuDrawerOpen}
            onDrawerOpenChange={setMenuDrawerOpen}
          />
        )}

        <main ref={mainRef} className="flex-1 min-w-0 mb-20 md:mb-0">
          {showAdmin && currentUser.role === UserRole.AGENT ? (
            <React.Suspense fallback={<div className="p-6 text-brand-textMuted text-sm">…</div>}><AgentUsersPanel currentUser={currentUser} onBalanceChanged={applyBalance} /></React.Suspense>
          ) : casinoAllowed && currentView === 'casino' ? (
            <React.Suspense fallback={<div className="p-6 text-brand-textMuted text-sm">…</div>}><CasinoHub userBalance={currentUser.balance} userBalanceEur={currentUser.balanceEur ?? 0} accountCurrency={currentUser.accountCurrency ?? 'BOTH'} onSetBalance={applyBalance} /></React.Suspense>
          ) : dogsAllowed && currentView === 'dogs' ? (
            <React.Suspense fallback={<div className="p-6 text-brand-textMuted text-sm">…</div>}><Greyhounds userBalance={currentUser.balance} userBalanceEur={currentUser.balanceEur ?? 0} accountCurrency={currentUser.accountCurrency ?? 'BOTH'} onSetBalance={applyBalance} /></React.Suspense>
          ) : detailMatch ? (
            <MatchDetail
              // A full remount when the viewed match changes: otherwise the ticking clocks of
              // MatchDetail/LivePitch keep counting from the PREVIOUS match's minute.
              key={detailMatch.id}
              match={detailMatch}
              leagueLabel={views.leagueText(detailMatch.league)}
              onClose={nav.goBack}
              onBetClick={slip.toggleSelection}
              selectedIds={slip.selectedIds}
            />
          ) : nav.detailMatchId ? (
            // a match page is being opened (refresh): wait for it instead of flashing the home screen
            <div className="p-6 text-brand-textMuted text-sm text-center">…</div>
          ) : (
            <SportsbookHome
              currentLeague={nav.currentLeague}
              showLiveOnly={nav.showLiveOnly}
              showResults={nav.showResults}
              goToOdds={nav.goToOdds}
              goToLeague={nav.goToLeague}
              goToLive={nav.goToLive}
              goToResults={nav.goToResults}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              dateOptions={views.dateOptions}
              isLoading={feed.isLoading}
              loadError={feed.loadError}
              onRetry={() => feed.loadMatches()}
              favoriteTeams={favoriteTeams}
              favoriteList={views.favoriteList}
              leaguesByCountry={views.leaguesByCountry}
              liveMatches={views.liveMatches}
              liveLeagueSections={views.liveLeagueSections}
              resultsList={views.resultsList}
              resultsSections={views.resultsSections}
              featuredMatches={views.featuredMatches}
              todayMatches={views.todayMatches}
              upcomingByCountry={views.upcomingByCountry}
              visibleGroups={views.visibleGroups}
              hiddenRows={views.hiddenRows}
              dateFallbackActive={views.dateFallbackActive}
              onLoadMore={() => setRowBudget((n) => n + ROW_SLICE)}
              searchSuggestions={views.searchSuggestions}
              leagueText={views.leagueText}
              leagueLabel={views.leagueLabel}
              actions={rowActions}
              openMatchById={openMatchById}
            />
          )}
        </main>

        <SlipBlockedToast list={slip.blockedNotice?.list ?? null} onDismiss={slip.dismissBlockedNotice} />
        <BetAcceptedToast show={slip.betAccepted} onDismiss={slip.dismissBetAccepted} />

        {currentView === 'sports' && (
          <BetSlipPanels
            selections={slip.selections}
            myBets={myBets}
            userBalance={currentUser.balance}
            userBalanceEur={currentUser.balanceEur ?? 0}
            accountCurrency={currentUser.accountCurrency ?? 'BOTH'}
            betError={slip.betError}
            isMobileSlipOpen={nav.isMobileSlipOpen}
            onOpenMobileSlip={() => nav.setIsMobileSlipOpen(true)}
            onCloseMobileSlip={nav.goBack}
            onRemoveSelection={slip.removeSelection}
            onClearAll={slip.clearSelections}
            onPlaceBet={slip.placeBet}
            hasLiveSelection={slip.selections.some((sel) => feed.matches.some((m: any) => String(m.id) === String(sel.matchId) && m.isLive))}
          />
        )}
      </div>
    </div>
  );
};

export default App;
