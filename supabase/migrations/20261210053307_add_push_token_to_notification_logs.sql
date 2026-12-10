/*
# Store the device token on each notification log row

1. Modified Tables
- `mobile_notification_logs`
  - `push_token` (text, nullable): the Expo push token this log row was sent
    to. Needed so a failed delivery receipt (DeviceNotRegistered) can be
    traced back to the exact device registration to deactivate.

2. Security
- No change; used only by service-role edge functions.
*/
ALTER TABLE mobile_notification_logs
  ADD COLUMN IF NOT EXISTS push_token text;