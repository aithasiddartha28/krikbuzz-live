# Krikbuzz Live

Real-time, mobile-first cricket match centre built with React, TypeScript, Express, WebSockets (`ws`), SQLite (`better-sqlite3`), optional Redis pub/sub (`ioredis`), PWA offline caching, and grounded Gemini AI (`@google/genai`).

## Feature Status

| Area | Requirement | Status |
| :--- | :--- | :--- |
| **M1** | Sign up & log in with server-enforced `fan` and `admin` roles (Bearer auth) | Implemented |
| **M2** | Sequenced ball feed, exact runs/wickets/legal-ball overs/run rate & full scorecard | Implemented |
| **M3** | Sub-second WebSocket fan-out at `/ws?matchId=<id>&since=<seq>` with ordered reconnect replay | Implemented |
| **M4** | Next-over run bucket predictions (`0-5`, `6-10`, `11+`), lock on over start, 1 per fan per over, 10/3/0 scoring, live leaderboard | Implemented |
| **M5** | Real-time match fan chat, 5 msgs / 10s sliding-window rate limit (`429`), AI moderation blocking abuse (`422`) | Implemented |
| **M6** | Non-blocking 1-line AI commentary per ball + strictly grounded "Ask the match" Q&A with refusal guardrails | Implemented |
| **M7** | Mobile-first responsive UI, loading/empty/error states, keyboard & screen-reader ARIA semantics | Implemented |
| **G1** | Multi-instance WebSocket scaling via Redis pub/sub (`REDIS_URL`) with automatic single-node fallback | Implemented |
| **G2** | AI innings summary with 3 grounded highlights triggered automatically when an innings completes | Implemented |
| **Bonus** | Interactive 3D Cricket Stadium (Three.js), wicket push notifications, offline-capable PWA scorecard + install button, Voice "Ask the match" | Implemented |

## Quick Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure variables as needed:
   ```bash
   cp .env.example .env
   ```
   - `GEMINI_API_KEY`: Enables live Gemini AI commentary, grounded Q&A, AI chat moderation, and innings summaries.
   - `ADMIN_EMAIL` & `ADMIN_PASSWORD`: Optional server-side admin credentials (always override first-run setup when set).
   - `REDIS_URL`: Optional Redis URL to fan out WebSocket events across multiple server instances (G1).
   - `PORT`: Defaults to `3000`.
3. Start the application (serves both Express API + WebSocket hub + React client on port 3000):
   ```bash
   npm run dev
   ```
4. Production build & run:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

## Authentication & Admin Access

- **Fan accounts**: Register via the **Sign In -> Fan Sign Up** tab or `POST /api/auth/signup` (`{ email, password, name }`). Public signup always enforces `role: "fan"` on the server.
- **Admin access**:
  - **Recommended for production/CI**: Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in server environment variables / Secrets. Log in via `POST /api/auth/login` to receive a Bearer token with `role: "admin"`.
  - **First-run local setup**: If `ADMIN_EMAIL`/`ADMIN_PASSWORD` are unset and no admin account exists yet, open **Sign In -> Claim Admin** (or `POST /api/auth/claim-admin`) to atomically create the initial Match Director admin account. This bootstrap endpoint locks immediately once claimed.

## Required API & WebSocket Contract

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` → `{ "token": "...", "user": { id, email, name, role } }`
- `POST /api/auth/login` `{ email, password }` → `{ "token": "...", "user": { id, email, name, role } }`
- `GET /api/matches` → `{ "matches": [...] }` (includes always-live `demo` match bowling every 7.8s and looping forever, plus `mumbai-chennai` every 8.5s)
- `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }` (every ball strictly after `seq`, ascending)
- `WS /ws?matchId=<id>&since=<seq>` → JSON messages `{ "type": "ball", "seq": <int>, ... }` replaying all missed balls in strict order before live ones
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`"0-5"` | `"6-10"` | `"11+"`) — Bearer auth required
- `GET /api/matches/:id/leaderboard` → `{ "leaderboard": [...] }`
- `POST /api/matches/:id/chat` `{ text }` — Bearer auth required (`429` over 5 msgs/10s, `422` if blocked by AI moderation)
- `POST /api/matches/:id/ask` `{ question }` → `{ "answer": "..." }`
- `POST /api/matches/:id/simulate` — Admin Bearer auth only (`403` for fans)

## Running Tests

With the server running on port 3000 (or set `TEST_BASE_URL`), run the unit + contract test suite:

```bash
npm test
```

## AI Usage Log

- **Commentary (M6a)**: Factual deterministic commentary ships immediately on every ball so the live feed is never blocked and free-tier Gemini quota is preserved. Optional `generateBallCommentary` uses server-side Gemini (`gemini-helium`) with strict JSON-only grounding.
- **Ask the Match (M6b)**: Server computes an exact deterministic match ground-truth JSON from SQLite and queries Gemini (`gemini-helium`) with strict refusal guardrails. If the API times out or hits a `429` Free Tier rate limit, a circuit breaker seamlessly falls back to a strictly grounded SQLite-data answer engine (never inventing stats and still refusing out-of-scope questions like `"Who won the 2011 World Cup?"`).
- **Chat Moderation (M5)**: Fast regex pre-screen + structured JSON Gemini moderation (with 3.5s timeout + fallback heuristic) flags abusive/toxic messages with HTTP `422` while allowing clean sports banter.
- **Innings Summaries (G2)**: Triggered asynchronously at innings completion to produce a grounded summary and 3 factual highlights (with deterministic summary fallback on quota limits).

# Krikbuzz Live — Architecture & Engineering Design

## System Architecture

```text
                      +----------------------------------------+
                      |   Mobile-First React PWA (Vite + SW)   |
                      |  Scoreboard · Feed · Predict · Chat/AI |
                      +-------------------+--------------------+
                                          |
                 REST (/api/*, Bearer)    |    WebSocket (/ws?matchId=<id>&since=<seq>)
                                          v
                      +----------------------------------------+
                      |    Express HTTP + ws Upgrade Server    |
                      |               (Port 3000)              |
                      +----+--------------+---------------+----+
                           |              |               |
         +-----------------+              |               +-------------------+
         v                                v                                   v
+--------------------+          +-------------------+              +---------------------+
|  Always-Live Ball  |          |    PubSubHub      |              |  Gemini AI Service  |
|  Simulator (demo)  +--------->+ Redis Pub/Sub (G1)|              |  (@google/genai)    |
|  1 ball / 7.8s     |  async   | or Local Emitter  |              | - Ball commentary   |
+---------+----------+  enrich  +---------+---------+              | - Grounded Q&A      |
          |                               |                        | - Chat moderation   |
          v                               v                        | - Innings summary   |
+--------------------+          +-------------------+              +---------------------+
| SQLite WAL Storage |          | MatchWebSocketHub |
| - app_meta         |          | - Per-match rooms |
| - users            |          | - Ordered replay  |
| - matches          |          | - Seq dedupe      |
| - balls (seq ASC)  |          +-------------------+
| - predictions      |
| - chat_messages    |
| - innings_summaries|
+--------------------+
