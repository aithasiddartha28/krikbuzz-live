import React from 'react';
import { Award } from 'lucide-react';
import type { BallEvent, InningsSummaryData } from '../../shared/types';

interface LiveFeedPanelProps {
  balls: BallEvent[];
  inningsSummaries: InningsSummaryData[];
}

function getFeedBallStyle(ball: BallEvent): { label: string; badgeClass: string } {
  if (ball.isWicket) {
    return { label: 'W', badgeClass: 'bg-[#DC2626] text-white' };
  }
  if (ball.extraType === 'wide') {
    return {
      label: ball.runs > 1 ? `${ball.runs}Wd` : 'Wd',
      badgeClass: 'bg-amber-500/20 text-amber-200 border border-amber-400/40',
    };
  }
  if (ball.extraType === 'noball') {
    return {
      label: ball.batsmanRuns > 0 ? `${ball.runs}Nb` : 'Nb',
      badgeClass: 'bg-amber-500/20 text-amber-200 border border-amber-400/40',
    };
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return {
      label: `${ball.runs}${ball.extraType === 'bye' ? 'B' : 'Lb'}`,
      badgeClass: 'bg-white/10 text-slate-200 border border-white/15',
    };
  }
  if (ball.batsmanRuns === 6) {
    return { label: '6', badgeClass: 'bg-[#10B981] text-[#042318]' };
  }
  if (ball.batsmanRuns === 4) {
    return { label: '4', badgeClass: 'bg-[#0EA5E9] text-[#042233]' };
  }
  return {
    label: String(ball.batsmanRuns),
    badgeClass: 'bg-white/10 text-slate-100',
  };
}

export const LiveFeedPanel: React.FC<LiveFeedPanelProps> = ({ balls, inningsSummaries }) => {
  return (
    <div className="space-y-5">
      {/* G2: AI Innings Summaries with 3 Highlights */}
      {inningsSummaries.length > 0 && (
        <div className="space-y-4">
          {inningsSummaries.map((summary) => (
            <section
              key={`${summary.cycle}-${summary.innings}`}
              aria-label={`Innings ${summary.innings} AI summary`}
              className="rounded-2xl bg-[#0D1E25] border border-white/10 p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                  <h2 className="font-display text-xl font-bold tracking-tight text-white">
                    Innings {summary.innings} Summary · {summary.battingTeam}
                  </h2>
                </div>
                <span className="font-mono text-sm font-semibold tabular-nums text-emerald-300">
                  {summary.scoreLine}
                </span>
              </div>
              <p className="mt-3 text-sm text-slate-200 leading-relaxed">{summary.summary}</p>
              <ol className="mt-3 space-y-2">
                {summary.highlights.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 text-sm text-slate-300">
                    <span className="font-mono text-xs font-bold text-[#10B981] mt-0.5 tabular-nums">
                      0{idx + 1}.
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}

      {/* Ball-by-Ball Commentary Stream */}
      <section
        aria-label="Ball-by-ball commentary"
        className="rounded-2xl bg-[#0D1E25] border border-white/10 overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-white">
              Ball-by-Ball Commentary
            </h2>
            <p className="text-xs text-slate-400">
              Instant score updates with grounded AI commentary streamed per delivery
            </p>
          </div>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            {balls.length} recent deliveries
          </span>
        </div>

        {balls.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            Waiting for the first delivery of the innings...
          </div>
        ) : (
          <ul className="divide-y divide-white/8" aria-live="polite">
            {balls.map((ball) => {
              const style = getFeedBallStyle(ball);
              const isEndOfOver = ball.legalBall && ball.ballInOver === 6;

              return (
                <li
                  key={ball.seq}
                  className={`px-5 py-4 transition-colors ${
                    ball.isWicket
                      ? 'bg-red-950/35'
                      : ball.batsmanRuns === 6
                        ? 'bg-emerald-950/35'
                        : ball.batsmanRuns === 4
                          ? 'bg-sky-950/25'
                          : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-start gap-4">
                    <div className="flex flex-col items-center shrink-0 w-12">
                      <span className="font-mono text-xs font-semibold text-slate-400 tabular-nums">
                        {ball.overLabel}
                      </span>
                      <span
                        className={`mt-1.5 inline-flex items-center justify-center min-w-[34px] h-7 px-1.5 rounded-lg font-mono text-xs font-bold tabular-nums ${style.badgeClass}`}
                      >
                        {style.label}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                        <span className="font-semibold text-white">
                          {ball.bowler} to {ball.batter}
                        </span>
                        <span className="font-mono tabular-nums">
                          {ball.battingTeam} {ball.totalRuns}/{ball.totalWickets} · Seq #{ball.seq}
                        </span>
                      </div>

                      <p className="mt-1.5 text-sm text-slate-200 leading-relaxed">
                        {ball.commentary}
                      </p>

                      {isEndOfOver && (
                        <div className="mt-3 pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 font-mono tabular-nums">
                          <span className="font-semibold text-emerald-300">
                            End of Over {ball.over} (Innings {ball.innings})
                          </span>
                          <span>
                            Score {ball.totalRuns}/{ball.totalWickets} · RR {ball.runRate.toFixed(2)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
