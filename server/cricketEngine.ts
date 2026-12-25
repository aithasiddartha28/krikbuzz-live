import type {
  BallEvent,
  BatterStat,
  BowlerStat,
  ExtraType,
  FallOfWicket,
  InningsScorecard,
  OverSummary,
  PredictionBucket,
} from '../shared/types.ts';
import type { BallRow } from './db.ts';

export interface TeamRoster {
  name: string;
  short: string;
  batters: string[];
  bowlers: string[];
}

export const MATCH_ROSTERS: Record<string, { team1: TeamRoster; team2: TeamRoster }> = {
  demo: {
    team1: {
      name: 'India',
      short: 'IND',
      batters: [
        'Rohit Sharma',
        'Yashasvi Jaiswal',
        'Virat Kohli',
        'Suryakumar Yadav',
        'Rishabh Pant',
        'Hardik Pandya',
        'Ravindra Jadeja',
        'Axar Patel',
        'Kuldeep Yadav',
        'Jasprit Bumrah',
        'Arshdeep Singh',
      ],
      bowlers: [
        'Jasprit Bumrah',
        'Arshdeep Singh',
        'Hardik Pandya',
        'Axar Patel',
        'Kuldeep Yadav',
        'Ravindra Jadeja',
      ],
    },
    team2: {
      name: 'Australia',
      short: 'AUS',
      batters: [
        'Travis Head',
        'Mitchell Marsh',
        'Glenn Maxwell',
        'Marcus Stoinis',
        'Tim David',
        'Josh Inglis',
        'Matthew Wade',
        'Pat Cummins',
        'Mitchell Starc',
        'Adam Zampa',
        'Josh Hazlewood',
      ],
      bowlers: [
        'Mitchell Starc',
        'Josh Hazlewood',
        'Pat Cummins',
        'Adam Zampa',
        'Marcus Stoinis',
        'Glenn Maxwell',
      ],
    },
  },
  'mumbai-chennai': {
    team1: {
      name: 'Mumbai Mavericks',
      short: 'MUM',
      batters: [
        'Ishan Kishan',
        'Rohit Sharma',
        'Tilak Varma',
        'Suryakumar Yadav',
        'Hardik Pandya',
        'Nehal Wadhera',
        'Tim David',
        'Piyush Chawla',
        'Gerald Coetzee',
        'Jasprit Bumrah',
        'Akash Madhwal',
      ],
      bowlers: [
        'Jasprit Bumrah',
        'Gerald Coetzee',
        'Hardik Pandya',
        'Piyush Chawla',
        'Akash Madhwal',
      ],
    },
    team2: {
      name: 'Chennai Kings',
      short: 'CHE',
      batters: [
        'Ruturaj Gaikwad',
        'Rachin Ravindra',
        'Ajinkya Rahane',
        'Shivam Dube',
        'Daryl Mitchell',
        'Ravindra Jadeja',
        'MS Dhoni',
        'Shardul Thakur',
        'Deepak Chahar',
        'Maheesh Theekshana',
        'Matheesha Pathirana',
      ],
      bowlers: [
        'Deepak Chahar',
        'Matheesha Pathirana',
        'Shardul Thakur',
        'Ravindra Jadeja',
        'Maheesh Theekshana',
      ],
    },
  },
};

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number((runs / (legalBalls / 6)).toFixed(2));
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_ORDER: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function scorePrediction(predicted: PredictionBucket, actual: PredictionBucket): number {
  const pIdx = BUCKET_ORDER.indexOf(predicted);
  const aIdx = BUCKET_ORDER.indexOf(actual);
  if (pIdx === -1 || aIdx === -1) return 0;
  const diff = Math.abs(pIdx - aIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function ballRowToEvent(row: BallRow): BallEvent {
  return {
    type: 'ball',
    seq: row.seq,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over_number,
    ballInOver: row.ball_in_over,
    overLabel: row.over_label,
    legalBall: row.legal_ball === 1,
    batsmanRuns: row.batsman_runs,
    extraRuns: row.extra_runs,
    runs: row.total_ball_runs,
    extraType: row.extra_type,
    isWicket: row.is_wicket === 1,
    wicketType: row.wicket_type,
    dismissedBatter: row.dismissed_batter,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    battingTeam: row.batting_team,
    commentary: row.ai_commentary || row.commentary,
    aiCommentary: row.ai_commentary,
    totalRuns: row.total_runs,
    totalWickets: row.total_wickets,
    oversDisplay: row.overs_display,
    runRate: row.run_rate,
    createdAt: row.created_at,
  };
}

export function computeInningsScorecard(params: {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  balls: BallEvent[];
  oversPerInnings: number;
  target: number | null;
  battersOrder: string[];
}): InningsScorecard {
  const { innings, battingTeam, bowlingTeam, balls, oversPerInnings, target, battersOrder } = params;

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };

  const batterMap = new Map<string, BatterStat>();
  const bowlerMap = new Map<string, BowlerStat & { overRunsTrack: Map<number, { runs: number; legalBalls: number }> }>();
  const overMap = new Map<number, OverSummary>();
  const fallOfWickets: FallOfWicket[] = [];

  const ensureBatter = (name: string): BatterStat => {
    let b = batterMap.get(name);
    if (!b) {
      b = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: 'not out',
        isStriker: false,
        isNonStriker: false,
      };
      batterMap.set(name, b);
    }
    return b;
  };

  const ensureBowler = (name: string) => {
    let bw = bowlerMap.get(name);
    if (!bw) {
      bw = {
        name,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runs: 0,
        wickets: 0,
        economy: 0,
        isCurrent: false,
        overRunsTrack: new Map(),
      };
      bowlerMap.set(name, bw);
    }
    return bw;
  };

  // Pre-seed openers if innings has started with 0 balls
  if (balls.length === 0 && battersOrder.length >= 2) {
    const o1 = ensureBatter(battersOrder[0]);
    o1.isStriker = true;
    const o2 = ensureBatter(battersOrder[1]);
    o2.isNonStriker = true;
  }

  let lastStriker = battersOrder[0] || '';
  let lastNonStriker = battersOrder[1] || '';
  let lastBowler = '';

  for (const ball of balls) {
    runs += ball.runs;
    if (ball.legalBall) {
      legalBalls += 1;
    }

    if (ball.extraType === 'wide') {
      extras.wides += ball.extraRuns;
      extras.total += ball.extraRuns;
    } else if (ball.extraType === 'noball') {
      extras.noBalls += ball.extraRuns;
      extras.total += ball.extraRuns;
    } else if (ball.extraType === 'bye') {
      extras.byes += ball.extraRuns;
      extras.total += ball.extraRuns;
    } else if (ball.extraType === 'legbye') {
      extras.legByes += ball.extraRuns;
      extras.total += ball.extraRuns;
    }

    const batter = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);

    // Wides do NOT count as a ball faced by the batter; no-balls & legal balls do
    if (ball.extraType !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += ball.batsmanRuns;
    if (ball.batsmanRuns === 4) batter.fours += 1;
    if (ball.batsmanRuns === 6) batter.sixes += 1;
    batter.strikeRate = batter.balls > 0 ? Number(((batter.runs / batter.balls) * 100).toFixed(1)) : 0;

    const bowler = ensureBowler(ball.bowler);
    if (ball.legalBall) {
      bowler.legalBalls += 1;
    }
    // Bowler concedes batsman runs + wide/noball extras (not byes/legbyes)
    const bowlerConceded =
      ball.extraType === 'bye' || ball.extraType === 'legbye' ? 0 : ball.runs;
    bowler.runs += bowlerConceded;

    const overRec = bowler.overRunsTrack.get(ball.over) || { runs: 0, legalBalls: 0 };
    overRec.runs += bowlerConceded;
    if (ball.legalBall) overRec.legalBalls += 1;
    bowler.overRunsTrack.set(ball.over, overRec);

    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.dismissedBatter || ball.batter;
      const outBatter = ensureBatter(outName);
      outBatter.isOut = true;
      outBatter.dismissal =
        ball.wicketType === 'run out'
          ? 'run out'
          : ball.wicketType === 'bowled'
            ? `b ${ball.bowler}`
            : ball.wicketType === 'lbw'
              ? `lbw b ${ball.bowler}`
              : ball.wicketType === 'stumped'
                ? `st wk b ${ball.bowler}`
                : `c fielder b ${ball.bowler}`;

      if (ball.wicketType !== 'run out') {
        bowler.wickets += 1;
      }

      fallOfWickets.push({
        wicketNumber: wickets,
        score: runs,
        overLabel: ball.overLabel,
        batter: outName,
      });
    }

    // Over-by-over summary
    let ov = overMap.get(ball.over);
    if (!ov) {
      ov = {
        innings,
        over: ball.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        completed: false,
        bucket: '0-5',
        balls: [],
      };
      overMap.set(ball.over, ov);
    }
    ov.runs += ball.runs;
    if (ball.isWicket) ov.wickets += 1;
    if (ball.legalBall) ov.legalBalls += 1;
    ov.completed = ov.legalBalls >= 6;
    ov.bucket = getBucketForRuns(ov.runs);
    ov.balls.push({
      seq: ball.seq,
      label: formatBallChipLabel(ball),
      runs: ball.runs,
      isWicket: ball.isWicket,
      extraType: ball.extraType,
      batsmanRuns: ball.batsmanRuns,
    });

    // Track active crease positions after this delivery
    let nextStriker = ball.batter;
    let nextNonStriker = ball.nonStriker;
    if (ball.isWicket) {
      const outName = ball.dismissedBatter || ball.batter;
      const usedSet = new Set(batterMap.keys());
      const nextIn = battersOrder.find((n) => !usedSet.has(n));
      if (nextIn) {
        ensureBatter(nextIn);
        if (outName === nextStriker) nextStriker = nextIn;
        else nextNonStriker = nextIn;
      }
    }
    // Rotate strike on odd runs (except wides with 1 run total)
    const runSwaps = ball.extraType === 'wide' ? Math.max(0, ball.extraRuns - 1) : ball.batsmanRuns + (ball.extraType === 'bye' || ball.extraType === 'legbye' ? ball.extraRuns : 0);
    if (runSwaps % 2 === 1) {
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
    }
    // Swap strike at end of over
    if (ball.legalBall && legalBalls % 6 === 0) {
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
    }

    lastStriker = nextStriker;
    lastNonStriker = nextNonStriker;
    lastBowler = ball.bowler;
  }

  const maxLegalBalls = oversPerInnings * 6;
  const isComplete =
    wickets >= 10 ||
    legalBalls >= maxLegalBalls ||
    (innings === 2 && target !== null && runs >= target);

  for (const b of batterMap.values()) {
    b.isStriker = !isComplete && !b.isOut && b.name === lastStriker;
    b.isNonStriker = !isComplete && !b.isOut && b.name === lastNonStriker;
  }

  const bowlers: BowlerStat[] = Array.from(bowlerMap.values()).map((bw) => {
    let maidens = 0;
    for (const track of bw.overRunsTrack.values()) {
      if (track.legalBalls === 6 && track.runs === 0) maidens += 1;
    }
    return {
      name: bw.name,
      legalBalls: bw.legalBalls,
      overs: formatOvers(bw.legalBalls),
      maidens,
      runs: bw.runs,
      wickets: bw.wickets,
      economy: bw.legalBalls > 0 ? Number((bw.runs / (bw.legalBalls / 6)).toFixed(2)) : 0,
      isCurrent: !isComplete && bw.name === lastBowler,
    };
  });

  const overs = Array.from(overMap.values()).sort((a, b) => a.over - b.over);

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    oversDisplay: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    extras,
    batters: Array.from(batterMap.values()),
    bowlers,
    fallOfWickets,
    overs,
    isComplete,
  };
}

export function formatBallChipLabel(ball: Pick<BallEvent, 'isWicket' | 'extraType' | 'runs' | 'batsmanRuns' | 'extraRuns'>): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.extraRuns > 1 ? `${ball.extraRuns}Wd` : 'Wd';
  if (ball.extraType === 'noball') return ball.batsmanRuns > 0 ? `${ball.batsmanRuns + 1}Nb` : 'Nb';
  if (ball.extraType === 'bye') return `${ball.extraRuns}B`;
  if (ball.extraType === 'legbye') return `${ball.extraRuns}Lb`;
  return String(ball.batsmanRuns);
}

export function buildFactualCommentary(ball: {
  overLabel: string;
  bowler: string;
  batter: string;
  batsmanRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
}): string {
  const prefix = `${ball.bowler} to ${ball.batter}:`;
  if (ball.isWicket) {
    const how =
      ball.wicketType === 'bowled'
        ? 'OUT! Clean bowled through the gate!'
        : ball.wicketType === 'lbw'
          ? 'OUT! Trapped plumb in front, LBW!'
          : ball.wicketType === 'stumped'
            ? 'OUT! Beaten in flight and stumped in a flash!'
            : ball.wicketType === 'run out'
              ? 'OUT! Direct hit catches the batter short — run out!'
              : 'OUT! Sliced in the air and safely taken in the deep!';
    return `${prefix} ${how}`;
  }
  if (ball.extraType === 'wide') {
    return `${prefix} Strays down the leg side — called wide (${ball.extraRuns} extra).`;
  }
  if (ball.extraType === 'noball') {
    return `${prefix} Oversteps the crease — NO BALL! ${ball.batsmanRuns > 0 ? `Plus ${ball.batsmanRuns} off the bat.` : 'Free hit coming up.'}`;
  }
  if (ball.extraType === 'bye') {
    return `${prefix} Beats bat and keeper for ${ball.extraRuns} bye${ball.extraRuns > 1 ? 's' : ''}.`;
  }
  if (ball.extraType === 'legbye') {
    return `${prefix} Clips the pad and rolls away for ${ball.extraRuns} leg bye${ball.extraRuns > 1 ? 's' : ''}.`;
  }
  if (ball.batsmanRuns === 6) {
    return `${prefix} SIX! Launches it high and handsome over long-on!`;
  }
  if (ball.batsmanRuns === 4) {
    return `${prefix} FOUR! Cracked cleanly through the covers to the rope!`;
  }
  if (ball.batsmanRuns === 0) {
    return `${prefix} Good length delivery, solidly defended — dot ball.`;
  }
  if (ball.batsmanRuns === 1) {
    return `${prefix} Nudged into the gap for a sharp single.`;
  }
  if (ball.batsmanRuns === 2) {
    return `${prefix} Driven into the deep, comfortable couple taken.`;
  }
  return `${prefix} Placed into open outfield space, hard running brings ${ball.batsmanRuns} runs.`;
}
