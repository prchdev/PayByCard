# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with "Send Now" and scheduled senders; Expo push service. Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete plus "Delete All"; delete cascades to campaign, delivery records, and in-app notifications.
- Payment lifecycle includes merchant KYC verification (DigiLocker + CashFree DigiLocker methods) with auto-approval logic comparing KYC name vs beneficiary name; PAN match also part of approval.
- CashFree gateway integration: bank verification via beneficiary account holder name lookup. Native mobile app is a separate repo (github.com/prchdev/PayByCardMobile) — server-side changes shared so web and mobile pick them up without app releases.
- Razorpay gateway also in use; some merchants on manual payout mode (payouts processed via Manual Payout page).
- Backend uses edge functions (serverless) with direct DB queries; scheduled work runs via cron ticks, captured in migration files.
- Public site has footer, FAQ, Contact Us, Terms of Service, and merchant onboarding pages.
- Scale context: ~1,400+ users, ~1,100 KYC ID documents — bulk operations must be avoided in single requests.
- KYC method settings are dynamic: enabled methods (DigiLocker, CashFree DigiLocker, Manual Upload) come from settings; UI must show all enabled methods and let the user choose.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind CSS, React hooks, Lucide React icons. Avoid extra UI/icon packages unless explicitly requested.
- Reports page UX: filter controls (status, date range, search), sortable columns, pagination with page/pageSize state; default sort most-recent-first by transaction date.
- Search box labels/hints should communicate the full set of searchable fields.
- Destructive actions (delete, delete-all, end-campaign) use confirmation modals warning exactly what will be removed.
- Server-driven validation errors surface as user-facing messages from shared backend logic, so web and native mobile show identical copy without UI changes.
- Push admin UI includes an explicit "Reset and resend" checkbox for forcing re-delivery; destructive/ambiguous actions made explicit.
- Public-facing support model: phone numbers hidden site-wide. Contact Us has two cards — "Raise a Support Ticket" (registered members, response within 3 working days) and Email Us (non-registered, within 7 working days). FAQ answers direct registered users to dashboard support tickets.
- KYC review UX: document secure links are fetched per-document when the review modal opens, not pre-fetched with the list.
- KYC method selection UI: selectable cards, one per enabled method; first/default method gets a "Recommended" badge; disabled methods hidden until enabled in settings.
- Conditional row-action pattern: buttons appear only on qualifying rows (e.g. "Recheck Transaction Status" only on Failed transactions within 10 days); inline status/error explanation shown under the button when no change results.

## Decisions, constraints & rationale

- Backend optimized: DB-level pagination, batch queries, DB index on transaction date column.
- Reports latency fixed: single `useEffect([fetchRecords, page, pageSize])`; `fetchRecords` via `useCallback`; filter handlers call `setPage(1)`.
- Reports search scope: payment id (full UUID), order id (`order_...` via `gateway_response->order->>id`), gateway transaction id, payment reference, beneficiary name, invoice number.
- Bulk email rate limits: substring detection ("rate limit", "429", "too many requests", "throttle"); pause 60s, retry; still-limited recipients reset to "pending"; extended lock window.
- Push delivery strategy (current): sends target exactly one device per user (newest working token) in both scheduled sender and Send Now; one push per user per campaign send, ever.
- Push delivery-receipt cleanup: per-device Expo ticket ids stored; cron checks receipts and auto-deactivates dead devices.
- Send Now dedup: skips users already notified today (daily) or ever (one-time); "Reset and resend" forces full re-send.
- Notification deletion: admin-only, edit-permission gated; cascade removes campaign + delivery records + in-app notifications. In-app dedup: 1 row per user per campaign.
- Automated refunds disabled (per user request); re-enable only on explicit request.
- CashFree beneficiary validation (server-side only): on failure → "Unable to fetch Beneficiary Account Holder Name…" message; if CashFree disabled, fallback saves user-typed name.
- KYC name comparison (fixed after PAY-20261209-257972): auto-approval accepts first/last name order swaps, middle-name tolerance, case/formatting tolerated; self-transfer guard uses same comparison.
- Stuck onboarding remediation: approve using already-fetched DigiLocker data, mark verified, log approval.
- Phone number removal was user-requested; a phone number remains only in an internal admin export.
- KYC method chooser fix (shipped): server returns full list of enabled KYC methods; user KYC page and merchant onboarding render selectable cards; chosen method passed through verification flow. Native app picks this up server-side until screens are updated.
- Payment status pipeline fix (PAY-20261211-860744): checkout-close status check could mark payment failed while user is still paying. Correction path: verify capture directly with gateway, then route through normal success pipeline (settlement-pending, gateway transaction id recorded, failure note cleared, auto-reuse of beneficiary's verified merchant KYC). Manual-payout merchant processes payout via Manual Payout page.
- Recheck Transaction Status (shipped, live): admin-only edge function re-verifies a Failed payment directly with Razorpay; on success routes through the exact normal settlement flow. Restrictions: Failed status only, within past 10 days, admin session enforced server-side. If Razorpay says not successful, nothing changes; short explanation shown and attempt logged in transaction history. List auto-refreshes on success.
- **Status-history constraint fix (PAY-20261210-548756, shipped):** the recheck pipeline correctly moved the payment to `kyc_pending` but the transaction status-history table's check constraint (allowing only success/failed/pending/cancelled) rejected the insert, making the whole operation report failure. Fix: widened the DB check constraint to accept all statuses the settlement flow uses, and repaired the record. Lesson: DB-level check constraints must be kept in sync with all statuses the settlement pipeline can emit, otherwise mid-pipeline failures surface as misleading total failures even though the main work succeeded.
- Diagnostic pattern: browser "Failed to fetch" on this stack can indicate a server-side resource-limit crash (e.g. edge function compute limit), not just CORS/network.

## Open questions & assumptions

- No confirmed loading-state UX or caching strategy for Reports.
- Email rate-limit detection via substring matching; fixed 60s pause, no backoff/jitter.
- Receipt-based cleanup effect on stale-token accuracy not yet verified by user.
- Order id location in `gateway_response` may vary by gateway variant.
- CashFree-disabled fallback (save user-typed name) not yet questioned by user.
- Swap-tolerant KYC comparison approved for this case; edge cases (initials, transliteration, honorifics) unspecified.
- Whether pravin's duplicate-device issue is fully resolved pending confirmation.
- Whether user will approve the proposed "wait and re-verify before failing" fix for premature payment-failure markings.
- Whether user wants to reduce notification volume by ending/pausing s…