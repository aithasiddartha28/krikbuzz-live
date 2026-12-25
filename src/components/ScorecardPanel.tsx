import React, { useEffect, useState } from 'react';
import type { InningsScorecard } from '../../shared/types';

interface ScorecardPanelProps {
  innings: InningsScorecard[];
  currentInnings: 1 | 2;
}

export const ScorecardPanel: React.FC<ScorecardPanelProps> = ({ innings, currentInnings }) => {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(currentInnings);

  useEffect(() => {
    if (!innings.some((i) => i.innings === selectedInnings)) {
      setSelectedInnings(currentInnings);
    }
  }, [innings, currentInnings, selectedInnings]);

  const card = innings.find((i) => i.innings === selectedInnings) || innings[0];

  if (!card) {
    return (
      <div className="rounded-2xl bg-[#0D1E25] border border-white/10 p-8 text-center text-sm text-slate-400">
        Scorecard will populate as soon as the first ball is bowled.
      </div>
    );
  }

  return (
    <section aria-label="Full match scorecard" className="space-y-5">
      {/* Innings Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0A171D] border border-white/10"
          role="tablist"
        >
          {innings.map((inn) => {
            const active = inn.innings === card.innings;
            return (
              <button
                key={inn.innings}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedInnings(inn.innings)}
                className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                  active ? 'bg-[#10B981] text-[#042318]' : 'text-slate-300 hover:text-white'
                }`}
              >
                {inn.battingTeam} · {inn.runs}/{inn.wickets} ({inn.oversDisplay})
              </button>
            );
          })}
        </div>

        <span className="font-mono text-xs text-slate-400 tabular-nums">
          Run Rate {card.runRate.toFixed(2)} · Legal Balls {card.legalBalls}
        </span>
      </div>

      {/* Batting Table */}
      <div className="rounded-2xl bg-[#0D1E25] border border-white/10 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-white">{card.battingTeam} Batting</h2>
          <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
            {card.runs}/{card.wickets} ({card.oversDisplay} ov)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/10 text-[11px] font-semibold text-slate-400">
                <th className="py-2.5 px-5">Batter</th>
                <th className="py-2.5 px-2 text-right font-mono">R</th>
                <th className="py-2.5 px-2 text-right font-mono">B</th>
                <th className="py-2.5 px-2 text-right font-mono">4s</th>
                <th className="py-2.5 px-2 text-right font-mono">6s</th>
                <th className="py-2.5 px-5 text-right font-mono">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8 text-sm">
              {card.batters.map((b) => (
                <tr key={b.name} className={b.isStriker ? 'bg-emerald-950/35' : undefined}>
                  <td className="py-3 px-5">
                    <div className="font-medium text-white">
                      {b.name}
                      {b.isStriker && (
                        <span className="ml-1 text-[#10B981] font-bold" aria-label="striker">
                          *
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400">{b.dismissal}</div>
                  </td>
                  <td className="py-3 px-2 text-right font-mono font-bold tabular-nums text-white">
                    {b.runs}
                  </td>
                  <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-400">
                    {b.balls}
                  </td>
                  <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-400">
                    {b.fours}
                  </td>
                  <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-400">
                    {b.sixes}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-400">
                    {b.strikeRate.toFixed(1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 bg-black/20 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>
            Extras: <strong className="font-mono text-white">{card.extras.total}</strong> (wd{' '}
            {card.extras.wides}, nb {card.extras.noBalls}, b {card.extras.byes}, lb{' '}
            {card.extras.legByes})
          </span>
          <span className="font-mono font-semibold text-white tabular-nums">
            Total {card.runs}/{card.wickets} ({card.oversDisplay} overs)
          </span>
        </div>
      </div>

      {/* Bowling Table */}
      <div className="rounded-2xl bg-[#0D1E25] border border-white/10 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/10">
          <h2 className="font-display text-lg font-bold text-white">{card.bowlingTeam} Bowling</h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/10 text-[11px] font-semibold text-slate-400">
                <th className="py-2.5 px-5">Bowler</th>
                <th className="py-2.5 px-2 text-right font-mono">O</th>
                <th className="py-2.5 px-2 text-right font-mono">M</th>
                <th className="py-2.5 px-2 text-right font-mono">R</th>
                <th className="py-2.5 px-2 text-right font-mono">W</th>
                <th className="py-2.5 px-5 text-right font-mono">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8 text-sm">
              {card.bowlers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 px-5 text-center text-xs text-slate-400">
                    No overs bowled yet.
                  </td>
                </tr>
              ) : (
                card.bowlers.map((bw) => (
                  <tr key={bw.name} className={bw.isCurrent ? 'bg-emerald-950/35' : undefined}>
                    <td className="py-3 px-5 font-medium text-white">
                      {bw.name}
                      {bw.isCurrent && <span className="ml-1 text-[#10B981] font-bold">*</span>}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-400">
                      {bw.overs}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-400">
                      {bw.maidens}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-400">
                      {bw.runs}
                    </td>
                    <td className="py-3 px-2 text-right font-mono font-bold tabular-nums text-red-400">
                      {bw.wickets}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-400">
                      {bw.economy.toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Fall of Wickets & Over-by-Over Runs */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="rounded-2xl bg-[#0D1E25] border border-white/10 p-5">
          <h3 className="font-display text-lg font-bold text-white mb-3">Fall of Wickets</h3>
          {card.fallOfWickets.length === 0 ? (
            <p className="text-xs text-slate-400">No wickets fallen in this innings yet.</p>
          ) : (
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-300">
              {card.fallOfWickets.map((fow) => (
                <span key={fow.wicketNumber} className="font-mono tabular-nums">
                  <strong className="text-white">
                    {fow.score}/{fow.wicketNumber}
                  </strong>{' '}
                  {fow.batter} ({fow.overLabel})
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#0D1E25] border border-white/10 p-5">
          <h3 className="font-display text-lg font-bold text-white mb-3">Over-by-Over Runs</h3>
          {card.overs.length === 0 ? (
            <p className="text-xs text-slate-400">Waiting for the first over...</p>
          ) : (
            <div className="space-y-2">
              {card.overs.map((ov) => (
                <div
                  key={ov.over}
                  className="flex items-center justify-between text-xs font-mono tabular-nums"
                >
                  <span className="text-slate-400">Over {ov.over}</span>
                  <div className="flex-1 mx-3 h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#10B981] rounded-full"
                      style={{ width: `${Math.min(100, (ov.runs / 24) * 100)}%` }}
                    />
                  </div>
                  <span className="text-white font-semibold">
                    {ov.runs} runs{ov.wickets > 0 ? ` · ${ov.wickets}W` : ''} · {ov.bucket}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
