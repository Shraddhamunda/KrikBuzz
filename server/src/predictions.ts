/** The over prediction game: one guess per fan per over, locked at the first ball. */
import type { Db, Queryable } from './db.js';
import { BUCKETS, pointsFor, type Bucket } from './engine/buckets.js';
import { currentInnings, oversStarted } from './engine/scoring.js';
import type { BallMessage } from './engine/types.js';
import { HttpError } from './errors.js';
import { getMatch } from './matches.js';

export interface Prediction {
  runId: number;
  innings: number;
  over: number;
  bucket: Bucket;
  /** Null until the over ends. */
  points: number | null;
}

const COLUMNS = 'run_id AS "runId", innings, over, bucket, points';

/**
 * FOR SHARE makes this wait for a ball that is being saved, and makes the next ball
 * wait for this. So a guess is either in before the over's first ball or refused.
 */
export function predict(
  db: Db,
  matchId: string,
  userId: string,
  guess: { innings: number; over: number; bucket: Bucket },
): Promise<Prediction> {
  return db.tx(async (q) => {
    await q.query('SELECT 1 FROM matches WHERE id = $1 FOR SHARE', [matchId]);
    const match = await getMatch(q, matchId);
    if (!match) throw new HttpError(404, 'match_not_found', 'No match with this id');

    let runId = match.run_id;
    if (!match.state || match.state.complete) {
      // Between two loops of the demo match, guesses are for the one about to start.
      if (!match.loops) throw new HttpError(409, 'prediction_locked', 'This match is not being played right now');
      runId += 1;
    } else {
      const innings = currentInnings(match.state);
      const inningsOver = guess.innings < innings.number || (guess.innings === innings.number && innings.complete);
      if (inningsOver || (guess.innings === innings.number && guess.over <= oversStarted(innings))) {
        throw new HttpError(409, 'prediction_locked', `Over ${guess.over} has already started`);
      }
    }

    const [saved] = await q.query<Prediction>(
      `INSERT INTO predictions (match_id, run_id, innings, over, user_id, bucket)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
      [matchId, runId, guess.innings, guess.over, userId, guess.bucket],
    );
    if (!saved) throw new HttpError(409, 'already_predicted', `You have already predicted over ${guess.over}`);
    return saved;
  });
}

/** Runs in the same transaction as the ball that ends the over, so points can never be missed or given twice. */
export async function scoreOver(q: Queryable, ball: BallMessage): Promise<void> {
  // An innings can end mid-over. That over still counts, with the runs it had.
  if (!ball.overComplete && !ball.inningsComplete) return;
  const points = BUCKETS.map((bucket) => pointsFor(bucket, ball.overRuns));
  await q.query(
    `UPDATE predictions
     SET points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
     WHERE match_id = $1 AND run_id = $2 AND innings = $3 AND over = $4 AND points IS NULL`,
    [ball.matchId, ball.runId, ball.innings, ball.over, ...points],
  );
}

/** This fan's guesses for the current playthrough, and for the next one if it is about to start. */
export function myPredictions(db: Queryable, matchId: string, userId: string, runId: number): Promise<Prediction[]> {
  return db.query<Prediction>(
    `SELECT ${COLUMNS} FROM predictions
     WHERE match_id = $1 AND user_id = $2 AND run_id >= $3 ORDER BY run_id, innings, over`,
    [matchId, userId, runId],
  );
}

export interface LeaderboardRow {
  rank: number;
  userId: string;
  name: string;
  points: number;
  /** How many guesses were exactly right. Breaks ties. */
  correct: number;
  predictions: number;
}

/** Pass a runId for one playthrough, or null for every one. */
export function leaderboard(
  db: Queryable,
  matchId: string,
  runId: number | null,
  limit: number,
): Promise<LeaderboardRow[]> {
  return db.query<LeaderboardRow>(
    `WITH totals AS (
       SELECT user_id, COALESCE(SUM(points), 0)::int AS points,
              COUNT(*) FILTER (WHERE points = 10)::int AS correct, COUNT(*)::int AS predictions
       FROM predictions WHERE match_id = $1 AND ($2::int IS NULL OR run_id = $2)
       GROUP BY user_id
     )
     SELECT RANK() OVER (ORDER BY t.points DESC, t.correct DESC)::int AS rank,
            u.id AS "userId", u.name, t.points, t.correct, t.predictions
     FROM totals t JOIN users u ON u.id = t.user_id
     ORDER BY rank, u.name LIMIT $3`,
    [matchId, runId, limit],
  );
}
