# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + separate native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users.
- Rewards system: admin-configured Welcome rewards (on KYC completion), Referral Commission rewards, and user redemption.
  - Admin "Rewards Setting" page configures Welcome Reward, Referral Commission, Redemption settings; includes "Download Redeem Details" CSV, live redemptions list with delivery status, per-redemption "Upload Details" (gift card) marking it Delivered.
  - User "My Rewards" page with Active / Claimed-Expired / Redemption tabs; users see gift card details + Delivered status in Redemption tab.
  - Redemption flow: amount-entry modal — whole multiples of 100, validated client- and server-side; FIFO consumption; partial redemptions recorded in `redemptions` table with DB-level double-spend protection.
- **Rewards email notifications (new):** three emails wired into existing mail system, all sent in background (never block the reward/redemption/delivery action):
  1. Reward received — on Welcome (KYC) or Referral (referred user's payment) grant: amount, purpose, date, expiry date.
  2. Redemption confirmation — on redeem: amount, date, remaining active balance, note that gift card details follow on delivery.
  3. Gift card delivery — on admin gift card upload: amount, delivered date, gift card details, pointer to My Rewards → Redemption.
- Earlier features retained: Reports, bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree), per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.
- Business section / "Apply for API Access" hidden from user dashboard sidebar (route kept live for in-progress applications).

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons (`Gift` used for rewards). No extra UI packages per `.bolt/prompt`.
- New admin pages follow existing settings-page pattern and register in layout nav + app routes; user pages register in routes, sidebar, and layout page map.
- Patterns: amount-entry modal; tabbed reward lists; disabled buttons to enforce eligibility (+ server-side checks); collapsible User Summary sections; confirmation modals for destructive actions; DB pagination + sortable columns; distinct status labels/colors.
- Sidebar organization: main items then Account section; hidden sections removed entirely (including unused icon imports).
- Server-driven validation errors consistent across web/mobile.

## Decisions, constraints & rationale

- **Referral reward sweep:** runs inside existing per-minute payment poller (internal-only endpoint) rather than hooking completion paths — idempotent, catches every path.
- **Welcome rewards** trigger on KYC completion via `users.kyc_completed_at`.
- **Redeem consumption:** FIFO oldest-first partial consumption with `used` status + partial-use amount columns; atomic at DB level. Remaining-balance reporting = pre-redemption active total minus consumed.
- **Gift card delivery:** uploads attach to redemption record (not individual rewards); also triggers delivery email to user.
- **Email sending:** follows existing send-email caller pattern in each edge function; errors are non-blocking.
- **Hiding vs. removing:** Business/API-access menu hidden but route preserved.
- **Security:** session-token standard on endpoints; anonymous calls rejected with 401; `serveUser` guard blocks disabled/restricted accounts; redeem endpoint re-checks account status; rewards/redemption tables locked from browser access; server re-validates redeem rules client-bypass-proof. Re-run live 401 smoke tests after edge-function redeploys (edits can silently revert).
- Standing constraints: no automatic refunds; DB check constraints cover all pipeline statuses; DB-level pagination; identity from signed session token; mobile repo read-only (patch handoffs); prefer server-side fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- **Email delivery not yet verified end-to-end with live mail settings** — first real grant/redemption/delivery will confirm.
- Reward expiry scheduling assumed handled by poller ticks — confirm timing matches admin expectations.
- How redeemed rewards settle (balance credit vs manual payout) not yet specified; gift card upload is currently the only fulfillment path.
- Assume referral relationships exist in schema; self-referral guard within rewards not explicitly confirmed.
- Whether redeem amount should be capped to presets or any multiple of 100 (implemented as any multiple of 100 with min redeem amount respected).
- Is the Business/API-access feature intended for a future admin surface, or fully deprecated?