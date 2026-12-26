import { memo } from 'react';
import { describe, type Over } from './balls';
import { Disc } from './Scoreboard';

const OverBlock = memo(function OverBlock({ over }: { over: Over }) {
  return (
    <section className="over">
      <h3>
        <span>Over {over.over}</span>
        <span>{over.runs} run{over.runs === 1 ? '' : 's'}{over.complete ? '' : ' so far'}</span>
      </h3>
      <ol reversed>
        {over.balls.toReversed().map((ball) => (
          <li key={ball.seq} className={ball.wicket ? 'fell' : undefined}>
            <Disc ball={ball} />
            <div>
              <p className="who">{ball.label} {ball.bowler} to {ball.batter}</p>
              <p>{ball.commentary ?? describe(ball)}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}, (before, after) => before.over.key === after.over.key && before.over.balls.length === after.over.balls.length && before.over.balls.every((ball, i) => ball === after.over.balls[i]));

export function Feed({ overs, error }: { overs: Over[]; error: string | null }) {
  if (overs.length === 0) {
    return error ? (
      <div className="empty" role="alert">
        <h3>The match did not load</h3>
        <p>{error}</p>
        <button className="primary" onClick={() => location.reload()}>Try again</button>
      </div>
    ) : (
      <div className="skeleton" role="status" aria-label="Loading balls">
        {Array.from({ length: 6 }, (_, i) => <span key={i} />)}
      </div>
    );
  }
  const newestFirst = overs.toReversed();
  return newestFirst.map((over, i) => {
    const startsInnings = newestFirst[i - 1] === undefined || newestFirst[i - 1]!.innings !== over.innings;
    return (
      <div key={over.key}>
        {startsInnings && <h2 className="innings">{over.balls[0]!.battingTeam} innings</h2>}
        <OverBlock over={over} />
      </div>
    );
  });
}
