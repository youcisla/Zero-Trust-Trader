-- Supabase exposes public tables through its API. Only the server connects
-- directly to Postgres. Do not expose practice records to browser clients.
ALTER TABLE public.ztt_practice_head ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ztt_practice_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ztt_practice_head, public.ztt_practice_events
  FROM PUBLIC, anon, authenticated, service_role;
