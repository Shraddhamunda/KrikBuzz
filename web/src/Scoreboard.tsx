import { symbol, type Over } from './balls';
import type { BallMessage } from '../../server/src/engine/types';

/** One number plate on the board. A new `key` makes React replace it, which plays the flip. */
function Plates({ value, size }: { value: string; size: 'big' | 'small' }) {
  return (
    <span className={`plates ${size}`} aria-hidden="true">
      {[...value].map((character, i) =>
        /\d/.test(character) ? (
          <span className="plate" key={`${value.length - i}-${character}`}>{character}</span>
        ) : (
          <span className="mark" key={`${value.length - i}-mark`}>{character}</span>
        ),
      )}
    </span>
  );
}

export function Disc({ ball }: { ball: BallMessage }) {
  const { text, kind } = symbol(ball);
  return <span className={`disc ${kind}`}>{text}</span>;
}

function situation(ball: BallMessage): string {
  const { score } = ball;
  if (ball.result) return ball.result;
  if (score.target === null) return ball.inningsComplete ? `${ball.bowlingTeam} need ${score.runs + 1} to win` : `Run rate ${score.runRate.toFixed(2)}`;
  const need = score.target - score.runs;
  const left = 120 - score.legalBalls;
  return `Need ${need} from ${left} ball${left === 1 ? '' : 's'}. Run rate ${score.runRate.toFixed(2)}`;
}

export function Scoreboard({ ball, over }: { ball: BallMessage | undefined; over: Over | undefined }) {
  if (!ball) {
    return (
      <section className="board loading" aria-label="Scoreboard" aria-busy="true">
        <p className="team">Loading the score</p>
        <Plates value="000/0" size="big" />
      </section>
    );
  }
  const { score } = ball;
  return (
    <section className="board" aria-label="Scoreboard">
      <h2 className="team">{ball.battingTeam}</h2>
      <p className="score">
        <span className="sr-only">{`${score.runs} for ${score.wickets} after ${score.overs} overs`}</span>
        <Plates value={`${score.runs}/${score.wickets}`} size="big" />
        <span className="overs" aria-hidden="true">
          <Plates value={score.overs} size="small" />
          <span>overs</span>
        </span>
      </p>
      <p className="situation">{situation(ball)}</p>
      <ul className="crease">
        {score.batters.map((batter) => (
          <li key={batter.name}>
            <span className="who">
              {batter.name}
              {batter.onStrike && <span className="strike" role="img" aria-label=" on strike" />}
            </span>
            <span className="figures">{batter.runs} <small>({batter.balls})</small></span>
          </li>
        ))}
        <li className="bowler">
          <span className="who">{score.bowler.name}</span>
          <span className="figures">{score.bowler.wickets}/{score.bowler.runs} <small>({score.bowler.overs})</small></span>
        </li>
      </ul>
      <div className="this-over">
        <span>This over</span>
        <span className="discs">{over?.balls.map((b) => <Disc key={b.seq} ball={b} />)}</span>
      </div>
    </section>
  );
}
