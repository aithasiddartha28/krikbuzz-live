import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import type {
  BallEvent,
  ChatMessage,
  InningsSummaryData,
  LeaderboardEntry,
  MatchDetail,
  MatchSummary,
  PredictionRecord,
  WsServerMessage,
} from '../../shared/types';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

const OFFLINE_CACHE_KEY_PREFIX = 'krikbuzz_offline_match_v1:';

function saveOfflineCache(matchId: string, data: MatchDetail): void {
  try {
    localStorage.setItem(`${OFFLINE_CACHE_KEY_PREFIX}${matchId}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function loadOfflineCache(matchId: string): MatchDetail | null {
  try {
    const raw = localStorage.getItem(`${OFFLINE_CACHE_KEY_PREFIX}${matchId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MatchDetail;
    return parsed?.id === matchId ? parsed : null;
  } catch {
    return null;
  }
}

export function useLiveMatch(matchId: string, token: string | null, wicketAlertsEnabled: boolean) {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [matchDetail, setMatchDetail] = useState<MatchDetail | null>(() => loadOfflineCache(matchId));
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [replayNotice, setReplayNotice] = useState<string | null>(null);
  const [wicketToast, setWicketToast] = useState<BallEvent | null>(null);
  const [isUsingOfflineCache, setIsUsingOfflineCache] = useState(false);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const wsDisposeRef = useRef<(() => void) | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const manualDisconnectRef = useRef<boolean>(false);
  const wicketAlertsRef = useRef<boolean>(wicketAlertsEnabled);
  const refreshTimerRef = useRef<number | null>(null);
  const activeMatchIdRef = useRef<string>(matchId);
  const sessionIdRef = useRef<number>(0);

  wicketAlertsRef.current = wicketAlertsEnabled;
  activeMatchIdRef.current = matchId;

  const fireWicketNotification = useCallback((ball: BallEvent) => {
    setWicketToast(ball);
    window.setTimeout(() => {
      setWicketToast((prev) => (prev?.seq === ball.seq ? null : prev));
    }, 5000);

    if (!wicketAlertsRef.current) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const title = `WICKET! ${ball.dismissedBatter || ball.batter} OUT`;
    const body = `${ball.battingTeam} ${ball.totalRuns}/${ball.totalWickets} (${ball.oversDisplay} ov) — ${ball.commentary}`;

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => {
          if (reg && 'showNotification' in reg) {
            return reg.showNotification(title, {
              body,
              icon: '/pwa-192x192.png',
              tag: `wicket-${ball.matchId}-${ball.seq}`,
            });
          }
          new Notification(title, { body, icon: '/pwa-192x192.png' });
        })
        .catch(() => {
          try {
            new Notification(title, { body, icon: '/pwa-192x192.png' });
          } catch {
            // Ignore notification errors in restricted contexts
          }
        });
    } else {
      try {
        new Notification(title, { body, icon: '/pwa-192x192.png' });
      } catch {
        // Ignore
      }
    }
  }, []);

  const fetchMatchSnapshot = useCallback(
    async (silent = false) => {
      const reqMatchId = matchId;
      const reqSession = sessionIdRef.current;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const [matchesRes, detailRes, chatRes, lbRes] = await Promise.all([
          api.getMatches(),
          api.getMatchDetail(reqMatchId),
          api.getChat(reqMatchId),
          api.getLeaderboard(reqMatchId),
        ]);

        if (reqMatchId !== activeMatchIdRef.current || reqSession !== sessionIdRef.current) {
          return;
        }
        if (detailRes.id !== reqMatchId) {
          return;
        }

        setMatches(matchesRes.matches);
        setMatchDetail(detailRes);
        saveOfflineCache(reqMatchId, detailRes);
        setIsUsingOfflineCache(false);
        setChatMessages(chatRes.messages);
        setLeaderboard(lbRes.leaderboard);
        lastSeqRef.current = Math.max(lastSeqRef.current, detailRes.lastSeq);
        setError(null);
      } catch (err) {
        if (reqMatchId !== activeMatchIdRef.current || reqSession !== sessionIdRef.current) {
          return;
        }
        const cached = loadOfflineCache(reqMatchId);
        if (cached) {
          setMatchDetail(cached);
          setIsUsingOfflineCache(true);
          setError(null);
        } else {
          setError(err instanceof Error ? err.message : 'Unable to load match data.');
        }
      } finally {
        if (!silent && reqMatchId === activeMatchIdRef.current && reqSession === sessionIdRef.current) {
          setLoading(false);
        }
      }
    },
    [matchId]
  );

  const fetchMyPredictions = useCallback(async () => {
    const reqMatchId = matchId;
    if (!token) {
      setMyPredictions([]);
      return;
    }
    try {
      const res = await api.getMyPredictions(reqMatchId, token);
      if (reqMatchId !== activeMatchIdRef.current) return;
      setMyPredictions(res.predictions);
    } catch {
      // Ignore silent prediction refresh errors
    }
  }, [matchId, token]);

  useEffect(() => {
    fetchMyPredictions();
  }, [fetchMyPredictions]);

  // Debounced full scorecard sync after a ball arrives so batter/bowler tables remain 100% exact
  const scheduleScorecardSync = useCallback(() => {
    const reqMatchId = matchId;
    const reqSession = sessionIdRef.current;
    if (refreshTimerRef.current) {
      window.clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = window.setTimeout(() => {
      if (reqMatchId !== activeMatchIdRef.current || reqSession !== sessionIdRef.current) {
        return;
      }
      api
        .getMatchDetail(reqMatchId)
        .then((detail) => {
          if (
            reqMatchId !== activeMatchIdRef.current ||
            reqSession !== sessionIdRef.current ||
            detail.id !== reqMatchId
          ) {
            return;
          }
          setMatchDetail((prev) => {
            if (!prev || prev.id !== reqMatchId) return detail;
            // Preserve any newer AI commentary already pushed via WS
            const aiBySeq = new Map<number, string>();
            for (const b of prev.recentBalls) {
              if (b.aiCommentary) aiBySeq.set(b.seq, b.aiCommentary);
            }
            const mergedRecent = detail.recentBalls.map((b) => {
              const cachedAi = aiBySeq.get(b.seq);
              if (cachedAi && !b.aiCommentary) {
                return { ...b, aiCommentary: cachedAi, commentary: cachedAi };
              }
              return b;
            });
            const merged = { ...detail, recentBalls: mergedRecent };
            saveOfflineCache(reqMatchId, merged);
            return merged;
          });
          lastSeqRef.current = Math.max(lastSeqRef.current, detail.lastSeq);
        })
        .catch(() => {
          // Keep current state if offline
        });
    }, 180);
  }, [matchId]);

  const connectWebSocket = useCallback(
    (useSinceSeq: boolean) => {
      const wsMatchId = matchId;
      const wsSession = sessionIdRef.current;

      if (wsDisposeRef.current) {
        wsDisposeRef.current();
        wsDisposeRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore close errors
        }
        wsRef.current = null;
      }

      if (wsMatchId !== activeMatchIdRef.current || wsSession !== sessionIdRef.current) {
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnectionState('offline');
        return;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const sinceQuery =
        useSinceSeq && lastSeqRef.current > 0 ? `&since=${lastSeqRef.current}` : '';
      const wsUrl = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(wsMatchId)}${sinceQuery}`;

      setConnectionState(useSinceSeq ? 'reconnecting' : 'connecting');

      let socketDisposed = false;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      wsDisposeRef.current = () => {
        socketDisposed = true;
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
      };

      ws.onopen = () => {
        if (socketDisposed || wsMatchId !== activeMatchIdRef.current || wsSession !== sessionIdRef.current) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setConnectionState('live');
        setIsUsingOfflineCache(false);
      };

      ws.onmessage = (event) => {
        if (socketDisposed || wsMatchId !== activeMatchIdRef.current || wsSession !== sessionIdRef.current) {
          return;
        }
        try {
          const msg = JSON.parse(event.data) as WsServerMessage;

          if (msg.type === 'ball') {
            if (msg.matchId !== wsMatchId) return;
            if (msg.seq <= lastSeqRef.current) {
              // Idempotent guard against duplicate sequence delivery
              return;
            }
            lastSeqRef.current = msg.seq;

            setMatchDetail((prev) => {
              if (!prev || prev.id !== wsMatchId) return prev;
              const isNewCycle = msg.cycle !== prev.cycle;
              const existingSeqs = new Set(prev.recentBalls.map((b) => b.seq));
              if (existingSeqs.has(msg.seq)) return prev;

              const nextRecent = isNewCycle
                ? [msg]
                : [msg, ...prev.recentBalls].slice(0, 60);

              const sameOver =
                !isNewCycle &&
                prev.thisOverBalls.length > 0 &&
                prev.thisOverBalls[0].innings === msg.innings &&
                prev.thisOverBalls[0].over === msg.over;

              const nextThisOver = sameOver ? [...prev.thisOverBalls, msg] : [msg];

              const maxBalls = prev.oversPerInnings * 6;
              const [ovWhole, ovRem] = msg.oversDisplay.split('.').map(Number);
              const legalBalls = (ovWhole || 0) * 6 + (ovRem || 0);
              const ballsRemaining = Math.max(0, maxBalls - legalBalls);
              const runsNeeded =
                msg.innings === 2 && prev.target !== null
                  ? Math.max(0, prev.target - msg.totalRuns)
                  : null;
              const requiredRunRate =
                runsNeeded !== null && ballsRemaining > 0
                  ? Number((runsNeeded / (ballsRemaining / 6)).toFixed(2))
                  : null;

              const nextPredictableOver =
                msg.over < prev.oversPerInnings ? msg.over + 1 : null;

              const updated: MatchDetail = {
                ...prev,
                cycle: msg.cycle,
                currentInnings: msg.innings,
                battingTeam: msg.battingTeam,
                lastSeq: msg.seq,
                currentOver: msg.over,
                nextPredictableOver,
                scoreSummary: {
                  runs: msg.totalRuns,
                  wickets: msg.totalWickets,
                  oversDisplay: msg.oversDisplay,
                  runRate: msg.runRate,
                  requiredRunRate,
                  runsNeeded,
                  ballsRemaining: msg.innings === 2 ? ballsRemaining : null,
                },
                recentBalls: nextRecent,
                thisOverBalls: nextThisOver,
                inningsSummaries: isNewCycle ? [] : prev.inningsSummaries,
              };
              saveOfflineCache(matchId, updated);
              return updated;
            });

            if (msg.isWicket) {
              fireWicketNotification(msg);
            }

            scheduleScorecardSync();
          } else if (msg.type === 'commentary_update') {
            setMatchDetail((prev) => {
              if (!prev) return prev;
              const updatedRecent = prev.recentBalls.map((b) =>
                b.seq === msg.seq
                  ? { ...b, commentary: msg.commentary, aiCommentary: msg.commentary }
                  : b
              );
              const updatedThisOver = prev.thisOverBalls.map((b) =>
                b.seq === msg.seq
                  ? { ...b, commentary: msg.commentary, aiCommentary: msg.commentary }
                  : b
              );
              return {
                ...prev,
                recentBalls: updatedRecent,
                thisOverBalls: updatedThisOver,
              };
            });
          } else if (msg.type === 'chat') {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev, msg.message].slice(-100);
            });
          } else if (msg.type === 'leaderboard') {
            setLeaderboard(msg.leaderboard);
            fetchMyPredictions();
          } else if (msg.type === 'innings_summary') {
            setMatchDetail((prev) => {
              if (!prev) return prev;
              const others = prev.inningsSummaries.filter(
                (s: InningsSummaryData) =>
                  !(s.cycle === msg.summary.cycle && s.innings === msg.summary.innings)
              );
              return {
                ...prev,
                inningsSummaries: [...others, msg.summary].sort((a, b) => a.innings - b.innings),
              };
            });
          } else if (msg.type === 'match_state') {
            setMatchDetail((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                cycle: msg.cycle,
                status: msg.status,
                resultText: msg.resultText,
                isPaused: msg.isPaused,
                currentInnings: msg.currentInnings,
                nextPredictableOver: msg.nextPredictableOver,
              };
            });
            scheduleScorecardSync();
          } else if (msg.type === 'replay_complete') {
            if (msg.replayedCount > 0) {
              setReplayNotice(
                `Caught up ${msg.replayedCount} missed ball${msg.replayedCount > 1 ? 's' : ''} in exact sequence (up to #${msg.lastSeq}).`
              );
              window.setTimeout(() => setReplayNotice(null), 5000);
            }
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (
          socketDisposed ||
          manualDisconnectRef.current ||
          wsMatchId !== activeMatchIdRef.current ||
          wsSession !== sessionIdRef.current
        ) {
          return;
        }

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setConnectionState('offline');
          return;
        }

        setConnectionState('reconnecting');
        const delay = Math.min(8000, 600 * Math.pow(1.7, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          if (
            socketDisposed ||
            manualDisconnectRef.current ||
            wsMatchId !== activeMatchIdRef.current ||
            wsSession !== sessionIdRef.current
          ) {
            return;
          }
          connectWebSocket(true);
        }, delay);
      };

      ws.onerror = () => {
        if (!socketDisposed) {
          ws.close();
        }
      };
    },
    [matchId, fireWicketNotification, scheduleScorecardSync, fetchMyPredictions]
  );

  // Initial load + WebSocket subscription whenever matchId changes
  useEffect(() => {
    sessionIdRef.current += 1;
    activeMatchIdRef.current = matchId;
    lastSeqRef.current = 0;
    reconnectAttemptRef.current = 0;
    manualDisconnectRef.current = false;

    // Immediately switch to target match cache (or null) so previous match jerseys never bleed over
    const cached = loadOfflineCache(matchId);
    setMatchDetail(cached);
    setChatMessages([]);
    setLeaderboard([]);
    setMyPredictions([]);
    setReplayNotice(null);
    setWicketToast(null);
    setError(null);
    setIsUsingOfflineCache(Boolean(cached));

    let cancelled = false;
    fetchMatchSnapshot(false).then(() => {
      if (!cancelled) {
        connectWebSocket(false);
      }
    });

    const handleOnline = () => {
      connectWebSocket(true);
      fetchMatchSnapshot(true);
    };
    const handleOffline = () => {
      setConnectionState('offline');
      if (wsDisposeRef.current) {
        wsDisposeRef.current();
        wsDisposeRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      cancelled = true;
      manualDisconnectRef.current = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      if (wsDisposeRef.current) {
        wsDisposeRef.current();
        wsDisposeRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [matchId, fetchMatchSnapshot, connectWebSocket]);

  // Interactive test helper: briefly drop WS for 6.5s then reconnect using since=<lastSeq>
  const testReconnectReplay = useCallback(() => {
    manualDisconnectRef.current = true;
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    const pausedAtSeq = lastSeqRef.current;
    setConnectionState('reconnecting');
    setReplayNotice(`Simulating network drop at ball #${pausedAtSeq} — reconnecting in 6s to replay missed balls...`);

    reconnectTimerRef.current = window.setTimeout(() => {
      manualDisconnectRef.current = false;
      connectWebSocket(true);
    }, 6200);
  }, [connectWebSocket]);

  return {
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
    refreshMatch: () => fetchMatchSnapshot(true),
    refreshPredictions: fetchMyPredictions,
    testReconnectReplay,
  };
}
