import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  AuthError,
  claimInitialAdmin,
  hasAnyAdminAccount,
  isEnvAdminConfigured,
  loginUser,
  requireAdmin,
  requireAuth,
  signupFan,
  type AuthedRequest,
} from './server/auth.ts';
import { matchService, ServiceError, type SimulateOptions } from './server/matchService.ts';
import { answerMatchQuestion, moderateChatMessage } from './server/ai.ts';
import { MatchWebSocketHub } from './server/wsHub.ts';
import { pubSubHub } from './server/pubsub.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Sliding-window chat rate limiter: max 5 messages per 10 seconds per user per match (M5)
const CHAT_WINDOW_MS = 10_000;
const CHAT_MAX_MESSAGES = 5;
const chatRateBuckets = new Map<string, number[]>();

function checkChatRateLimit(key: string): { allowed: boolean; retryAfterMs: number } {
  const now = Date.now();
  const cutoff = now - CHAT_WINDOW_MS;
  const timestamps = (chatRateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  chatRateBuckets.set(key, timestamps);

  if (timestamps.length >= CHAT_MAX_MESSAGES) {
    const oldest = timestamps[0];
    return { allowed: false, retryAfterMs: Math.max(100, oldest + CHAT_WINDOW_MS - now) };
  }
  return { allowed: true, retryAfterMs: 0 };
}

function recordChatMessageTimestamp(key: string): void {
  const now = Date.now();
  const cutoff = now - CHAT_WINDOW_MS;
  const timestamps = (chatRateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  timestamps.push(now);
  chatRateBuckets.set(key, timestamps);
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // --- Health Contract ---
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      pubsub: pubSubHub.getMode(),
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  // --- Auth & Roles (M1) ---
  app.get('/api/auth/bootstrap-status', (_req, res) => {
    res.json({
      adminConfigured: hasAnyAdminAccount(),
      envAdmin: isEnvAdminConfigured(),
    });
  });

  app.post('/api/auth/signup', (req, res) => {
    try {
      const { email, password, name } = req.body || {};
      if (typeof email !== 'string' || typeof password !== 'string' || typeof name !== 'string') {
        res.status(400).json({ error: 'email, password, and name are required strings.' });
        return;
      }
      const result = signupFan({ email, password, name });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof AuthError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to create account.' });
    }
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    try {
      const { email, password, name } = req.body || {};
      if (typeof email !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'email and password are required.' });
        return;
      }
      const result = claimInitialAdmin({
        email,
        password,
        name: typeof name === 'string' && name.trim() ? name : 'Match Admin',
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof AuthError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to initialize admin account.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'email and password are required.' });
        return;
      }
      const result = loginUser({ email, password });
      res.json(result);
    } catch (err) {
      if (err instanceof AuthError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to sign in.' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  // --- Matches & Live Feed (M2) ---
  app.get('/api/matches', (_req, res) => {
    const matches = matchService.listMatches();
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const detail = matchService.getMatchDetail(req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    res.json(detail);
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = matchService.getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const sinceRaw = typeof req.query.since === 'string' ? Number.parseInt(req.query.since, 10) : 0;
    const sinceSeq = Number.isFinite(sinceRaw) && sinceRaw >= 0 ? sinceRaw : 0;
    const balls = matchService.getBallsSince(req.params.id, sinceSeq);
    res.json({ balls });
  });

  // --- Predictions & Leaderboard (M4) ---
  app.post('/api/matches/:id/predictions', requireAuth, (req: AuthedRequest, res) => {
    try {
      const { innings, over, bucket } = req.body || {};
      const parsedInnings = Number(innings);
      const parsedOver = Number(over);
      if (!Number.isInteger(parsedInnings) || !Number.isInteger(parsedOver) || typeof bucket !== 'string') {
        res.status(400).json({ error: 'innings (1 or 2), over (integer), and bucket ("0-5" | "6-10" | "11+") are required.' });
        return;
      }
      const prediction = matchService.submitPrediction({
        matchId: req.params.id,
        userId: req.user!.id,
        innings: parsedInnings,
        over: parsedOver,
        bucket,
      });
      res.status(201).json({ prediction });
    } catch (err) {
      if (err instanceof ServiceError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to submit prediction.' });
    }
  });

  app.get('/api/matches/:id/predictions/me', requireAuth, (req: AuthedRequest, res) => {
    const match = matchService.getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const predictions = matchService.getUserPredictions(req.params.id, req.user!.id);
    res.json({ predictions });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = matchService.getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const leaderboard = matchService.getLeaderboard(req.params.id);
    res.json({ leaderboard });
  });

  // --- Fan Chat with Rate Limiting & AI Moderation (M5) ---
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = matchService.getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const messages = matchService.getRecentChat(req.params.id);
    res.json({ messages });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req: AuthedRequest, res) => {
    const matchId = req.params.id;
    const match = matchService.getMatchRow(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const rawText = req.body?.text;
    if (typeof rawText !== 'string' || !rawText.trim()) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    const text = rawText.trim();
    if (text.length > 280) {
      res.status(400).json({ error: 'Chat message must be 280 characters or fewer.' });
      return;
    }

    const rateKey = `${req.user!.id}:${matchId}`;
    const rateCheck = checkChatRateLimit(rateKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: 'Rate limit exceeded: maximum 5 messages per 10 seconds.',
        retryAfterMs: rateCheck.retryAfterMs,
      });
      return;
    }

    // Reserve rate-limit slot before async moderation so concurrent requests or abuse spam cannot bypass 5/10s
    recordChatMessageTimestamp(rateKey);

    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      res.status(422).json({
        error: 'Message blocked by AI moderation.',
        reason: moderation.reason,
      });
      return;
    }

    const message = matchService.saveChatMessage({
      matchId,
      userId: req.user!.id,
      userName: req.user!.name,
      role: req.user!.role,
      text,
    });

    res.status(201).json({ message });
  });

  // --- Grounded AI "Ask the Match" (M6b) ---
  app.post('/api/matches/:id/ask', async (req, res) => {
    const match = matchService.getMatchDetail(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const question = req.body?.question;
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'A question string is required.' });
      return;
    }
    if (question.trim().length > 300) {
      res.status(400).json({ error: 'Question must be 300 characters or fewer.' });
      return;
    }

    try {
      const answer = await answerMatchQuestion(question.trim(), match);
      res.json({ answer });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to answer right now.';
      res.status(503).json({ error: msg });
    }
  });

  // --- Admin-Only Ball Simulation Controls ---
  app.post('/api/matches/:id/simulate', requireAdmin, (req: AuthedRequest, res) => {
    const match = matchService.getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    try {
      const opts = (req.body || {}) as SimulateOptions;
      const result = matchService.simulateAdminAction(req.params.id, opts);
      res.json({
        ball: result.balls[result.balls.length - 1] || null,
        balls: result.balls,
        match: result.match,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Simulation failed.';
      res.status(400).json({ error: msg });
    }
  });

  // --- Frontend Serving (Vite Dev Middleware or Production Static Dist) ---
  const server = http.createServer(app);
  const wsHub = new MatchWebSocketHub(server);

  if (!IS_PROD) {
    const enableHmr = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr ? { server } : false,
        ws: enableHmr ? { server } : false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Start always-live match simulators (demo: 7.8s/ball, mumbai-chennai: 8.5s/ball, looping forever)
  matchService.startAlwaysLiveSimulators();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[Krikbuzz Live] HTTP + WebSocket server running on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    matchService.stopAllSimulators();
    wsHub.close();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

createApp().catch((err) => {
  console.error('[Krikbuzz Live] Fatal startup error:', err);
  process.exit(1);
});
