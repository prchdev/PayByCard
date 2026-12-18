/*
# Redeem amount entry (FIFO consumption) + gift card delivery

1. Plain-English explanation
- Users no longer redeem ALL active rewards at once. They enter a redemption
  amount (multiples of 100, e.g. 1000, 1100, 2500, 5000) that must not exceed
  their active balance. The system consumes active rewards oldest-first (FIFO):
  fully-used rewards are marked "used", a partially-used reward keeps its
  remaining balance as "active".
- The "expired" view is renamed conceptually to "Claimed/Expired" — it now shows
  both rewards that lapsed unredeemed (status expired) and rewards consumed by
  a redemption (status used).
- Admins can download a list of all redemptions (name, email, mobile, amount)
  and upload gift card details per redemption. Uploaded details mark the
  redemption as delivered and the user sees the gift card info in the
  Redemption tab.

2. Modified tables
- `user_rewards`
  - `used_amount` (numeric(12,2), default 0): portion of `amount` already
    consumed by a redemption. Remaining value is `amount - used_amount`.
  - `gift_card_details` (text, nullable): gift card code/details attached by an
    admin after delivery.
  - `gift_card_delivered_at` (timestamptz, nullable): when the gift card was
    delivered/marked by admin.
  - status CHECK widened from ('active','expired','redeemed') to
    ('active','expired','redeemed','used'). "used" means fully consumed by a
    redemption; "redeemed" rows created before this change are unchanged.

3. Security
- No RLS changes: the table already has RLS enabled with service_role-only
  grants. New columns inherit table-level privileges, which only service_role
  holds — users cannot read or write these columns directly. All reads/writes
  happen through session-validated edge functions.

4. Important notes
- Existing "redeemed" rows keep their status so historical redemption batches
  remain intact.
- No data migration is needed: all existing active rewards simply start with
  used_amount = 0.
*/

ALTER TABLE user_rewards
  ADD COLUMN IF NOT EXISTS used_amount numeric(12,2) NOT NULL DEFAULT 0;

ALTER TABLE user_rewards
  ADD COLUMN IF NOT EXISTS gift_card_details text;

ALTER TABLE user_rewards
  ADD COLUMN IF NOT EXISTS gift_card_delivered_at timestamptz;

ALTER TABLE user_rewards DROP CONSTRAINT IF EXISTS user_rewards_status_check;

ALTER TABLE user_rewards ADD CONSTRAINT user_rewards_status_check
  CHECK (status IN ('active', 'expired', 'redeemed', 'used'));
