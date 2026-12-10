/*
# Add Expo ticket tracking to mobile notification logs

1. Modified Tables
- `mobile_notification_logs`
  - `ticket_id` (text, nullable): Expo ticket id returned when a push is accepted
    for delivery. Used to look up delivery receipts later.
  - `receipt_checked` (boolean, not null, default false): whether the ticket's
    Expo receipt has been checked. Receipts reveal permanent errors
    (e.g. DeviceNotRegistered) that the send call alone never reports.
  - Partial index on (pushed_at) WHERE receipt_checked = false AND
    ticket_id IS NOT NULL so the cron can quickly find unchecked tickets.

2. Security
- No change: table already has RLS and grants; columns are used only by
  service-role edge functions.

3. Notes
- Additive change only; no data is modified or removed.
*/
ALTER TABLE mobile_notification_logs
  ADD COLUMN IF NOT EXISTS ticket_id text,
  ADD COLUMN IF NOT EXISTS receipt_checked boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_notification_logs_receipts_pending
  ON mobile_notification_logs (pushed_at)
  WHERE receipt_checked = false AND ticket_id IS NOT NULL;