import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const dbPath = process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'krikbuzz.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    format TEXT NOT NULL,
    venue TEXT NOT NULL,
    team1 TEXT NOT NULL,
    team1_short TEXT NOT NULL,
    team2 TEXT NOT NULL,
    team2_short TEXT NOT NULL,
    overs_per_innings INTEGER NOT NULL DEFAULT 10,
    status TEXT NOT NULL DEFAULT 'live',
    cycle INTEGER NOT NULL DEFAULT 1,
    current_innings INTEGER NOT NULL DEFAULT 1,
    batting_team TEXT NOT NULL,
    bowling_team TEXT NOT NULL,
    target INTEGER,
    toss TEXT NOT NULL,
    result_text TEXT,
    is_paused INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS balls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    cycle INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over_number INTEGER NOT NULL,
    ball_in_over INTEGER NOT NULL,
    over_label TEXT NOT NULL,
    legal_ball INTEGER NOT NULL,
    batsman_runs INTEGER NOT NULL,
    extra_runs INTEGER NOT NULL,
    total_ball_runs INTEGER NOT NULL,
    extra_type TEXT,
    is_wicket INTEGER NOT NULL DEFAULT 0,
    wicket_type TEXT,
    dismissed_batter TEXT,
    batter TEXT NOT NULL,
    non_striker TEXT NOT NULL,
    bowler TEXT NOT NULL,
    batting_team TEXT NOT NULL,
    commentary TEXT NOT NULL,
    ai_commentary TEXT,
    total_runs INTEGER NOT NULL,
    total_wickets INTEGER NOT NULL,
    overs_display TEXT NOT NULL,
    run_rate REAL NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, seq)
  );

  CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
  CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings ON balls(match_id, cycle, innings, seq);

  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    cycle INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    innings INTEGER NOT NULL,
    over_number INTEGER NOT NULL,
    bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
    points_awarded INTEGER,
    actual_runs INTEGER,
    actual_bucket TEXT,
    scored INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, cycle, user_id, innings, over_number)
  );

  CREATE INDEX IF NOT EXISTS idx_predictions_match_cycle ON predictions(match_id, cycle, innings, over_number);
  CREATE INDEX IF NOT EXISTS idx_predictions_user ON predictions(match_id, user_id);

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    user_role TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_chat_match_id ON chat_messages(match_id, id);

  CREATE TABLE IF NOT EXISTS innings_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    cycle INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    batting_team TEXT NOT NULL,
    score_line TEXT NOT NULL,
    summary_text TEXT NOT NULL,
    highlights_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, cycle, innings)
  );
`);

export interface MatchRow {
  id: string;
  title: string;
  format: string;
  venue: string;
  team1: string;
  team1_short: string;
  team2: string;
  team2_short: string;
  overs_per_innings: number;
  status: 'live' | 'innings_break' | 'completed';
  cycle: number;
  current_innings: 1 | 2;
  batting_team: string;
  bowling_team: string;
  target: number | null;
  toss: string;
  result_text: string | null;
  is_paused: number;
  updated_at: string;
}

export interface BallRow {
  id: number;
  match_id: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over_number: number;
  ball_in_over: number;
  over_label: string;
  legal_ball: number;
  batsman_runs: number;
  extra_runs: number;
  total_ball_runs: number;
  extra_type: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  is_wicket: number;
  wicket_type: string | null;
  dismissed_batter: string | null;
  batter: string;
  non_striker: string;
  bowler: string;
  batting_team: string;
  commentary: string;
  ai_commentary: string | null;
  total_runs: number;
  total_wickets: number;
  overs_display: string;
  run_rate: number;
  created_at: string;
}

export function seedInitialMatches(): void {
  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT OR IGNORE INTO matches (
      id, title, format, venue, team1, team1_short, team2, team2_short,
      overs_per_innings, status, cycle, current_innings, batting_team, bowling_team,
      target, toss, result_text, is_paused, updated_at
    ) VALUES (
      @id, @title, @format, @venue, @team1, @team1_short, @team2, @team2_short,
      @overs_per_innings, 'live', 1, 1, @team1, @team2,
      NULL, @toss, NULL, 0, @updated_at
    )
  `);

  upsert.run({
    id: 'demo',
    title: 'India vs Australia — 3rd T20I',
    format: 'T10 Live Series',
    venue: 'Wankhede Stadium, Mumbai',
    team1: 'India',
    team1_short: 'IND',
    team2: 'Australia',
    team2_short: 'AUS',
    overs_per_innings: 10,
    toss: 'India won the toss and elected to bat first',
    updated_at: now,
  });

  upsert.run({
    id: 'mumbai-chennai',
    title: 'Mumbai Mavericks vs Chennai Kings',
    format: 'Premier T10',
    venue: 'M. A. Chidambaram Stadium, Chennai',
    team1: 'Mumbai Mavericks',
    team1_short: 'MUM',
    team2: 'Chennai Kings',
    team2_short: 'CHE',
    overs_per_innings: 10,
    toss: 'Mumbai Mavericks won the toss and elected to bat first',
    updated_at: now,
  });
}

seedInitialMatches();
