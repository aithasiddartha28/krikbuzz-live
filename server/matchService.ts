import { db, type BallRow, type MatchRow } from './db.ts';
import {
  ballRowToEvent,
  buildFactualCommentary,
  calculateRunRate,
  computeInningsScorecard,
  formatOvers,
  getBucketForRuns,
  MATCH_ROSTERS,
  scorePrediction,
} from './cricketEngine.ts';
import { generateBallCommentary, generateInningsSummary } from './ai.ts';
import { pubSubHub } from './pubsub.ts';
import type {
  BallEvent,
  ChatMessage,
  ExtraType,
  InningsScorecard,
  InningsSummaryData,
  LeaderboardEntry,
  MatchDetail,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
} from '../shared/types.ts';

export interface SimulateOptions {
  action?: 'ball' | 'over' | 'wicket' | 'six' | 'four' | 'wide' | 'pause' | 'resume' | 'reset';
  runs?: number;
  extraType?: ExtraType;
  wicket?: boolean;
}

class MatchService {
  private timers = new Map<string, NodeJS.Timeout>();
  private cooldownTicks = new Map<string, number>();

  public startAlwaysLiveSimulators(): void {
    // Always-live demo match: paced comfortably at 1 ball every 7.8s so animations, running, and celebrations play out naturally
    this.ensureSimulatorRunning('demo', 7800);
    // Secondary match paced at 1 ball every 8.5s
    this.ensureSimulatorRunning('mumbai-chennai', 8500);
  }

  public stopAllSimulators(): void {
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  private ensureSimulatorRunning(matchId: string, intervalMs: number): void {
    if (this.timers.has(matchId)) return;

    // Seed an opening ball immediately if this match has zero balls so first visitors see live action right away
    const countRow = db.prepare('SELECT COUNT(*) as count FROM balls WHERE match_id = ?').get(matchId) as { count: number };
    if (countRow.count === 0) {
      try {
        this.simulateOneBall(matchId);
      } catch (err) {
        console.error(`[Simulator] Initial ball failed for ${matchId}:`, err);
      }
    }

    const timer = setInterval(() => {
      try {
        const match = this.getMatchRow(matchId);
        if (!match || match.is_paused === 1) return;

        // If match is in brief completed celebration pause before looping, count down ticks
        if (match.status === 'completed') {
          const remaining = this.cooldownTicks.get(matchId) ?? 0;
          if (remaining > 0) {
            this.cooldownTicks.set(matchId, remaining - 1);
            return;
          }
          this.startNextCycle(matchId);
        }

        this.simulateOneBall(matchId);
      } catch (err) {
        console.error(`[Simulator] Tick error for ${matchId}:`, err);
      }
    }, intervalMs);

    this.timers.set(matchId, timer);
  }

  public getMatchRow(matchId: string): MatchRow | undefined {
    return db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as MatchRow | undefined;
  }

  public listMatches(): MatchSummary[] {
    const rows = db.prepare("SELECT * FROM matches ORDER BY CASE WHEN id = 'demo' THEN 0 ELSE 1 END, id ASC").all() as MatchRow[];
    return rows.map((row) => this.buildMatchSummary(row));
  }

  public getBallsSince(matchId: string, sinceSeq: number): BallEvent[] {
    const rows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(matchId, sinceSeq) as BallRow[];
    return rows.map(ballRowToEvent);
  }

  public getLastSeq(matchId: string): number {
    const row = db.prepare('SELECT MAX(seq) as maxSeq FROM balls WHERE match_id = ?').get(matchId) as { maxSeq: number | null };
    return row?.maxSeq ?? 0;
  }

  private getCycleBalls(matchId: string, cycle: number): BallEvent[] {
    const rows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
      .all(matchId, cycle) as BallRow[];
    return rows.map(ballRowToEvent);
  }

  private getRosters(matchId: string, row: MatchRow) {
    return (
      MATCH_ROSTERS[matchId] || {
        team1: {
          name: row.team1,
          short: row.team1_short,
          batters: Array.from({ length: 11 }, (_, i) => `${row.team1_short} Batter ${i + 1}`),
          bowlers: Array.from({ length: 5 }, (_, i) => `${row.team1_short} Bowler ${i + 1}`),
        },
        team2: {
          name: row.team2,
          short: row.team2_short,
          batters: Array.from({ length: 11 }, (_, i) => `${row.team2_short} Batter ${i + 1}`),
          bowlers: Array.from({ length: 5 }, (_, i) => `${row.team2_short} Bowler ${i + 1}`),
        },
      }
    );
  }

  private computeMatchInnings(row: MatchRow): {
    innings1: InningsScorecard;
    innings2: InningsScorecard | null;
    cycleBalls: BallEvent[];
  } {
    const rosters = this.getRosters(row.id, row);
    const cycleBalls = this.getCycleBalls(row.id, row.cycle);
    const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
    const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

    const innings1 = computeInningsScorecard({
      innings: 1,
      battingTeam: row.team1,
      bowlingTeam: row.team2,
      balls: inn1Balls,
      oversPerInnings: row.overs_per_innings,
      target: null,
      battersOrder: rosters.team1.batters,
    });

    const innings2 =
      row.current_innings === 2 || inn2Balls.length > 0
        ? computeInningsScorecard({
            innings: 2,
            battingTeam: row.team2,
            bowlingTeam: row.team1,
            balls: inn2Balls,
            oversPerInnings: row.overs_per_innings,
            target: row.target,
            battersOrder: rosters.team2.batters,
          })
        : null;

    return { innings1, innings2, cycleBalls };
  }

  private computeOverState(
    row: MatchRow,
    activeInnings: InningsScorecard
  ): { currentOver: number; nextPredictableOver: number | null } {
    if (row.status === 'completed') {
      return { currentOver: row.overs_per_innings, nextPredictableOver: null };
    }
    const startedOvers = new Set(activeInnings.overs.map((o) => o.over));
    const currentOver = Math.min(row.overs_per_innings, Math.floor(activeInnings.legalBalls / 6) + 1);

    // Find earliest over in current innings that has NOT yet had a single ball bowled
    let nextPredictableOver: number | null = null;
    for (let ov = currentOver; ov <= row.overs_per_innings; ov++) {
      if (!startedOvers.has(ov)) {
        nextPredictableOver = ov;
        break;
      }
    }
    return { currentOver, nextPredictableOver };
  }

  public buildMatchSummary(row: MatchRow): MatchSummary {
    const { innings1, innings2 } = this.computeMatchInnings(row);
    const active = row.current_innings === 2 && innings2 ? innings2 : innings1;
    const { currentOver, nextPredictableOver } = this.computeOverState(row, active);

    const maxBalls = row.overs_per_innings * 6;
    const ballsRemaining = Math.max(0, maxBalls - active.legalBalls);
    const runsNeeded =
      row.current_innings === 2 && row.target !== null ? Math.max(0, row.target - active.runs) : null;
    const requiredRunRate =
      runsNeeded !== null && ballsRemaining > 0
        ? Number((runsNeeded / (ballsRemaining / 6)).toFixed(2))
        : null;

    return {
      id: row.id,
      title: row.title,
      format: row.format,
      venue: row.venue,
      team1: row.team1,
      team1Short: row.team1_short,
      team2: row.team2,
      team2Short: row.team2_short,
      oversPerInnings: row.overs_per_innings,
      status: row.status,
      cycle: row.cycle,
      currentInnings: row.current_innings,
      battingTeam: row.batting_team,
      bowlingTeam: row.bowling_team,
      target: row.target,
      toss: row.toss,
      resultText: row.result_text,
      isPaused: row.is_paused === 1,
      lastSeq: this.getLastSeq(row.id),
      scoreSummary: {
        runs: active.runs,
        wickets: active.wickets,
        oversDisplay: active.oversDisplay,
        runRate: active.runRate,
        requiredRunRate,
        runsNeeded,
        ballsRemaining: row.current_innings === 2 ? ballsRemaining : null,
      },
      firstInningsScore:
        row.current_innings === 2
          ? {
              team: row.team1,
              runs: innings1.runs,
              wickets: innings1.wickets,
              oversDisplay: innings1.oversDisplay,
            }
          : null,
      currentOver,
      nextPredictableOver,
    };
  }

  public getMatchDetail(matchId: string): MatchDetail | null {
    const row = this.getMatchRow(matchId);
    if (!row) return null;

    const { innings1, innings2, cycleBalls } = this.computeMatchInnings(row);
    const summary = this.buildMatchSummary(row);
    const active = row.current_innings === 2 && innings2 ? innings2 : innings1;

    const inningsList = innings2 ? [innings1, innings2] : [innings1];
    const recentBalls = [...cycleBalls].reverse().slice(0, 60);

    // Current over balls (or last completed over if 0 balls in new over)
    const activeInningsBalls = cycleBalls.filter((b) => b.innings === active.innings);
    const lastBall = activeInningsBalls[activeInningsBalls.length - 1];
    const displayOverNum = lastBall ? lastBall.over : 1;
    const thisOverBalls = activeInningsBalls.filter((b) => b.over === displayOverNum);

    const activeBatters = active.batters.filter((b) => b.isStriker || b.isNonStriker);
    const currentBowler = active.bowlers.find((bw) => bw.isCurrent) || active.bowlers[active.bowlers.length - 1] || null;

    const summaryRows = db
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC')
      .all(matchId, row.cycle) as Array<{
      id: number;
      match_id: string;
      cycle: number;
      innings: 1 | 2;
      batting_team: string;
      score_line: string;
      summary_text: string;
      highlights_json: string;
      created_at: string;
    }>;

    const inningsSummaries: InningsSummaryData[] = summaryRows.map((s) => ({
      id: s.id,
      matchId: s.match_id,
      cycle: s.cycle,
      innings: s.innings,
      battingTeam: s.batting_team,
      scoreLine: s.score_line,
      summary: s.summary_text,
      highlights: JSON.parse(s.highlights_json) as string[],
      createdAt: s.created_at,
    }));

    return {
      ...summary,
      innings: inningsList,
      recentBalls,
      thisOverBalls,
      inningsSummaries,
      activeBatters,
      currentBowler,
    };
  }

  public startNextCycle(matchId: string): MatchSummary {
    const row = this.getMatchRow(matchId);
    if (!row) throw new Error('Match not found');

    const nextCycle = row.cycle + 1;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE matches
       SET cycle = ?, status = 'live', current_innings = 1, batting_team = team1,
           bowling_team = team2, target = NULL, result_text = NULL, updated_at = ?
       WHERE id = ?`
    ).run(nextCycle, now, matchId);

    this.cooldownTicks.delete(matchId);
    const updated = this.getMatchRow(matchId)!;
    const summary = this.buildMatchSummary(updated);

    pubSubHub.publish(matchId, {
      type: 'match_state',
      matchId,
      cycle: updated.cycle,
      status: updated.status,
      resultText: null,
      isPaused: updated.is_paused === 1,
      currentInnings: updated.current_innings,
      nextPredictableOver: summary.nextPredictableOver,
    });

    return summary;
  }

  public simulateAdminAction(matchId: string, opts: SimulateOptions = {}): {
    balls: BallEvent[];
    match: MatchSummary;
  } {
    const row = this.getMatchRow(matchId);
    if (!row) throw new Error('Match not found');

    const action = opts.action || 'ball';

    if (action === 'pause' || action === 'resume') {
      const paused = action === 'pause' ? 1 : 0;
      db.prepare('UPDATE matches SET is_paused = ?, updated_at = ? WHERE id = ?').run(
        paused,
        new Date().toISOString(),
        matchId
      );
      const updated = this.getMatchRow(matchId)!;
      const summary = this.buildMatchSummary(updated);
      pubSubHub.publish(matchId, {
        type: 'match_state',
        matchId,
        cycle: updated.cycle,
        status: updated.status,
        resultText: updated.result_text,
        isPaused: paused === 1,
        currentInnings: updated.current_innings,
        nextPredictableOver: summary.nextPredictableOver,
      });
      return { balls: [], match: summary };
    }

    if (action === 'reset') {
      this.startNextCycle(matchId);
      const ball = this.simulateOneBall(matchId);
      const updated = this.getMatchRow(matchId)!;
      return { balls: [ball], match: this.buildMatchSummary(updated) };
    }

    if (row.status === 'completed') {
      this.startNextCycle(matchId);
    }

    if (action === 'over') {
      const produced: BallEvent[] = [];
      const startRow = this.getMatchRow(matchId)!;
      const startCycle = startRow.cycle;
      const startInnings = startRow.current_innings;

      for (let i = 0; i < 12; i++) {
        const current = this.getMatchRow(matchId)!;
        if (current.cycle !== startCycle || current.current_innings !== startInnings || current.status === 'completed') {
          break;
        }
        const ball = this.simulateOneBall(matchId);
        produced.push(ball);
        if (ball.legalBall && ball.ballInOver === 6) {
          break;
        }
      }
      return { balls: produced, match: this.buildMatchSummary(this.getMatchRow(matchId)!) };
    }

    const forced: Partial<SimulateOptions> = { ...opts };
    if (action === 'wicket') {
      forced.wicket = true;
      forced.runs = 0;
      forced.extraType = null;
    } else if (action === 'six') {
      forced.wicket = false;
      forced.runs = 6;
      forced.extraType = null;
    } else if (action === 'four') {
      forced.wicket = false;
      forced.runs = 4;
      forced.extraType = null;
    } else if (action === 'wide') {
      forced.wicket = false;
      forced.runs = 0;
      forced.extraType = 'wide';
    }

    const ball = this.simulateOneBall(matchId, forced);
    return { balls: [ball], match: this.buildMatchSummary(this.getMatchRow(matchId)!) };
  }

  public simulateOneBall(matchId: string, forced?: Partial<SimulateOptions>): BallEvent {
    let row = this.getMatchRow(matchId);
    if (!row) throw new Error(`Match ${matchId} not found`);

    if (row.status === 'completed') {
      this.startNextCycle(matchId);
      row = this.getMatchRow(matchId)!;
    }

    const rosters = this.getRosters(matchId, row);
    const { innings1, innings2 } = this.computeMatchInnings(row);
    const active = row.current_innings === 2 && innings2 ? innings2 : innings1;
    const battingRoster = row.current_innings === 1 ? rosters.team1 : rosters.team2;
    const bowlingRoster = row.current_innings === 1 ? rosters.team2 : rosters.team1;

    const currentOverNumber = Math.floor(active.legalBalls / 6) + 1;
    const legalBallsInThisOver = active.legalBalls % 6;

    // Pick striker & non-striker from active scorecard
    const strikerObj = active.batters.find((b) => b.isStriker) || active.batters.find((b) => !b.isOut);
    const nonStrikerObj =
      active.batters.find((b) => b.isNonStriker) ||
      active.batters.find((b) => !b.isOut && b.name !== strikerObj?.name);

    const batter = strikerObj?.name || battingRoster.batters[0];
    const nonStriker = nonStrikerObj?.name || battingRoster.batters[1];

    // Pick bowler for this over: deterministic rotation across overs so same bowler doesn't bowl back-to-back
    const bowler = bowlingRoster.bowlers[(currentOverNumber - 1) % bowlingRoster.bowlers.length];

    // Determine ball outcome (or honor admin forced outcome)
    let extraType: ExtraType = forced?.extraType !== undefined ? forced.extraType : null;
    let batsmanRuns = 0;
    let extraRuns = 0;
    let isWicket = false;
    let wicketType: string | null = null;
    let dismissedBatter: string | null = null;

    if (forced && (forced.wicket || forced.extraType || typeof forced.runs === 'number')) {
      if (forced.extraType === 'wide') {
        extraType = 'wide';
        extraRuns = 1;
        batsmanRuns = 0;
      } else if (forced.extraType === 'noball') {
        extraType = 'noball';
        extraRuns = 1;
        batsmanRuns = typeof forced.runs === 'number' ? Math.max(0, Math.min(6, forced.runs)) : 1;
      } else if (forced.extraType === 'bye' || forced.extraType === 'legbye') {
        extraType = forced.extraType;
        extraRuns = typeof forced.runs === 'number' ? Math.max(1, Math.min(4, forced.runs)) : 1;
      } else if (forced.wicket) {
        isWicket = true;
        wicketType = 'caught';
        dismissedBatter = batter;
      } else if (typeof forced.runs === 'number') {
        batsmanRuns = Math.max(0, Math.min(6, forced.runs));
      }
    } else {
      const r = Math.random();
      if (r < 0.025) {
        extraType = 'wide';
        extraRuns = 1;
      } else if (r < 0.037) {
        extraType = 'noball';
        extraRuns = 1;
        batsmanRuns = Math.random() < 0.4 ? 4 : Math.random() < 0.6 ? 1 : 0;
      } else if (r < 0.045) {
        extraType = Math.random() < 0.5 ? 'legbye' : 'bye';
        extraRuns = 1;
      } else if (r < 0.095) {
        isWicket = true;
        const wRoll = Math.random();
        wicketType =
          wRoll < 0.52
            ? 'caught'
            : wRoll < 0.74
              ? 'bowled'
              : wRoll < 0.88
                ? 'lbw'
                : wRoll < 0.95
                  ? 'stumped'
                  : 'run out';
        dismissedBatter = batter;
      } else if (r < 0.37) {
        batsmanRuns = 0;
      } else if (r < 0.69) {
        batsmanRuns = 1;
      } else if (r < 0.80) {
        batsmanRuns = 2;
      } else if (r < 0.82) {
        batsmanRuns = 3;
      } else if (r < 0.94) {
        batsmanRuns = 4;
      } else {
        batsmanRuns = 6;
      }
    }

    const legalBall = extraType !== 'wide' && extraType !== 'noball';
    const totalBallRuns = batsmanRuns + extraRuns;
    const newLegalBalls = active.legalBalls + (legalBall ? 1 : 0);
    const newTotalRuns = active.runs + totalBallRuns;
    const newTotalWickets = active.wickets + (isWicket ? 1 : 0);
    const ballInOver = legalBall ? legalBallsInThisOver + 1 : legalBallsInThisOver;
    const overLabel = `${currentOverNumber - 1}.${legalBall ? ballInOver : Math.max(1, legalBallsInThisOver + 1)}`;
    const oversDisplay = formatOvers(newLegalBalls);
    const runRate = calculateRunRate(newTotalRuns, newLegalBalls);

    const commentary = buildFactualCommentary({
      overLabel,
      bowler,
      batter,
      batsmanRuns,
      extraRuns,
      extraType,
      isWicket,
      wicketType,
    });

    const now = new Date().toISOString();

    // Atomic insert with monotonically increasing integer seq per match
    const insertTx = db.transaction(() => {
      const seqRow = db
        .prepare('SELECT COALESCE(MAX(seq), 0) + 1 as nextSeq FROM balls WHERE match_id = ?')
        .get(matchId) as { nextSeq: number };
      const seq = seqRow.nextSeq;

      db.prepare(
        `INSERT INTO balls (
          match_id, seq, cycle, innings, over_number, ball_in_over, over_label,
          legal_ball, batsman_runs, extra_runs, total_ball_runs, extra_type,
          is_wicket, wicket_type, dismissed_batter, batter, non_striker, bowler,
          batting_team, commentary, ai_commentary, total_runs, total_wickets,
          overs_display, run_rate, created_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, NULL, ?, ?,
          ?, ?, ?
        )`
      ).run(
        matchId,
        seq,
        row!.cycle,
        row!.current_innings,
        currentOverNumber,
        ballInOver,
        overLabel,
        legalBall ? 1 : 0,
        batsmanRuns,
        extraRuns,
        totalBallRuns,
        extraType,
        isWicket ? 1 : 0,
        wicketType,
        dismissedBatter,
        batter,
        nonStriker,
        bowler,
        row!.batting_team,
        commentary,
        newTotalRuns,
        newTotalWickets,
        oversDisplay,
        runRate,
        now
      );

      return seq;
    });

    const seq = insertTx();

    const ballEvent: BallEvent = {
      type: 'ball',
      seq,
      matchId,
      cycle: row.cycle,
      innings: row.current_innings,
      over: currentOverNumber,
      ballInOver,
      overLabel,
      legalBall,
      batsmanRuns,
      extraRuns,
      runs: totalBallRuns,
      extraType,
      isWicket,
      wicketType,
      dismissedBatter,
      batter,
      nonStriker,
      bowler,
      battingTeam: row.batting_team,
      commentary,
      aiCommentary: null,
      totalRuns: newTotalRuns,
      totalWickets: newTotalWickets,
      oversDisplay,
      runRate,
      createdAt: now,
    };

    // IMMEDIATELY broadcast the ball (M3: < 1s fan-out; M6a: NEVER wait for LLM!)
    pubSubHub.publish(matchId, ballEvent);

    // Check if over completed OR innings completed -> score predictions & handle innings/match transitions
    const maxLegalBalls = row.overs_per_innings * 6;
    const inningsEnded =
      newTotalWickets >= 10 ||
      newLegalBalls >= maxLegalBalls ||
      (row.current_innings === 2 && row.target !== null && newTotalRuns >= row.target);

    const overCompleted = (legalBall && ballInOver === 6) || inningsEnded;

    if (overCompleted) {
      this.scoreOverPredictions(matchId, row.cycle, row.current_innings, currentOverNumber);
    }

    if (inningsEnded) {
      this.handleInningsCompletion(matchId, row.cycle, row.current_innings, newTotalRuns, newTotalWickets);
    }

    // Keep live factual commentary without draining the daily Gemini API quota on simulated ticks
    return ballEvent;
  }

  private enrichBallWithAiCommentary(ball: BallEvent): void {
    generateBallCommentary(ball)
      .then((aiLine) => {
        if (!aiLine) return;
        db.prepare('UPDATE balls SET ai_commentary = ? WHERE match_id = ? AND seq = ?').run(
          aiLine,
          ball.matchId,
          ball.seq
        );
        pubSubHub.publish(ball.matchId, {
          type: 'commentary_update',
          matchId: ball.matchId,
          seq: ball.seq,
          commentary: aiLine,
        });
      })
      .catch(() => {
        // Non-blocking: live feed already succeeded with factual line
      });
  }

  private handleInningsCompletion(
    matchId: string,
    cycle: number,
    completedInnings: 1 | 2,
    finalRuns: number,
    finalWickets: number
  ): void {
    const row = this.getMatchRow(matchId);
    if (!row) return;
    const { innings1, innings2 } = this.computeMatchInnings(row);
    const completedScorecard = completedInnings === 1 ? innings1 : innings2 || innings1;
    const now = new Date().toISOString();

    if (completedInnings === 1) {
      const target = finalRuns + 1;
      db.prepare(
        `UPDATE matches
         SET current_innings = 2, batting_team = team2, bowling_team = team1,
             target = ?, status = 'live', updated_at = ?
         WHERE id = ?`
      ).run(target, now, matchId);

      const updated = this.getMatchRow(matchId)!;
      const summary = this.buildMatchSummary(updated);
      pubSubHub.publish(matchId, {
        type: 'match_state',
        matchId,
        cycle,
        status: updated.status,
        resultText: null,
        isPaused: updated.is_paused === 1,
        currentInnings: 2,
        nextPredictableOver: summary.nextPredictableOver,
      });
    } else {
      let resultText = 'Match tied';
      if (row.target !== null) {
        if (finalRuns >= row.target) {
          const wicketsLeft = Math.max(1, 10 - finalWickets);
          resultText = `${row.team2} won by ${wicketsLeft} wicket${wicketsLeft > 1 ? 's' : ''}`;
        } else if (finalRuns === row.target - 1) {
          resultText = 'Match tied!';
        } else {
          const margin = row.target - 1 - finalRuns;
          resultText = `${row.team1} won by ${margin} run${margin > 1 ? 's' : ''}`;
        }
      }

      db.prepare(
        `UPDATE matches SET status = 'completed', result_text = ?, updated_at = ? WHERE id = ?`
      ).run(resultText, now, matchId);

      // Hold result for 2 simulator ticks (~15.6s) before looping forever
      this.cooldownTicks.set(matchId, 2);

      pubSubHub.publish(matchId, {
        type: 'match_state',
        matchId,
        cycle,
        status: 'completed',
        resultText,
        isPaused: row.is_paused === 1,
        currentInnings: 2,
        nextPredictableOver: null,
      });
    }

    // G2: Generate & broadcast AI innings summary with 3 highlights asynchronously
    generateInningsSummary({
      matchTitle: row.title,
      scorecard: completedScorecard,
      target: completedInnings === 1 ? finalRuns + 1 : row.target,
    })
      .then((aiSummary) => {
        if (!aiSummary) return;
        const scoreLine = `${completedScorecard.runs}/${completedScorecard.wickets} (${completedScorecard.oversDisplay} ov)`;
        const createdAt = new Date().toISOString();
        const res = db
          .prepare(
            `INSERT OR REPLACE INTO innings_summaries
             (match_id, cycle, innings, batting_team, score_line, summary_text, highlights_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            matchId,
            cycle,
            completedInnings,
            completedScorecard.battingTeam,
            scoreLine,
            aiSummary.summary,
            JSON.stringify(aiSummary.highlights),
            createdAt
          );

        const summaryData: InningsSummaryData = {
          id: Number(res.lastInsertRowid),
          matchId,
          cycle,
          innings: completedInnings,
          battingTeam: completedScorecard.battingTeam,
          scoreLine,
          summary: aiSummary.summary,
          highlights: aiSummary.highlights,
          createdAt,
        };

        pubSubHub.publish(matchId, {
          type: 'innings_summary',
          matchId,
          summary: summaryData,
        });
      })
      .catch(() => {
        // Non-blocking
      });
  }

  public submitPrediction(params: {
    matchId: string;
    userId: string;
    innings: number;
    over: number;
    bucket: string;
  }): PredictionRecord {
    const { matchId, userId, innings, over, bucket } = params;
    const row = this.getMatchRow(matchId);
    if (!row) throw new ServiceError('Match not found.', 404);

    if (innings !== 1 && innings !== 2) {
      throw new ServiceError('Innings must be 1 or 2.', 400);
    }
    if (!Number.isInteger(over) || over < 1 || over > row.overs_per_innings) {
      throw new ServiceError(`Over must be an integer between 1 and ${row.overs_per_innings}.`, 400);
    }
    if (bucket !== '0-5' && bucket !== '6-10' && bucket !== '11+') {
      throw new ServiceError('Bucket must be "0-5", "6-10", or "11+".', 400);
    }

    if (row.status === 'completed') {
      throw new ServiceError('Match has completed; wait for the next match cycle to predict.', 409);
    }

    // M4: Lock predictions once the over has started (or if innings has already passed)
    if (innings < row.current_innings) {
      throw new ServiceError(`Innings ${innings} has already finished. Predictions are locked.`, 409);
    }

    const startedBall = db
      .prepare(
        `SELECT COUNT(*) as count FROM balls
         WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number >= ?`
      )
      .get(matchId, row.cycle, innings, over) as { count: number };

    if (startedBall.count > 0) {
      throw new ServiceError(
        `Over ${over} (Innings ${innings}) has already started. Predictions are locked once an over begins.`,
        409
      );
    }

    // M4: Enforce one prediction per fan per over
    const existing = db
      .prepare(
        `SELECT id FROM predictions
         WHERE match_id = ? AND cycle = ? AND user_id = ? AND innings = ? AND over_number = ?`
      )
      .get(matchId, row.cycle, userId, innings, over);

    if (existing) {
      throw new ServiceError('You have already submitted a prediction for this over.', 409);
    }

    const now = new Date().toISOString();
    let insertedId = 0;
    try {
      const res = db
        .prepare(
          `INSERT INTO predictions (match_id, cycle, user_id, innings, over_number, bucket, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(matchId, row.cycle, userId, innings, over, bucket, now);
      insertedId = Number(res.lastInsertRowid);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/UNIQUE constraint|SQLITE_CONSTRAINT/i.test(msg)) {
        throw new ServiceError('You have already submitted a prediction for this over.', 409);
      }
      throw err;
    }

    return {
      id: insertedId,
      matchId,
      cycle: row.cycle,
      userId,
      innings: innings as 1 | 2,
      over,
      bucket: bucket as PredictionBucket,
      pointsAwarded: null,
      actualRuns: null,
      actualBucket: null,
      scored: false,
      createdAt: now,
    };
  }

  public getUserPredictions(matchId: string, userId: string): PredictionRecord[] {
    const row = this.getMatchRow(matchId);
    if (!row) return [];
    const rows = db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND cycle = ? AND user_id = ?
         ORDER BY innings DESC, over_number DESC`
      )
      .all(matchId, row.cycle, userId) as Array<{
      id: number;
      match_id: string;
      cycle: number;
      user_id: string;
      innings: 1 | 2;
      over_number: number;
      bucket: PredictionBucket;
      points_awarded: number | null;
      actual_runs: number | null;
      actual_bucket: PredictionBucket | null;
      scored: number;
      created_at: string;
    }>;

    return rows.map((p) => ({
      id: p.id,
      matchId: p.match_id,
      cycle: p.cycle,
      userId: p.user_id,
      innings: p.innings,
      over: p.over_number,
      bucket: p.bucket,
      pointsAwarded: p.points_awarded,
      actualRuns: p.actual_runs,
      actualBucket: p.actual_bucket,
      scored: p.scored === 1,
      createdAt: p.created_at,
    }));
  }

  public scoreOverPredictions(matchId: string, cycle: number, innings: 1 | 2, overNumber: number): void {
    const sumRow = db
      .prepare(
        `SELECT COALESCE(SUM(total_ball_runs), 0) as overRuns
         FROM balls
         WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ?`
      )
      .get(matchId, cycle, innings, overNumber) as { overRuns: number };

    const actualRuns = sumRow.overRuns;
    const actualBucket = getBucketForRuns(actualRuns);

    const unscored = db
      .prepare(
        `SELECT id, bucket FROM predictions
         WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ? AND scored = 0`
      )
      .all(matchId, cycle, innings, overNumber) as Array<{ id: number; bucket: PredictionBucket }>;

    if (unscored.length === 0) return;

    const updateStmt = db.prepare(
      `UPDATE predictions
       SET points_awarded = ?, actual_runs = ?, actual_bucket = ?, scored = 1
       WHERE id = ?`
    );

    const tx = db.transaction(() => {
      for (const pred of unscored) {
        const pts = scorePrediction(pred.bucket, actualBucket);
        updateStmt.run(pts, actualRuns, actualBucket, pred.id);
      }
    });
    tx();

    const leaderboard = this.getLeaderboard(matchId);
    pubSubHub.publish(matchId, {
      type: 'leaderboard',
      matchId,
      leaderboard,
      scoredOver: {
        innings,
        over: overNumber,
        runs: actualRuns,
        bucket: actualBucket,
      },
    });
  }

  public getLeaderboard(matchId: string): LeaderboardEntry[] {
    const rows = db
      .prepare(
        `SELECT
           p.user_id as userId,
           COALESCE(u.name, 'Match Director') as name,
           COALESCE(SUM(p.points_awarded), 0) as points,
           SUM(CASE WHEN p.points_awarded = 10 THEN 1 ELSE 0 END) as correctCount,
           SUM(CASE WHEN p.points_awarded = 3 THEN 1 ELSE 0 END) as adjacentCount,
           COUNT(*) as totalPredictions
         FROM predictions p
         LEFT JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ? AND p.scored = 1
         GROUP BY p.user_id
         ORDER BY points DESC, correctCount DESC, name ASC
         LIMIT 50`
      )
      .all(matchId) as Array<{
      userId: string;
      name: string;
      points: number;
      correctCount: number;
      adjacentCount: number;
      totalPredictions: number;
    }>;

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.userId,
      name: r.name,
      points: r.points,
      correctCount: r.correctCount,
      adjacentCount: r.adjacentCount,
      totalPredictions: r.totalPredictions,
    }));
  }

  public saveChatMessage(params: {
    matchId: string;
    userId: string;
    userName: string;
    role: 'fan' | 'admin';
    text: string;
  }): ChatMessage {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO chat_messages (match_id, user_id, user_name, user_role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(params.matchId, params.userId, params.userName, params.role, params.text, now);

    const msg: ChatMessage = {
      id: Number(res.lastInsertRowid),
      matchId: params.matchId,
      userId: params.userId,
      userName: params.userName,
      role: params.role,
      text: params.text,
      createdAt: now,
    };

    pubSubHub.publish(params.matchId, {
      type: 'chat',
      matchId: params.matchId,
      message: msg,
    });

    return msg;
  }

  public getRecentChat(matchId: string, limit = 60): ChatMessage[] {
    const rows = db
      .prepare(
        `SELECT id, match_id, user_id, user_name, user_role, text, created_at
         FROM chat_messages
         WHERE match_id = ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(matchId, limit) as Array<{
      id: number;
      match_id: string;
      user_id: string;
      user_name: string;
      user_role: 'fan' | 'admin';
      text: string;
      created_at: string;
    }>;

    return rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      role: r.user_role,
      text: r.text,
      createdAt: r.created_at,
    }));
  }
}

export class ServiceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const matchService = new MatchService();
