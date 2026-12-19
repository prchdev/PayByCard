# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users. Web and mobile should present consistent data (mobile is reference for richer transaction states).
- **Expected Settlement Date (corrected):** Instant = transaction date itself (never shifted for weekends/holidays; settles within 2 hours even on non-working days), displayed as transaction time + 2 hours. T+0..T+5 = cycle day shifted past weekends and banking holidays, displayed at 11:00 PM IST. Recorded at initiation (server-derived); display sites also recompute on read to correct old records saved under the earlier faulty logic.
- **Failed-status suppression:** Expected Settlement Date is hidden entirely for `Failed` / `Transaction Failed` statuses across all surfaces (user detail, Reports table/modal/CSV, Manual Payout table/CSV — dash in tables, omitted in detail, empty in CSV). Sortable columns remain; failed rows sort as no-value.
- Expected Refund Date: for "To Be Refunded" status = transaction date + 14 days; display-only, frontend-computed, placed above where settlement date appears for other statuses.
- Banking Holidays admin page (Master Configuration): CRUD holidays, Excel template download + bulk upload with row-level error reporting.
- Prior features: transaction status parity with mobile (Card Verification Pending, Card In Review, Merchant KYC Pending, UTR display), rewards system (Welcome/Referral, whole-100 redemption, FIFO consumption, admin Rewards Setting), reports, bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree), per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.
- Business section / "Apply for API Access" hidden from user sidebar (route kept live).

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons. No extra UI packages.
- Admin pages follow existing settings-page pattern; user pages register in routes, sidebar, and layout page map.
- Patterns: tabbed lists; disabled buttons to enforce eligibility (+ server-side checks); collapsible summaries; confirmation modals; DB pagination + sortable columns; distinct status labels/colors; status strips in detail modals; summary rows added inline after related fields (refund date above settlement date; settlement date after settlement cycle); status-conditional field suppression (e.g. settlement date hidden for failed). Datetime displays include the time component (e.g. "19 Dec 2026, 03:45 PM").
- Sidebar: main items then Account section; removed sections purged including unused icon imports.

## Decisions, constraints & rationale

- **Settlement-date logic (fixed):** shared module (server + client mirror). Instant maps to transaction date with no weekend/holiday shifting (previous bug: Instant went through the same shift loop as T+N). Timestamp helper: Instant = transaction time + 2h; T+N = shifted date at 11:00 PM IST. Unit-tested incl. multi-holiday roll.
- **Recompute-on-read:** the three listing endpoints (`get-user-transactions`, `admin-get-all-transactions`, `admin-get-pending-payouts`) plus initiate-payment response recompute dates from `created_at` + cycle, correcting legacy wrong records without a migration. Browser-computed preview/success-screen dates use the same rule, so they agree.
- Failed-status hide rule implemented client-side across the four display surfaces (suppression, not deletion, so stored/recomputed values remain intact).
- Banking Holidays endpoints: `get-banking-holidays` (user), `admin-get-banking-holidays` / `admin-save-banking-holidays` (admin CRUD + Excel upload). Table empty pending admin entries.
- Background jobs: payment poller every minute (~84 checks/tick); a missing 6-arg `call_edge_function_if` overload broke it once — restored. Referral reward sweep runs inside it; dedicated 10-min rewards cron on `process-rewards` (cron-secret header auth); expiry sweep marks past-due rewards Expired.
- Redeem consumption: FIFO oldest-first partial consumption, atomic; `redemptions` table with double-spend protection. Gift card delivery attaches uploads to redemption record; reward/redemption emails sent in background, never blocking.
- Security: session-token standard; anonymous calls → 401 (live smoke test after deploys — 401 means live, 404 means missing); `serveUser` guard blocks disabled/restricted accounts; rewards/redemption tables locked from browser access; server re-validates redeem rules. Deploys may report timeout but land after propagation delay — verify before retrying.
- Standing constraints: no automatic refunds; DB check constraints cover all pipeline statuses; DB-level pagination; identity from signed session token; mobile repo read-only (patch handoffs) — prefer server-side/shared-service fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- Email delivery not yet verified end-to-end with live mail settings.
- Is the 14-day refund window authoritative, or should it eventually be server-derived/offset by holidays (like settlement dates)?
- How redeemed rewards settle (balance credit vs manual payout) unspecified; gift card upload is the only fulfillment path.
- Assume referral relationships exist in schema; self-referral guard within rewards not confirmed.
- Is the Business/API-access feature intended for a future admin surface, or fully deprecated?
- Monitor the restored 6-arg `call_edge_function_if` overload and rewards cron; migration drift suspected as cause of the earlier break.
- Should recorded expected-settlement dates be recalculated if holidays are deleted retroactively? (Currently kept as-recorded at initiation; display-time recompute mitigates but stored values remain.)
- Should the failed-status suppression also apply to expected refund dates or other date fields, or is it settlement-date-only? (Currently settlement-only per request.)
- Other mobile-only UI details may exist beyond transaction statuses; periodic web/mobile parity review may be warranted.