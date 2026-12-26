/**
 * Checks a running server the way the judges say they will.
 *
 *   npm run loadtest                                      local server, 50 fans, 30 seconds
 *   npm run loadtest -- https://your-app.onrender.com     the live link
 *   npm run loadtest -- https://your-app.onrender.com 200 60
 *
 * A third of the fans lose their connection halfway and come back with their last seq.
 */
import { WebSocket } from 'ws';

const [target = 'http://localhost:3000', fanCount = '50', seconds = '30'] = process.argv.slice(2);
const base = target.replace(/\/$/, '');
const duration = Number(seconds) * 1000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Fan {
  seqs: number[];
  socket?: WebSocket;
}
/** For each ball sent live: when each fan received it. */
const arrivals = new Map<number, number[]>();
const createdAt = new Map<number, number>();
let offlineFrom = Infinity;
let offlineUntil = -Infinity;

async function connect(fan: Fan, since: number): Promise<void> {
  const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
  fan.socket = socket;
  socket.on('message', (data) => {
    const now = Date.now();
    const message = JSON.parse(String(data));
    if (message.type !== 'ball') return;
    fan.seqs.push(message.seq);
    createdAt.set(message.seq, Date.parse(message.createdAt));
    arrivals.set(message.seq, [...(arrivals.get(message.seq) ?? []), now]);
  });
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
}

const { matches } = (await (await fetch(`${base}/api/matches`)).json()) as { matches: { id: string; lastSeq: number }[] };
const joiningFrom = Date.now();
const start = matches.find((m) => m.id === 'demo')!.lastSeq;
const fans: Fan[] = Array.from({ length: Number(fanCount) }, () => ({ seqs: [] }));
await Promise.all(fans.map((fan) => connect(fan, start)));
const everyoneIn = Date.now();
console.log(`${fans.length} fans connected to ${base} in ${everyoneIn - joiningFrom} ms. Watching for ${seconds} seconds...`);

await wait(duration * 0.4);
const droppers = fans.filter((_, i) => i % 3 === 0);
offlineFrom = Date.now();
for (const fan of droppers) fan.socket!.terminate();
await wait(duration * 0.3);
await Promise.all(droppers.map((fan) => connect(fan, fan.seqs.at(-1) ?? start)));
await wait(1000);
offlineUntil = Date.now();
await wait(Math.max(1000, duration * 0.3 - 1000));

const newest = Math.max(...fans.map((fan) => fan.seqs.at(-1) ?? start));
await wait(1500); // give the newest ball time to reach everyone
for (const fan of fans) fan.socket!.terminate();

const broken = fans.filter((fan) => {
  const upToNewest = fan.seqs.filter((seq) => seq <= newest);
  return upToNewest.length !== newest - start || upToNewest.some((seq, i) => seq !== start + 1 + i);
});
// Speed is judged on balls bowled while everyone was connected. Replayed balls are late on purpose.
const live = [...arrivals].filter(([seq]) => {
  const at = createdAt.get(seq)!;
  return seq <= newest && at > everyoneIn && (at < offlineFrom - 1500 || at > offlineUntil);
});
const slowest = Math.max(...live.map(([seq, times]) => Math.max(...times) - createdAt.get(seq)!));
const spread = Math.max(...live.map(([, times]) => Math.max(...times) - Math.min(...times)));

console.log(`Balls bowled:                 ${newest - start}`);
console.log(`Fans who got every ball:      ${fans.length - broken.length} of ${fans.length}, including ${droppers.length} who reconnected`);
console.log(`Slowest delivery:             ${slowest} ms after the ball (depends on your computer's clock being right)`);
console.log(`First fan to last fan:        ${spread} ms at most`);
console.log('\nEach ball: delay for the first fan and the last fan');
for (const [seq, times] of [...arrivals].sort(([a], [b]) => a - b)) {
  const at = createdAt.get(seq)!;
  const delays = times.map((time) => time - at);
  const note = at <= everyoneIn ? 'fans still joining' : seq > newest ? 'after the check ended' : live.some(([s]) => s === seq) ? '' : 'fans dropping out or coming back';
  console.log(`  ${seq}: ${String(Math.min(...delays)).padStart(5)} ms ${String(Math.max(...delays)).padStart(5)} ms  ${note}`);
}
const passed = newest > start && broken.length === 0 && slowest < 1000;
console.log(passed ? 'PASS' : 'FAIL');
process.exit(passed ? 0 : 1);
