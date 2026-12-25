export type UserRole = 'fan' | 'admin';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye' | null;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface BallEvent {
  type: 'ball';
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number; // 1-based over number (Over 1 = 0.1..0.6)
  ballInOver: number; // 1..6 legal ball count within over (or current count for extras)
  overLabel: string; // e.g., "0.1", "4.6"
  legalBall: boolean;
  batsmanRuns: number;
  extraRuns: number;
  runs: number; // total runs scored on this delivery
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  battingTeam: string;
  commentary: string; // instant factual line or AI-upgraded commentary
  aiCommentary: string | null;
  totalRuns: number;
  totalWickets: number;
  oversDisplay: string;
  runRate: number;
  createdAt: string;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string;
  isStriker: boolean;
  isNonStriker: boolean;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  isCurrent: boolean;
}

export interface OverSummary {
  innings: 1 | 2;
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  completed: boolean;
  bucket: PredictionBucket;
  balls: Array<{
    seq: number;
    label: string;
    runs: number;
    isWicket: boolean;
    extraType: ExtraType;
    batsmanRuns: number;
  }>;
}

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  overLabel: string;
  batter: string;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  batters: BatterStat[];
  bowlers: BowlerStat[];
  fallOfWickets: FallOfWicket[];
  overs: OverSummary[];
  isComplete: boolean;
}

export interface InningsSummaryData {
  id: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  scoreLine: string;
  summary: string;
  highlights: string[];
  createdAt: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  format: string;
  venue: string;
  team1: string;
  team1Short: string;
  team2: string;
  team2Short: string;
  oversPerInnings: number;
  status: 'live' | 'innings_break' | 'completed';
  cycle: number;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  toss: string;
  resultText: string | null;
  isPaused: boolean;
  lastSeq: number;
  scoreSummary: {
    runs: number;
    wickets: number;
    oversDisplay: string;
    runRate: number;
    requiredRunRate: number | null;
    runsNeeded: number | null;
    ballsRemaining: number | null;
  };
  firstInningsScore: {
    team: string;
    runs: number;
    wickets: number;
    oversDisplay: string;
  } | null;
  currentOver: number;
  nextPredictableOver: number | null;
}

export interface MatchDetail extends MatchSummary {
  innings: InningsScorecard[];
  recentBalls: BallEvent[];
  thisOverBalls: BallEvent[];
  inningsSummaries: InningsSummaryData[];
  activeBatters: BatterStat[];
  currentBowler: BowlerStat | null;
}

export interface PredictionRecord {
  id: number;
  matchId: string;
  cycle: number;
  userId: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  pointsAwarded: number | null;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  scored: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correctCount: number;
  adjacentCount: number;
  totalPredictions: number;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: string;
  userName: string;
  role: UserRole;
  text: string;
  createdAt: string;
}

export type WsServerMessage =
  | BallEvent
  | {
      type: 'commentary_update';
      matchId: string;
      seq: number;
      commentary: string;
    }
  | {
      type: 'chat';
      matchId: string;
      message: ChatMessage;
    }
  | {
      type: 'leaderboard';
      matchId: string;
      leaderboard: LeaderboardEntry[];
      scoredOver?: {
        innings: 1 | 2;
        over: number;
        runs: number;
        bucket: PredictionBucket;
      };
    }
  | {
      type: 'innings_summary';
      matchId: string;
      summary: InningsSummaryData;
    }
  | {
      type: 'match_state';
      matchId: string;
      cycle: number;
      status: MatchSummary['status'];
      resultText: string | null;
      isPaused: boolean;
      currentInnings: 1 | 2;
      nextPredictableOver: number | null;
    }
  | {
      type: 'replay_complete';
      matchId: string;
      replayedCount: number;
      lastSeq: number;
    };
