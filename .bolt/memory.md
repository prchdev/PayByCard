# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — includes a Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing of campaign recipients with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with both "Send Now" (manual) and scheduled senders; uses Expo push service (likely via Google/FCM for Android).
- Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete actions; a "Delete All" bulk action. Delete removes the campaign, its delivery records, and all associated in-app notifications. Existing notification data was cleared once via Delete All.
- Backend uses edge functions (serverless) with direct DB queries; campaigns processed in batches via scheduled cron ticks.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind CSS, React hooks, Lucide React icons. Avoid extra UI/icon packages unless explicitly requested.
- Reports page UX: filter controls (status filters, date range, search), sortable columns, pagination with page/pageSize state.
- Default sort: most-recent-first (by transaction date).
- Admin Mobile Notifications page: row-level action buttons + a header-level bulk action button. Destructive actions (single delete, delete-all, end-campaign) use confirmation modals warning exactly what will be removed.

## Decisions, constraints & rationale

- Backend is already optimized: DB-level pagination, batch queries — not a bottleneck.
- Reports load latency root cause: duplicate API calls from two overlapping `useEffect` hooks firing on every filter/sort/page change.
- Fix: consolidated fetch trigger into a single `useEffect([fetchRecords, page, pageSize])`. `fetchRecords` identity changes via `buildFetchBody` (which depends on all filter state), so filter changes still trigger fetch. Filter handlers explicitly call `setPage(1)`.
- Added database index on transaction date column to accelerate default sort + date-range filtering.
- Pattern: keep fetch logic in `useCallback` (`buildFetchBody`, `fetchRecords`) and let a single effect depend on their identities + pagination state.
- **Rate limit handling in bulk email:** `sendSingleEmail` detects rate limit errors via substring matching ("rate limit", "429", "too many requests", "throttle"); returns a `rateLimited` flag.
- **Batch pause & retry:** `processEmailCampaignBatch` stops sending immediately on rate limit, waits 60 seconds, then retries remaining recipients. Still rate-limited recipients reset to "pending" so next cron cycle retries. Lock window extended to accommodate the 60s pause.
- **Push notifications — multi-device delivery:** both "Send Now" and scheduled senders now send to **all** active device tokens for a user (not just the newest-registered one). Root cause of missing notifications: a stale leftover token was newest by registration date, while the user's live phone was actively refreshing an older token.
- **In-app notification dedup:** when a user has multiple device tokens, only one in-app notification is created per user (duplicate guard).
- Device tokens can be refreshed by the app at runtime; "newest by registration timestamp" is not a reliable indicator of the currently active device.
- **Notification deletion:** implemented as admin-only functions gated by edit permission; cascade removes campaign + delivery records + in-app notifications in one operation. Existing mobile notification data cleared at deploy time.

## Open questions & assumptions

- Assumed `buildFetchBody` and `fetchRecords` are memoized with `useCallback` so identity changes track filter state changes.
- No explicit loading-state UX pattern confirmed (skeleton/spinner).
- No data caching / stale-while-revalidate strategy in place.
- Rate-limit detection relies on substring matching in error messages — assumes the email provider's error messages consistently contain those keywords.
- 60-second pause is a fixed duration; may need tuning based on actual provider rate-limit reset window.
- No exponential backoff or jitter implemented for repeated rate-limit hits within the same campaign.
- No token cleanup/pruning strategy for stale device registrations — old tokens accumulate; sending to all active tokens is a workaround, not a fix for stale data.
- Push delivery confirmation from Google/Expo means "accepted by push service," not "displayed on device" — cannot verify actual user-visible delivery from server side.