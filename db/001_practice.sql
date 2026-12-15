BEGIN;
CREATE TABLE IF NOT EXISTS ztt_practice_head (
  singleton boolean PRIMARY KEY CHECK (singleton),
  seq integer NOT NULL CHECK (seq >= 0),
  digest text NOT NULL
);
INSERT INTO ztt_practice_head VALUES (true,0,'genesis') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS ztt_practice_events (
  seq integer PRIMARY KEY CHECK (seq > 0),
  trade_id text UNIQUE NOT NULL,
  retry_key text UNIQUE NOT NULL,
  payload text NOT NULL,
  digest text UNIQUE NOT NULL,
  debit_cents bigint NOT NULL CHECK (debit_cents > 0),
  credit_cents bigint NOT NULL CHECK (credit_cents = debit_cents)
);
COMMIT;
