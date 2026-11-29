/*
# Cleanup duplicate notifications and add database-level dedup guard

## Problem
The mobile_notifications table has 9,866 duplicate rows (same user_id + campaign_id)
out of 15,504 total. The mobile_notification_logs table has 67 duplicate "shown" logs.
These duplicates are created because:
1. Both the push system (edge functions) AND the mobile app insert mobile_notifications rows
   for the same campaign+user, with no unique constraint to prevent it.
2. The app inserts "shown" logs multiple times for the same campaign.

## Changes

### 1. Cleanup: Delete duplicate mobile_notifications rows
- Keep only the newest row per (user_id, campaign_id) pair.
- Uses ROW_NUMBER() OVER (PARTITION BY user_id, campaign_id ORDER BY created_at DESC)
- Only affects rows where campaign_id IS NOT NULL (non-campaign notifications are
  intentionally allowed to have multiple rows per user).

### 2. Cleanup: Delete duplicate app-side "shown" logs
- Keep only the newest "shown" log per (user_id, campaign_id) pair.
- Only affects rows WHERE action = 'shown'.

### 3. Add unique constraint on mobile_notifications
- UNIQUE (user_id, campaign_id) WHERE campaign_id IS NOT NULL
- This prevents both the edge functions AND the app from inserting duplicate
  notification rows for the same campaign+user.
- The app's insert will fail silently (or the app should handle the unique violation),
  which is fine — the notification row already exists.

### 4. Add index on mobile_notification_logs for dedup queries
- Index on (user_id, campaign_id, action) to speed up the push system's
  already-pushed checks.

## Security
- No RLS changes needed — this is a data cleanup and constraint addition.
- No new tables created.
- No columns added or removed.
*/

-- ============================================================
-- 1. Delete duplicate mobile_notifications rows (keep newest)
-- ============================================================
DELETE FROM mobile_notifications
WHERE id IN (
  SELECT id FROM (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY user_id, campaign_id ORDER BY created_at DESC) as rn
    FROM mobile_notifications
    WHERE campaign_id IS NOT NULL
  ) t
  WHERE t.rn > 1
);

-- ============================================================
-- 2. Delete duplicate app-side "shown" logs (keep newest)
-- ============================================================
DELETE FROM mobile_notification_logs
WHERE id IN (
  SELECT id FROM (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY user_id, campaign_id, action ORDER BY pushed_at DESC) as rn
    FROM mobile_notification_logs
    WHERE action = 'shown'
  ) t
  WHERE t.rn > 1
);

-- ============================================================
-- 3. Add unique constraint to prevent future duplicate notifications
-- ============================================================
-- Use a partial unique index so it only applies to campaign notifications
-- (non-campaign notifications with campaign_id = NULL are not constrained)
CREATE UNIQUE INDEX IF NOT EXISTS idx_mobile_notifications_user_campaign_unique
ON mobile_notifications (user_id, campaign_id)
WHERE campaign_id IS NOT NULL;

-- ============================================================
-- 4. Add index for push system dedup queries
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_mobile_notif_logs_user_campaign_action
ON mobile_notification_logs (user_id, campaign_id, action);
