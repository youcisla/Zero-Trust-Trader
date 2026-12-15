-- Run once as the database owner. Do not recreate a missing control row.
BEGIN;
SET LOCAL lock_timeout = '4s';
CREATE TABLE public.ztt_risk_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  daily_loss_limit_pct numeric NOT NULL CHECK (daily_loss_limit_pct BETWEEN 0.5 AND 20),
  max_position_eur numeric NOT NULL CHECK (max_position_eur BETWEEN 1 AND 500),
  max_position_pct numeric NOT NULL CHECK (max_position_pct BETWEEN 0.1 AND 100),
  kill_switch boolean NOT NULL,
  reason varchar(200) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ztt_risk_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ztt_risk_state FROM PUBLIC, anon, authenticated, service_role;
-- Preserve the observed numeric limits. Only an authenticated owner can release the stop.
INSERT INTO public.ztt_risk_state
  (daily_loss_limit_pct, max_position_eur, max_position_pct, kill_switch, reason)
VALUES (3, 50, 5, true, 'Storage migration: verify limits before resuming paper trading.');
COMMIT;
