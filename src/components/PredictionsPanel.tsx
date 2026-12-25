import React, { useEffect, useState } from 'react';
import { CheckCircle2, Lock, Trophy } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type {
  AuthUser,
  LeaderboardEntry,
  MatchDetail,
  PredictionBucket,
  PredictionRecord,
} from '../../shared/types';

interface PredictionsPanelProps {
  match: MatchDetail;
  user: AuthUser | null;
  token: string | null;
  leaderboard: LeaderboardEntry[];
  myPredictions: PredictionRecord[];
  onOpenAuth: () => void;
  onPredictionSubmitted: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Tight bowling' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady scoring' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

export const PredictionsPanel: React.FC<PredictionsPanelProps> = ({
  match,
  user,
  token,
  leaderboard,
  myPredictions,
  onOpenAuth,
  onPredictionSubmitted,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setFeedback(null);
  }, [match.id]);

  const targetOver = match.nextPredictableOver;
  const targetInnings = match.currentInnings;

  const existingForNextOver =
    targetOver !== null
      ? myPredictions.find(
          (p) => p.cycle === match.cycle && p.innings === targetInnings && p.over === targetOver
        )
      : undefined;

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    if (targetOver === null) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      await api.submitPrediction(
        match.id,
        { innings: targetInnings, over: targetOver, bucket },
        token
      );
      setFeedback({
        type: 'ok',
        text: `Locked in "${bucket}" for Innings ${targetInnings}, Over ${targetOver}.`,
      });
      onPredictionSubmitted();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to submit prediction.';
      setFeedback({ type: 'error', text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Next Over Predictor Card */}
      <section
        aria-label="Over runs prediction"
        className="rounded-2xl bg-[#0D1E25] border border-white/10 p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-white/10">
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-white">
              Predict Next Over Runs
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              10 pts for exact bucket · 3 pts for adjacent bucket · Locked when the over begins
            </p>
          </div>
          {targetOver !== null ? (
            <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums">
              Innings {targetInnings} · Over {targetOver} Open
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-slate-400">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Final Over Locked
            </span>
          )}
        </div>

        <div className="mt-4">
          {!user ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
              <p className="text-sm text-slate-300">
                Sign in to predict runs for Over {targetOver ?? match.currentOver} and climb the
                live match leaderboard.
              </p>
              <button
                type="button"
                onClick={onOpenAuth}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#10B981] text-[#042318] text-sm font-bold hover:bg-[#34D399] transition-colors whitespace-nowrap shrink-0"
              >
                Sign In to Predict
              </button>
            </div>
          ) : targetOver === null ? (
            <p className="text-sm text-slate-300 py-2">
              All overs in Innings {targetInnings} have already started. New prediction windows
              will open as soon as the next innings begins.
            </p>
          ) : existingForNextOver ? (
            <div className="flex items-center gap-3 py-3 px-4 rounded-xl bg-emerald-950/50 border border-emerald-500/35 text-sm text-white">
              <CheckCircle2 className="w-5 h-5 text-[#10B981] shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  Prediction locked:{' '}
                  <span className="font-mono text-emerald-300">{existingForNextOver.bucket}</span>{' '}
                  runs in Over {targetOver}
                </p>
                <p className="text-xs text-slate-300 mt-0.5">
                  One prediction per fan per over. Points will be awarded automatically when Over{' '}
                  {targetOver} finishes.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3">
              {BUCKETS.map((b) => (
                <button
                  key={b.value}
                  type="button"
                  disabled={submitting}
                  onClick={() => void handlePredict(b.value)}
                  className="min-h-[68px] p-3 rounded-xl border border-white/15 bg-white/5 hover:border-[#10B981] hover:bg-emerald-950/50 active:scale-[0.98] transition-all text-left disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                >
                  <div className="font-mono text-base sm:text-lg font-bold text-white tabular-nums">
                    {b.label}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">{b.hint}</div>
                </button>
              ))}
            </div>
          )}

          {feedback && (
            <p
              role="status"
              className={`mt-3 text-xs font-medium ${
                feedback.type === 'ok' ? 'text-emerald-300' : 'text-red-400'
              }`}
            >
              {feedback.text}
            </p>
          )}
        </div>

        {/* User's Recent Predictions in Current Match Cycle */}
        {user && myPredictions.length > 0 && (
          <div className="mt-5 pt-4 border-t border-white/10">
            <h3 className="text-xs font-semibold text-slate-400 mb-2.5">
              Your Predictions (Cycle {match.cycle})
            </h3>
            <div className="divide-y divide-white/8">
              {myPredictions.slice(0, 6).map((p) => (
                <div
                  key={p.id}
                  className="py-2 flex items-center justify-between gap-2 text-xs font-mono tabular-nums"
                >
                  <span className="text-slate-200">
                    Inn {p.innings} · Over {p.over} · Picked <strong className="text-white">{p.bucket}</strong>
                  </span>
                  {p.scored ? (
                    <span
                      className={
                        p.pointsAwarded === 10
                          ? 'text-emerald-300 font-bold'
                          : p.pointsAwarded === 3
                            ? 'text-amber-300 font-semibold'
                            : 'text-slate-400'
                      }
                    >
                      Actual {p.actualRuns} ({p.actualBucket}) · +{p.pointsAwarded} pts
                    </span>
                  ) : (
                    <span className="text-slate-400">Awaiting over completion</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Live Match Leaderboard */}
      <section
        aria-label="Live predictions leaderboard"
        className="rounded-2xl bg-[#0D1E25] border border-white/10 overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" aria-hidden="true" />
            <h2 className="font-display text-xl font-bold tracking-tight text-white">
              Live Leaderboard
            </h2>
          </div>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            {leaderboard.length} ranked fans
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            No scored predictions yet. Lock in a bucket for the next over to get on the board!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] font-semibold text-slate-400">
                  <th className="py-2.5 px-5 font-mono">#</th>
                  <th className="py-2.5 px-3">Fan</th>
                  <th className="py-2.5 px-3 text-right font-mono">Exact</th>
                  <th className="py-2.5 px-3 text-right font-mono">Close</th>
                  <th className="py-2.5 px-5 text-right font-mono">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8 text-sm">
                {leaderboard.map((entry) => {
                  const isMe = user?.id === entry.userId;
                  return (
                    <tr key={entry.userId} className={isMe ? 'bg-emerald-950/35' : undefined}>
                      <td className="py-3 px-5 font-mono font-bold tabular-nums text-slate-400">
                        {entry.rank}
                      </td>
                      <td className="py-3 px-3 font-medium text-white">
                        {entry.name}
                        {isMe && (
                          <span className="ml-1.5 text-xs text-emerald-300 font-semibold">
                            (You)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-400">
                        {entry.correctCount}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-400">
                        {entry.adjacentCount}
                      </td>
                      <td className="py-3 px-5 text-right font-mono font-bold tabular-nums text-emerald-300">
                        {entry.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
