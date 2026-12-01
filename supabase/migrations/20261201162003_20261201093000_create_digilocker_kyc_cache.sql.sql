/*
# Create DigiLocker KYC document cache

1. Plain-English explanation
   When a user or merchant completes CashFree DigiLocker verification but the
   KYC is then rejected (name mismatch, PAN mismatch, etc.), every retry
   triggers a fresh paid document fetch from CashFree. This table stores the
   document data (PAN, name, DOB, address, proof URLs) fetched on the first
   successful consent so later attempts by the same person are served from
   this cache instead of calling CashFree again, saving verification fees.

2. New Tables
   - `digilocker_kyc_cache`
     - `id` (uuid, primary key)
     - `subject_type` (text, 'user' or 'merchant')
     - `subject_id` (uuid, users.id or merchant_onboarding.id)
     - `pan_number` (text, normalized uppercase PAN for cross-lookups)
     - `kyc_data` (jsonb, the full fetched KYC payload as returned by the fetcher)
     - `created_at`, `updated_at` (timestamps)
     - Unique on (subject_type, subject_id) so one cached entry per subject.

3. Security
   - RLS enabled with no policies: only the service role (edge functions) can
     reach this table; no anon or authenticated access of any kind.
   - Grants: SELECT/INSERT/UPDATE to service_role only (edge functions upsert
     and read; nothing else).
*/

CREATE TABLE IF NOT EXISTS digilocker_kyc_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (subject_type IN ('user', 'merchant')),
  subject_id uuid NOT NULL,
  pan_number text,
  kyc_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject_type, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_digilocker_kyc_cache_pan ON digilocker_kyc_cache (pan_number);

ALTER TABLE digilocker_kyc_cache ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON digilocker_kyc_cache TO service_role;
