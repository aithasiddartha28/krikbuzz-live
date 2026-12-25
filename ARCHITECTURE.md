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
| - users            |          | - Per-match rooms |
| - matches          |          | - Ordered replay  |
| - balls (seq ASC)  |          | - Seq dedupe      |
| - predictions      |          +-------------------+
| - chat_messages    |
| - innings_summaries|
+--------------------+
```

## Persistent Data Model (SQLite WAL)

1. **`users`**: `id`, `email` (unique, case-insensitive), `name`, `password_hash` (`scrypt`), `salt`, `role` (`'fan' | 'admin'`), `created_at`.
2. **`matches`**: `id` (`'demo'`, `'mumbai-chennai'`), team metadata, `overs_per_innings`, `status`, `cycle`, `current_innings`, `target`, `result_text`, `is_paused`.
3. **`balls`**: `(match_id, seq)` unique monotonic integer sequence across all match cycles, `cycle`, `innings`, `over_number`, `ball_in_over`, `legal_ball` (0 for wides/no-balls, 1 for legal deliveries), `batsman_runs`, `extra_runs`, `total_ball_runs`, `extra_type`, `is_wicket`, `batter`, `non_striker`, `bowler`, `commentary`, `ai_commentary`, `total_runs`, `total_wickets`, `overs_display`, `run_rate`. Indexed on `(match_id, seq)` and `(match_id, cycle, innings, seq)`.
4. **`predictions`**: Unique constraint `(match_id, cycle, user_id, innings, over_number)` enforces **one prediction per fan per over** at the database level. Stores `bucket` (`0-5` | `6-10` | `11+`), `points_awarded` (`10` / `3` / `0`), `actual_runs`, `actual_bucket`, `scored`.
5. **`chat_messages`**: Indexed on `(match_id, id)` storing moderated messages with author metadata.
6. **`innings_summaries`**: Unique on `(match_id, cycle, innings)` storing G2 AI summaries and 3 grounded highlights.

## Multi-Instance WebSocket Scaling (G1)

When `REDIS_URL` is configured, `PubSubHub` (`server/pubsub.ts`) publishes every match event (`ball`, `commentary_update`, `chat`, `leaderboard`, `innings_summary`, `match_state`) to Redis channel `krikbuzz:match:<matchId>`. Every server instance subscribes via `PSUBSCRIBE krikbuzz:match:*` and fans out events to its locally attached WebSocket rooms.

To run 2 instances behind a load balancer:
```bash
REDIS_URL=redis://localhost:6379 PORT=3001 npm start
REDIS_URL=redis://localhost:6379 PORT=3002 npm start
```

---

## Walkthrough Deep-Dives

### 1. How a reconnecting fan gets missed balls without losing or duplicating a delivery

1. Every delivery persisted to SQLite receives an atomically allocated, monotonically increasing integer `seq` per match (`COALESCE(MAX(seq), 0) + 1` inside a SQLite transaction). Even when the always-live `demo` match finishes both innings and loops to a new `cycle`, `seq` **never resets** — it continues increasing forever.
2. The React client tracks `lastSeqRef.current` for every ball received via REST or WebSocket.
3. On network drop, the client automatically reconnects with exponential backoff to `/ws?matchId=<id>&since=<lastSeq>`.
4. On the server (`MatchWebSocketHub.handleConnection`), the socket enters a `replaying = true` phase with a `pendingLiveQueue`:
   - Any live balls broadcast during the replay window are buffered into `pendingLiveQueue` instead of jumping ahead of historical balls.
   - The server queries `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC` and sends every missed ball in exact ascending `seq` order.
   - Once replay finishes, the server drains `pendingLiveQueue`, skipping any ball with `seq <= highestSentSeq` (eliminating duplicate race conditions), flips `replaying = false`, and emits `replay_complete`.
   - On the client, ball ingestion is also idempotent (`if (msg.seq <= lastSeqRef.current) return`).

### 2. How we stop the AI from inventing stats

1. **Deterministic Ground-Truth Snapshot**: Before calling Gemini for "Ask the Match" (`/api/matches/:id/ask`), the server computes the exact scorecard directly from SQLite `balls` using pure deterministic cricket rules (`server/cricketEngine.ts`): exact team totals, legal-ball overs, run rates, batter runs/balls/4s/6s/SR, bowler overs/maidens/runs/wickets/economy, fall of wickets, over-by-over totals, and top performers.
2. **Strict Grounding System Prompt**: The LLM receives ONLY that structured JSON object and explicit refusal instructions: answer solely from fields present in `MATCH_DATA_JSON`, never extrapolate or use external cricket memory (career stats, 2011 World Cup, weather, win probabilities), and refuse when the requested fact is absent.
3. **Ball-Only Commentary Context**: For M6a commentary, Gemini only receives the single ball's structured JSON (`bowler`, `batter`, `runs`, `extraType`, `isWicket`, `scoreAfterBall`), with explicit rules prohibiting invented shot speeds, distances, or career milestones. Crucially, the ball is persisted and broadcast *before* the async Gemini call runs, so LLM latency or outages never block the live feed.

### 3. What breaks first at 100,000 concurrent fans (and how we would evolve it)

1. **First bottleneck — Single-Node File Descriptors & Event-Loop Serialization**:
   - A single Node.js process hits OS socket/FD limits (`ulimit -n`), TLS termination CPU overhead, and `JSON.stringify` / `ws.send` fan-out loop saturation well before 100,000 sockets (typically around 10k–25k active sockets per core).
   - **Fix**: Horizontally scale stateless WebSocket gateway nodes behind an L4/L7 load balancer (e.g., Envoy/NGINX) using Redis Pub/Sub (already wired in `server/pubsub.ts`) or NATS/Kafka, pre-serializing each broadcast frame once per node and using uWebSockets.js or Go/Rust edge fan-out workers.
2. **Second bottleneck — SQLite Write Concurrency & Thundering Herd on Reconnect**:
   - At 100k fans, a brief regional mobile tower blip causes tens of thousands of simultaneous `/ws?since=<seq>` reconnects plus high fan-chat/prediction write volume. SQLite allows only one writer at a time, so chat/prediction writes would queue and time out.
   - **Fix**: Move primary OLTP writes (`users`, `predictions`, `chat_messages`) to PostgreSQL (partitioned by `match_id`), keep the last ~300 balls per match in a **Redis Sorted Set** (`ZRANGEBYSCORE match:<id>:balls (since +inf`) so 50,000 simultaneous reconnect replays hit in-memory Redis instead of the database, and apply jittered exponential backoff on client reconnects.
3. **Third bottleneck — Synchronous LLM Calls on Hot Paths (Chat Moderation & Ask)**:
   - Thousands of chat messages per second calling an external LLM synchronously would exhaust rate limits and hold open HTTP connections.
   - **Fix**: Run a local fast toxicity classifier (ONNX/distilled model) on the hot path, batch ambiguous messages to Gemini asynchronously, and cache identical/near-identical "Ask the match" questions keyed by `(matchId, lastSeq, normalizedQuestion)` in Redis!

## Key Trade-Offs

- **SQLite (`better-sqlite3`) vs PostgreSQL**: Chosen for zero-configuration, reliable disk persistence in single-container deployments with synchronous atomic sequence allocation, while structuring all queries cleanly so migrating to PostgreSQL is straightforward.
- **Non-blocking AI Commentary Patch (`commentary_update`)**: Sending the ball instantly with a factual cricket line and upgrading it ~400ms later via `commentary_update` guarantees sub-second scoreboard fan-out (M3/M6a) even under slow LLM responses.
- **In-Memory Bearer Token on Client**: Storing the JWT in React memory instead of `localStorage` mitigates XSS token theft while keeping `localStorage` strictly for non-sensitive public offline scorecard caching (PWA bonus).

## AI Judgment (Where AI Helped, Where We Checked It, Where We Didn't Use It)

- **Where AI helped**: Conversational "Ask the Match" Q&A, structured JSON chat-abuse moderation (catching obfuscated/Hinglish toxicity), optional 1-line live commentary, and post-innings summaries with 3 highlights.
- **Where we checked and constrained it**: Every AI call runs server-side with `store: false`, strict JSON/grounding system prompts, fast timeouts (`3.5s–5s`), a 10-minute `429`/timeout circuit breaker, deterministic fallback answers from SQLite, and automated contract assertions verifying out-of-scope refusal (`"Who won the 2011 World Cup?"`) and abusive-message blocking (`422`).
- **Where we intentionally did NOT use AI**: Scorecard math (runs, wides, legal balls, overs, run rates), monotonic ball sequencing and reconnect replay, auth/role enforcement (`scrypt`, server-assigned `fan` role, admin guards), prediction locking and 10/3/0 scoring, chat rate limiting (`5/10s`), and the interactive 3D match simulation — all deterministic TypeScript + SQLite transactions so numbers and rules can never hallucinate.
