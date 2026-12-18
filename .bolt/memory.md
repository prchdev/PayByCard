# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + separate native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users.
- Rewards system: admin-configured Welcome rewards (on KYC completion), Referral Commission rewards, and user redemption.
  - Admin "Rewards Setting" page configures Welcome Reward, Referral Commission, Redemption settings.
  - User "My Rewards" page with Active / Claimed-Expired / Redemption tabs.
  - Redemption flow (recent): Redeem opens amount-entry modal — whole multiples of 100 (1000, 1100, 2000, 2500, 5000, …), validated client-side and server-side against active balance. Older rewards consumed FIFO up to redeem value; fully consumed rewards marked "Used" and move out of Active (partially consumed stay in Active with remaining balance); Expired tab renamed "Claimed/Expired" with per-row Used/Expired label.
  - New `redemptions` table records partial redemptions; DB-level protection against double-spend.
  - Admin Rewards Setting page now has: "Download Redeem Details" (CSV of First/Last name, Email, Mobile Number, Redeem Amount) plus a live list of redemptions with delivery status; per-redemption "Upload Details" to enter gift card details, which marks it Delivered. Users see gift card details + Delivered status in Redemption tab ("Awaiting gift card details / Pending" until delivered).
  - A `used` reward status, partial-use amounts, and gift card details fields were added via DB migration.
- Earlier features retained: Reports, bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree) with per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons (`Gift` used for rewards). No extra UI packages per `.bolt/prompt`.
- New admin pages follow existing settings-page pattern and register in layout nav + app routes; user pages register in routes, sidebar, and layout page map.
- Patterns: amount-entry modal for redemption input; tabbed content for reward lists; disabled buttons to enforce eligibility (plus server-side checks); collapsible sections in User Summary; confirmation modals for destructive actions; DB pagination + sortable columns; distinct status labels/colors; gift-card upload modal lives on the admin page root.
- Server-driven validation errors consistent across web/mobile.

## Decisions, constraints & rationale

- **Referral reward sweep:** runs inside existing per-minute payment poller (internal-only endpoint) rather than hooking ~10 completion paths — idempotent, catches every completion path.
- **Welcome rewards** trigger on KYC completion via `users.kyc_completed_at` (backfill migration added it).
- **Redeem consumption:** FIFO oldest-first partial consumption with `used` status + partial-use amount columns; atomic at DB level to prevent double-spend.
- **Gift card delivery:** uploads attach to the redemption record rather than individual rewards, so partial redemptions have a single delivery point.
- **Security:** endpoints use session-token standard (3 session-protected + internal ones); anonymous calls verified rejected with 401 live; session guard (`serveUser`) blocks disabled/restricted accounts; redeem endpoint re-checks account status; rewards/redemption tables locked from direct browser access; server validates all admin settings and re-validates redeem amount rules client-bypass-proof.
- Live 401 smoke tests also prove deployed edge functions weren't silently reverted — re-verify after redeploys (edge-function edits can silently revert).
- Admin Rewards Setting page visible to all admin roles.
- Standing constraints: no automatic refunds; DB check constraints must cover all pipeline statuses; DB-level pagination; identity from signed session token not request body; mobile repo read-only (patch handoffs only); prefer server-side fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- Reward expiry scheduling assumed handled by existing poller ticks — confirm timing matches admin expectations.
- How redeemed rewards settle (balance credit vs manual payout) not yet specified; gift card upload is currently the only delivery fulfillment path.
- Assume referral relationships already exist in schema; self-referral guard within rewards not explicitly confirmed.
- Whether redeem amount should be capped to allowed presets list or any multiple of 100 (implemented as any multiple of 100 with min redeem amount respected).