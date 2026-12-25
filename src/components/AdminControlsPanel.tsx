import React, { useState } from 'react';
import { FastForward, Pause, Play, RotateCcw, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { MatchDetail } from '../../shared/types';

interface AdminControlsPanelProps {
  match: MatchDetail;
  token: string;
  onUpdated: () => void;
}

export const AdminControlsPanel: React.FC<AdminControlsPanelProps> = ({
  match,
  token,
  onUpdated,
}) => {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const trigger = async (action: string, label: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.simulate(match.id, { action }, token);
      if (res.ball) {
        setStatusMsg(
          `${label}: Seq #${res.ball.seq} (${res.ball.overLabel}) — ${res.ball.commentary}`
        );
      } else {
        setStatusMsg(`${label} applied cleanly.`);
      }
      onUpdated();
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Admin action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Admin match simulation controls"
      className="rounded-2xl bg-[#0D1E25] border border-white/10 p-5 space-y-4"
    >
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[#10B981]" aria-hidden="true" />
          <div>
            <h2 className="font-display text-xl font-bold text-white">
              Match Director Controls (Admin)
            </h2>
            <p className="text-xs text-slate-400">
              Server-enforced admin actions via POST /api/matches/{match.id}/simulate
            </p>
          </div>
        </div>
        <span className="font-mono text-xs text-slate-400">
          {match.isPaused ? 'Auto-Sim Paused' : 'Auto-Sim Active'}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger('ball', 'Bowled 1 delivery')}
          className="min-h-[44px] px-3 py-2 rounded-xl bg-[#10B981] text-[#042318] text-xs font-bold hover:bg-[#34D399] disabled:opacity-50 transition-colors"
        >
          Bowl 1 Ball
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger('over', 'Completed over')}
          className="min-h-[44px] px-3 py-2 rounded-xl bg-white text-[#0D1B1E] text-xs font-bold hover:bg-slate-200 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5"
        >
          <FastForward className="w-3.5 h-3.5" aria-hidden="true" />
          Complete Over
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger('six', 'Forced SIX')}
          className="min-h-[44px] px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-950/40 text-emerald-200 text-xs font-semibold hover:bg-emerald-900/60 disabled:opacity-50 transition-colors"
        >
          Bowl Six (6)
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger('four', 'Forced FOUR')}
          className="min-h-[44px] px-3 py-2 rounded-xl border border-sky-500/40 bg-sky-950/40 text-sky-200 text-xs font-semibold hover:bg-sky-900/60 disabled:opacity-50 transition-colors"
        >
          Bowl Four (4)
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger('wicket', 'Forced Wicket')}
          className="min-h-[44px] px-3 py-2 rounded-xl bg-[#DC2626] text-white text-xs font-bold hover:bg-[#B91C1C] disabled:opacity-50 transition-colors"
        >
          Bowl Wicket (W)
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger('wide', 'Forced Wide')}
          className="min-h-[44px] px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-950/35 text-amber-200 text-xs font-semibold hover:bg-amber-900/50 disabled:opacity-50 transition-colors"
        >
          Bowl Wide (Wd)
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void trigger(
              match.isPaused ? 'resume' : 'pause',
              match.isPaused ? 'Resumed auto-sim' : 'Paused auto-sim'
            )
          }
          className="min-h-[44px] px-3 py-2 rounded-xl border border-white/15 bg-white/5 text-white text-xs font-semibold hover:bg-white/10 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5"
        >
          {match.isPaused ? (
            <>
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Resume Auto-Sim
            </>
          ) : (
            <>
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              Pause Auto-Sim
            </>
          )}
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void trigger('reset', 'Started new cycle')}
          className="min-h-[44px] px-3 py-2 rounded-xl border border-white/15 bg-white/5 text-white text-xs font-semibold hover:bg-white/10 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          New Match Cycle
        </button>
      </div>

      {statusMsg && (
        <p
          role="status"
          className="text-xs text-slate-200 font-mono bg-[#09151B] px-3 py-2 rounded-lg border border-white/10"
        >
          {statusMsg}
        </p>
      )}
    </section>
  );
};
