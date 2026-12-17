/*
# Move auto-marked "refunded" card-verification payments to "refund_pending"

1. Purpose
- The old card-verification flow automatically marked payments as "refunded"
  when a card was rejected or approved as third-party (while third-party usage
  was disabled), without any actual refund being recorded in the system.
- Policy: refunds are never automatic. An admin must process them from Reports
  by entering the gateway refund ID, which then sets status to "refunded".

2. Changes
- 9 payments that were auto-marked "refunded" by the card verification system
  (verified: no refund_transactions row, no payouts row, no admin refund log,
  i.e. no refund ID ever recorded) are moved to "refund_pending"
  ("To Be Refunded") so they appear in the admin Reports refund queue.
- A payment_logs entry is added for each, documenting the correction.

3. Affected payments
- PAY-20261216-726594, PAY-20261216-158744, PAY-20261215-689801,
  PAY-20261215-189983, PAY-20261211-634140, PAY-202611-590875 -> see list below,
  PAY-20261211-071142, PAY-20261210-310148, PAY-20261213-631624.

4. Notes
- trg_guard_payment_columns is disabled for the duration of this migration
  (same pattern as 20261102052932) because these are direct SQL repairs.
- Idempotent: only payments currently in "refunded" status are updated.
*/

ALTER TABLE payments DISABLE TRIGGER trg_guard_payment_columns;

WITH targets AS (
  SELECT unnest(ARRAY[
    'PAY-20261216-726594',
    'PAY-20261216-158744',
    'PAY-20261215-689801',
    'PAY-20261215-189983',
    'PAY-20261211-634140',
    'PAY-20261211-590875',
    'PAY-20261211-071142',
    'PAY-20261210-310148',
    'PAY-20261213-631624'
  ]) AS payment_reference
),
updated AS (
  UPDATE payments p
  SET status = 'refund_pending', updated_at = NOW()
  FROM targets t
  WHERE p.payment_reference = t.payment_reference
    AND p.status = 'refunded'
  RETURNING p.id
)
INSERT INTO payment_logs (payment_id, status, message, metadata)
SELECT id,
       'refund_pending',
       'Status corrected from Refunded to To Be Refunded: no gateway refund ID was ever recorded for this payment. Admin must process the refund from Reports.',
       jsonb_build_object('corrected_by', 'refund_policy_repair', 'previous_status', 'refunded')
FROM updated;

ALTER TABLE payments ENABLE TRIGGER trg_guard_payment_columns;
