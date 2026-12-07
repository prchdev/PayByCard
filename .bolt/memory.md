# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — includes a Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing of campaign recipients with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with both "Send Now" (manual) and scheduled senders; uses Expo push service (likely via Google/FCM for Android).
- Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete actions plus a "Delete All" bulk action. Delete removes the campaign, its delivery records, and all associated in-app notifications.
- Payment lifecycle includes KYC verification; payments stuck in KYC-past-refund-window were previously auto-refunded by cron.
- Backend uses edge functions (serverless) with direct DB queries; scheduled work runs via cron ticks, captured in migration files so a rebuilt DB matches.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind CSS, React hooks, Lucide React icons. Avoid extra UI/icon packages unless explicitly requested.
- Reports page UX: filter controls (status filters, date range, search), sortable columns, pagination with page/pageSize state; default sort most-recent-first by transaction date.
- Search box labels/hints should communicate the full set of searchable fields so admins know what's supported.
- Admin Mobile Notifications page: row-level action buttons + header-level bulk action. Destructive actions (single delete, delete-all, end-campaign) use confirmation modals warning exactly what will be removed.

## Decisions, constraints & rationale

- Backend is already optimized: DB-level pagination, batch queries — not a bottleneck.
- Reports load latency root cause: duplicate API calls from two overlapping `useEffect` hooks firing on every filter/sort/page change. Fix: single `useEffect([fetchRecords, page, pageSize])`; `fetchRecords` identity changes via `buildFetchBody` (depends on all filter state); filter handlers call `setPage(1)`.
- Added DB index on transaction date column for default sort + date-range filtering.
- Pattern: fetch logic in `useCallback` (`buildFetchBody`, `fetchRecords`); single effect depends on their identities + pagination state.
- **Reports search scope (live):** search now matches payment id (full UUID), order id (`order_...` via `gateway_response->order->>id`), gateway transaction id, payment reference, beneficiary name, and invoice number. Search box hint updated accordingly.
- **Bulk email rate limits:** `sendSingleEmail` detects rate limits via substring matching ("rate limit", "429", "too many requests", "throttle"); `processEmailCampaignBatch` pauses 60s then retries; still-limited recipients reset to "pending" for next cron cycle; lock window extended for the pause.
- **Push multi-device delivery:** senders send to **all** active device tokens per user (stale newest-registered token was previously winning). In-app notification dedup: one per user even with multiple tokens. "Newest by registration timestamp" is unreliable for identifying the active device.
- **Notification deletion:** admin-only, gated by edit permission; cascade removes campaign + delivery records + in-app notifications.
- **Automated refunds disabled (per user request):** cron job refunding KYC-pending payments past the refund window removed from scheduler; verified no refund job remains; recorded in a migration. Re-enable only on user's explicit next prompt. Other crons (payouts, payment status polling, settlements, campaigns, notifications) untouched.

## Open questions & assumptions

- Assumed `buildFetchBody` and `fetchRecords` are memoized with `useCallback` so identity changes track filter state.
- No confirmed loading-state UX pattern; no data caching / stale-while-revalidate strategy.
- Rate-limit detection relies on substring matching in provider error messages; 60s pause is fixed — may need tuning; no exponential backoff/jitter.
- No token cleanup/pruning for stale device registrations; sending to all active tokens is a workaround.
- Push "accepted by service" ≠ displayed on device; server can't verify user-visible delivery.
- When re-enabling auto-refunds: exact original schedule details (cadence, refund window length) need re-derivation from migration history or user reconfirmation.
- Order id location in `gateway_response` JSON may vary by gateway; verified for existing data but future gateway variants could store it elsewhere.