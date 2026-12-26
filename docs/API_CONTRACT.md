# API contract

**The judges' tests use these endpoints. Do not rename a path, field, message type or bucket.**
Read this file before adding or changing any endpoint, and add a test to
`server/test/contract.test.ts` for each one.

## From the brief (fixed)

| # | Endpoint | Request | Response | Status |
|---|---|---|---|---|
| 1 | `GET /api/health` | | `{ "status": "ok" }` | Built |
| 2 | `POST /api/auth/signup` | `{ email, password, name }` | `{ "token": "...", "user": {...} }` | Built |
| 3 | `POST /api/auth/login` | `{ email, password }` | `{ "token": "...", "user": {...} }` | Built |
| 4 | `GET /api/matches` | | not specified | Built |
| 5 | `GET /api/matches/:id/balls?since=<seq>` | | `{ "balls": [...] }`, every ball after `seq` | Built |
| 6 | `WebSocket /ws?matchId=<id>&since=<seq>` | | every ball is JSON with `"type": "ball"` and an increasing integer `"seq"` | Built |
| 7 | `POST /api/matches/:id/predictions` | `{ innings, over, bucket }` | not specified | Built |
| 8 | `GET /api/matches/:id/leaderboard` | | not specified | Built |
| 9 | `POST /api/matches/:id/chat` | `{ text }` | not specified | Built |
| 10 | `POST /api/matches/:id/ask` | `{ question }` | `{ "answer": "..." }` | Built |
| 11 | `POST /api/matches/:id/simulate` | | admin only | Built |

## Fixed rules from the brief

- Auth is a bearer token: `Authorization: Bearer <token>`.
- Roles are `fan` and `admin`, enforced on the server.
- The always-live match has the id `demo`, with at least one ball every 3 seconds, forever.
- `bucket` is exactly `0-5`, `6-10` or `11+`.
- Every ball reaches every connected fan within 1 second.
- A reconnecting client sends its last `seq` and gets every missed ball, in order, before live ones.
- Predictions lock when the over starts. One per fan per over. 10 points for the right bucket, 3 for the next one.
- Chat allows 5 messages per 10 seconds. Abuse is blocked with HTTP `422`.
- Overs count legal balls only.

## Our choices where the brief is silent

These are assumptions, not requirements. Change them if the organisers say otherwise.

| Topic | Choice |
|---|---|
| Errors | `{ "error": "message for people", "code": "machine_code" }` |
| Bad input / no token or bad token / wrong role / unknown match | `400` / `401` / `403` / `404` |
| Signup succeeds / email already used | `201` / `409` |
| Prediction accepted | `201` with `{ "prediction": { runId, innings, over, bucket, points } }` |
| Late or repeated prediction | `409` |
| Which overs can be predicted | Any over that has not started. The app only offers the next one |
| Innings ends mid-over | The over is scored with the runs it had |
| Over never bowled | No points, and it does not count against the fan |
| Leaderboard | `{ "scope", "leaderboard": [{ rank, userId, name, points, correct, predictions }] }`. All matches by default, `?scope=match` for the current one |
| Ask | Open to everyone, 30 questions a minute per address, then `429`. A question the data cannot answer gets `200` with a polite refusal |
| Chat accepted | `201` with `{ "message": { id, userId, name, text, createdAt } }` |
| Chat rate limit exceeded | `429` |
| `user` object | `{ id, email, name, role }` |
| `GET /api/matches` | `{ "matches": [...] }` |
| `since` missing | Treated as `0`, so every ball is returned |
| WebSocket without `since` | Starts from now, with no replay |
| WebSocket `since` higher than the newest ball | Treated as the newest ball |
| WebSocket with an unknown match / bad `since` | Refused with HTTP `404` / `400` |
| Over numbers | Start at 1 |
| "3 for the next one" | Any neighbouring bucket |
| Runs in an over | Include extras |
| `simulate` on a match already running | `200` with `"status": "already_running"` |

## Extra endpoints and messages (ours)

- `GET /api/matches/:id` returns `{ match, scorecard }`: the full batting and bowling card.
- `GET /api/matches/:id/predictions` returns `{ predictions }`: the logged-in fan's own guesses.
- `GET /api/matches/:id/chat` returns `{ messages }`: the newest 50.
- Every ball carries `commentary` and `commentarySource` (`ai`, or `template` for a plain description).
- The WebSocket also sends `chat`, `leaderboard` and `commentary` messages. `commentary` replaces the line of an earlier ball, named by `ballSeq`. These have no `seq` and are not replayed.
