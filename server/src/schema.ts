/** Safe to run on every start: it only creates what is missing. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id           text PRIMARY KEY,
  title        text NOT NULL,
  loops        boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'completed')),
  -- Goes up by one each time the match is replayed from the start.
  run_id       integer NOT NULL DEFAULT 0,
  -- Never resets, even when the match loops.
  last_seq     integer NOT NULL DEFAULT 0,
  -- The full engine state, so a restarted server carries on from the same ball.
  state        jsonb,
  last_ball_at timestamptz
);

CREATE TABLE IF NOT EXISTS balls (
  match_id   text NOT NULL REFERENCES matches(id),
  seq        integer NOT NULL,
  run_id     integer NOT NULL,
  innings    integer NOT NULL,
  over       integer NOT NULL,
  batter     text NOT NULL,
  bowler     text NOT NULL,
  bat_runs   integer NOT NULL,
  total_runs integer NOT NULL,
  is_legal   boolean NOT NULL,
  is_wicket  boolean NOT NULL,
  -- The exact message sent to fans, so a replayed ball matches the live one.
  data       jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX IF NOT EXISTS balls_by_over ON balls (match_id, run_id, innings, over);
`;
