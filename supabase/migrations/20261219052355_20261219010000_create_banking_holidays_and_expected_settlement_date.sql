/*
# Banking Holidays + Expected Settlement Date

1. Plain-English summary
- Adds a new admin-managed list of Banking Holidays (date + purpose). Admins can add,
  update and remove holidays, and bulk-upload a holiday list from an Excel file.
- Payments now record the date the money is expected to settle, computed from the
  selected payment option's settlement cycle (Instant / Same Day / T+0 … T+5) while
  skipping weekends and banking holidays. This date is shown to users on the payment
  summary, in transaction history, and to admins in Manual Payout and Reports.

2. New Tables
- `banking_holidays`
  - `id` (uuid, primary key)
  - `holiday_date` (date, unique, not null) — the calendar date of the holiday
  - `purpose` (text, not null) — e.g. "Diwali", "Republic Day"
  - `created_by_admin_id` (uuid, nullable) — admin who added the entry
  - `created_at`, `updated_at` (timestamptz, defaults now())

3. Modified Tables
- `payments`
  - new nullable column `expected_settlement_date` (date) — the computed settlement
    date captured at payment initiation. Nullable so all historical payments remain
    valid; display code falls back to computing from stored settlement_time when null.

4. Security
- RLS enabled on `banking_holidays`. Browser access is fully blocked (the app reads
  and writes holidays only through admin edge functions using the service role, and
  initiate-payment computes the settlement date server-side).
- Grants: SELECT/INSERT/UPDATE/DELETE on `banking_holidays` and SELECT on the new
  payments column are granted ONLY to `service_role` (used by the edge functions).
  anon and authenticated receive no grants and no policies.

5. Admin page registration
- Adds `banking-holidays` to `admin_pages` ("Banking Holidays", /admin/banking-holidays)
  and grants view/edit role permissions to every existing role, following the same
  pattern as the Rewards Setting page.

6. Important notes
- Fully idempotent: safe to re-run.
- No data is dropped or overwritten; the new payments column is additive.
*/

-- 1. Banking holidays table
CREATE TABLE IF NOT EXISTS banking_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date date NOT NULL,
  purpose text NOT NULL,
  created_by_admin_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT banking_holidays_date_unique UNIQUE (holiday_date)
);

CREATE INDEX IF NOT EXISTS idx_banking_holidays_date ON banking_holidays (holiday_date);

-- 2. Payments: record the computed expected settlement date at initiation
ALTER TABLE payments ADD COLUMN IF NOT EXISTS expected_settlement_date date;

-- 3. Security: lock the table down (service role bypasses RLS but still needs grants)
ALTER TABLE banking_holidays ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON banking_holidays TO service_role;

-- The edge functions select the new column explicitly; service_role needs the grant.
GRANT SELECT (expected_settlement_date) ON payments TO service_role;

-- 4. Admin page registration (same pattern as rewards-settings)
INSERT INTO admin_pages (page_key, page_name, page_path, description, icon, display_order)
SELECT 'banking-holidays', 'Banking Holidays', '/admin/banking-holidays',
       'Manage banking holidays used to compute expected settlement dates', 'CalendarClock', 14
WHERE NOT EXISTS (SELECT 1 FROM admin_pages WHERE page_key = 'banking-holidays');

INSERT INTO role_permissions (role, page_id, can_view, can_edit)
SELECT r.role, p.id, true, true
FROM (SELECT DISTINCT role FROM role_permissions) r
CROSS JOIN (SELECT id FROM admin_pages WHERE page_key = 'banking-holidays') p
WHERE NOT EXISTS (
  SELECT 1 FROM role_permissions rp WHERE rp.role = r.role AND rp.page_id = p.id
);
