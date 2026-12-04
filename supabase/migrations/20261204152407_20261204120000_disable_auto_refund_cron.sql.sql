/*
# Disable automated refund cron (manual pause)

1. Plain-English explanation
   The hourly "auto-refund-kyc-expired" scheduled job automatically refunds
   payments stuck in KYC-pending past their refund window. Per business
   request, this automation is paused until explicitly re-enabled. The job is
   removed from the cron schedule (idempotent — safe if already removed).

2. Modified Tables / Objects
   - cron job "auto-refund-kyc-expired" — unscheduled.

3. Security
   - No RLS or grant changes.
*/

DO $$
BEGIN
  PERFORM cron.unschedule('auto-refund-kyc-expired');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
