# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with "Send Now" and scheduled senders; Expo push service. Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete plus "Delete All"; delete cascades to campaign, delivery records, and in-app notifications.
- Payment lifecycle includes merchant KYC verification (DigiLocker + CashFree DigiLocker methods) with approval logic comparing KYC name vs beneficiary name; PAN match also part of approval. KYC method settings are dynamic — UI shows all enabled methods and lets the user choose.
- **Card verification hold flow:** unverified-card payments are held; holders receive an action-required email with steps (PayByCard app → Application → More → My Cards → upload masked front/back card photos → Verify) with a 12-hour deadline and "Verify Card Now" button.
- CashFree gateway integration: bank verification via beneficiary account holder name lookup. Razorpay gateway also in use; some merchants on manual payout mode.
- Native mobile app is a separate repo (github.com/prchdev/PayByCardMobile) — server-side changes shared so web and mobile pick them up without app releases.
- Backend uses edge functions with direct DB queries; scheduled work runs via cron ticks, captured in migration files.
- Public site has footer, FAQ, Contact Us, Terms of Service, and merchant onboarding pages.
- Scale context: ~1,400+ users, ~1,100 KYC ID documents, ~400 saved cards — bulk operations must be avoided in single requests.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind CSS, React hooks, Lucide React icons. Avoid extra UI/icon packages unless explicitly requested.
- Reports page UX: filter controls (status, date range, search), sortable columns, pagination; default sort most-recent-first by transaction date. Card columns: "Card Last 4" shown as •••• 1234, "Name on Card" (dash when missing).
- Destructive actions use confirmation modals warning exactly what will be removed.
- Server-driven validation errors surface as identical user-facing messages on web and native mobile.
- Session-expiry handling on user pages: quietly redirect to login instead of showing confusing errors.
- Push admin UI includes an explicit "Reset and resend" checkbox for forcing re-delivery.
- Contact model: no public phone numbers; Contact Us has "Raise a Support Ticket" (members, 3 working days) and Email Us (non-registered, 7 working days) cards.
- KYC review UX: document secure links fetched per-document on modal open; method chooser uses selectable cards with a "Recommended" badge.
- Conditional row-action pattern: buttons appear only on qualifying rows; inline explanation shown when nothing changes.
- Admin Refund button (red) appears only on qualifying statuses.
- Transaction statuses display with distinct labels, colors, and explanations (Completed, Settlement In Progress, Card Verification Pending/Failed, Merchant KYC Pending/Failed, Refunded) on web; mobile falls back to "Processing" for unknown statuses unless its hard-coded label list is updated.

## Decisions, constraints & rationale

- **No automatic refunds (current policy):** expired/rejected card verification marks payment **Card Verification Failed**; merchant KYC rejection/expiry marks payment **Merchant KYC Failed**. No money moves automatically; admins refund manually. Sender email explains failure and that refund comes after team review.
- Former KYC-expiry auto-refund cron now only marks payments failed. Re-submitted KYC after rejection returns payment to normal review.
- DB check constraints must include all settlement-pipeline statuses (PAY-20261210-548756 lesson).
- DB-level pagination, batch queries, index on transaction date column.
- Reports: single `useEffect([fetchRecords, page, pageSize])`; `fetchRecords` via `useCallback`; filter handlers call `setPage(1)`. Search covers payment id, order id, gateway transaction id, payment reference, beneficiary name, invoice number.
- Bulk email rate limits: substring detection ("rate limit", "429", etc.); pause 60s, retry; still-limited recipients reset to "pending".
- Push delivery: exactly one device per user (newest working token); one push per user per campaign send; receipt-based cleanup deactivates dead devices; Send Now dedup with "Reset and resend" override.
- Notification deletion: admin/edit-gated; cascades campaign + delivery records + in-app notifications.
- CashFree beneficiary validation is server-side only; fallback saves user-typed name when CashFree disabled.
- KYC name comparison tolerates name-order swaps, middle names, case/formatting; self-transfer guard uses same comparison. Stuck onboarding remediation: approve from already-fetched DigiLocker data.
- **Card fields on admin transaction tables (deployed):** Reports and Manual Payout pages show "Card Last 4" and "Name on Card" (also in CSV exports). Server joins `card_payment_links` → `user_cards.name_on_card`, falling back to `payments.card_last_four` / `card_name_on_card`. Last-4 sortable on both pages.
- **Identity from session token (deployed pattern):** mobile app doesn't send `userId` in request bodies; server endpoints derive identity from the signed session token. Fixed on My Cards, then on `upload-card-photo`, `save-card-name`, and `verify-card-ai`. Hardened: if a request supplies a `userId` that doesn't match the token, server rejects it. Prefer server-side fixes for cross-platform issues — no mobile release needed.
- **Card-photo upload field-name mismatch (deployed):** mobile app sends photo side as `photoSide`; web sends `side`. Server originally only read `side`, causing "userid, cardid, side and file required" errors on mobile. Fixed server-side to accept both names. Lesson: "required" errors listing all fields come from a single missing-field error message and may mask field-name mismatches, not truly missing data.
- GitHub code search indexed 0 hits in the mobile repo even for known file content — verify mobile code by reading files directly, not via search.
- Mobile repo's card screen only calls the photo upload endpoint; `save-card-name` and `verify-card-ai` are not invoked there.
- Payment status pipeline fix (PAY-20261211-860744): checkout-close check could prematurely fail a payment; correction path verifies capture directly with gateway and routes through normal success pipeline.
- Recheck Transaction Status: admin-only edge function re-verifies Failed payments with Razorpay within 10 days; routes through normal settlement flow; logged in history; list auto-refreshes.
- Browser "Failed to fetch" can indicate an edge-function resource-limit crash, not just CORS/network.
- **Status display fix (deployed):** server transaction-history function no longer collapses new statuses into "Processing". Admin Manual Payout filter extended with new statuses (plus On Hold).
- **Mobile repo is read-only for my token** — cannot commit. Exact patch for MobileMyTransactions.tsx status labels saved as MOBILE_APP_STATUS_PATCH.md for someone with write access to apply and release.

## Open questions & assumptions

- No confirmed loading-state UX or caching strategy for Reports.
- Email rate-limit detection is substring-based with fixed 60s pause; no backoff/jitter.
- Receipt-based cleanup effect on stale-token accuracy unverified.
- CashFree-disabled fallback not yet questioned by user.
- KYC name-comparison edge cases (initials, transliteration, honorifics) unspecified.
- Whether held payers complete card verification before the 12-hour deadline — and whether they'll expect the promised review-based refund — not yet observed.
- Merchant expectations around "Merchant …