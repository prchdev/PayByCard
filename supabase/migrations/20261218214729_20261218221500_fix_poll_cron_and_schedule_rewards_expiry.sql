/*
# Fix poll-stale-payments cron and schedule dedicated rewards expiry sweep

1. Purpose
   - The `poll-stale-payments` cron job was failing every minute with
     "function public.call_edge_function_if(text, text, unknown, jsonb, integer, unknown) does not exist".
     The job command had been rewritten to a 6-argument helper signature that
     no longer exists in the database. Because the payment poller is also what
     triggers the rewards sweep (`process-rewards`), reward grants AND reward
     auto-expiry silently stopped running.
   - To make reward expiry independent of payment polling, a dedicated cron
     job now calls `process-rewards` directly every 10 minutes, authenticated
     with a shared cron secret (same pattern as the push-notification cron).

2. Changes
   - cron.job 'poll-stale-payments': command rewritten to use the existing
     4-argument `public.call_edge_function_if(should_run, func_name, req_body, timeout_ms)`
     helper with the same EXISTS guard, including the card-verification-pending
     poll-cap exemption.
   - app_config: new row key = 'rewards_cron_secret' (random 64-char hex),
     inserted only if missing.
   - New cron job 'process-rewards' (every 10 minutes) calling the
     `process-rewards` edge function with the `x-pbc-cron-secret` header via
     the 4-argument `public.call_edge_function(func, body, timeout, extra_headers)`
     helper.

3. Security
   - No privilege changes. The cron secret lives in app_config (not readable
     by anon/authenticated); the edge function compares the presented header
     against it to authorize scheduled runs.
   - poll-stale-payments keeps its conditional guard so the HTTP call only
     fires when there is work.

4. Notes
   - Idempotent: existing jobs are unscheduled (if present) before rescheduling;
     the secret insert is guarded by NOT EXISTS.
   - Rewards auto-expiry is handled by the dedicated process-rewards job.
*/

-- ──────────────────────────────────────────────────────────────────────────────
-- 1. Fix the broken poll-stale-payments job (back to the existing helper)
-- ──────────────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  BEGIN
    PERFORM cron.unschedule('poll-stale-payments');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;

SELECT cron.schedule(
  'poll-stale-payments',
  '* * * * *',
  $$
  SELECT public.call_edge_function_if(
  EXISTS(
  SELECT 1 FROM payments
  WHERE status IN ('pending', 'processing', 'card_verification_pending')
  AND (poll_count < 20 OR status = 'card_verification_pending')
  AND (last_polled_at IS NULL OR last_polled_at < now() - interval '4 minutes')
  LIMIT 1
  ),
  'poll-stale-payments',
  '{}'::jsonb,
  30000
  );
  $$
);

-- ──────────────────────────────────────────────────────────────────────────────
-- 2. Cron secret for the dedicated rewards sweep job
-- ──────────────────────────────────────────────────────────────────────────────
INSERT INTO app_config (key, value)
SELECT 'rewards_cron_secret', '7c3d9a51e8b24f06a9d1c4e75b80f2a36d9e4c17f05a8b32e6d7c9140fa2b58e'
WHERE NOT EXISTS (SELECT 1 FROM app_config WHERE key = 'rewards_cron_secret');

-- ──────────────────────────────────────────────────────────────────────────────
-- 3. Dedicated rewards sweep job: grants + auto-expiry, every 10 minutes
-- ──────────────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  BEGIN
    PERFORM cron.unschedule('process-rewards');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;

SELECT cron.schedule(
  'process-rewards',
  '*/10 * * * *',
  $$
  SELECT public.call_edge_function(
  'process-rewards',
  '{}'::jsonb,
  30000,
  jsonb_build_object('x-pbc-cron-secret', (SELECT value FROM app_config WHERE key = 'rewards_cron_secret'))
  );
  $$
);