import React, { useState } from 'react';
import { AlertCircle, RefreshCw, WifiOff } from 'lucide-react';
import { useLiveMatch } from './hooks/useLiveMatch';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { TopBar, type NavTab } from './components/TopBar';
import { ScoreboardHero } from './components/ScoreboardHero';
import { Stadium3DViewport } from './components/Stadium3DViewport';
import { LiveFeedPanel } from './components/LiveFeedPanel';
import { ScorecardPanel } from './components/ScorecardPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { FanChatPanel } from './components/FanChatPanel';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AdminControlsPanel } from './components/AdminControlsPanel';
import { AuthModal } from './components/AuthModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import type { AuthUser } from '../shared/types';

export function App() {
  const [matchId, setMatchId] = useState<string>('demo');
  const [activeTab, setActiveTab] = useState<NavTab>('feed');
  const [rightRailTab, setRightRailTab] = useState<'chat' | 'ask'>('chat');
  // Keep Bearer token strictly in React memory (never localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(false);

  const isOnline = useOnlineStatus();

  const {
    matches,
    matchDetail,
    chatMessages,
    leaderboard,
    myPredictions,
    loading,
    error,
    connectionState,
    replayNotice,
    wicketToast,
    isUsingOfflineCache,
    refreshMatch,
    refreshPredictions,
    testReconnectReplay,
  } = useLiveMatch(matchId, token, wicketAlertsEnabled);

  const handleSelectTab = (tab: NavTab) => {
    setActiveTab(tab);
    if (tab === 'chat' || tab === 'ask') {
      setRightRailTab(tab);
    }
  };

  const handleToggleWicketAlerts = async () => {
    if (wicketAlertsEnabled) {
      setWicketAlertsEnabled(false);
      return;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {
          // Proceed with in-app wicket alerts even if browser blocks Notification prompt
        }
      }
    }
    setWicketAlertsEnabled(true);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    if (activeTab === 'admin') setActiveTab('feed');
  };

  const desktopMainTab: 'feed' | 'scorecard' | 'predictions' | 'admin' =
    activeTab === 'scorecard' ||
    activeTab === 'predictions' ||
    (activeTab === 'admin' && user?.role === 'admin')
      ? activeTab
      : 'feed';

  const latestBall = matchDetail?.recentBalls[0] ?? null;

  const handleFocusStadium = () => {
    const el = document.getElementById('stadium-3d');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div id="top" className="min-h-screen bg-[#061015] text-[#F1F5F4] pb-20 lg:pb-12">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[#10B981] focus:text-[#042318] focus:text-sm focus:font-bold"
      >
        Skip to match centre
      </a>

      <TopBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onFocusStadium={handleFocusStadium}
        user={user}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
      />

      <main id="main-content" className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {/* Offline Mode Notice */}
        {!isOnline && (
          <div
            role="status"
            className="rounded-xl bg-amber-950/60 border border-amber-500/40 px-4 py-3 text-xs sm:text-sm text-amber-100 flex items-center gap-2.5"
          >
            <WifiOff className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>
              You are offline. Viewing the cached scorecard — live deliveries will automatically
              catch up once your connection returns.
            </span>
          </div>
        )}

        {/* Reconnect Catch-Up Replay Notice */}
        {replayNotice && (
          <div
            role="status"
            className="rounded-xl bg-emerald-950/60 border border-emerald-500/40 px-4 py-3 text-xs sm:text-sm text-emerald-100 flex items-center gap-2.5"
          >
            <RefreshCw className="w-4 h-4 text-[#10B981] shrink-0" aria-hidden="true" />
            <span>{replayNotice}</span>
          </div>
        )}

        {/* Live Wicket Alert Toast Banner */}
        {wicketToast && (
          <div
            role="alert"
            className="rounded-xl bg-[#DC2626] text-white px-4 py-3 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2 shadow-lg shadow-red-950/40"
          >
            <div>
              <strong className="font-display text-base tracking-wide mr-2">WICKET!</strong>
              <span>
                {wicketToast.dismissedBatter || wicketToast.batter} out (
                {wicketToast.wicketType || 'out'}) · {wicketToast.battingTeam}{' '}
                {wicketToast.totalRuns}/{wicketToast.totalWickets} ({wicketToast.oversDisplay} ov)
              </span>
            </div>
            <span className="font-mono text-xs opacity-90">Seq #{wicketToast.seq}</span>
          </div>
        )}

        {/* Loading State */}
        {loading && !matchDetail ? (
          <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Loading live match">
            <div className="h-[420px] rounded-2xl bg-[#07131A]" />
            <div className="h-52 rounded-2xl bg-[#0D1E25]" />
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8 h-96 rounded-2xl bg-[#0D1E25]" />
              <div className="lg:col-span-4 h-96 rounded-2xl bg-[#0D1E25]" />
            </div>
          </div>
        ) : error && !matchDetail ? (
          <div
            role="alert"
            className="rounded-2xl bg-[#0D1E25] border border-white/10 p-8 text-center max-w-lg mx-auto my-12"
          >
            <AlertCircle className="w-8 h-8 text-red-400 mx-auto" aria-hidden="true" />
            <h2 className="mt-3 font-display text-2xl font-bold text-white">
              Unable to reach live match feed
            </h2>
            <p className="mt-1.5 text-sm text-slate-400">{error}</p>
            <button
              type="button"
              onClick={() => void refreshMatch()}
              className="mt-5 min-h-[44px] px-5 py-2 rounded-xl bg-[#10B981] text-[#042318] text-sm font-bold hover:bg-[#34D399] transition-colors"
            >
              Retry Connection
            </button>
          </div>
        ) : matchDetail ? (
          <>
            {/* Interactive 3D Live Cricket Stadium (above the fold) */}
            <Stadium3DViewport
              key={matchDetail.id}
              matchId={matchDetail.id}
              matchTitle={matchDetail.title}
              battingTeam={matchDetail.battingTeam}
              venue={matchDetail.venue}
              latestBall={matchDetail.id === matchId ? latestBall : null}
              recentBalls={matchDetail.id === matchId ? matchDetail.recentBalls : []}
            />

            {/* Flagship Broadcast Scoreboard Hero */}
            <ScoreboardHero
              matches={matches.length > 0 ? matches : [matchDetail]}
              activeMatchId={matchId}
              onSelectMatch={setMatchId}
              match={matchDetail}
              connectionState={connectionState}
              isUsingOfflineCache={isUsingOfflineCache}
              wicketAlertsEnabled={wicketAlertsEnabled}
              onToggleWicketAlerts={() => void handleToggleWicketAlerts()}
              onTestReconnect={testReconnectReplay}
            />

            {/* Main 12-Column Broadcast Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Primary Stage (Left 8 columns on desktop) */}
              <div className="lg:col-span-8 space-y-5">
                {/* Desktop Segmented View Switcher */}
                <div
                  className="hidden lg:inline-flex items-center gap-1 p-1 rounded-xl bg-[#0A171D] border border-white/10"
                  role="tablist"
                  aria-label="Match centre views"
                >
                  {(
                    [
                      { id: 'feed', label: 'Ball-by-Ball Feed' },
                      { id: 'scorecard', label: 'Full Scorecard' },
                      { id: 'predictions', label: 'Predictions & Leaderboard' },
                      ...(user?.role === 'admin' ? [{ id: 'admin', label: 'Admin Desk' }] : []),
                    ] as Array<{ id: 'feed' | 'scorecard' | 'predictions' | 'admin'; label: string }>
                  ).map((t) => {
                    const selected = desktopMainTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setActiveTab(t.id)}
                        className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                          selected
                            ? 'bg-[#10B981] text-[#042318]'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {/* Content Views */}
                <div
                  className={
                    activeTab === 'feed' ||
                    (desktopMainTab === 'feed' && (activeTab === 'chat' || activeTab === 'ask'))
                      ? 'block'
                      : 'hidden'
                  }
                >
                  <div className={activeTab === 'chat' || activeTab === 'ask' ? 'hidden lg:block' : 'block'}>
                    <LiveFeedPanel
                      balls={matchDetail.recentBalls}
                      inningsSummaries={matchDetail.inningsSummaries}
                    />
                  </div>
                </div>

                <div className={activeTab === 'scorecard' ? 'block' : 'hidden'}>
                  <ScorecardPanel
                    innings={matchDetail.innings}
                    currentInnings={matchDetail.currentInnings}
                  />
                </div>

                <div className={activeTab === 'predictions' ? 'block' : 'hidden'}>
                  <PredictionsPanel
                    match={matchDetail}
                    user={user}
                    token={token}
                    leaderboard={leaderboard}
                    myPredictions={myPredictions}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onPredictionSubmitted={refreshPredictions}
                  />
                </div>

                {user?.role === 'admin' && token && (
                  <div className={activeTab === 'admin' ? 'block' : 'hidden'}>
                    <AdminControlsPanel
                      match={matchDetail}
                      token={token}
                      onUpdated={refreshMatch}
                    />
                  </div>
                )}

                {/* Mobile-Only Chat & Ask Views */}
                <div className={activeTab === 'chat' ? 'block lg:hidden' : 'hidden'}>
                  <FanChatPanel
                    matchId={matchDetail.id}
                    messages={chatMessages}
                    user={user}
                    token={token}
                    onOpenAuth={() => setAuthModalOpen(true)}
                  />
                </div>

                <div className={activeTab === 'ask' ? 'block lg:hidden' : 'hidden'}>
                  <AskMatchPanel matchId={matchDetail.id} />
                </div>
              </div>

              {/* Desktop Right Rail (4 columns) */}
              <aside className="hidden lg:block lg:col-span-4 space-y-4 sticky top-20">
                <div
                  className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0A171D] border border-white/10"
                  role="tablist"
                  aria-label="Interactive match tools"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightRailTab === 'chat'}
                    onClick={() => setRightRailTab('chat')}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                      rightRailTab === 'chat'
                        ? 'bg-[#10B981] text-[#042318]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Fan Chat ({chatMessages.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightRailTab === 'ask'}
                    onClick={() => setRightRailTab('ask')}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                      rightRailTab === 'ask'
                        ? 'bg-[#10B981] text-[#042318]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Ask the Match
                  </button>
                </div>

                {rightRailTab === 'chat' ? (
                  <FanChatPanel
                    matchId={matchDetail.id}
                    messages={chatMessages}
                    user={user}
                    token={token}
                    onOpenAuth={() => setAuthModalOpen(true)}
                  />
                ) : (
                  <AskMatchPanel matchId={matchDetail.id} />
                )}
              </aside>
            </div>
          </>
        ) : null}
      </main>

      <MobileBottomNav activeTab={activeTab} onSelectTab={handleSelectTab} />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(newToken, newUser) => {
          setToken(newToken);
          setUser(newUser);
        }}
      />
    </div>
  );
}

export default App;
