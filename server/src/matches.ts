/** Everything that reads or writes matches and balls. */
import type { Db, Queryable } from './db.js';
import { currentInnings, formatOvers, runRate } from './engine/scoring.js';
import { bowlNextBall, newRandomMatch, type Rng } from './engine/simulator.js';
import type { BallMessage, InningsState, MatchState, ScoredBall } from './engine/types.js';
import type { Commentary } from './ai/commentary.js';
import { describe } from './engine/describe.js';
import { scoreOver } from './predictions.js';

export interface MatchRow {
  id: string;
  title: string;
  loops: boolean;
  status: 'scheduled' | 'live' | 'completed';
  run_id: number;
  last_seq: number;
  state: MatchState | null;
}

const COLUMNS = 'id, title, loops, status, run_id, last_seq, state';

export async function seedMatches(db: Db): Promise<void> {
  await db.query(
    `INSERT INTO matches (id, title, loops) VALUES
       ('demo', 'Krikbuzz Premier League: always live', true),
       ('exhibition', 'Exhibition match', false)
     ON CONFLICT (id) DO NOTHING`,
  );
}

export async function getMatch(db: Queryable, id: string): Promise<MatchRow | null> {
  const [row] = await db.query<MatchRow>(`SELECT ${COLUMNS} FROM matches WHERE id = $1`, [id]);
  return row ?? null;
}

/** Just the newest seq, without loading the whole match. Null if there is no such match. */
export async function newestSeq(db: Queryable, id: string): Promise<number | null> {
  const [row] = await db.query<{ last_seq: number }>('SELECT last_seq FROM matches WHERE id = $1', [id]);
  return row?.last_seq ?? null;
}

export function listMatches(db: Queryable): Promise<MatchRow[]> {
  return db.query<MatchRow>(`SELECT ${COLUMNS} FROM matches ORDER BY (id = 'demo') DESC, id`);
}

/** Balls after `since`, up to and including `upTo`, oldest first. */
export async function ballsAfter(
  db: Queryable,
  matchId: string,
  since: number,
  upTo: number,
  limit: number,
): Promise<BallMessage[]> {
  const rows = await db.query<{ data: BallMessage }>(
    'SELECT data FROM balls WHERE match_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq LIMIT $4',
    [matchId, since, upTo, limit],
  );
  return rows.map((row) => row.data);
}

export type StepResult =
  | { status: 'bowled'; ball: BallMessage }
  /** Another server bowled a moment ago, so this one waits. */
  | { status: 'skipped' }
  | { status: 'finished' };

export interface PlayOptions {
  rng: Rng;
  minGapMs: number;
  /** Must be instant. Without it, balls get a plain description. */
  comment?: ((ball: ScoredBall) => Commentary) | undefined;
}

/** Replaces a ball's line after it has been sent. The ball itself never changes. */
export async function saveCommentary(db: Queryable, matchId: string, seq: number, change: Commentary): Promise<void> {
  await db.query('UPDATE balls SET data = data || $3::jsonb WHERE match_id = $1 AND seq = $2', [matchId, seq, JSON.stringify(change)]);
}

/**
 * Bowls and saves one ball in a single transaction. The match row is locked for
 * the duration, so even two servers running at once cannot reuse a seq or fork
 * the score.
 *
 * clock_timestamp() is the real time. now() is when the transaction began, which is
 * misleading here because a transaction may wait for the lock.
 */
export function playBall(db: Db, matchId: string, options: PlayOptions): Promise<StepResult> {
  return db.tx(async (q) => {
    const [row] = await q.query<MatchRow & { too_soon: boolean }>(
      `SELECT ${COLUMNS},
              COALESCE(last_ball_at > clock_timestamp() - $2::int * interval '1 millisecond', false) AS too_soon
       FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId, Math.round(options.minGapMs)],
    );
    if (!row) throw new Error(`Unknown match: ${matchId}`);
    if (row.too_soon) return { status: 'skipped' };

    let state = row.state;
    let runId = row.run_id;
    if (!state || state.complete) {
      // A looping match starts again. A one-off match starts only when an admin asks (see startRun).
      if (!row.loops) return { status: 'finished' };
      state = newRandomMatch(options.rng);
      runId += 1;
    }

    const next = bowlNextBall(state, options.rng);
    const ball: BallMessage = {
      type: 'ball',
      seq: row.last_seq + 1,
      matchId,
      runId,
      ...next.ball,
      createdAt: new Date().toISOString(),
      ...(options.comment?.(next.ball) ?? { commentary: describe(next.ball), commentarySource: 'template' as const }),
    };

    await q.query(
      `INSERT INTO balls (match_id, seq, run_id, innings, over, batter, bowler, bat_runs, total_runs,
                          is_legal, is_wicket, data, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)`,
      [
        matchId, ball.seq, runId, ball.innings, ball.over, ball.batter, ball.bowler, ball.runs.bat,
        ball.runs.total, ball.legal, ball.wicket !== null, JSON.stringify(ball), ball.createdAt,
      ],
    );
    await scoreOver(q, ball);
    await q.query(
      `UPDATE matches SET state = $2::jsonb, run_id = $3, last_seq = $4, last_ball_at = clock_timestamp(), status = $5
       WHERE id = $1`,
      [
        matchId, JSON.stringify(next.state), runId, ball.seq,
        next.state.complete && !row.loops ? 'completed' : 'live',
      ],
    );
    return { status: 'bowled', ball };
  });
}

/** Sets up a fresh playthrough of a one-off match, unless one is already in progress. */
export function startRun(db: Db, matchId: string, rng: Rng): Promise<void> {
  return db.tx(async (q) => {
    const [row] = await q.query<MatchRow>(`SELECT ${COLUMNS} FROM matches WHERE id = $1 FOR UPDATE`, [matchId]);
    if (!row) throw new Error(`Unknown match: ${matchId}`);
    if (row.state && !row.state.complete) return;
    await q.query(`UPDATE matches SET state = $2::jsonb, run_id = run_id + 1, status = 'live' WHERE id = $1`, [
      matchId,
      JSON.stringify(newRandomMatch(rng)),
    ]);
  });
}

function inningsScore(state: MatchState, innings: InningsState) {
  return {
    innings: innings.number,
    battingTeam: state.teams[innings.battingTeam].name,
    runs: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    runRate: runRate(innings.runs, innings.legalBalls),
    target: innings.target,
  };
}

/** The short form used in the match list. */
export function summarize(row: MatchRow) {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    runId: row.run_id,
    lastSeq: row.last_seq,
    teams: row.state?.teams.map(({ name, short }) => ({ name, short })) ?? [],
    score: row.state ? inningsScore(row.state, currentInnings(row.state)) : null,
    result: row.state?.result ?? null,
  };
}

export function scorecard(row: MatchRow) {
  const { state } = row;
  if (!state) return { innings: [] };
  return {
    innings: state.innings.map((innings) => ({
      ...inningsScore(state, innings),
      extras: innings.extras,
      batting: innings.batters.map((b) => ({
        ...b,
        strikeRate: b.balls === 0 ? 0 : Math.round((b.runs / b.balls) * 10000) / 100,
      })),
      bowling: innings.bowlers.map((b) => ({
        name: b.name,
        overs: formatOvers(b.legalBalls),
        runs: b.runs,
        wickets: b.wickets,
        economy: runRate(b.runs, b.legalBalls),
      })),
    })),
  };
}
