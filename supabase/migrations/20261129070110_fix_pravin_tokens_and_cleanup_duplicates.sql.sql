/*
# Fix pravin.chalke2410@gmail.com push tokens and clean up duplicate notifications

## What this does
1. Reactivates the newest push token for user pravin.chalke2410@gmail.com
   (created 2026-11-22) and deactivates the older stale token (created 2026-11-05)
   that was incorrectly activated by a re-registration.
2. Removes duplicate mobile_notifications rows for this user — each campaign
   had 2 in-app notification rows inserted, causing duplicate in-app display.
3. Removes duplicate mobile_notification_logs rows with action='shown' and
   status='pending' that were created by the app side — these are not push
   delivery logs and were interfering with the "already pushed" dedup logic.

## Affected tables
- `mobile_push_tokens` — token activation corrected for one user
- `mobile_notifications` — duplicate rows removed
- `mobile_notification_logs` — app-side 'shown' logs with 'pending' status removed

## Security
- No RLS, policy, or grant changes.
*/

-- 1. Fix Pravin's tokens: activate the newest (Nov 22), deactivate the old (Nov 5)
UPDATE mobile_push_tokens
SET is_active = true, updated_at = now()
WHERE user_id = '04a0cf13-0cdd-4bb5-9d95-325eef0d82d2'
  AND push_token = 'ExponentPushToken[UZSVbAItS_PvyPDSa5Y0TB]';

UPDATE mobile_push_tokens
SET is_active = false, updated_at = now()
WHERE user_id = '04a0cf13-0cdd-4bb5-9d95-325eef0d82d2'
  AND push_token = 'ExponentPushToken[XL5RNWD6TnTDwaeRFytI54]';

-- 2. Remove duplicate mobile_notifications for this user (keep one per campaign)
DELETE FROM mobile_notifications
WHERE id IN (
  SELECT id FROM (
    SELECT id,
      ROW_NUMBER() OVER (
        PARTITION BY user_id, campaign_id
        ORDER BY created_at DESC
      ) AS rn
    FROM mobile_notifications
    WHERE user_id = '04a0cf13-0cdd-4bb5-9d95-325eef0d82d2'
  ) sub
  WHERE rn > 1
);

-- 3. Remove app-side 'shown' logs with 'pending' status that interfere with dedup
DELETE FROM mobile_notification_logs
WHERE action = 'shown'
  AND status = 'pending';
