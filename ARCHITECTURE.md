# Architecture
 
Krikbuzz Live is one Node server and one Postgres database. The server bowls an endless
demo match, saves every ball, and sends it to every fan over a WebSocket. The same server
hosts the web app and the API, so there is one link and one thing to deploy.
 
The endpoints are listed in [docs/API_CONTRACT.md](docs/API_CONTRACT.md).
 
## The big picture
 
```mermaid
flowchart LR
  subgraph Browser
    UI[React app]
    SW[Service worker and saved balls]
  end
  subgraph Server[Node server on Render]
    API[HTTP API]
    HUB[WebSocket hub]
    RUN[Match runner]
    ENG[Scoring engine and simulator]
    AI[AI helpers]
  end
  DB[(Postgres)]
  GROQ[Groq]
 
  UI -->|login, predict, chat, ask| API
  HUB -->|balls, chat, leaderboard| UI
  UI --- SW
  RUN --> ENG
  RUN -->|save first| DB
  RUN -->|then send| HUB
  API --> DB
  API -->|new chat message| HUB
  HUB -->|older missed balls| DB
  API --> AI
  RUN -->|wickets| AI
  AI --> GROQ
```
 
| Part | Job | Main file |
|---|---|---|
| Scoring engine | Works out what a ball does to the score. Pure functions, no database or clock | `server/src/engine/scoring.ts` |
| Simulator | Decides what happens on each ball | `server/src/engine/simulator.ts` |
| Match runner | A timer that bowls a ball every 2.2 seconds | `server/src/runner.ts` |
| Hub | Sends balls to fans and replays missed ones | `server/src/hub.ts` |
| API | Routes, input checks, login and roles | `server/src/app.ts`, `auth.ts` |
| Predictions | Locking, points, leaderboard | `server/src/predictions.ts` |
| AI | Commentary, Ask the match, chat checks | `server/src/ai/`, `moderation.ts` |
| Web app | Screens and the live connection | `web/src/` |
 
## The rule everything rests on
 
**A ball is saved before anyone is told about it.** Every ball gets a sequence number,
`seq`, that only goes up. So "what did I miss?" always has an exact answer: every saved
ball after the last `seq` I saw.
 
## Life of a ball
 
```mermaid
sequenceDiagram
  participant R as Match runner
  participant D as Postgres
  participant H as Hub
  participant F as Fans
  participant G as Groq
  R->>D: Begin, and lock the match row
  R->>R: Bowl and score the ball, pick a commentary line
  R->>D: Save ball, score finished over, save match state, commit
  R->>H: Ball is saved
  H->>F: Send to every fan
  opt Wicket, fans watching, quota left
    H-->>G: Write a fresh line for this ball
    G-->>H: Line, checked before use
    H-->>F: Replace the line
  end
```
 
- **All or nothing.** The ball, the points and the new match state are saved in one
  transaction. If it fails, nothing is saved and the next tick tries again.
- **Restarts are safe.** The full match state is saved with every ball, so a restarted
  server carries on from the next one.
- **Two servers cannot clash.** During a deploy, the old and new servers overlap for a
  while. The row lock stops them using the same `seq`, and a server that finds a ball was
  just bowled skips its turn and fetches that ball for its own fans.
- **The match loops, `seq` does not.** `run_id` counts playthroughs, so innings 1, over 5
  of this match is never confused with the same over of the last one.
 
## Reconnecting without missing a ball
 
```mermaid
sequenceDiagram
  participant F as Fan
  participant H as Hub
  participant D as Postgres
  F->>H: Connect with since=120
  loop Until caught up with the newest ball
    H->>H: Look in memory (last 600 balls)
    H->>D: Only if older than that
    H->>F: Missed balls, in order
  end
  Note over H: Caught up? Mark as live in the same step
  H->>F: New balls as they are bowled
```
 
Each fan has a cursor: the last `seq` sent to them. While catching up, new balls are not
pushed to them, because the loop will reach those balls anyway. When the cursor equals the
newest `seq`, the hub marks them live. Nothing else can run between that check and that
switch, so no ball is missed, repeated or out of order.
 
Other protections:
 
- **Slow fans:** replay goes out in pages of 200, waiting for each to leave. A live fan with
  over 1 MB unsent is disconnected, then reconnects and catches up.
- **Dead connections:** the server pings every 25 seconds. The browser reconnects if it
  hears nothing for 10 seconds.
- **Reconnect storms:** browsers wait longer after each failure, with a random part, so
  they do not all return at once. When the server has just sent a ball, a joining fan needs
  no database query.
 
## Predictions
 
1. A fan can guess the next over while the current one is being bowled. There is no pause
   between overs, so waiting for a gap would leave almost no time.
2. Saving a guess and bowling a ball both need the match row, so they take turns. A guess is
   either in before the over's first delivery or refused. A wide counts as a delivery.
3. The table's primary key is match, playthrough, innings, over and fan. A second guess for
   the same over cannot be stored, even from ten taps at once.
4. Points are given in the transaction that saves the over's last ball, so they cannot be
   missed or given twice.
 
## How the AI is kept from inventing things
 
| Feature | What the AI does | What our code does | If the AI is down |
|---|---|---|---|
| Ask the match | Sorts the question into one of 18 types, or "none" | Works out the answer from the saved match. Refuses "none" | Sorts by keywords, and refuses when unsure |
| Commentary | Writes reusable lines for each kind of ball, and fresh ones for some wickets | Fills in names. Rejects numbers, names and details that were not supplied | Uses saved lines, or a plain description |
| Chat checks | Says whether a message is abusive | Checks a word list first | The word list still works |
 
- **Ask:** the AI never writes the answer, so an invented number has no way in. An injected
  instruction can only produce one of the allowed types.
- **Commentary never delays a ball.** A line is picked from memory. A ball every 2.2 seconds
  is about 39,000 a day, which no free plan covers, so most lines come from the saved
  library. Fresh ones arrive later as a separate message.
- **Quota:** Groq reports what is left with each reply. Fresh commentary stops when 40% of
  its model's daily requests remain. Chat checks and Ask use a different model.
 
## Data
 
```mermaid
erDiagram
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  matches {
    text id PK
    int run_id
    int last_seq
    jsonb state
  }
  balls {
    text match_id PK
    int seq PK
    int run_id
    int innings
    int over
    jsonb data
  }
  predictions {
    text match_id PK
    int run_id PK
    int innings PK
    int over PK
    uuid user_id PK
    text bucket
    int points
  }
  users {
    uuid id PK
    text email
    text password_hash
    text role
  }
  chat_messages {
    int id PK
    text match_id
    uuid user_id
    text text
  }
```
 
`commentary_lines` holds the AI's reusable lines and stands alone. `balls.data` is the
message sent to fans, so a replayed ball carries the same facts as the live one.
 
## Security
 
- Passwords are hashed with scrypt and a random salt. Tokens are signed and last 7 days.
- The role is read from the database on every request, never from the token. Everyone who
  signs up is a fan. The admin account comes only from the server's settings.
- Every input is checked, and every query uses parameters.
- A content security policy allows only our own scripts, so code hidden in a name or chat
  message cannot run.
- Chat allows 5 messages per 10 seconds for each fan. Ask allows 30 questions a minute for
  each address.
 
## Offline scorecard
 
A service worker stores the page, scripts and fonts. The page saves the current match's
balls in the browser after each over and when it is put away. The scorecard is worked out
from those balls, so it needs no request. A banner says how old the score is. Back online,
the app sends its last `seq` and catches up like any other fan.
 
## Choices we made
 
| Choice | Instead of | Why |
|---|---|---|
| One server for everything | Separate services | One deploy, and fewer things that can fail |
| Plain WebSockets | Socket.IO | The contract asks for plain JSON messages at `/ws` |
| Postgres | MongoDB | Transactions and unique keys do the hard work for predictions |
| Page served by the API server | A separate frontend host | One link, and no cross-site setup |
| Saving full match state | Rebuilding it from every ball | Restarts are instant, and the scorecard is one read |
| PGlite for local work | Installing Postgres | The same SQL with no setup. Tests also run on real Postgres in CI |
 
## What breaks first at 100,000 fans
 
**Sending, not saving.** A ball is saved once however many fans watch, but it is sent once
for each fan. At about 1 KB a ball, 100,000 fans need about 100 MB every 2.2 seconds from
one process. The one-second target fails first. Chat is worse: 100 messages a second to
100,000 fans is 10 million sends a second.
 
What we would do, in order:
 
1. Run several hub servers, with Redis pub/sub passing each ball to all of them.
2. Split chat into smaller rooms, or send each fan a sample.
3. Serve the page from a CDN.
4. Keep leaderboard totals up to date in Redis instead of adding them up after each over.
 
This is reasoning, not a test result. We have tested 50 fans on the live link.
 
## Known limits
 
- **One server at a time.** Balls stay correct with two, but chat, leaderboard updates and
  rate limits are held in one server's memory. Redis would fix this.
- **During a deploy,** balls can arrive about a second late while the servers swap.
- **Ball history grows** by about 39,000 rows a day and is never deleted, because the
  contract promises every ball after `since`.
- **Free hosting:** the server sleeps after 15 quiet minutes, so an uptime monitor keeps it
  awake. The free database expires after 30 days.
 
## How it is tested
 
| Check | What it covers |
|---|---|
| `npm test` | Contract endpoints, scoring over 500 whole matches, replay under constant joining, prediction races, and AI failures and invented facts |
| `npm run loadtest -- <link>` | 50 fans on the live link: speed, order, and a third of them reconnecting |
| `npm run check-ai` | The real AI key: questions, chat checks and commentary |
| GitHub Actions | The tests on every push, on PGlite and on real Postgres |
 