# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + separate native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users.
- Rewards system: admin-configured Welcome rewards (on KYC completion), Referral Commission rewards, and user redemption.
  - Admin "Rewards Setting" page configures Welcome Reward, Referral Commission, Redemption settings.
  - User "My Rewards" page with Active / Claimed-Expired / Redemption tabs.
  - Redemption flow: Redeem opens amount-entry modal — whole multiples of 100, validated client- and server-side against active balance. Older rewards consumed FIFO; fully consumed marked "Used" and leave Active (partial stay with remaining balance); Expired tab is "Claimed/Expired" with per-row Used/Expired label.
  - `redemptions` table records partial redemptions; DB-level double-spend protection.
  - Admin Rewards Setting page: "Download Redeem Details" CSV + live redemptions list with delivery status; per-redemption "Upload Details" (gift card details) marks it Delivered. Users see gift card details + Delivered status in Redemption tab.
  - `used` reward status, partial-use amounts, and gift card details fields added via DB migration.
- Earlier features retained: Reports, bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree) with per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.
- Business section / "Apply for API Access" hidden from user dashboard sidebar (page route kept live for in-progress applications).

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons (`Gift` used for rewards). No extra UI packages per `.bolt/prompt`.
- New admin pages follow existing settings-page pattern and register in layout nav + app routes; user pages register in routes, sidebar, and layout page map.
- Patterns: amount-entry modal for redemption input; tabbed reward lists; disabled buttons to enforce eligibility (+ server-side checks); collapsible User Summary sections; confirmation modals for destructive actions; DB pagination + sortable columns; distinct status labels/colors; gift-card upload modal on admin page root.
- Sidebar organization: user dashboard grouped into main items then Account section; hidden sections are removed entirely (including unused icon imports), not just their menu items.
- Server-driven validation errors consistent across web/mobile.

## Decisions, constraints & rationale

- **Referral reward sweep:** runs inside existing per-minute payment poller (internal-only endpoint) rather than hooking ~10 completion paths — idempotent, catches every completion path.
- **Welcome rewards** trigger on KYC completion via `users.kyc_completed_at` (backfill migration added it).
- **Redeem consumption:** FIFO oldest-first partial consumption with `used` status + partial-use amount columns; atomic at DB level.
- **Gift card delivery:** uploads attach to redemption record, not individual rewards — single delivery point for partial redemptions.
- **Hiding vs. removing:** Business/API-access menu hidden but route preserved so users with in-progress applications aren't broken.
- **Security:** session-token standard on endpoints (3 session-protected + internal); anonymous calls verified rejected with 401; `serveUser` session guard blocks disabled/restricted accounts; redeem endpoint re-checks account status; rewards/redemption tables locked from direct browser access; server validates all admin settings and re-validates redeem amount rules client-bypass-proof.
- Re-run live 401 smoke tests after edge-function redeploys (edits can silently revert).
- Admin Rewards Setting page visible to all admin roles.
- Standing constraints: no automatic refunds; DB check constraints must cover all pipeline statuses; DB-level pagination; identity from signed session token not request body; mobile repo read-only (patch handoffs only); prefer server-side fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- Reward expiry scheduling assumed handled by existing poller ticks — confirm timing matches admin expectations.
- How redeemed rewards settle (balance credit vs manual payout) not yet specified; gift card upload is currently the only delivery fulfillment path.
- Assume referral relationships already exist in schema; self-referral guard within rewards not explicitly confirmed.
- Whether redeem amount should be capped to allowed presets or any multiple of 100 (implemented as any multiple of 100 with min redeem amount respected).
- Is the Business/API-access feature intended for a future admin-facing surface, or fully deprecated?