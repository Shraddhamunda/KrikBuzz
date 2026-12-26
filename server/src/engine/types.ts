export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'run out';

export interface Team {
  name: string;
  short: string;
  /** Eleven players in batting order. */
  players: string[];
  /** The players who can bowl. At least six, so 20 overs always work out. */
  bowlers: string[];
}

/** What physically happened on one delivery, before any scoring is applied. */
export interface Outcome {
  batRuns: number;
  extra: ExtraType | null;
  extraRuns: number;
  wicket: { kind: WicketKind; fielder: string | null } | null;
}

export interface BatterStats {
  name: string;
  status: 'yet to bat' | 'batting' | 'out';
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
}

export interface InningsState {
  number: number;
  /** Index into MatchState.teams. */
  battingTeam: 0 | 1;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
  batters: BatterStats[];
  /** Indexes into batters. */
  striker: number;
  nonStriker: number;
  bowlers: BowlerStats[];
  /** Null between overs, until the next bowler is chosen. */
  currentBowler: string | null;
  lastBowler: string | null;
  /** Runs so far in the over being bowled, extras included. */
  overRuns: number;
  freeHit: boolean;
  target: number | null;
  complete: boolean;
}

export interface MatchState {
  teams: [Team, Team];
  innings: InningsState[];
  complete: boolean;
  result: string | null;
}

/** The scored delivery. Stored in the database and sent to fans. */
export interface ScoredBall {
  innings: number;
  /** 1-based: the first over of an innings is over 1. */
  over: number;
  /** Which legal ball of the over this is (1-6). A wide or no-ball shares the number of the ball that replaces it. */
  ball: number;
  /** Display label as on TV, e.g. "4.3" is the third ball of the fifth over. */
  label: string;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  bowler: string;
  legal: boolean;
  freeHit: boolean;
  runs: { bat: number; extras: number; total: number };
  extraType: ExtraType | null;
  wicket: { player: string; kind: WicketKind; fielder: string | null } | null;
  /** The scoreboard after this ball. */
  score: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    target: number | null;
    batters: { name: string; runs: number; balls: number; onStrike: boolean }[];
    bowler: { name: string; overs: string; runs: number; wickets: number };
  };
  /** Runs in this over so far, extras included. Final when overComplete is true. */
  overRuns: number;
  overComplete: boolean;
  inningsComplete: boolean;
  matchComplete: boolean;
  result: string | null;
}

/** A scored delivery with its place in the match's permanent sequence. */
export interface BallMessage extends ScoredBall {
  type: 'ball';
  seq: number;
  matchId: string;
  /** Which playthrough of the looping match this ball belongs to. */
  runId: number;
  createdAt: string;
  /** One line about the ball. Missing only on balls saved before commentary was added. */
  commentary?: string;
  /** 'template' means a plain description written by code, because no AI line was available. */
  commentarySource?: 'ai' | 'template';
}
