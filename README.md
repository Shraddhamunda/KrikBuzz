# Krikbuzz Live
 
A real-time cricket match centre. A simulator bowls an endless demo match, and every
ball is scored, saved and served to fans.
 
**Status:** every mandatory feature is built, plus the offline scorecard bonus.
 
How it fits together, and why: [ARCHITECTURE.md](ARCHITECTURE.md).
 
## Run it
 
You need Node 22 or newer. No database to install: local runs use PGlite, a Postgres
that runs inside Node.
 
```bash
npm install
cp .env.example .env     # Windows Command Prompt: copy .env.example .env
npm run dev
```
 
Then open <http://localhost:5173>. The API runs on port 3000.
 
| Command | What it does |
|---|---|
| `npm run play` | Prints one full simulated match, no server needed |
| `npm test` | Runs the unit and contract tests |
| `npm run loadtest` | 50 fans on your local server: checks speed, order and reconnecting |
| `npm run loadtest -- <link>` | The same check on the deployed app |
| `npm run check-ai` | Tries your real AI key: questions, chat checks and commentary |
| `npm run typecheck` | Checks the types |
| `npm run build && npm start` | Runs the compiled version |
 
## Settings
 
| Variable | Needed in production | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Postgres connection. Leave empty locally |
| `JWT_SECRET` | Yes | Signs login tokens. Use a long random value |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | For admin access | Creates the admin account on start |
| `GROQ_API_KEY` | For AI | Commentary, chat checks and Ask. The app runs without it, with simpler versions |
| `AI_WRITER_MODEL`, `AI_FAST_MODEL` | No | Models for commentary, and for chat checks and Ask |
| `BALL_INTERVAL_MS` | No | Time between balls, 2200 by default. 2800 at most |
 
## Where things are
 
```
docs/API_CONTRACT.md      The endpoints the judges test. Read before changing any route
server/src/engine/        Pure cricket logic: scoring, simulator, prediction points
server/src/matches.ts     Saves and reads matches and balls
server/src/runner.ts      The timer that keeps each match moving
server/src/hub.ts         The WebSocket hub: live balls and missed-ball replay
server/src/predictions.ts Guesses, locking, points and leaderboard
server/src/chat.ts        Chat history and the rate limit
server/src/moderation.ts  Chat checks: word filter, then AI
server/src/ai/            AI client, commentary and Ask the match
server/src/auth.ts        Signup, login, roles
server/src/app.ts         HTTP routes
server/test/              Engine tests and contract tests
web/src/useMatch.ts       The browser's live connection: reconnects and catches up
web/public/sw.js          Lets the app open with no connection
web/src/card.ts           Builds the full scorecard from the balls
web/src/                  The screens: Scoreboard, Feed, Scorecard, Predict, Chat, Ask
```
 
## How it works
 
**One ball, one transaction.** Each ball locks the match row, scores the ball, saves it
and saves the new match state together. If anything fails, nothing is saved and the
next tick tries again. Fans are only told about a ball after it is saved.
 
**`seq` never resets.** The demo match loops forever, but `seq` keeps rising. `runId`
says which playthrough a ball belongs to.
 
**Reconnecting fans miss nothing.** A fan sends the last `seq` they saw. The hub sends
every ball after it, from memory when recent and from the database when older, and
switches the fan to live only when they have caught up with the newest ball. That check
and switch happen in one step, so no ball can slip in between.
 
**Slow fans do not slow others.** Replay is sent in pages, and a live fan who falls too
far behind is disconnected. They reconnect and catch up like anyone else.
 
**Predictions cannot be late or doubled.** Saving a guess and bowling a ball take turns
on the match row, so a guess is either in before the over's first ball or refused. The
table's primary key allows one guess per fan per over. Points are given in the same
transaction as the ball that ends the over.
 
**Restarts are safe.** The full match state is stored after every ball, so a restarted
server carries on from the next one.
 
**Overs count legal balls.** Wides and no-balls add runs and get a `seq`, but do not
move the over on. Run rate is worked out from balls, because "4.3" means four
overs and three balls, not 4.3 overs.
 
## Offline scorecard (bonus)
 
Krikbuzz Live can be installed from the browser, and opens with no connection.
 
- A service worker stores the page, its scripts and fonts. It never stores live data.
- The page saves the current match's balls on the phone after each over, and when the app
  is put away.
- The scorecard is worked out from those balls, so it needs no request. A test checks it
  against the scoring engine for 60 whole matches.
- Offline, a banner says when the score is from. Back online, the app sends its last `seq`
  and catches up like any reconnecting fan.
 
To see it: open the live link, wait for an over to end, turn on airplane mode, close the
page and open it again.
 
## How the AI is kept honest
 
**Ask the match: the AI never writes the answer.** It only sorts the question into one of
18 types, such as "top scorer" or "runs in over 7". Our code then works out the answer
from the saved match. A question that fits no type is refused. Injected instructions have
nowhere to go, because the AI's reply can only be one of those types.
 
**Commentary: lines are checked before use.** The AI is told only what happened on the
ball. Code then rejects any line with a number or name that was not supplied, or with
something the ball data cannot show, such as the shot, the field or the crowd.
 
**Commentary never delays the feed, and fits a free quota.** A ball every 2.2 seconds is
about 39,000 a day. So the AI writes a library of lines for each kind of ball, with blanks
for names, which takes a handful of requests once. Each ball takes a matching line from
memory. When fans are watching and quota allows, a wicket also gets a fresh line written
from that ball, which replaces the first when it is ready.
 
**Chat has two checks.** A word filter, then the AI for abuse in plain words. If the AI is
down or slow, the word filter still works and messages are not held up.
 
**Quota is watched, not guessed.** The provider reports what is left with each reply.
Fresh commentary stops first, so chat checks and questions keep the last of it.
 
## Deploy to Render (free)
 
1. Push this project to GitHub.
2. In Render, choose **New > Blueprint** and pick the repository. Render reads
   `render.yaml` and creates the web service and database.
3. Enter an `ADMIN_EMAIL` and `ADMIN_PASSWORD` when asked.
4. When it is live, open `<link>/api/health`, then run `npm run loadtest -- <link>`.
5. Set a free uptime monitor to open `<link>/api/health` every 5 minutes. A free
   service sleeps after 15 quiet minutes, which would stop the match.
 
The free database is deleted after 30 days.
 
**Tested at the free size.** With the server held to 0.1 CPU, 50 fans got every ball
within 0.4 seconds, even while 50 people signed up at once.
 
## Assumptions
 
The brief leaves some details open. Our choices are listed in
[docs/API_CONTRACT.md](docs/API_CONTRACT.md).
 