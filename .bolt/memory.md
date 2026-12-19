# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users. Web and mobile should present consistent data (mobile is reference for richer transaction states).
- **Transaction detail dates:**
  - Expected Settlement Date: Instant = same day (+2 hours); T+0..T+5 = cycle day at 11:00 PM, shifted past weekends and back-to-back banking holidays. Recorded at initiation (server-derived); visible in history only for in-progress statuses; also in admin Manual Payout, Reports (column/CSV/modal), and payment success screen.
  - **Expected Refund Date (recent): for "To Be Refunded" status, shown in transaction details = transaction date + 14 days; display-only, computed in frontend, placed above where settlement date appears for other statuses.**
  - Banking Holidays admin page (Master Configuration): CRUD holidays, Excel template download + bulk upload with row-level error reporting.
- Prior features: transaction status parity with mobile (Card Verification Pending, Card In Review, Merchant KYC Pending, UTR display), rewards system (Welcome/Referral, whole-100 redemption, FIFO consumption, admin Rewards Setting), reports, bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree), per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.
- Business section / "Apply for API Access" hidden from user sidebar (route kept live).

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons. No extra UI packages.
- Admin pages follow existing settings-page pattern; user pages register in routes, sidebar, and layout page map.
- Patterns: tabbed lists; disabled buttons to enforce eligibility (+ server-side checks); collapsible summaries; confirmation modals; DB pagination + sortable columns; distinct status labels/colors; status strips in detail modals; summary rows added inline after related fields (refund date above settlement date; settlement date after settlement cycle).
- Sidebar: main items then Account section; removed sections purged including unused icon imports.

## Decisions, constraints & rationale

- **Expected refund date is display-only frontend logic** (+14 days from transaction date) — no server endpoint or stored field; may need rework if refund timing rules change server-side.
- **Settlement-date logic:** shared module (Instant +2h; T+0..T+5 at 11:00 PM, rolling past weekends/consecutive holidays); stored at initiate-payment time, server-derived; unit-tested incl. multi-holiday roll.
- **Banking Holidays endpoints:** `get-banking-holidays` (user), `admin-get-banking-holidays` / `admin-save-banking-holidays` (admin CRUD + Excel upload). Table empty pending admin entries.
- **Background jobs:** payment poller every minute (~84 checks/tick; a missing 6-arg `call_edge_function_if` overload broke it once — restored). Referral reward sweep runs inside it. Dedicated 10-min rewards cron on `process-rewards` (cron-secret header auth); expiry sweep marks past-due rewards Expired.
- **Redeem consumption:** FIFO oldest-first partial consumption, atomic; `redemptions` table with double-spend protection. Gift card delivery attaches uploads to redemption record; reward/redemption emails sent in background, never blocking.
- Security: session-token standard; anonymous calls → 401 (used as live smoke test after deploys); `serveUser` guard blocks disabled/restricted accounts; rewards/redemption tables locked from browser access; server re-validates redeem rules. **Re-run 401 smoke tests after edge-function redeploys; deploys may report timeout but still land after propagation delay — verify before retrying.**
- Standing constraints: no automatic refunds; DB check constraints cover all pipeline statuses; DB-level pagination; identity from signed session token; mobile repo read-only (patch handoffs) — prefer server-side/shared-service fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- Email delivery not yet verified end-to-end with live mail settings.
- Is the 14-day refund window authoritative, or should it eventually be server-derived/offset by holidays (like settlement dates)?
- How redeemed rewards settle (balance credit vs manual payout) unspecified; gift card upload is the only fulfillment path.
- Assume referral relationships exist in schema; self-referral guard within rewards not confirmed.
- Is the Business/API-access feature intended for a future admin surface, or fully deprecated?
- Monitor the restored 6-arg `call_edge_function_if` overload and rewards cron; migration drift suspected as cause of the earlier break.
- Should recorded expected-settlement dates be recalculated if holidays are deleted retroactively? (Currently kept as-recorded at initiation.)
- Other mobile-only UI details may exist beyond transaction statuses; periodic web/mobile parity review may be warranted.