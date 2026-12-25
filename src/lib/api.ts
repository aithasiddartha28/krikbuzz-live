import type {
  AuthUser,
  BallEvent,
  ChatMessage,
  LeaderboardEntry,
  MatchDetail,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
} from '../../shared/types';

export class ApiError extends Error {
  status: number;
  reason?: string;
  retryAfterMs?: number;

  constructor(message: string, status: number, extra?: { reason?: string; retryAfterMs?: number }) {
    super(message);
    this.status = status;
    this.reason = extra?.reason;
    this.retryAfterMs = extra?.retryAfterMs;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status, {
      reason: data.reason,
      retryAfterMs: data.retryAfterMs,
    });
  }
  return data as T;
}

export const api = {
  getHealth: () => request<{ status: string; pubsub?: string; uptimeSec?: number }>('/api/health'),

  getBootstrapStatus: () =>
    request<{ adminConfigured: boolean; envAdmin: boolean }>('/api/auth/bootstrap-status'),

  signup: (body: { email: string; password: string; name: string }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  claimAdmin: (body: { email: string; password: string; name: string }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  me: (token: string) => request<{ user: AuthUser }>('/api/auth/me', {}, token),

  getMatches: () => request<{ matches: MatchSummary[] }>('/api/matches'),

  getMatchDetail: (matchId: string) => request<MatchDetail>(`/api/matches/${encodeURIComponent(matchId)}`),

  getBallsSince: (matchId: string, since: number) =>
    request<{ balls: BallEvent[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(String(since))}`
    ),

  submitPrediction: (
    matchId: string,
    body: { innings: number; over: number; bucket: PredictionBucket },
    token: string
  ) =>
    request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token
    ),

  getMyPredictions: (matchId: string, token: string) =>
    request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token
    ),

  getLeaderboard: (matchId: string) =>
    request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    ),

  getChat: (matchId: string) =>
    request<{ messages: ChatMessage[] }>(`/api/matches/${encodeURIComponent(matchId)}/chat`),

  sendChat: (matchId: string, text: string, token: string) =>
    request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      },
      token
    ),

  askMatch: (matchId: string, question: string) =>
    request<{ answer: string }>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  simulate: (
    matchId: string,
    body: { action?: string; runs?: number; extraType?: string | null; wicket?: boolean },
    token: string
  ) =>
    request<{ ball: BallEvent | null; balls: BallEvent[]; match: MatchSummary }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token
    ),
};
