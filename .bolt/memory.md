# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with "Send Now" and scheduled senders; Expo push service. Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete plus "Delete All"; delete cascades to campaign, delivery records, and in-app notifications.
- Payment lifecycle includes merchant KYC verification (DigiLocker-based) with auto-approval logic comparing KYC name vs beneficiary name; PAN match also part of approval.
- CashFree gateway integration: bank verification via beneficiary account holder name lookup. Native mobile app is a separate repo (github.com/prchdev/PayByCardMobile) — server-side changes shared so web and mobile pick them up without app releases.
- Razorpay gateway also in use; some merchants on manual payout mode (payouts processed via Manual Payout page).
- Backend uses edge functions (serverless) with direct DB queries; scheduled work runs via cron ticks, captured in migration files.
- Public site has footer, FAQ, Contact Us, Terms of Service, and merchant onboarding pages.
- Scale context: ~1,400+ users, ~1,100 KYC ID documents — bulk operations must be avoided in single requests.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind CSS, React hooks, Lucide React icons. Avoid extra UI/icon packages unless explicitly requested.
- Reports page UX: filter controls (status, date range, search), sortable columns, pagination with page/pageSize state; default sort most-recent-first by transaction date.
- Search box labels/hints should communicate the full set of searchable fields.
- Destructive actions (delete, delete-all, end-campaign) use confirmation modals warning exactly what will be removed.
- Server-driven validation errors surface as user-facing messages from shared backend logic, so web and native mobile show identical copy without UI changes.
- Push admin UI includes an explicit "Reset and resend" checkbox for forcing re-delivery; destructive/ambiguous actions made explicit.
- Public-facing support model: phone numbers hidden site-wide (footer, FAQ, Contact Us, Terms, onboarding footer). Contact Us has two cards — "Raise a Support Ticket" (registered members) with **Response time: within 3 working days**, and Email Us (non-registered members) with **Response time: within 7 working days**. Working Hours note states both response times. FAQ answers direct registered users to dashboard support tickets.
- KYC review UX: document secure links are fetched per-document when the review modal opens, not pre-fetched with the list.

## Decisions, constraints & rationale

- Backend optimized: DB-level pagination, batch queries, DB index on transaction date column.
- Reports latency fixed: single `useEffect([fetchRecords, page, pageSize])`; `fetchRecords` via `useCallback`; filter handlers call `setPage(1)`.
- Reports search scope: payment id (full UUID), order id (`order_...` via `gateway_response->order->>id`), gateway transaction id, payment reference, beneficiary name, invoice number.
- Bulk email rate limits: substring detection ("rate limit", "429", "too many requests", "throttle"); pause 60s, retry; still-limited recipients reset to "pending"; extended lock window.
- **Push delivery strategy (current): sends target exactly one device per user (newest working token)** — in both scheduled sender and Send Now. One push per user per campaign send, ever.
- Push delivery-receipt cleanup: per-device Expo ticket ids stored; cron checks receipts and auto-deactivates dead devices.
- Send Now dedup: skips users already notified today (daily campaigns) or ever (one-time); "Reset and resend" forces full re-send.
- Notification deletion: admin-only, edit-permission gated; cascade removes campaign + delivery records + in-app notifications. In-app dedup: 1 row per user per campaign.
- Automated refunds disabled (per user request); re-enable only on explicit request.
- CashFree beneficiary validation (server-side only): on failure → "Unable to fetch Beneficiary Account Holder Name…" message; if CashFree disabled, fallback saves user-typed name.
- KYC name comparison (fixed after PAY-20261209-257972): auto-approval accepts first/last name order swaps, middle-name tolerance, case/formatting tolerated; self-transfer guard uses same comparison.
- Stuck onboarding remediation: approve using already-fetched DigiLocker data, mark verified, log approval.
- Phone number removal was user-requested; a phone number remains only in an internal admin export.
- Support response times (user-specified): email = 7 working days, support ticket = 3 working days.
- **Payment status pipeline fix (PAY-20261211-860744):** checkout-close status check can mark payment failed while user is still paying. Correction path: verify capture directly with gateway, then route through normal success pipeline (settlement-pending, gateway transaction id recorded, failure note cleared, auto-reuse of beneficiary's verified merchant KYC). Manual-payout merchant then processes payout via Manual Payout page.
- Proposed (not yet approved) fix: delay + re-verify with Razorpay before declaring a payment failed on checkout close.
- **KYC Verification list fix:** "Failed to fetch" in Admin KYC page was the edge function exceeding compute/resource limits — it loaded all users plus signed URLs for ~1,100 documents in one request. Fix: removed bulk document URL signing from the list load (per-document links fetched only in review modal). Verified live: endpoint returns 200 in ~5s with full user list. Diagnostic pattern: browser "Failed to fetch" on this stack can indicate server-side resource-limit crash, not just CORS/network.

## Open questions & assumptions

- No confirmed loading-state UX or caching strategy for Reports.
- Email rate-limit detection via substring matching; fixed 60s pause, no backoff/jitter.
- Receipt-based cleanup effect on stale-token accuracy not yet verified by user.
- Order id location in `gateway_response` may vary by gateway variant.
- CashFree-disabled fallback (save user-typed name) not yet questioned by user.
- Swap-tolerant KYC comparison approved for this case; edge cases (initials, transliteration, honorifics) unspecified.
- Whether pravin's duplicate-device issue is fully resolved pending confirmation.
- Whether user will approve the proposed "wait and re-verify before failing" fix for premature payment-failure markings (offered, awaiting response).
- Whether user wants to reduce notification volume by ending/pausing some of the 11 daily campaigns (suggested, awaiting response).
- Support-ticket routing link target in Contact Us assumed correct; no user confirmation yet.
- Whether other pages (FAQ, Terms) need matching response-time copy is unconfirmed.
- Whether Razorpay webhooks are configured/working at all (webhook log was entirely absent for the mis-marked payment) — unconfirmed.
- Awaiting user confirmation that KYC Verification list now loads after the fix.