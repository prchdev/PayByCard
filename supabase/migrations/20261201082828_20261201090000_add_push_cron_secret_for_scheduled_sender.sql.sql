/*
# Add push cron secret for scheduled push sender

1. Purpose
- The scheduled push notification cron job calls the send-push-notification edge function.
- That function only accepts internal (service-role) calls; the cron helper sent the public
  anon key instead, so every scheduled run failed with 401 Unauthorized and no pushes were sent.
- This migration introduces a dedicated shared secret the cron job will present.

2. Changes
- Insert a new row into app_config: key = 'push_cron_secret', value = a random 64-char hex string.
- No tables, columns, or policies are changed.

3. Security
- app_config is not readable by anon/authenticated roles; the value is only readable
  server-side via security-definer helpers; the edge function compares this secret against
  an incoming header to authorize cron runs.

4. Notes
- Idempotent: only inserts if the key does not already exist.
*/

INSERT INTO app_config (key, value)
SELECT 'push_cron_secret', '96e2f4a8f1e4a8aa3bf47f647f0c30f41570b975be0014b3f04c22cf1bbb03f0'
WHERE NOT EXISTS (SELECT 1 FROM app_config WHERE key = 'push_cron_secret');