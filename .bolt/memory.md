# Project memory

## Product intent & audience

- Admin Dashboard for payments/reporting — Reports page with filtering, sorting, search, and pagination of transaction records.
- Bulk email campaign system: cron-driven batch processing with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with "Send Now" and scheduled senders; Expo push service. Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete plus "Delete All"; deletion cascades to campaign, delivery records, and in-app notifications.
- Payment lifecycle includes merchant KYC verification (DigiLocker + CashFree DigiLocker methods, dynamic method chooser) with approval logic comparing KYC name vs beneficiary name; PAN match also part of approval.
- Card verification hold flow: unverified-card payments held; holders get an action-required email (PayByCard app → My Cards → upload masked front/back photos) with a 12-hour deadline.
- CashFree gateway bank verification via beneficiary name lookup; Razorpay also in use; some merchants on manual payout mode.
- Native mobile app is a separate repo (github.com/prchdev/PayByCardMobile); server-side changes reach web and mobile without app releases.
- Backend uses edge functions with direct DB queries; scheduled work via cron ticks captured in migration files.
- Public site has footer, FAQ, Contact Us, Terms of Service, merchant onboarding pages.
- Scale: ~1,400+ users, ~1,100 KYC docs, ~437 cards, ~793 payments with card data — avoid bulk operations in single requests.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, React hooks, Lucide React icons. Avoid extra UI/icon packages unless requested.
- Reports UX: filters (status, date range, search), sortable columns, DB pagination, default sort most-recent-first. "Card Last 4" shown as •••• 1234; "Name on Card" dash when missing; also in CSV exports.
- Red Refund button appears on transactions whose status is anything other than Completed, Refunded, Failed, or Transaction Failed; opens "Mark as Refunded" screen for gateway refund ID.
- Destructive actions use confirmation modals naming exactly what will be removed.
- Server-driven validation errors surface identically on web and mobile; session expiry quietly redirects to login.
- Push admin UI has explicit "Reset and resend" checkbox for forced re-delivery.
- Contact model: no public phone; "Raise a Support Ticket" (members, 3 working days) and Email Us (non-registered, 7 working days) cards.
- KYC review UX: secure doc links fetched per-document on modal open; method chooser uses selectable cards with "Recommended" badge.
- User-facing pending statuses are explicit: cards awaiting admin review show "Admin Review Pending" ("Awaiting admin review — no action needed."); submitted merchant KYC shows "Merchant KYC Review Pending"; beneficiary reopening a submitted KYC link sees a "KYC Submitted — awaiting admin review" confirmation screen, not a blank form.
- Transaction statuses use distinct labels/colors/explanations on web; mobile falls back to "Processing" for unknown statuses unless its hard-coded label list is updated.
- Verify Cards admin page paginated (~437 cards).

## Decisions, constraints & rationale

- **No automatic refunds (policy):** failed card verification / rejected-expired KYC mark payments failed (Card Verification Failed / Merchant KYC Failed); refunds manual by admins. Former KYC-expiry auto-refund cron now only marks payments failed. Re-submitted KYC after rejection returns payment to normal review.
- Manual Payout page now filters server-side to status Settlement In Progress (plus in-progress payouts needing attention); KYC-pending/in-review transactions excluded. Previously filtered on manual-mode merchants + failed cases, which yielded an empty list.
- DB check constraints must include all settlement-pipeline statuses (PAY-20261210-548756 lesson). DB-level pagination, batch queries, index on transaction date.
- Reports: `useEffect([fetchRecords, page, pageSize])`, `fetchRecords` via `useCallback`, filter handlers reset page to 1; search covers payment id, order id, gateway txn id, payment reference, beneficiary name, invoice number.
- Bulk email rate limits: substring detection ("rate limit", "429"); pause 60s, retry; still-limited recipients reset to "pending".
- Push delivery: one device per user (newest working token), one push per user per send, receipt-based dead-device cleanup, Send Now dedup with override.
- CashFree beneficiary validation server-side only; fallback saves user-typed name when CashFree disabled. KYC name comparison tolerates order swaps, middle names, case/formatting; self-transfer guard uses same comparison. Stuck-onboarding remediation: approve from already-fetched DigiLocker data.
- Card data joins `card_payment_links` → `user_cards.name_on_card`, falling back to `payments.card_last_four` / `card_name_on_card`. Completed-status backfill (never change Completed statuses): scanned 1,694 transactions, recovered 41 missed order-response-with-payments-list shapes plus one via Razorpay API (thin stored response); PAY-20261124-578157 permanently untraceable (gateway never recorded card data). Final: 793 payments with card data, zero orphans; 420 of 437 cards awaiting photo upload.
- Identity derived from signed session token, not request-body `userId`; mismatched `userId` rejected (fixed on My Cards, upload-card-photo, save-card-name, verify-card-ai). Prefer server-side fixes for cross-platform issues.
- Card-photo upload: mobile sends `photoSide`, web sends `side`; server accepts both. Lesson: single "required" error messages can mask field-name mismatches.
- Payment status pipeline fix: checkout-close check could prematurely fail a payment; correction verifies capture directly with gateway and routes through normal success pipeline.
- Recheck Transaction Status: admin-only edge function re-verifies Failed payments with Razorpay within 10 days; routes through normal settlement flow; logged in history; list auto-refreshes.
- Browser "Failed to fetch" can indicate an edge-function resource-limit crash, not just CORS/network.
- Server transaction-history no longer collapses new statuses into "Processing"; Manual Payout filter extended accordingly.
- Mobile repo is read-only for my token — cannot commit; patches must be handed off. GitHub code search returns 0 hits on that repo even for known content — read files directly. Mobile card screen only calls the photo-upload endpoint; `save-card-name` / `verify-card-ai` not invoked there.
- `.bolt/prompt` holds standing design/tooling instructions (Tailwind JSX, Lucide icons, production-quality, minimal extra packages) — followed, not duplicated here.

## Open questions & assumptions

- Assumed "except status completed" for the Refund button also excludes terminal already-refunded/failed statuses — confirm if Refund should appear on Failed too.
- Manual Payout: confirm whether payouts in progress that need attention should remain listed or be filtered out.
- Whether the mobile app's hard-coded status label list has been updated for the new "Admin Review Pending" / "Merchant KYC Review Pending" labels (mobile otherwise falls back to "Processing").