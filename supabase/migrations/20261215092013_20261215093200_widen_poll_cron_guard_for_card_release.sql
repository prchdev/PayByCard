/*
# Widen poll-stale-payments cron guard to include released card-review payments

1. Purpose
   - The conditional cron guard only fired when pending/processing payments
     awaited polling. After admin card approval, released payments sit in
     card_verification_pending and need the poller to release them.

2. Changes
   - cron.job 'poll-stale-payments' command: EXISTS clause now includes
     status = 'card_verification_pending'.

3. Security
   - No privilege changes.
*/;

SELECT cron.unschedule('poll-stale-payments');
SELECT cron.schedule(
  'poll-stale-payments',
  '* * * * *',
  $$
  SELECT public.call_edge_function_if(
  EXISTS(
  SELECT 1 FROM payments
  WHERE status IN ('pending', 'processing', 'card_verification_pending')
  AND poll_count < 20
  AND (last_polled_at IS NULL
  OR last_polled_at < now() - interval '4 minutes')
  LIMIT 1
  ),
  'poll-stale-payments',
  '{}'::jsonb,
  30000
  );
  $$
);