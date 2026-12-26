import { useEffect, useState } from 'react';
import { BUCKETS, bucketFor, pointsFor, type Bucket } from '../../server/src/engine/buckets';
import type { BallMessage } from '../../server/src/engine/types';
import { api, MATCH_ID, type LeaderboardRow, type Prediction } from './api';
import { nextOver, type Over } from './balls';
import { useSession } from './session';
import type { Match } from './useMatch';

const FEEL: Record<Bucket, string> = { '0-5': 'Quiet over', '6-10': 'Steady over', '11+': 'Big over' };

function useMyPredictions(connections: number) {
  const { session } = useSession();
  const [mine, setMine] = useState<Prediction[]>([]);
  const token = session?.token;
  useEffect(() => {
    setMine([]);
    if (!token || connections === 0) return;
    let current = true;
    api<{ predictions: Prediction[] }>(`/matches/${MATCH_ID}/predictions`, { token })
      .then(({ predictions }) => current && setMine(predictions))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [token, connections]);
  const add = (prediction: Prediction) => setMine((all) => [...all.filter((p) => p.over !== prediction.over || p.innings !== prediction.innings || p.runId !== prediction.runId), prediction]);
  return { mine, add };
}

/** Works out the result from the balls, so points show the moment the over ends. */
function outcome(prediction: Prediction, overs: Over[], last: BallMessage): string {
  const over = overs.find((o) => o.innings === prediction.innings && o.over === prediction.over);
  if (over?.complete) {
    const points = prediction.points ?? pointsFor(prediction.bucket, over.runs);
    return `${over.runs} run${over.runs === 1 ? '' : 's'}, ${points} point${points === 1 ? '' : 's'}`;
  }
  if (prediction.points !== null) return `${prediction.points} points`;
  if (over) return 'Being bowled now';
  const missed = last.innings > prediction.innings || (last.innings === prediction.innings && last.inningsComplete);
  return missed ? 'Over was not bowled' : 'Waiting for the over';
}

export function Predict({ match, overs }: { match: Match; overs: Over[] }) {
  const { withLogin } = useSession();
  const { mine, add } = useMyPredictions(match.connections);
  const [sending, setSending] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const last = match.balls.at(-1);
  const next = last ? nextOver(last) : null;
  const nextKey = next && `${next.runId}-${next.innings}-${next.over}`;
  useEffect(() => setError(''), [nextKey]);

  if (!last) return <div className="skeleton" role="status" aria-label="Loading predictions"><span /><span /><span /></div>;

  const chosen = next && mine.find((p) => p.runId === next.runId && p.innings === next.innings && p.over === next.over);
  const ballsLeft = last.overComplete || last.inningsComplete ? 0 : 6 - (last.score.legalBalls % 6);
  const past = mine.filter((p) => p !== chosen && p.runId === last.runId).reverse();

  async function choose(bucket: Bucket) {
    if (!next) return;
    setSending(bucket);
    setError('');
    try {
      const saved = await withLogin(({ token }) =>
        api<{ prediction: Prediction }>(`/matches/${MATCH_ID}/predictions`, { token, body: { innings: next.innings, over: next.over, bucket } }),
      );
      if (saved) add(saved.prediction);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setSending(null);
    }
  }

  return (
    <>
      <section className="next-over" aria-labelledby="next-title">
        {next ? (
          <>
            <h2 id="next-title">
              How many runs in over {next.over}{next.innings !== last.innings || next.runId !== last.runId ? (next.innings === 2 ? ' of the second innings' : ' of the next match') : ''}?
            </h2>
            <p>{ballsLeft === 0 ? 'Locks on the next ball' : `Locks after ${ballsLeft} more ball${ballsLeft === 1 ? '' : 's'}`}</p>
            <div className="buckets" role="group" aria-labelledby="next-title">
              {BUCKETS.map((bucket) => (
                <button
                  key={bucket}
                  className={chosen?.bucket === bucket ? 'chosen' : undefined}
                  aria-pressed={chosen?.bucket === bucket}
                  disabled={Boolean(chosen) || sending !== null}
                  onClick={() => void choose(bucket)}
                >
                  <strong>{bucket}</strong>
                  <span>{chosen?.bucket === bucket ? 'Your pick' : FEEL[bucket]}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <h2 id="next-title">This is the last over</h2>
            <p>Predictions open again when the next match starts.</p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <p className="rules">10 points for the right range, 3 for the one next to it.</p>
      </section>

      {past.length > 0 && (
        <section>
          <h2>Your predictions</h2>
          <ul className="rows">
            {past.map((p) => (
              <li key={`${p.innings}-${p.over}`}>
                <span>{p.innings === 2 ? 'Innings 2, over' : 'Over'} {p.over}: {p.bucket}</span>
                <span>{outcome(p, overs, last)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Leaderboard thisMatch={match.leaderboard} />
    </>
  );
}

function Leaderboard({ thisMatch }: { thisMatch: LeaderboardRow[] | null }) {
  const { session } = useSession();
  const [scope, setScope] = useState<'match' | 'all'>('match');
  const [all, setAll] = useState<LeaderboardRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  // `thisMatch` changes when an over is scored, which is when the all-time table changes too.
  useEffect(() => {
    if (scope !== 'all') return;
    let current = true;
    api<{ leaderboard: LeaderboardRow[] }>(`/matches/${MATCH_ID}/leaderboard`)
      .then(({ leaderboard }) => {
        if (!current) return;
        setAll(leaderboard);
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [scope, thisMatch]);

  const rows = scope === 'match' ? thisMatch : all;
  return (
    <section>
      <div className="split">
        <h2>Leaderboard</h2>
        <div className="switch" role="group" aria-label="Leaderboard range">
          <button aria-pressed={scope === 'match'} onClick={() => setScope('match')}>This match</button>
          <button aria-pressed={scope === 'all'} onClick={() => setScope('all')}>All matches</button>
        </div>
      </div>
      {rows === null ? (
        <p className="quiet">{failed ? 'The leaderboard did not load. It will try again after this over.' : 'Loading the leaderboard'}</p>
      ) : rows.length === 0 ? (
        <p className="quiet">Nobody has predicted yet. Pick a range and take the lead.</p>
      ) : (
        <table>
          <thead>
            <tr><th scope="col">Rank</th><th scope="col" className="fan">Fan</th><th scope="col">Exact</th><th scope="col">Points</th></tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.userId} className={row.userId === session?.user.id ? 'me' : undefined}>
                <td>{row.rank}</td>
                <th scope="row">{row.name}{row.userId === session?.user.id && ' (you)'}</th>
                <td>{row.correct}/{row.predictions}</td>
                <td>{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
