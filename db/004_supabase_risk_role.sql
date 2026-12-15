-- Supabase server-only runtime role. No insert, delete, truncate or DDL.
BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT SELECT ON public.ztt_risk_state TO ztt_practice_app;
GRANT UPDATE (daily_loss_limit_pct, max_position_eur, max_position_pct,
  kill_switch, reason, revision, updated_at) ON public.ztt_risk_state TO ztt_practice_app;
CREATE POLICY risk_server_read ON public.ztt_risk_state
  FOR SELECT TO ztt_practice_app USING (singleton);
CREATE POLICY risk_server_update ON public.ztt_risk_state
  FOR UPDATE TO ztt_practice_app USING (singleton) WITH CHECK (singleton);
COMMIT;
