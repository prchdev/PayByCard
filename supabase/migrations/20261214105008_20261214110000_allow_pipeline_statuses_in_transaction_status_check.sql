/*
# Allow pipeline-resolved statuses in transaction_status check constraint

1. Purpose
- save-transaction-status resolves gateway success into pipeline statuses
  (completed, settlement_pending, kyc_pending, card_verification_pending,
  processing) before writing to transaction_status. The existing CHECK
  constraint only allowed success/failed/pending/cancelled, so any success
  path that reached the write was failing with 23514 — surfacing to admins
  as "settlement update failed" on the Reports recheck (PAY-20261210-548756).

2. Modified objects
- transaction_status: replace CHECK constraint with a superset that keeps
  all legacy values (success kept for backward compatibility) and adds the
  statuses the pipeline actually writes. No existing rows are modified.

3. Security
- No RLS/grant changes.
*/

ALTER TABLE transaction_status DROP CONSTRAINT transaction_status_status_check;

ALTER TABLE transaction_status ADD CONSTRAINT transaction_status_status_check
CHECK (status = ANY (ARRAY[
  'success'::text, 'failed'::text, 'pending'::text, 'cancelled'::text,
  'completed'::text, 'settlement_pending'::text, 'kyc_pending'::text,
  'card_verification_pending'::text, 'processing'::text, 'refunded'::text
]));