import React from 'react';
import { Bell, BellOff, RefreshCw, WifiOff } from 'lucide-react';
import type { BallEvent, MatchDetail, MatchSummary } from '../../shared/types';
import type { ConnectionState } from '../hooks/useLiveMatch';
import { PWAInstallButton } from './PWAInstallButton';

interface ScoreboardHeroProps {
  matches: MatchSummary[];
  activeMatchId: string;
  onSelectMatch: (id: string) => void;
  match: MatchDetail;
  connectionState: ConnectionState;
  isUsingOfflineCache: boolean;
  wicketAlertsEnabled: boolean;
  onToggleWicketAlerts: () => void;
  onTestReconnect: () => void;
}

export function getBallChipStyle(
  ball: Pick<BallEvent, 'isWicket' | 'extraType' | 'batsmanRuns' | 'runs'>
): {
  label: string;
  classes: string;
} {
  if (ball.isWicket) {
    return {
      label: 'W',
      classes: 'bg-[#DC2626] text-white border-[#F87171]/60 shadow-sm shadow-red-900/40',
    };
  }
  if (ball.extraType === 'wide') {
    return {
      label: ball.runs > 1 ? `${ball.runs}Wd` : 'Wd',
      classes: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    };
  }
  if (ball.extraType === 'noball') {
    return {
      label: ball.batsmanRuns > 0 ? `${ball.runs}Nb` : 'Nb',
      classes: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    };
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return {
      label: `${ball.runs}${ball.extraType === 'bye' ? 'B' : 'Lb'}`,
      classes: 'bg-white/10 text-slate-200 border-white/20',
    };
  }
  if (ball.batsmanRuns === 6) {
    return {
      label: '6',
      classes: 'bg-[#10B981] text-[#032418] border-emerald-300/70 shadow-sm shadow-emerald-900/50',
    };
  }
  if (ball.batsmanRuns === 4) {
    return {
      label: '4',
      classes: 'bg-[#0EA5E9] text-[#031F2F] border-sky-300/70 shadow-sm shadow-sky-900/40',
    };
  }
  return {
    label: String(ball.batsmanRuns),
    classes: 'bg-white/8 text-slate-100 border-white/15',
  };
}

export const ScoreboardHero: React.FC<ScoreboardHeroProps> = ({
  matches,
  activeMatchId,
  onSelectMatch,
  match,
  connectionState,
  isUsingOfflineCache,
  wicketAlertsEnabled,
  onToggleWicketAlerts,
  onTestReconnect,
}) => {
  const { scoreSummary } = match;
  const activeBatters = match.activeBatters;
  const currentBowler = match.currentBowler;

  return (
    <section
      aria-label="Live match scoreboard"
      className="rounded-2xl bg-gradient-to-br from-[#0D2129] via-[#0A1A20] to-[#081519] border border-white/12 text-white p-4 sm:p-6 shadow-xl"
    >
      {/* Match Selector & Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
        <div
          className="flex items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/10"
          role="tablist"
          aria-label="Live matches"
        >
          {matches.map((m) => {
            const selected = m.id === activeMatchId;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectMatch(m.id)}
                className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                  selected
                    ? 'bg-[#10B981] text-[#042318]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {m.team1Short} vs {m.team2Short}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleWicketAlerts}
            aria-pressed={wicketAlertsEnabled}
            className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
              wicketAlertsEnabled
                ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                : 'bg-white/8 text-slate-200 border border-white/12 hover:bg-white/15'
            }`}
          >
            {wicketAlertsEnabled ? (
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {wicketAlertsEnabled ? 'Wicket Alerts On' : 'Wicket Alerts'}
          </button>

          <button
            type="button"
            onClick={onTestReconnect}
            title="Disconnect WebSocket for 6 seconds and verify ordered reconnect catch-up replay"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium bg-white/8 border border-white/12 text-slate-200 hover:bg-white/15 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Test Catch-Up
          </button>

          <PWAInstallButton />
        </div>
      </div>

      {/* Quiet Editorial Match Line */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold text-white">{match.title}</span>
          <span aria-hidden="true">·</span>
          <span>{match.venue}</span>
          <span aria-hidden="true">·</span>
          <span>Innings {match.currentInnings} of 2</span>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          {connectionState === 'offline' || isUsingOfflineCache ? (
            <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
              <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
              Offline Cached Scorecard
            </span>
          ) : connectionState === 'reconnecting' ? (
            <span className="text-amber-300 font-medium">Reconnecting · Catching up</span>
          ) : match.isPaused ? (
            <span className="text-amber-300 font-medium">Paused by Admin</span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              Live WebSocket · Ball #{match.lastSeq}
            </span>
          )}
        </div>
      </div>

      {/* Main Broadcast Score Grid */}
      <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
        {/* Primary Score Anchor */}
        <div className="lg:col-span-5" aria-live="polite" aria-atomic="true">
          <p className="text-xs font-semibold text-emerald-300 tracking-wide">
            {match.battingTeam} Batting
          </p>
          <div className="mt-1 flex items-baseline gap-3">
            <h1 className="font-display text-5xl sm:text-6xl font-bold tracking-tight tabular-nums leading-none text-white">
              {scoreSummary.runs}/{scoreSummary.wickets}
            </h1>
            <span className="font-mono text-lg sm:text-xl text-slate-300 tabular-nums">
              ({scoreSummary.oversDisplay} / {match.oversPerInnings} ov)
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-300 font-mono tabular-nums">
            <span>CRR {scoreSummary.runRate.toFixed(2)}</span>
            {match.firstInningsScore && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {match.team1Short} {match.firstInningsScore.runs}/{match.firstInningsScore.wickets}
                </span>
              </>
            )}
            {match.target !== null && match.status !== 'completed' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300 font-semibold">
                  Need {scoreSummary.runsNeeded} off {scoreSummary.ballsRemaining} balls
                  {scoreSummary.requiredRunRate !== null
                    ? ` (RRR ${scoreSummary.requiredRunRate.toFixed(2)})`
                    : ''}
                </span>
              </>
            )}
          </div>

          {match.resultText ? (
            <p className="mt-3 text-sm font-semibold text-emerald-300">
              {match.resultText} — Next live match cycle starting shortly
            </p>
          ) : (
            <p className="mt-2 text-xs text-slate-400">{match.toss}</p>
          )}
        </div>

        {/* Crease Batters & Current Bowler */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 lg:pt-0 border-t lg:border-t-0 lg:border-l border-white/10 lg:pl-6">
          <div>
            <p className="text-[11px] font-medium text-slate-400 mb-2">At the Crease</p>
            <div className="space-y-2">
              {activeBatters.length > 0 ? (
                activeBatters.map((b) => (
                  <div key={b.name} className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium text-white truncate">
                      {b.name}
                      {b.isStriker && (
                        <span className="ml-1 text-emerald-400" aria-label="on strike">
                          *
                        </span>
                      )}
                    </span>
                    <span className="font-mono text-xs sm:text-sm tabular-nums text-slate-200 shrink-0">
                      <strong className="text-white">{b.runs}</strong>
                      <span className="text-slate-400">({b.balls})</span>
                      <span className="text-slate-500 ml-2 text-[11px]">
                        SR {b.strikeRate.toFixed(0)}
                      </span>
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-slate-400">Waiting for batters to take guard...</p>
              )}
            </div>
          </div>

          <div>
            <p className="text-[11px] font-medium text-slate-400 mb-2">Current Bowler</p>
            {currentBowler ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium text-white truncate">{currentBowler.name}</span>
                  <span className="font-mono text-xs sm:text-sm tabular-nums text-white shrink-0">
                    {currentBowler.wickets}/{currentBowler.runs}
                  </span>
                </div>
                <p className="font-mono text-xs text-slate-400 tabular-nums">
                  {currentBowler.overs} ov · {currentBowler.maidens} M · Econ{' '}
                  {currentBowler.economy.toFixed(2)}
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Opening over ready...</p>
            )}
          </div>
        </div>
      </div>

      {/* This Over Ball-by-Ball Strip */}
      <div className="mt-5 pt-4 border-t border-white/10 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-400 mr-1 whitespace-nowrap">
          Over {match.thisOverBalls[0]?.over ?? match.currentOver}:
        </span>
        {match.thisOverBalls.length > 0 ? (
          match.thisOverBalls.map((ball) => {
            const chip = getBallChipStyle(ball);
            return (
              <span
                key={ball.seq}
                title={`Over ${ball.overLabel}: ${ball.commentary}`}
                className={`inline-flex items-center justify-center min-w-[32px] h-7 px-1.5 rounded-lg border font-mono text-xs font-bold tabular-nums ${chip.classes}`}
              >
                {chip.label}
              </span>
            );
          })
        ) : (
          <span className="text-xs text-slate-400">New over about to begin</span>
        )}
      </div>
    </section>
  );
};
