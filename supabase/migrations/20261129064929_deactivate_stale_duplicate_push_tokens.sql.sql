/*
# Deactivate stale duplicate push tokens

## What this does
Over time, users accumulate multiple active push tokens in `mobile_push_tokens`
because the register-push-token edge function never deactivated older tokens
when a new one was registered (app reinstall, OS token refresh, etc.).

This caused the cron-driven push notification system to send N copies of each
notification to users with N active tokens — some users had 28 active tokens,
resulting in 28 duplicate notifications per campaign per cron tick.

## Changes
1. For each user with more than one active token, keep only the newest active
   token (by `created_at`) and deactivate all others.
2. No data is deleted — tokens are marked `is_active = false` so audit history
   is preserved.

## Affected tables
- `mobile_push_tokens` — stale duplicate tokens deactivated; no rows deleted.

## Security
- No RLS, policy, or grant changes.
- No new tables or columns.

## Important notes
1. This is a one-time cleanup. Going forward, the register-push-token edge
   function deactivates old tokens when a new one is registered.
2. The send-push-notification cron function also deduplicates per-user as a
   safety net.
3. Safe to re-run — only affects rows where is_active = true and the token is
   not the newest for that user.
*/

WITH ranked AS (
  SELECT
    id,
    user_id,
    is_active,
    created_at,
    ROW_NUMBER() OVER (
      PARTITION BY user_id
      ORDER BY created_at DESC, updated_at DESC
    ) AS rn
  FROM mobile_push_tokens
  WHERE is_active = true
)
UPDATE mobile_push_tokens t
SET is_active = false,
    updated_at = now()
FROM ranked r
WHERE t.id = r.id
  AND r.rn > 1;
