# Project memory

## Product intent & audience

- Admin Dashboard for managing/reporting — Reports page with filtering, sorting, search, and pagination of records (likely transactions).
- Bulk email campaign system: cron-driven batch processing with per-recipient status tracking (pending, sending, sent, failed).
- Push notification system with "Send Now" and scheduled senders; Expo push service. Admin Mobile Notifications page: per-campaign Edit / Send Now / End / Delete plus "Delete All"; delete cascades to campaign, delivery records, and in-app notifications.
- Payment lifecycle includes merchant KYC verification (DigiLocker + CashFree DigiLocker methods) with auto-approval logic comparing KYC name vs beneficiary name; PAN match also part of approval.
- **Card verification hold flow:** unverified-card payments are held; holders receive an action-required email ("Verify Your Card to Release Your Payment") with steps: open PayByCard app → Application → More → My Cards → upload masked front/back card photos → tap Verify; includes a 12-hour deadline and "Verify Card Now" button. Both bulk-sent and automatic hold-trigger emails include these steps.
- CashFree gateway integration: bank verification via beneficiary account holder name lookup. Native mobile app is a separate repo (github.com/prchdev/PayByCardMobile) — server-side changes shared so web and mobile pick them up without app releases.
- Razorpay gateway also in use; some merchants on manual payout mode (payouts processed via Manual Payout page).
- Backend uses edge functions (serverless) with direct DB queries; scheduled work runs via cron ticks, captured in migration files.
- Public site has footer, FAQ, Contact Us, Terms of Service, and merchant onboarding pages.
- Scale context: ~1,400+ users, ~1,100 KYC ID documents — bulk operations must be avoided in single requests.
- KYC method settings are dynamic: enabled methods come from settings; UI must show all enabled methods and let the user choose.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind CSS, React hooks, Lucide React icons. Avoid extra UI/icon packages unless explicitly requested.
- Reports page UX: filter controls (status, date range, search), sortable columns, pagination with page/pageSize state; default sort most-recent-first by transaction date.
- Destructive actions (delete, delete-all, end-campaign) use confirmation modals warning exactly what will be removed.
- Server-driven validation errors surface as user-facing messages from shared backend logic, so web and native mobile show identical copy without UI changes.
- Session-expiry handling on user pages: quietly redirect to login instead of showing confusing errors (e.g. My Cards).
- Push admin UI includes an explicit "Reset and resend" checkbox for forcing re-delivery.
- Contact model: no public phone numbers; Contact Us has "Raise a Support Ticket" (members, 3 working days) and Email Us (non-registered, 7 working days) cards.
- KYC review UX: document secure links fetched per-document on modal open; method chooser uses selectable cards with a "Recommended" badge on the default.
- Conditional row-action pattern: buttons appear only on qualifying rows (e.g. "Recheck Transaction Status" only on Failed transactions within 10 days); inline explanation shown when nothing changes.

## Decisions, constraints & rationale

- DB-level pagination, batch queries, index on transaction date column.
- Reports: single `useEffect([fetchRecords, page, pageSize])`; `fetchRecords` via `useCallback`; filter handlers call `setPage(1)`. Search covers payment id, order id, gateway transaction id, payment reference, beneficiary name, invoice number.
- Bulk email rate limits: substring detection ("rate limit", "429", "too many requests", "throttle"); pause 60s, retry; still-limited recipients reset to "pending".
- Push delivery: exactly one device per user (newest working token); one push per user per campaign send; receipt-based cleanup deactivates dead devices; Send Now dedup (daily for recurring, ever for one-time) with "Reset and resend" override.
- Notification deletion: admin/edit-gated; cascades campaign + delivery records + in-app notifications (1 row per user per campaign).
- Automated refunds disabled except: held card payments auto-refund when the 12-hour verification deadline passes without verification.
- CashFree beneficiary validation is server-side only; fallback saves user-typed name when CashFree disabled.
- KYC name comparison tolerates name-order swaps, middle names, case/formatting; self-transfer guard uses same comparison. Stuck onboarding remediation: approve from already-fetched DigiLocker data.
- Card-verification emails (shipped): bulk send to all payers with held payments (25 recipients, 0 failures) plus the automatic hold email updated server-side to include the same steps. Multiple sends per recipient possible when a payer has several held payments.
- "userId is required" on My Cards fixed: live function checks session first and derives user identity server-side; page now redirects to login on expired session. Error likely came from stale deployment/bundle. Pre-existing warnings on other pages intentionally untouched.
- Payment status pipeline fix (PAY-20261211-860744): checkout-close check could prematurely fail a payment; correction path verifies capture directly with gateway and routes through normal success pipeline.
- Recheck Transaction Status: admin-only edge function re-verifies Failed payments with Razorpay within 10 days; routes through normal settlement flow; logged in transaction history; list auto-refreshes.
- DB check constraints must stay in sync with all settlement-pipeline statuses (PAY-20261210-548756 lesson).
- Browser "Failed to fetch" can indicate an edge-function resource-limit crash, not just CORS/network.

## Open questions & assumptions

- No confirmed loading-state UX or caching strategy for Reports.
- Email rate-limit detection is substring-based with fixed 60s pause; no backoff/jitter.
- Receipt-based cleanup effect on stale-token accuracy unverified.
- CashFree-disabled fallback not yet questioned by user.
- KYC name-comparison edge cases (initials, transliteration, honorifics) unspecified.
- Whether duplicate-device issue is fully resolved pending confirmation.
- Whether held-payer card-verification emails achieve verification before the 12-hour deadline (outcome not yet observed).