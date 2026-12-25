import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  Moon,
  RotateCcw,
  Sun,
  Sunset,
} from 'lucide-react';
import type { BallEvent } from '../../shared/types';
import {
  StadiumSceneController,
  type CameraPreset,
  type LightingPreset,
} from './stadium/StadiumScene';

interface Stadium3DViewportProps {
  matchId: string;
  matchTitle: string;
  battingTeam?: string;
  venue: string;
  latestBall: BallEvent | null;
  recentBalls: BallEvent[];
}

export const Stadium3DViewport: React.FC<Stadium3DViewportProps> = ({
  matchId,
  matchTitle,
  battingTeam = '',
  venue,
  latestBall,
  recentBalls,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<StadiumSceneController | null>(null);
  const lastTriggeredSeqRef = useRef<number>(-1);

  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('aerial');
  const [lightingPreset, setLightingPreset] = useState<LightingPreset>('night');
  const [controlsOpen, setControlsOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Initialize Three.js scene once in an isolated container
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    try {
      const controller = new StadiumSceneController(
        container,
        () => {
          setWebglUnavailable(true);
        },
        matchTitle,
        matchId,
        battingTeam
      );
      controllerRef.current = controller;

      // Remember latest ball sequence so only genuinely new deliveries trigger live animations
      if (recentBalls.length > 0) {
        lastTriggeredSeqRef.current = recentBalls[0].seq;
        controller.setLastPlayedBall(recentBalls[0]);
      }

      const handleKey = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (e.key.toLowerCase() === 'h') {
          setControlsOpen((v) => !v);
        } else if (e.key === 'Escape') {
          setIsFullscreen(false);
        }
      };
      window.addEventListener('keydown', handleKey);

      return () => {
        window.removeEventListener('keydown', handleKey);
        controller.dispose();
        controllerRef.current = null;
      };
    } catch (err) {
      console.error('Failed to initialize 3D stadium scene:', err);
      setWebglError(err instanceof Error ? err.message : 'WebGL initialization failed');
      setWebglUnavailable(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Play every new live WebSocket ball inside the 3D stadium without recreating the canvas
  useEffect(() => {
    if (!latestBall || !controllerRef.current) return;
    if (latestBall.seq <= lastTriggeredSeqRef.current) return;
    lastTriggeredSeqRef.current = latestBall.seq;
    controllerRef.current.triggerBallVisual(latestBall, false);
  }, [latestBall]);

  const handleCamera = (preset: CameraPreset) => {
    setCameraPreset(preset);
    controllerRef.current?.setCameraPreset(preset);
  };

  const handleLighting = (preset: LightingPreset) => {
    setLightingPreset(preset);
    controllerRef.current?.applyLightingPreset(preset);
  };

  const shotLabel = latestBall
    ? latestBall.isWicket
      ? 'WICKET!'
      : latestBall.batsmanRuns === 6
        ? 'SIX!'
        : latestBall.batsmanRuns === 4
          ? 'FOUR!'
          : latestBall.extraType === 'wide'
            ? 'WIDE'
            : latestBall.extraType === 'noball'
              ? 'NO BALL'
              : `${latestBall.runs} run${latestBall.runs === 1 ? '' : 's'}`
    : 'Live 3D Arena';

  const shotAccent = latestBall
    ? latestBall.isWicket
      ? '#EF4444'
      : latestBall.batsmanRuns === 6
        ? '#10B981'
        : latestBall.batsmanRuns === 4
          ? '#38BDF8'
          : '#E2E8F0'
    : '#34D399';

  return (
    <section
      id="stadium-3d"
      aria-label="Interactive 3D cricket stadium"
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#07131A]'
          : 'relative scroll-mt-20 rounded-2xl overflow-hidden bg-[#07131A] border border-white/12 shadow-xl'
      }
    >
      {/* Dedicated WebGL Mount Container */}
      <div
        className={
          isFullscreen
            ? 'relative w-full h-full'
            : 'relative w-full h-[340px] sm:h-[420px] lg:h-[460px]'
        }
      >
        {webglUnavailable ? (
          <div className="w-full h-full flex flex-col items-center justify-center text-center px-6 bg-gradient-to-b from-[#0A1E24] to-[#0D1B1E] text-white">
            <p className="font-display text-2xl font-bold tracking-tight">{matchTitle}</p>
            <p className="mt-1 text-xs text-slate-300">
              {venue} · WebGL 3D view is unavailable on this browser device.
            </p>
            {webglError && (
              <p className="mt-2 font-mono text-[11px] text-slate-400 max-w-md break-words">
                {webglError}
              </p>
            )}
          </div>
        ) : (
          <div
            ref={mountRef}
            className="w-full h-full cursor-grab active:cursor-grabbing"
          />
        )}

        {/* Minimal Top-Left Live Shot Overlay (solid translucent surface, zero backdrop-filter over WebGL) */}
        <div className="pointer-events-none absolute top-3.5 left-3.5 z-10 max-w-[70%] rounded-xl px-3.5 py-2 bg-[#07131A]/88 border border-white/12 text-white">
          <div className="flex items-center gap-2 text-[11px] text-slate-300">
            <span className="font-semibold text-white">Interactive 3D Stadium</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{venue}</span>
          </div>
          {latestBall && (
            <div className="mt-1 flex items-baseline gap-2.5">
              <span
                className="font-display text-xl font-bold leading-none tracking-wide"
                style={{ color: shotAccent }}
              >
                {shotLabel}
              </span>
              <span className="font-mono text-[11px] text-slate-200 tabular-nums truncate">
                {latestBall.overLabel} · {latestBall.batter}
              </span>
            </div>
          )}
          <p className="mt-0.5 text-[10px] text-slate-400 hidden sm:block">
            Drag to rotate · Scroll to zoom
          </p>
        </div>

        {/* Unified Collapsible Bottom Control Dock (Zero Center Occlusion) */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 max-w-[94%] flex flex-col items-center">
          <button
            type="button"
            onClick={() => setControlsOpen((v) => !v)}
            className="mb-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-t-lg bg-[#07131A]/90 border border-b-0 border-white/15 text-[11px] font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap"
          >
            {controlsOpen ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                Hide Controls
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                3D Controls
              </>
            )}
          </button>

          {controlsOpen && (
            <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl px-3 py-2 bg-[#07131A]/92 border border-white/15 shadow-lg">
              {/* Camera Angle Switcher */}
              <div className="inline-flex items-center gap-0.5 pr-2 border-r border-white/12">
                <Camera className="w-3.5 h-3.5 text-slate-400 mr-1 hidden sm:block" aria-hidden="true" />
                {(
                  [
                    { id: 'aerial', label: 'Aerial' },
                    { id: 'bowler', label: 'Bowler' },
                    { id: 'batter', label: 'Batter' },
                    { id: 'orbit', label: 'Orbit' },
                  ] as Array<{ id: CameraPreset; label: string }>
                ).map((c) => {
                  const active = cameraPreset === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleCamera(c.id)}
                      className={`min-h-[30px] px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#0E7C47] text-white'
                          : 'text-slate-300 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>

              {/* Lighting Mood Switcher */}
              <div className="inline-flex items-center gap-0.5 pr-2 border-r border-white/12">
                <button
                  type="button"
                  onClick={() => handleLighting('night')}
                  title="Floodlight Night"
                  aria-label="Floodlight night lighting"
                  className={`min-h-[30px] px-2 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                    lightingPreset === 'night'
                      ? 'bg-white text-[#0D1B1E]'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Moon className="w-3 h-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Night</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleLighting('golden')}
                  title="Golden Hour"
                  aria-label="Golden hour lighting"
                  className={`min-h-[30px] px-2 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                    lightingPreset === 'golden'
                      ? 'bg-amber-400 text-[#0D1B1E]'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Sunset className="w-3 h-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Dusk</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleLighting('day')}
                  title="Clear Daylight"
                  aria-label="Daylight lighting"
                  className={`min-h-[30px] px-2 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                    lightingPreset === 'day'
                      ? 'bg-sky-200 text-[#0D1B1E]'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Sun className="w-3 h-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Day</span>
                </button>
              </div>

              {/* Action Buttons */}
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => controllerRef.current?.replayLastBall()}
                  className="min-h-[30px] px-2.5 py-1 rounded-md text-[11px] font-medium text-slate-200 bg-white/10 hover:bg-white/18 inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Replay
                </button>
                <button
                  type="button"
                  onClick={() => setIsFullscreen((v) => !v)}
                  title={isFullscreen ? 'Exit fullscreen' : 'Expand 3D stadium fullscreen'}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Expand 3D stadium fullscreen'}
                  className="min-h-[30px] px-2 py-1 rounded-md text-[11px] font-medium text-slate-200 hover:text-white bg-white/10 hover:bg-white/18 inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">{isFullscreen ? 'Exit' : 'Expand'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
