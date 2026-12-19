# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users. Web and mobile should present consistent data (mobile is reference for richer transaction states).
- **Banking Holidays + Expected Settlement Date (recent):**
  - Admin "Banking Holidays" page (under Master Configuration): CRUD holidays (date, purpose) with Excel template download + bulk upload; invalid/duplicate rows reported back post-upload.
  - User Make Payment summary shows "Expected Settlement Date": Instant = same day (+2 hours); T+0..T+5 = that cycle day at 11:00 PM, shifted past weekends and back-to-back banking holidays. Shown on success screen too.
  - Date recorded at payment initiation; visible in transaction history only for in-progress statuses (hidden for Completed, Refunded, To Be Refunded).
  - Admin Manual Payout and Reports show it (column, CSV field, detail modal).
- Prior features: transaction status parity with mobile (Card Verification Pending, Card In Review, Merchant KYC Pending, UTR/completion display), rewards system (Welcome/Referral rewards, redemption in whole 100s, FIFO consumption, admin Rewards Setting page), reports, bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree), per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.
- Business section / "Apply for API Access" hidden from user sidebar (route kept live).

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons. No extra UI packages.
- Admin pages follow existing settings-page pattern (layout nav + app routes); user pages register in routes, sidebar, and layout page map. Banking Holidays placed under Master Configuration nav grouping.
- Patterns: tabbed lists; disabled buttons to enforce eligibility (+ server-side checks); collapsible summary sections; confirmation modals for destructive actions; DB pagination + sortable columns; distinct status labels/colors; guidance/status strips in detail modals; amount-entry modal; summary rows added inline after related field (settlement date row follows settlement cycle).
- Sidebar: main items then Account section; removed sections purged including unused icon imports.

## Decisions, constraints & rationale

- **Settlement-date logic:** shared module computing Instant (+2h same day) and T+0..T+5 at 11:00 PM, shifting forward past weekends and consecutive holidays; covered by tests including multi-holiday roll. Stored at initiate-payment time (server-derived, not client-trusted).
- **Banking Holidays endpoints:** `get-banking-holidays` (user, feeds summary calc), `admin-get-banking-holidays` / `admin-save-banking-holidays` (admin CRUD + Excel upload). Table currently empty pending admin entries.
- **Background jobs:** payment poller every minute (~84 checks/tick; a missing 6-arg `call_edge_function_if` overload broke it once — restored). Referral reward sweep runs inside it. Dedicated 10-min rewards cron on `process-rewards` (cron-secret header auth); expiry sweep marks past-due rewards Expired.
- **Redeem consumption:** FIFO oldest-first partial consumption, atomic at DB level; `redemptions` table with double-spend protection.
- Gift card delivery attaches uploads to redemption record; reward/redemption emails sent in background, never blocking triggers.
- Security: session-token standard on endpoints; anonymous calls → 401 (used as live smoke test that deploys landed); `serveUser` guard blocks disabled/restricted accounts; rewards/redemption tables locked from browser access; server re-validates redeem rules. **Re-run live 401 smoke tests after edge-function redeploys and verify live deployment matches new code — deploys may report timeout but still land server-side after propagation delay; verify before retrying.**
- Standing constraints: no automatic refunds; DB check constraints cover all pipeline statuses; DB-level pagination; identity from signed session token; mobile repo read-only (patch handoffs) — prefer server-side/shared-service fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- Email delivery not yet verified end-to-end with live mail settings.
- How redeemed rewards settle (balance credit vs manual payout) unspecified; gift card upload is the only fulfillment path.
- Assume referral relationships exist in schema; self-referral guard within rewards not confirmed.
- Is the Business/API-access feature intended for a future admin surface, or fully deprecated?
- Monitor the restored 6-arg `call_edge_function_if` overload and dedicated rewards cron; migration drift suspected as cause of the earlier break.
- Do banking holidays ever get deleted retroactively — should recorded expected-settlement dates be recalculated or kept as-recorded? (Currently kept as-recorded at initiation.)
- Other mobile-only UI details may exist beyond transaction statuses; periodic web/mobile parity review may be warranted.