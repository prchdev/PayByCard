# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + separate native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users.
- Rewards system (recently built): admin-configured Welcome rewards (on KYC completion), Referral Commission rewards (on referred user's completed transaction), and user-facing redemption.
  - Admin "Rewards Setting" page (Master Configuration menu): Welcome Reward (enable toggle, amount, expiry days if unredeemed); Referral Commission (enable toggle, frequency: first/every eligible transaction; basis: transaction amount or platform fees; reward %, min/max transaction amount, max reward per transaction, expiry days, payment-option checkbox list); Redemption (enable-redeem toggle, minimum redeem amount).
  - Admin User Summary has a collapsible Rewards section (Active/Expired/Redeemed totals + reward table).
  - User "My Rewards" page: active total, Redeem button (enabled only if redemption enabled AND balance ≥ min redeem amount), tabs Active/Expired/Redemption showing amount, received-on, purpose, expiry — newest first.
  - Accrual: welcome rewards keyed off `users.kyc_completed_at` (column added via backfill migration); referral rewards run as a sweep inside the per-minute payment poller scanning completed payments from referred users with no reward yet — idempotent, no per-completion-path patching needed.
  - Referral calc uses `payment_options.category_name` and `payments.payment_option_name` to filter applicable options.
  - Redemption claims atomically (DB unique rules prevent double-redeem and duplicate welcome rewards).
- Earlier platform features retained: Reports (refund/manual payout rules), bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree) with per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons (`Gift` icon used for rewards). No extra UI packages per `.bolt/prompt`.
- New admin pages follow existing settings-page pattern and register in layout nav + app routes; user pages register in routes, sidebar, and layout page map.
- Collapsible sections used for sub-sections in User Summary.
- Tabbed content pattern for user reward lists; disabled buttons used to enforce redemption eligibility (plus server-side checks).
- Established patterns: DB pagination + sortable columns, confirmation modals for destructive actions, server-driven validation errors consistent across web/mobile, distinct status labels/colors.

## Decisions, constraints & rationale

- **Referral reward sweep:** implemented inside existing per-minute payment poller (internal-only endpoint, server-to-server) rather than hooking ~10 completion paths — catches every way a payment becomes Completed, idempotently.
- **Welcome rewards** trigger when KYC becomes fully complete; required adding `kyc_completed_at` column with backfill migration.
- **Security:** new endpoints (3 session-protected + 1 internal) use existing session-token standard; anonymous calls verified rejected with 401 live; session guard (`serveUser`) blocks disabled/restricted accounts; redeem endpoint independently re-checks account status as second layer; rewards tables locked from direct browser access; server validates all admin settings before save.
- **Expired/verified sessions:** live 401 smoke tests doubled as proof deployed functions weren't silently reverted (edge-function edits can silently revert — re-verify after redeploys).
- Admin Rewards Setting page visible to all admin roles.
- Standing constraints: no automatic refunds; DB check constraints must cover all pipeline statuses; DB-level pagination; identity from signed session token not request body; mobile repo read-only (patch handoffs only); prefer server-side fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- Reward expiry scheduling assumed handled by existing poller ticks (expiry runs during sweeps) — confirm expiry timing matches admin expectations.
- Whether redeemed rewards should integrate with payment/settlement flow (e.g., as balance credit vs manual payout) not yet specified.
- Assume referral relationships already exist in schema; verification of self-referral guard within rewards not explicitly confirmed.