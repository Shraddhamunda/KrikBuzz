import { useMemo } from 'react';
import type { BallMessage } from '../../server/src/engine/types';
import { buildCards } from './card';

const rate = (runs: number, balls: number, per: number) => (balls === 0 ? '0.0' : ((runs * per) / balls).toFixed(1));

export function Scorecard({ balls }: { balls: BallMessage[] }) {
  const cards = useMemo(() => buildCards(balls).reverse(), [balls]);
  return cards.map((card) => (
    <section key={card.number} className="card">
      <h2 className="split">
        <span>{card.team}</span>
        <span>{card.runs}/{card.wickets} <small>({card.overs})</small></span>
      </h2>
      <table>
        <caption className="sr-only">{card.team} batting</caption>
        <thead>
          <tr>
            <th scope="col">Batter</th>
            <th scope="col"><abbr title="Runs">R</abbr></th>
            <th scope="col"><abbr title="Balls">B</abbr></th>
            <th scope="col"><abbr title="Fours">4s</abbr></th>
            <th scope="col"><abbr title="Sixes">6s</abbr></th>
            <th scope="col"><abbr title="Strike rate">SR</abbr></th>
          </tr>
        </thead>
        <tbody>
          {card.batting.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}<small>{b.dismissal ?? 'not out'}</small></th>
              <td><strong>{b.runs}</strong></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{rate(b.runs, b.balls, 100)}</td>
            </tr>
          ))}
          <tr><th scope="row">Extras</th><td><strong>{card.extras}</strong></td><td colSpan={4} /></tr>
        </tbody>
      </table>
      <table>
        <caption className="sr-only">Bowling against {card.team}</caption>
        <thead>
          <tr>
            <th scope="col">Bowler</th>
            <th scope="col"><abbr title="Overs">O</abbr></th>
            <th scope="col"><abbr title="Runs">R</abbr></th>
            <th scope="col"><abbr title="Wickets">W</abbr></th>
            <th scope="col"><abbr title="Runs per over">Econ</abbr></th>
          </tr>
        </thead>
        <tbody>
          {card.bowling.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}</th>
              <td>{Math.floor(b.legalBalls / 6)}.{b.legalBalls % 6}</td><td>{b.runs}</td><td><strong>{b.wickets}</strong></td><td>{rate(b.runs, b.legalBalls, 6)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  ));
}
