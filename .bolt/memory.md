# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — includes a Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing of campaign recipients with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with "Send Now" and scheduled senders; uses Expo push service.
- Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete plus "Delete All"; delete cascades to campaign, delivery records, and in-app notifications.
- Payment lifecycle includes merchant KYC verification (DigiLocker-based) with auto-approval logic comparing KYC name vs beneficiary name; PAN match is also part of approval.
- CashFree gateway integration: bank verification via beneficiary account holder name lookup. Native mobile app exists as a separate repo (github.com/prchdev/PayByCardMobile) — server-side changes are shared so both web and mobile pick them up without app releases.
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
- **Push duplicate-delivery fix (user gsrkmail@gmail.com reported ~50 copies per notification):** root cause was multiple active device registrations per user (app reinstalls/re-registrations) causing one push per token per campaign. Fix: both send paths (scheduled sender and "Send Now") now use only each user's **newest active** device registration, and the older duplicate registration was deactivated. Server-side only; effective immediately, no app update. Supersedes prior "send to all active tokens" decision.
- Push multi-device delivery (historical): previously sent to all active device tokens per user; in-app notification dedup per user remains correct (1 in-app row per campaign).
- Notification deletion: admin-only, edit-permission gated; cascade removes campaign + delivery records + in-app notifications.
- Automated refunds disabled (per user request): cron refunding KYC-pending payments past refund window removed; recorded in migration. Re-enable only on explicit user request.
- CashFree beneficiary validation (server-side only): when CashFree is enabled, beneficiary saved only if account holder name is fetched and verified; on failure/blank name/failed status → not added, user sees "Unable to fetch Beneficiary Account Holder Name. Please verify account details." If CashFree disabled, fallback saves user-typed name.
- **KYC name comparison (fixed after PAY-20261209-257972 failure):** auto-approval accepts "FirstName LastName" AND "LastName FirstName" orderings, plus existing middle-name tolerance; case/formatting differences tolerated. Self-transfer guard uses the same swap-tolerant comparison. Deployed server-side.
- Stuck onboarding remediation pattern: approve using already-fetched DigiLocker data (avoids extra CashFree fee), mark record verified, log approval in payment history.

## Open questions & assumptions

- Assumed `buildFetchBody`/`fetchRecords` memoized with `useCallback`.
- No confirmed loading-state UX or caching strategy.
- Email rate-limit detection via substring matching; fixed 60s pause, no backoff/jitter.
- No stale device-token pruning beyond deactivating older duplicates; newest-token strategy may miss a case where an old token is genuinely still the valid one.
- Push "accepted by service" ≠ user-visible delivery.
- Re-enabling auto-refunds requires re-deriving original schedule from migration history or user reconfirmation.
- Order id location in `gateway_response` may vary by gateway variant.
- CashFree-disabled fallback (save user-typed name) not yet questioned by user.
- Swap-tolerant KYC comparison approved for this case; broader edge cases (initials, transliteration, honorifics) not yet specified by user.