# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — includes a Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing of campaign recipients with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with "Send Now" and scheduled senders; uses Expo push service.
- Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete plus "Delete All"; delete cascades to campaign, delivery records, and in-app notifications.
- Payment lifecycle includes KYC verification; payments stuck in KYC-past-refund-window were previously auto-refunded by cron.
- CashFree gateway integration: bank verification via beneficiary account holder name lookup. Native mobile app exists as a separate repo (github.com/prchdev/PayByCardMobile) — but server-side changes are shared so both web and mobile pick them up without app releases.
- Backend uses edge functions (serverless) with direct DB queries; scheduled work runs via cron ticks, captured in migration files.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind CSS, React hooks, Lucide React icons. Avoid extra UI/icon packages unless explicitly requested.
- Reports page UX: filter controls (status, date range, search), sortable columns, pagination with page/pageSize state; default sort most-recent-first by transaction date.
- Search box labels/hints should communicate the full set of searchable fields.
- Destructive actions (delete, delete-all, end-campaign) use confirmation modals warning exactly what will be removed.
- Server-driven validation errors are surfaced as user-facing messages from shared backend logic, so web and native mobile display identical copy without UI changes.

## Decisions, constraints & rationale

- Backend already optimized: DB-level pagination, batch queries, DB index on transaction date column.
- Reports latency fixed: single `useEffect([fetchRecords, page, pageSize])`; `fetchRecords` identity via `useCallback` (`buildFetchBody` depends on filter state); filter handlers call `setPage(1)`.
- Reports search scope: payment id (full UUID), order id (`order_...` via `gateway_response->order->>id`), gateway transaction id, payment reference, beneficiary name, invoice number.
- Bulk email rate limits: substring detection ("rate limit", "429", "too many requests", "throttle"); pause 60s, retry; still-limited recipients reset to "pending"; extended lock window.
- Push multi-device delivery: send to **all** active device tokens per user; in-app notification dedup per user.
- Notification deletion: admin-only, edit-permission gated; cascade removes campaign + delivery records + in-app notifications.
- Automated refunds disabled (per user request): cron refunding KYC-pending payments past refund window removed; recorded in migration. Re-enable only on explicit user request.
- **CashFree beneficiary validation (server-side only, per user constraint: no GUI or native mobile app changes):** when CashFree is enabled, beneficiary is saved only if account holder name is fetched and verified. On lookup failure, unusable/blank name, or explicitly failed verification status → beneficiary is NOT added; user sees "Unable to fetch Beneficiary Account Holder Name. Please verify account details." HTTP 200 with failed status also blocks; missing status field does not block (name check covers it). Implemented in shared save step used by both web and mobile. If CashFree is disabled in settings, previous fallback (save with user-typed name) applies.

## Open questions & assumptions

- Assumed `buildFetchBody`/`fetchRecords` memoized with `useCallback`.
- No confirmed loading-state UX or caching strategy.
- Rate-limit detection via substring matching; fixed 60s pause, no backoff/jitter.
- No stale device-token pruning; sending to all tokens is a workaround.
- Push "accepted by service" ≠ user-visible delivery.
- Re-enabling auto-refunds requires re-deriving original schedule from migration history or user reconfirmation.
- Order id location in `gateway_response` may vary by gateway variant.
- CashFree verification behavior when the gateway is disabled: silent fallback remains acceptable — not yet questioned by user.