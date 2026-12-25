import assert from 'node:assert/strict';
import WebSocket from 'ws';
import {
  calculateRunRate,
  computeInningsScorecard,
  formatOvers,
  getBucketForRuns,
  scorePrediction,
} from '../server/cricketEngine.ts';
import type { BallEvent } from '../shared/types.ts';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const WS_BASE = BASE_URL.replace(/^http/, 'ws');

async function jsonFetch(path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

function runUnitTests() {
  console.log('Running pure cricket engine & prediction unit tests...');

  // Overs formatting: legal balls only
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(13), '2.1');

  // Run rate accuracy
  assert.equal(calculateRunRate(0, 0), 0);
  assert.equal(calculateRunRate(12, 6), 12);
  assert.equal(calculateRunRate(15, 9), 10);

  // Prediction bucket boundaries & 10/3/0 scoring
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');

  assert.equal(scorePrediction('0-5', '0-5'), 10);
  assert.equal(scorePrediction('6-10', '6-10'), 10);
  assert.equal(scorePrediction('11+', '11+'), 10);
  assert.equal(scorePrediction('0-5', '6-10'), 3);
  assert.equal(scorePrediction('6-10', '0-5'), 3);
  assert.equal(scorePrediction('6-10', '11+'), 3);
  assert.equal(scorePrediction('11+', '6-10'), 3);
  assert.equal(scorePrediction('0-5', '11+'), 0);
  assert.equal(scorePrediction('11+', '0-5'), 0);

  // Scorecard math: wide does NOT increment legal balls or batter balls faced
  const sampleBalls: BallEvent[] = [
    {
      type: 'ball',
      seq: 1,
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 0,
      overLabel: '0.1',
      legalBall: false,
      batsmanRuns: 0,
      extraRuns: 1,
      runs: 1,
      extraType: 'wide',
      isWicket: false,
      wicketType: null,
      dismissedBatter: null,
      batter: 'Rohit Sharma',
      nonStriker: 'Yashasvi Jaiswal',
      bowler: 'Mitchell Starc',
      battingTeam: 'India',
      commentary: 'Wide ball',
      aiCommentary: null,
      totalRuns: 1,
      totalWickets: 0,
      oversDisplay: '0.0',
      runRate: 0,
      createdAt: new Date().toISOString(),
    },
    {
      type: 'ball',
      seq: 2,
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 1,
      overLabel: '0.1',
      legalBall: true,
      batsmanRuns: 6,
      extraRuns: 0,
      runs: 6,
      extraType: null,
      isWicket: false,
      wicketType: null,
      dismissedBatter: null,
      batter: 'Rohit Sharma',
      nonStriker: 'Yashasvi Jaiswal',
      bowler: 'Mitchell Starc',
      battingTeam: 'India',
      commentary: 'Six!',
      aiCommentary: null,
      totalRuns: 7,
      totalWickets: 0,
      oversDisplay: '0.1',
      runRate: 42,
      createdAt: new Date().toISOString(),
    },
    {
      type: 'ball',
      seq: 3,
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      ballInOver: 2,
      overLabel: '0.2',
      legalBall: true,
      batsmanRuns: 0,
      extraRuns: 0,
      runs: 0,
      extraType: null,
      isWicket: true,
      wicketType: 'bowled',
      dismissedBatter: 'Rohit Sharma',
      batter: 'Rohit Sharma',
      nonStriker: 'Yashasvi Jaiswal',
      bowler: 'Mitchell Starc',
      battingTeam: 'India',
      commentary: 'Bowled!',
      aiCommentary: null,
      totalRuns: 7,
      totalWickets: 1,
      oversDisplay: '0.2',
      runRate: 21,
      createdAt: new Date().toISOString(),
    },
  ];

  const card = computeInningsScorecard({
    innings: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    balls: sampleBalls,
    oversPerInnings: 10,
    target: null,
    battersOrder: ['Rohit Sharma', 'Yashasvi Jaiswal', 'Virat Kohli'],
  });

  assert.equal(card.runs, 7);
  assert.equal(card.wickets, 1);
  assert.equal(card.legalBalls, 2); // Wide excluded from legal balls
  assert.equal(card.oversDisplay, '0.2');
  assert.equal(card.extras.wides, 1);
  const rohit = card.batters.find((b) => b.name === 'Rohit Sharma')!;
  assert.equal(rohit.runs, 6);
  assert.equal(rohit.balls, 2); // Wide excluded from balls faced
  assert.equal(rohit.sixes, 1);
  assert.equal(rohit.isOut, true);
  const starc = card.bowlers.find((bw) => bw.name === 'Mitchell Starc')!;
  assert.equal(starc.overs, '0.2');
  assert.equal(starc.runs, 7);
  assert.equal(starc.wickets, 1);

  // Extended extras & run-out math: no-ball counts as ball faced (not legal ball); bye not charged to bowler; run-out not credited to bowler
  const extendedBalls: BallEvent[] = [
    {
      ...sampleBalls[1],
      seq: 10,
      legalBall: false,
      batsmanRuns: 4,
      extraRuns: 1,
      runs: 5,
      extraType: 'noball',
      isWicket: false,
      batter: 'Virat Kohli',
      bowler: 'Pat Cummins',
    },
    {
      ...sampleBalls[2],
      seq: 11,
      legalBall: true,
      batsmanRuns: 0,
      extraRuns: 2,
      runs: 2,
      extraType: 'bye',
      isWicket: true,
      wicketType: 'run out',
      dismissedBatter: 'Virat Kohli',
      batter: 'Virat Kohli',
      bowler: 'Pat Cummins',
    },
  ];
  const extCard = computeInningsScorecard({
    innings: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    balls: extendedBalls,
    oversPerInnings: 10,
    target: null,
    battersOrder: ['Virat Kohli', 'Suryakumar Yadav', 'Rishabh Pant'],
  });
  assert.equal(extCard.runs, 7);
  assert.equal(extCard.legalBalls, 1);
  assert.equal(extCard.extras.noBalls, 1);
  assert.equal(extCard.extras.byes, 2);
  const kohli = extCard.batters.find((b) => b.name === 'Virat Kohli')!;
  assert.equal(kohli.runs, 4);
  assert.equal(kohli.balls, 2); // No-ball + legal ball both faced by batter
  assert.equal(kohli.fours, 1);
  const cummins = extCard.bowlers.find((bw) => bw.name === 'Pat Cummins')!;
  assert.equal(cummins.runs, 5); // Charged no-ball+4, NOT the 2 byes
  assert.equal(cummins.wickets, 0); // Run out NOT credited to bowler

  console.log('✓ Unit tests passed');
}

async function runContractTests() {
  console.log(`Running live API & WebSocket contract tests against ${BASE_URL}...`);

  // 1. Health check
  const health = await jsonFetch('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');
  console.log('✓ GET /api/health -> { status: "ok" }');

  // 2. Signup & Login (M1)
  const suffix = Date.now();
  const fanEmail = `fan_${suffix}@test.local`;
  const signup = await jsonFetch('/api/auth/signup', {
    method: 'POST',
    // Attempt role escalation on signup; server must still enforce 'fan'
    body: JSON.stringify({ email: fanEmail, password: 'password123', name: 'Test Fan', role: 'admin' }),
  });
  assert.equal(signup.status, 201);
  assert.ok(signup.body.token);
  assert.equal(signup.body.user.role, 'fan');

  const login = await jsonFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: fanEmail, password: 'password123' }),
  });
  assert.equal(login.status, 200);
  assert.ok(login.body.token);
  const fanToken = login.body.token as string;

  const badTokenRes = await jsonFetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${fanToken}tampered` },
  });
  assert.equal(badTokenRes.status, 401, 'Tampered Bearer token must return 401');
  console.log('✓ Auth signup (role escalation blocked), login & tampered-token rejection verified');

  // 3. Admin-only /simulate & protected endpoints enforcement
  const unauthSim = await jsonFetch('/api/matches/demo/simulate', { method: 'POST', body: '{}' });
  assert.equal(unauthSim.status, 401);

  const fanSim = await jsonFetch('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: '{}',
  });
  assert.equal(fanSim.status, 403);

  const unauthPred = await jsonFetch('/api/matches/demo/predictions', {
    method: 'POST',
    body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
  });
  assert.equal(unauthPred.status, 401);

  const unauthChat = await jsonFetch('/api/matches/demo/chat', {
    method: 'POST',
    body: JSON.stringify({ text: 'Hello' }),
  });
  assert.equal(unauthChat.status, 401);
  console.log('✓ Protected routes enforce auth/roles (401 unauth, 403 fan on /simulate)');

  // 4. Matches & Sequenced Balls (M2)
  const matchesRes = await jsonFetch('/api/matches');
  assert.equal(matchesRes.status, 200);
  const demoMatch = matchesRes.body.matches.find((m: { id: string }) => m.id === 'demo');
  assert.ok(demoMatch, 'Always-live demo match must exist');

  const ballsRes = await jsonFetch('/api/matches/demo/balls?since=0');
  assert.equal(ballsRes.status, 200);
  assert.ok(Array.isArray(ballsRes.body.balls));
  assert.ok(ballsRes.body.balls.length >= 1, 'Demo simulator must have bowled at least 1 ball');
  for (let i = 1; i < ballsRes.body.balls.length; i++) {
    assert.ok(ballsRes.body.balls[i].seq > ballsRes.body.balls[i - 1].seq, 'Balls must have increasing integer seq');
  }
  const latestSeq = ballsRes.body.balls[ballsRes.body.balls.length - 1].seq as number;
  const sinceLatest = await jsonFetch(`/api/matches/demo/balls?since=${latestSeq}`);
  assert.equal(sinceLatest.status, 200);
  for (const b of sinceLatest.body.balls) {
    assert.ok(b.seq > latestSeq);
  }
  console.log(`✓ GET /api/matches & /balls?since=<seq> verified (latest seq=${latestSeq})`);

  // 5. WebSocket Replay & Sub-Second Live Broadcast (M3)
  const replayFrom = Math.max(0, latestSeq - 2);
  const wsBalls: number[] = [];
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${replayFrom}`);
    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error('Timed out waiting for WebSocket replay + live ball'));
    }, 12000);

    let sawReplayComplete = false;
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'ball') {
        assert.ok(Number.isInteger(msg.seq));
        if (wsBalls.length > 0) {
          assert.ok(msg.seq > wsBalls[wsBalls.length - 1], 'WS balls must arrive in strictly increasing seq order');
        }
        wsBalls.push(msg.seq);
        if (sawReplayComplete && msg.seq > latestSeq) {
          clearTimeout(timeout);
          ws.close();
          resolve();
        }
      } else if (msg.type === 'replay_complete') {
        sawReplayComplete = true;
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
  assert.ok(wsBalls.length >= 2, 'Should receive replayed missed balls and live ball');
  console.log(`✓ WebSocket /ws?matchId=demo&since=${replayFrom} replayed & streamed in order (${wsBalls.join(', ')})`);

  // 6. Predictions locking & double-prediction prevention (M4)
  const detailRes = await jsonFetch('/api/matches/demo');
  const nextOver = detailRes.body.nextPredictableOver as number | null;
  const currentInnings = detailRes.body.currentInnings as number;
  const activeInn = (detailRes.body.innings || []).find(
    (inn: { innings: number }) => inn.innings === currentInnings
  );
  const startedOvers: Array<{ over: number }> = activeInn?.overs || [];
  const startedOver = startedOvers.length > 0 ? startedOvers[startedOvers.length - 1].over : null;

  // Trying to predict an already-started over must fail (409)
  if (startedOver !== null) {
    const lockedPred = await jsonFetch('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: currentInnings, over: startedOver, bucket: '6-10' }),
    });
    assert.equal(lockedPred.status, 409, 'Started over must be locked for predictions');
  }

  if (nextOver !== null) {
    // Concurrent duplicate prediction race must produce exactly one 201 and one 409 (never 500)
    const [r1, r2] = await Promise.all([
      jsonFetch('/api/matches/demo/predictions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ innings: currentInnings, over: nextOver, bucket: '6-10' }),
      }),
      jsonFetch('/api/matches/demo/predictions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ innings: currentInnings, over: nextOver, bucket: '11+' }),
      }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409], 'Concurrent duplicate prediction must return one 201 and one 409');
  }

  const lbRes = await jsonFetch('/api/matches/demo/leaderboard');
  assert.equal(lbRes.status, 200);
  assert.ok(Array.isArray(lbRes.body.leaderboard));
  console.log('✓ Predictions lock, concurrent duplicate rejection (409), and leaderboard verified');

  // 7. Fan chat AI moderation (422) & rate limiting (5 msgs / 10s -> 429) (M5)
  const modUser = await jsonFetch('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email: `mod_${suffix}@test.local`, password: 'password123', name: 'Mod Check' }),
  });
  assert.equal(modUser.status, 201);
  const abuseRes = await jsonFetch('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${modUser.body.token}` },
    body: JSON.stringify({ text: 'You are a piece of shit, go die!' }),
  });
  assert.equal(abuseRes.status, 422, 'Abusive chat message must be blocked with HTTP 422');

  for (let i = 1; i <= 5; i++) {
    const okChat = await jsonFetch('/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: `Great cricket shot #${i}!` }),
    });
    assert.equal(okChat.status, 201, `Clean message #${i} should succeed`);
  }

  const rateLimited = await jsonFetch('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ text: 'Message #6 within 10 seconds' }),
  });
  assert.equal(rateLimited.status, 429, '6th chat message within 10s must return HTTP 429');
  console.log('✓ Fan chat AI moderation (422) & sliding-window rate limit (5/10s -> 429) verified');

  // 8. Ask the match endpoint contract + out-of-scope refusal guardrail (M6b)
  const askRes = await jsonFetch('/api/matches/demo/ask', {
    method: 'POST',
    body: JSON.stringify({ question: 'What is the current score and run rate?' }),
  });
  assert.equal(askRes.status, 200, 'Ask the match must return HTTP 200');
  assert.equal(typeof askRes.body.answer, 'string');
  assert.ok(askRes.body.answer.length > 5);
  console.log('✓ POST /api/matches/demo/ask returned grounded answer');

  const refuseRes = await jsonFetch('/api/matches/demo/ask', {
    method: 'POST',
    body: JSON.stringify({ question: 'Who won the 2011 World Cup?' }),
  });
  assert.equal(refuseRes.status, 200);
  assert.match(
    refuseRes.body.answer,
    /cannot answer|not include|do not have|no data|stored live match/i,
    'Out-of-scope historical question must be explicitly refused'
  );
  console.log('✓ POST /api/matches/demo/ask refused out-of-scope question without hallucinating');

  // 9. Realtime 50-client WebSocket fan-out test (< 1s spread across all 50 clients)
  const CLIENT_COUNT = 50;
  const sockets: WebSocket[] = [];
  const arrivalTimes = new Map<number, number[]>();
  try {
    await new Promise<void>((resolve, reject) => {
      let openCount = 0;
      const openTimeout = setTimeout(() => reject(new Error('Timed out opening 50 WebSocket clients')), 6000);
      for (let i = 0; i < CLIENT_COUNT; i++) {
        const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
        sockets.push(ws);
        ws.on('open', () => {
          openCount += 1;
          if (openCount === CLIENT_COUNT) {
            clearTimeout(openTimeout);
            resolve();
          }
        });
        ws.on('error', (err) => {
          clearTimeout(openTimeout);
          reject(err);
        });
      }
    });

    const { seq: targetSeq, spreadMs } = await new Promise<{ seq: number; spreadMs: number }>(
      (resolve, reject) => {
        const waitTimeout = setTimeout(
          () => reject(new Error('Timed out waiting for live ball across 50 clients')),
          12000
        );
        for (const ws of sockets) {
          ws.on('message', (data) => {
            const msg = JSON.parse(data.toString());
            if (msg.type === 'ball') {
              const now = performance.now();
              const list = arrivalTimes.get(msg.seq) || [];
              list.push(now);
              arrivalTimes.set(msg.seq, list);
              if (list.length === CLIENT_COUNT) {
                clearTimeout(waitTimeout);
                const min = Math.min(...list);
                const max = Math.max(...list);
                resolve({ seq: msg.seq, spreadMs: Math.round((max - min) * 10) / 10 });
              }
            }
          });
        }
      }
    );
    assert.ok(spreadMs < 1000, `Expected all 50 clients to receive ball #${targetSeq} within 1000ms, got ${spreadMs}ms`);
    console.log(`✓ 50 concurrent WebSocket clients received ball #${targetSeq} within ${spreadMs}ms (< 1000ms)`);
  } finally {
    for (const ws of sockets) {
      try {
        ws.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  console.log('\nAll Krikbuzz Live unit & contract tests passed!');
}

runUnitTests();
runContractTests().catch((err) => {
  console.error('Contract test failed:', err);
  process.exit(1);
});
