/*
# Exempt card-verification holds from the poll-attempt cap

1. Purpose
   Payments in status `card_verification_pending` are waiting on an ADMIN card
   decision (photo upload -> admin approve/reject), not on the payment gateway.
   The poll-claim function previously stopped claiming any payment once
   `poll_count` reached 20, which permanently froze card-review holds: even
   after an admin approved the card (or the third-party card setting was
   enabled), the background checker never picked the payment up again.

2. Modified functions
   - `fn_try_claim_for_poll(p_payment_id uuid, p_min_interval_ms bigint DEFAULT 240000, p_max_attempts integer DEFAULT 20)`
     - Claim condition widened: a payment is claimable when
       `poll_count < p_max_attempts` OR its status is
       `card_verification_pending` (cap exempt).
   - The `poll-stale-payments` cron guard is recreated with the same
     OR-condition so capped card-review rows still trigger the function.

3. Security
   - Function remains SECURITY DEFINER with a fixed search_path.
   - EXECUTE stays revoked from PUBLIC/anon/authenticated (called via
     service-role only).

4. Notes
   - Selection in the edge function was updated in code to match
     (`poll_count < 20 OR status = 'card_verification_pending'`).
   - No data is changed by this migration; behavior only.
*/

CREATE OR REPLACE FUNCTION public.fn_try_claim_for_poll(
  p_payment_id uuid,
  p_min_interval_ms bigint DEFAULT 240000,
  p_max_attempts integer DEFAULT 20
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  UPDATE payments
  SET poll_count = poll_count + 1,
      last_polled_at = now()
  WHERE id = p_payment_id
    AND (
      poll_count < p_max_attempts
      OR status = 'card_verification_pending'
    )
    AND (last_polled_at IS NULL OR last_polled_at < now() - (p_min_interval_ms || ' milliseconds')::interval)
  RETURNING true;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_try_claim_for_poll(uuid, bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_try_claim_for_poll(uuid, bigint, integer) TO service_role;

-- Recreate the cron guard so capped card-review rows still fire the function.
SELECT cron.unschedule('poll-stale-payments');

SELECT cron.schedule(
  'poll-stale-payments',
  '* * * * *',
  $$
  SELECT public.call_edge_function_if(
    (SELECT (value::jsonb ->> 'supabase_url') FROM app_config WHERE key = 'supabase_config' LIMIT 1),
    (SELECT (value::jsonb ->> 'anon_key') FROM app_config WHERE key = 'supabase_config' LIMIT 1),
    'poll-stale-payments',
    '{}'::jsonb,
    30000,
    'SELECT EXISTS (
      SELECT 1 FROM payments
      WHERE (status IN (''pending'', ''processing'', ''card_verification_pending''))
        AND (poll_count < 20 OR status = ''card_verification_pending'')
        AND (last_polled_at IS NULL OR last_polled_at < now() - interval ''4 minutes'')
      LIMIT 1
    )'
  );
  $$
);
