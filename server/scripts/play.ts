/** Prints one simulated match. Needs no server or database: npm run play -- 42 */
import { bowlNextBall, newRandomMatch, seededRng } from '../src/engine/simulator.js';

const seed = Number(process.argv[2] ?? Date.now() % 100000);
const rng = seededRng(seed);
let state = newRandomMatch(rng);
console.log(`Seed ${seed}: ${state.teams[0].name} v ${state.teams[1].name}`);

while (!state.complete) {
  const { state: next, ball } = bowlNextBall(state, rng);
  state = next;
  const what = ball.wicket
    ? `OUT (${ball.wicket.kind})`
    : ball.extraType
      ? `${ball.runs.total} (${ball.extraType})`
      : String(ball.runs.total);
  console.log(`${ball.label.padStart(5)}  ${ball.bowler} to ${ball.batter}: ${what}`);
  if (ball.overComplete || ball.inningsComplete) {
    const { runs, wickets, overs, runRate, target } = ball.score;
    console.log(
      `------ ${ball.battingTeam} ${runs}/${wickets} (${overs}), run rate ${runRate}` +
        `${target ? `, target ${target}` : ''}. Over ${ball.over}: ${ball.overRuns} runs`,
    );
  }
}
console.log(state.result);
