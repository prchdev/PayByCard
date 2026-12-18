/*
# Reward redemptions table (records each redeem click + gift card delivery)

1. Plain-English explanation
- With the new amount-based redemption flow, one redemption click consumes
  several rewards (fully or partially). This table stores one row per
  redemption click: who redeemed, how much, and the gift card details an admin
  uploads later.
- The user-facing "Redemption" tab lists these rows. Until an admin uploads
  gift card details, a redemption shows as "Gift card pending"; after upload
  it shows the details and is marked delivered.

2. New tables
- `reward_redemptions`
  - `id` (uuid, primary key) — also used as the batch id stamped onto the
    consumed `user_rewards` rows.
  - `user_id` (uuid, not null, FK → users ON DELETE CASCADE).
  - `amount` (numeric(12,2), not null, >= 0) — the redeemed amount entered.
  - `status` (text, not null, default 'pending', CHECK pending/delivered).
  - `gift_card_details` (text, nullable) — details uploaded by admin.
  - `gift_card_delivered_at` (timestamptz, nullable).
  - `created_at` (timestamptz, default now()).
  - Index on `user_id` for the user-facing listing.

3. Security
- RLS enabled; no client policies. Grants: service_role only (all edge
  function access is server-side via the service role). Users reach their
  redemptions only through the session-validated get-my-rewards endpoint, and
  admins only through admin-session-validated endpoints.
*/

CREATE TABLE IF NOT EXISTS reward_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered')),
  gift_card_details text,
  gift_card_delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reward_redemptions_user
  ON reward_redemptions (user_id, created_at DESC);

ALTER TABLE reward_redemptions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON reward_redemptions TO service_role;
