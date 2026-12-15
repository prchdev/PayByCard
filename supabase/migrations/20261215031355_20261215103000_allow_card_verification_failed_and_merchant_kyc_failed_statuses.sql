/*
  # Allow new failed statuses for card verification and merchant KYC

  1. Summary
  Card verification and merchant KYC failures no longer refund money automatically.
  Payments that fail these checks now receive dedicated statuses so an admin can
  review and refund manually:
    - 'card_verification_failed' — card verification expired or rejected
    - 'merchant_kyc_failed' — merchant KYC was rejected by admin or expired

  2. Modified tables
  - payments: payments_status_check now allows 'card_verification_failed' and
    'merchant_kyc_failed'.
  - transaction_status: transaction_status_status_check now allows both new values.

  3. Security
  - No RLS/policy changes. Constraint-only change; no grants affected.
*/
ALTER TABLE payments DROP CONSTRAINT payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check
CHECK (status IN (
  'pending', 'processing', 'completed', 'failed', 'refunded', 'cancelled',
  'kyc_pending', 'settlement_pending', 'settlement_in_progress',
  'refund_pending', 'merchant_kyc_review', 'on_hold',
  'card_verification_pending', 'card_verification_failed', 'merchant_kyc_failed'
));

ALTER TABLE transaction_status DROP CONSTRAINT transaction_status_status_check;
ALTER TABLE transaction_status ADD CONSTRAINT transaction_status_status_check
CHECK (status IN (
  'success', 'failed', 'pending', 'cancelled', 'completed',
  'settlement_pending', 'kyc_pending', 'card_verification_pending',
  'card_verification_failed', 'processing', 'refunded'
));