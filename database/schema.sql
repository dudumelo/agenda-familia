-- Run npm run db:setup after linking Neon Postgres in Vercel.
CREATE SCHEMA IF NOT EXISTS agenda;
REVOKE ALL ON SCHEMA agenda FROM PUBLIC;
CREATE TABLE IF NOT EXISTS agenda.family_agenda (
  id integer PRIMARY KEY,
  revision integer NOT NULL,
  data text NOT NULL
);
CREATE TABLE IF NOT EXISTS agenda.pin_attempts (
  key text PRIMARY KEY,
  count integer NOT NULL,
  until bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS agenda.pin_sessions (
  token_hash text PRIMARY KEY,
  "user" text NOT NULL,
  last_active bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS pin_sessions_activity ON agenda.pin_sessions(last_active);
ALTER TABLE agenda.family_agenda ENABLE ROW LEVEL SECURITY;
ALTER TABLE agenda.pin_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agenda.pin_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA agenda FROM PUBLIC;


CREATE TABLE IF NOT EXISTS agenda.google_pending (
  profile text PRIMARY KEY,
  nonce text NOT NULL,
  session_digest text NOT NULL,
  expires bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS agenda.google_accounts (
  profile text PRIMARY KEY,
  credential text NOT NULL
);
