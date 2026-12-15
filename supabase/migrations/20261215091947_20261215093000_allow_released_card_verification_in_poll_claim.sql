/*
# Allow poller to claim card-verification payments released by approval

1. Purpose
   - When an admin approves a card, linked payments stay in
     card_verification_pending with card_verification_status 'verified'/'third_party',
     waiting for poll-stale-payments to route them through the settlement pipeline.
   - fn_try_claim_for_poll only accepted pending/processing, so released payments
     could never be claimed and stayed stuck in review hold.

2. Modified functions
   - public.fn_try_claim_for_poll(uuid, bigint, integer): WHERE clause now also
     accepts status = 'card_verification_pending'. Defaults unchanged.

3. Security
   - EXECUTE stays revoked from PUBLIC/anon/authenticated; only service_role calls it.
*/;

CREATE OR REPLACE FUNCTION public.fn_try_claim_for_poll(p_payment_id uuid, p_min_interval_ms bigint DEFAULT 240000, p_max_attempts integer DEFAULT 20)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
v_updated INT;
BEGIN
UPDATE payments
SET
poll_count     = COALESCE(poll_count, 0) + 1,
last_polled_at = NOW()
WHERE id         = p_payment_id
AND status     IN ('pending', 'processing', 'card_verification_pending')
AND COALESCE(poll_count, 0) < p_max_attempts
AND (
last_polled_at IS NULL
OR last_polled_at < NOW() - (p_min_interval_ms || ' milliseconds')::INTERVAL
);

GET DIAGNOSTICS v_updated = ROW_COUNT;
RETURN v_updated > 0;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.fn_try_claim_for_poll(uuid, bigint, integer) FROM PUBLIC, anon, authenticated;