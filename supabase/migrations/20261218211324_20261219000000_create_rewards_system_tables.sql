/*
# Rewards system: settings, user rewards, admin page registration

1. New Tables
- `rewards_settings` (singleton row, id fixed to 'singleton'):
  - `welcome_enabled` (boolean) — master switch for welcome rewards
  - `welcome_amount` (numeric) — one-time welcome reward amount
  - `welcome_expiry_days` (integer) — days until an un-redeemed welcome reward expires
  - `referral_enabled` (boolean) — master switch for referral commission rewards
  - `referral_frequency` (text) — 'first_eligible_transaction' or 'every_eligible_transaction'
  - `referral_basis` (text) — 'transaction_amount' or 'platform_fees'
  - `referral_percentage` (numeric) — reward percentage applied to the chosen basis
  - `referral_min_transaction` (numeric) — minimum transaction amount to qualify
  - `referral_max_transaction` (numeric, nullable) — transactions above this do not qualify (null = no cap)
  - `referral_max_reward_per_transaction` (numeric, nullable) — cap on a single referral reward (null = no cap)
  - `referral_expiry_days` (integer) — days until an un-redeemed referral reward expires
  - `referral_payment_options` (jsonb) — array of payment option names eligible for referral rewards
  - `redeem_enabled` (boolean) — master switch for the user-facing Redeem button
  - `min_redeem_amount` (numeric) — minimum active-rewards balance required to redeem
  - `updated_by_admin_id` (uuid) — last admin to save
  - `updated_by_ip` (text) — caller IP recorded for audit, mirrors other settings tables
  - `created_at`, `updated_at`
- `user_rewards` (one row per reward granted to a user):
  - `user_id` (uuid, not null) → users(id) ON DELETE CASCADE
  - `type` (text) — 'welcome' or 'referral'
  - `purpose` (text, not null) — human-readable purpose shown in dashboards
  - `amount` (numeric, not null) — reward amount
  - `status` (text, not null, default 'active') — 'active', 'expired', or 'redeemed'
  - `received_on` (timestamptz, not null, default now()) — when granted
  - `expiry_date` (timestamptz, not null) — received_on + configured expiry days
  - `source_payment_id` (uuid, nullable) → payments(id) — the referred user's transaction (referral rewards only)
  - `source_referral_user_id` (uuid, nullable) → users(id) — the referred user whose transaction earned it
  - `redeemed_at` (timestamptz, nullable) — when included in a redemption
  - `redeem_batch_id` (uuid, nullable) — groups all rewards redeemed together in one click
  - `created_at`
  - CHECK constraints: type in ('welcome','referral'); status in ('active','expired','redeemed'); amount >= 0
  - UNIQUE index on (type, source_payment_id) where source_payment_id is not null — DB-level guarantee that a
    completed transaction can never earn a referral reward twice, even under concurrent cron runs.
  - Partial UNIQUE index on (user_id) WHERE type='welcome' — a user can only ever receive one welcome reward.
  - Index on (user_id, status) for dashboard queries; index on expiry_date for the expiry sweep.

2. Seed Data
- `rewards_settings` singleton row inserted (id 'singleton') with all features disabled and zero defaults,
  so nothing is granted until an admin explicitly enables it. Safe to re-run (ON CONFLICT DO NOTHING).

3. Security
- RLS ENABLED on both tables. No anon/authenticated policies are created: the browser never touches these
  tables directly. All reads/writes go through edge functions using the service-role key (bypasses RLS but
  not grants), and every user-facing call is authenticated via the session-token wrapper which also blocks
  disabled and restricted accounts.
- Grants: `service_role` receives SELECT/INSERT/UPDATE on both tables (edge functions never DELETE).
  No grants to anon or authenticated — direct client access is impossible.

4. Admin page registration
- `admin_pages` row inserted: page_key 'rewards-settings', path '/admin/rewards-settings', name
  'Rewards Setting', icon 'Gift', display_order after payout-settings.
- `role_permissions` rows inserted for every existing admin role granting can_view/can_edit, so the page
  is immediately visible to all admin roles. Safe to re-run (deduplicates via NOT EXISTS).

5. Important Notes
- Non-destructive: no columns or tables are dropped or altered.
- Payment options are stored as a jsonb array of option names so the settings list stays decoupled from
  payment-categories table renames.
- Expiry marking is done by a periodic sweep (edge function), which flips active rewards whose
  expiry_date has passed to 'expired'; 'redeemed' rewards are never re-statused.
*/

-- ── 1. Settings singleton ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS rewards_settings (
  id text PRIMARY KEY DEFAULT 'singleton',
  welcome_enabled boolean NOT NULL DEFAULT false,
  welcome_amount numeric(12,2) NOT NULL DEFAULT 0,
  welcome_expiry_days integer NOT NULL DEFAULT 30,
  referral_enabled boolean NOT NULL DEFAULT false,
  referral_frequency text NOT NULL DEFAULT 'first_eligible_transaction'
    CHECK (referral_frequency IN ('first_eligible_transaction', 'every_eligible_transaction')),
  referral_basis text NOT NULL DEFAULT 'transaction_amount'
    CHECK (referral_basis IN ('transaction_amount', 'platform_fees')),
  referral_percentage numeric(6,3) NOT NULL DEFAULT 0,
  referral_min_transaction numeric(12,2) NOT NULL DEFAULT 0,
  referral_max_transaction numeric(12,2),
  referral_max_reward_per_transaction numeric(12,2),
  referral_expiry_days integer NOT NULL DEFAULT 30,
  referral_payment_options jsonb NOT NULL DEFAULT '[]'::jsonb,
  redeem_enabled boolean NOT NULL DEFAULT false,
  min_redeem_amount numeric(12,2) NOT NULL DEFAULT 0,
  updated_by_admin_id uuid,
  updated_by_ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO rewards_settings (id) VALUES ('singleton') ON CONFLICT (id) DO NOTHING;

-- ── 2. User rewards ledger ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('welcome', 'referral')),
  purpose text NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'redeemed')),
  received_on timestamptz NOT NULL DEFAULT now(),
  expiry_date timestamptz NOT NULL,
  source_payment_id uuid REFERENCES payments(id) ON DELETE SET NULL,
  source_referral_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  redeemed_at timestamptz,
  redeem_batch_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_rewards_user_status ON user_rewards (user_id, status);
CREATE INDEX IF NOT EXISTS idx_user_rewards_expiry ON user_rewards (expiry_date) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_rewards_welcome_per_user ON user_rewards (user_id) WHERE type = 'welcome';
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_rewards_referral_per_payment ON user_rewards (type, source_payment_id) WHERE source_payment_id IS NOT NULL;

-- ── 3. Security ──────────────────────────────────────────────────────────────
ALTER TABLE rewards_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_rewards ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON rewards_settings TO service_role;
GRANT SELECT, INSERT, UPDATE ON user_rewards TO service_role;

-- ── 4. Admin page registration ───────────────────────────────────────────────
INSERT INTO admin_pages (page_key, page_name, page_path, description, icon, display_order)
SELECT 'rewards-settings', 'Rewards Setting', '/admin/rewards-settings',
       'Configure welcome rewards, referral commission and redemption rules', 'Gift', 33
WHERE NOT EXISTS (SELECT 1 FROM admin_pages WHERE page_key = 'rewards-settings');

INSERT INTO role_permissions (role, page_id, can_view, can_edit)
SELECT r.role, p.id, true, true
FROM (SELECT DISTINCT role FROM role_permissions) r
CROSS JOIN (SELECT id FROM admin_pages WHERE page_key = 'rewards-settings') p
WHERE NOT EXISTS (
  SELECT 1 FROM role_permissions rp WHERE rp.role = r.role AND rp.page_id = p.id
);
