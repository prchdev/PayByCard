/*
# Allow card_verification_pending status in payments

1. Modified tables
- payments: the payments_status_check CHECK constraint did not list
  card_verification_pending, which the card verification gate writes when a
  payment is held pending the payer uploading their card photos. Any attempt to
  hold a payment failed with error 23514.

2. Changes
- Recreate the constraint to include card_verification_pending alongside the
  existing statuses. No existing rows are modified.

3. Security
- None. Constraint widening only; RLS and grants are unchanged.
*/

ALTER TABLE payments DROP CONSTRAINT payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check
CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'refunded'::text, 'cancelled'::text, 'kyc_pending'::text, 'settlement_pending'::text, 'settlement_in_progress'::text, 'refund_pending'::text, 'merchant_kyc_review'::text, 'on_hold'::text, 'card_verification_pending'::text])));