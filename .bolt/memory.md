# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + separate native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users.
- Rewards system: admin-configured Welcome rewards (on KYC completion), Referral Commission rewards, and user redemption.
  - Admin "Rewards Setting" page configures Welcome Reward, Referral Commission, Redemption settings; includes "Download Redeem Details" CSV, live redemptions list with delivery status, per-redemption "Upload Details" (gift card) marking it Delivered.
  - User "My Rewards" page with Active / Claimed-Expired / Redemption tabs; expired rewards leave Active and appear under Claimed/Expired.
  - Redemption flow: amount-entry modal — whole multiples of 100, validated client- and server-side; FIFO consumption; partial redemptions recorded in `redemptions` table with DB-level double-spend protection.
- **Rewards email notifications:** three emails (reward received, redemption confirmation, gift card delivery), all sent in background via existing mail system — never block the triggering action.
- Earlier features: Reports, bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree), per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.
- Business section / "Apply for API Access" hidden from user dashboard sidebar (route kept live for in-progress applications).

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons (`Gift` used for rewards). No extra UI packages.
- New admin pages follow existing settings-page pattern; register in layout nav + app routes; user pages register in routes, sidebar, and layout page map.
- Patterns: amount-entry modal; tabbed reward lists; disabled buttons to enforce eligibility (+ server-side checks); collapsible User Summary sections; confirmation modals for destructive actions; DB pagination + sortable columns; distinct status labels/colors.
- Sidebar: main items then Account section; hidden sections removed entirely including unused icon imports.

## Decisions, constraints & rationale

- **Background jobs / schedulers:**
  - Payment poller runs every minute via cron; was failing for hours due to a missing 6-argument `call_edge_function_if` overload — restored. Now processes ~84 payment checks/tick.
  - **Rewards sweep has its own dedicated 10-minute cron** (decoupled from payment polling) so expiry/granting never depends on poller health. Auth via cron secret header on `process-rewards` (was internal service-role only). Verified live.
  - Expiry sweep marks rewards past their expiry date as "Expired" within ~10 min of that date (Welcome and Referral both).
- **Referral reward sweep** runs inside the per-minute payment poller (internal-only endpoint) — idempotent, catches every completion path. **Welcome rewards** trigger on KYC completion via `users.kyc_completed_at`.
- **Redeem consumption:** FIFO oldest-first partial consumption with `used` status + partial-use amount columns; atomic at DB level. Remaining-balance reporting = pre-redemption active total minus consumed.
- **Gift card delivery:** uploads attach to redemption record (not individual rewards); triggers delivery email.
- Email sending follows existing caller pattern per edge function; errors non-blocking.
- Hiding vs removing: Business/API-access menu hidden but route preserved.
- Security: session-token standard on endpoints; anonymous calls → 401; `serveUser` guard blocks disabled/restricted accounts; redeem endpoint re-checks account status; rewards/redemption tables locked from browser access; server re-validates redeem rules. Re-run live 401 smoke tests after edge-function redeploys (edits can silently revert).
- Standing constraints: no automatic refunds; DB check constraints cover all pipeline statuses; DB-level pagination; identity from signed session token; mobile repo read-only (patch handoffs); prefer server-side fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- Email delivery not yet verified end-to-end with live mail settings.
- How redeemed rewards settle (balance credit vs manual payout) not yet specified; gift card upload is currently the only fulfillment path.
- Assume referral relationships exist in schema; self-referral guard within rewards not explicitly confirmed.
- Is the Business/API-access feature intended for a future admin surface, or fully deprecated?
- New: monitor the restored 6-arg `call_edge_function_if` overload and dedicated rewards cron for recurrence; unknown what originally dropped the overload (migration drift suspected).