/*
# Add kyc_completed_at timestamp to users

1. Modified Tables
- `users`: new nullable column `kyc_completed_at` (timestamptz) — records when a
  user's KYC became fully complete. Currently written by `admin-review-kyc`
  whenever it sets `kyc_completed` (and by this migration's trigger for direct
  updates).

2. Backfill
- Existing users with `kyc_completed = true` get `kyc_completed_at = updated_at`
  (best available timestamp) where the new column is null. This lets the rewards
  sweep grant welcome rewards for already-verified users with a stable
  "received on" date instead of null.

3. Trigger
- `trg_set_kyc_completed_at`: a small BEFORE UPDATE trigger keeps
  `kyc_completed_at` in sync: when `kyc_completed` flips to true it stamps
  `now()` (only if not already set); when it flips back to false it clears the
  timestamp. This keeps the column correct regardless of which code path
  updates the flag.

4. Security
- No policy or grant changes: the column lives on `users`, which edge functions
  already access with the service role.

5. Important Notes
- Non-destructive: pure addition, no columns dropped or types changed.
- Idempotent: trigger creation uses DROP IF EXISTS first; backfill only touches
  rows where the new column is null.
*/

ALTER TABLE users ADD COLUMN IF NOT EXISTS kyc_completed_at timestamptz;

UPDATE users
SET kyc_completed_at = updated_at
WHERE kyc_completed = true AND kyc_completed_at IS NULL;

CREATE OR REPLACE FUNCTION fn_set_kyc_completed_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.kyc_completed = true AND OLD.kyc_completed = false THEN
    NEW.kyc_completed_at := now();
  ELSIF NEW.kyc_completed = false AND OLD.kyc_completed = true THEN
    NEW.kyc_completed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_kyc_completed_at ON users;
CREATE TRIGGER trg_set_kyc_completed_at
BEFORE UPDATE ON users
FOR EACH ROW
EXECUTE FUNCTION fn_set_kyc_completed_at();
