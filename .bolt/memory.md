# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with "Send Now" and scheduled senders; Expo push service. Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete plus "Delete All"; delete cascades to campaign, delivery records, and in-app notifications.
- Payment lifecycle includes merchant KYC verification (DigiLocker-based) with auto-approval logic comparing KYC name vs beneficiary name; PAN match also part of approval.
- CashFree gateway integration: bank verification via beneficiary account holder name lookup. Native mobile app is a separate repo (github.com/prchdev/PayByCardMobile) — server-side changes shared so web and mobile pick them up without app releases.
- Backend uses edge functions (serverless) with direct DB queries; scheduled work runs via cron ticks, captured in migration files.
- Public site has footer, FAQ, Contact Us, Terms of Service, and merchant onboarding pages.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind CSS, React hooks, Lucide React icons. Avoid extra UI/icon packages unless explicitly requested.
- Reports page UX: filter controls (status, date range, search), sortable columns, pagination with page/pageSize state; default sort most-recent-first by transaction date.
- Search box labels/hints should communicate the full set of searchable fields.
- Destructive actions (delete, delete-all, end-campaign) use confirmation modals warning exactly what will be removed.
- Server-driven validation errors surface as user-facing messages from shared backend logic, so web and native mobile show identical copy without UI changes.
- Push admin UI includes an explicit "Reset and resend" checkbox for forcing re-delivery; destructive/ambiguous actions made explicit.
- Public-facing support model: phone numbers hidden site-wide (footer, FAQ, Contact Us, Terms, onboarding footer). Contact Us has two cards — "Raise a Support Ticket" (registered members) with **Response time: within 3 working days**, and Email Us (non-registered members) with **Response time: within 7 working days**. The Working Hours note below states both response times (replaced the old "24 business hours" line). FAQ answers direct registered users to dashboard support tickets.

## Decisions, constraints & rationale

- Backend optimized: DB-level pagination, batch queries, DB index on transaction date column.
- Reports latency fixed: single `useEffect([fetchRecords, page, pageSize])`; `fetchRecords` via `useCallback` (`buildFetchBody` depends on filter state); filter handlers call `setPage(1)`.
- Reports search scope: payment id (full UUID), order id (`order_...` via `gateway_response->order->>id`), gateway transaction id, payment reference, beneficiary name, invoice number.
- Bulk email rate limits: substring detection ("rate limit", "429", "too many requests", "throttle"); pause 60s, retry; still-limited recipients reset to "pending"; extended lock window.
- **Push delivery strategy (current, supersedes all-active-tokens): sends target exactly one device per user (newest working token)** — implemented in both scheduled sender and Send Now after a 200+ notification flood report. Guarantee: one push per user per campaign send, ever.
- **Push delivery-receipt cleanup:** each send stores Expo delivery ticket ids per device; cron checks receipts and auto-deactivates dead devices (caught 90 dead devices in one run). Ensures "newest device" choice is always working.
- **Send Now dedup:** skips users already notified today (daily campaigns) or ever (one-time campaigns); "Reset and resend" forces full re-send.
- Push strategy history: all active tokens → newest-token-only → all-active-tokens + receipt cleanup → **one token per user (current)**.
- 200+ notification report diagnosed as tray accumulation (11 active campaigns, several daily); 5–9 notifications/day is campaign design, not a bug.
- Notification deletion: admin-only, edit-permission gated; cascade removes campaign + delivery records + in-app notifications. In-app dedup: 1 row per user per campaign.
- Automated refunds disabled (per user request); re-enable only on explicit request.
- CashFree beneficiary validation (server-side only): on failure → user sees "Unable to fetch Beneficiary Account Holder Name. Please verify account details." If CashFree disabled, fallback saves user-typed name.
- KYC name comparison (fixed after PAY-20261209-257972): auto-approval accepts "FirstName LastName" / "LastName FirstName" orderings, middle-name tolerance, case/formatting tolerated; self-transfer guard uses same comparison.
- Stuck onboarding remediation: approve using already-fetched DigiLocker data (avoids extra CashFree fee), mark record verified, log approval.
- Phone number removal was user-requested; a phone number remains only in an internal admin export, not shown publicly.
- Support response times (user-specified): email = 7 working days, support ticket = 3 working days. Text-only Contact Us change; no DB work.

## Open questions & assumptions

- No confirmed loading-state UX or caching strategy for Reports.
- Email rate-limit detection via substring matching; fixed 60s pause, no backoff/jitter.
- Receipt-based cleanup: effect on stale-token accuracy not yet verified by user.
- Order id location in `gateway_response` may vary by gateway variant.
- CashFree-disabled fallback (save user-typed name) not yet questioned by user.
- Swap-tolerant KYC comparison approved for this case; edge cases (initials, transliteration, honorifics) unspecified.
- Whether pravin's duplicate-device issue is fully resolved pending confirmation.
- Whether user wants to reduce notification volume by ending/pausing some of the 11 daily campaigns (suggested, awaiting response).
- Support-ticket routing link target in Contact Us assumed correct; no user confirmation yet.
- Whether other pages (FAQ, Terms) need matching response-time copy is unconfirmed.