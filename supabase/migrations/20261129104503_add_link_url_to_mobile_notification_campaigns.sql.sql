/*
# Add link_url column to mobile_notification_campaigns

1. Changes
- Adds `link_url` (TEXT, nullable) column to `mobile_notification_campaigns`.
- When a campaign has a link_url set, the push notification will include it
  in the data payload so the mobile app can open the URL instead of the app
  when the user taps the notification.
2. Security
- No RLS or policy changes needed — the column is managed by admin edge functions
  using the service_role key, and existing admin-only policies already govern
  access to the campaigns table.
3. Notes
- The column is nullable so existing campaigns are unaffected.
*/

ALTER TABLE mobile_notification_campaigns
ADD COLUMN IF NOT EXISTS link_url TEXT;
