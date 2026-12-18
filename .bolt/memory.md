# Project memory

## Product intent & audience

- PayByCard payments platform: admin dashboard + user-facing web app + separate native mobile app (github.com/prchdev/PayByCardMobile), ~1,400+ users. Web and mobile should present consistent transaction status detail (mobile is the reference for richer states).
- **Transaction status parity (recent):** shared transactions service now reports fine-grained states so web matches mobile:
  - Card Verification Pending (no card photos uploaded) → step-by-step guidance with a button opening My Cards.
  - Card In Review (photos uploaded, card record marked "submitted", awaiting admin review) — new state; added to My Transactions status filter.
  - Merchant KYC Pending (beneficiary KYC incomplete) — replaces confusing "Merchant Onboarding Required"/"Merchant KYC Review Pending"; details show exact onboarding link with Copy Link button for re-sharing.
  - Completed transactions show UTR number + completion date in detail modal.
- Rewards system: admin-configured Welcome rewards (on KYC completion via `users.kyc_completed_at`), Referral Commission rewards, user redemption. Admin "Rewards Setting" page (CSV download, live redemptions, per-redemption gift-card upload → Delivered). User "My Rewards" page (Active / Claimed-Expired / Redemption tabs). Redemption: whole multiples of 100, validated client- and server-side, FIFO consumption, `redemptions` table with DB-level double-spend protection.
- Rewards emails: reward received, redemption confirmation, gift card delivery — sent in background, never block the triggering action.
- Earlier features: Reports, bulk email campaigns, push notifications, merchant KYC (DigiLocker/CashFree), per-category receiver-KYC, card verification hold flow, CashFree/Razorpay gateways.
- Business section / "Apply for API Access" hidden from user dashboard sidebar (route kept live).

## Brand personality & voice

- No brand-specific voice inferred yet.

## Visual design & UX direction

- Stack: Vite + React (JSX), Tailwind, hooks, Lucide icons (`Gift` for rewards). No extra UI packages.
- New admin pages follow existing settings-page pattern (layout nav + app routes); user pages register in routes, sidebar, and layout page map.
- Patterns: amount-entry modal; tabbed lists; disabled buttons to enforce eligibility (+ server-side checks); collapsible User Summary sections; confirmation modals for destructive actions; DB pagination + sortable columns; distinct status labels/colors; guidance/status strips in detail modals (e.g. UTR/completion strip, KYC-link with Copy button).
- Sidebar: main items then Account section; hidden sections removed entirely including unused icon imports.

## Decisions, constraints & rationale

- **Status derivation:** review state lives on the card record (photos uploaded → card "submitted"), not the link row — web service mirrors mobile's `card_in_review` / `merchant_kyc_pending` derivation so both platforms stay consistent.
- **Background jobs:**
  - Payment poller every minute via cron (~84 checks/tick); previously broken by a missing 6-arg `call_edge_function_if` overload, restored. Referral reward sweep runs inside it (internal-only, idempotent).
  - Dedicated 10-minute rewards cron on `process-rewards` (cron-secret header auth, decoupled from poller health); expiry sweep marks past-due rewards "Expired" within ~10 min.
- **Redeem consumption:** FIFO oldest-first partial consumption with `used` status + partial-use amount columns; atomic at DB level. Remaining-balance reporting = pre-redemption active total minus consumed.
- **Gift card delivery:** uploads attach to redemption record (not individual rewards); triggers delivery email. Email errors non-blocking, per existing caller pattern.
- Hiding vs removing: Business/API-access menu hidden but route preserved.
- Security: session-token standard on endpoints; anonymous calls → 401; `serveUser` guard blocks disabled/restricted accounts; redeem endpoint re-checks account status; rewards/redemption tables locked from browser access; server re-validates redeem rules. **Re-run live 401 smoke tests after edge-function redeploys and verify live deployment matches new code (silent reverts have occurred).**
- Standing constraints: no automatic refunds; DB check constraints cover all pipeline statuses; DB-level pagination; identity from signed session token; mobile repo read-only (patch handoffs) — prefer server-side/shared-service fixes for cross-platform issues.
- `.bolt/prompt` holds standing design/tooling instructions — followed, not duplicated here.

## Open questions & assumptions

- Email delivery not yet verified end-to-end with live mail settings.
- How redeemed rewards settle (balance credit vs manual payout) not yet specified; gift card upload is currently the only fulfillment path.
- Assume referral relationships exist in schema; self-referral guard within rewards not explicitly confirmed.
- Is the Business/API-access feature intended for a future admin surface, or fully deprecated?
- Monitor the restored 6-arg `call_edge_function_if` overload and dedicated rewards cron for recurrence; unknown what originally dropped the overload (migration drift suspected).
- Other mobile-only UI details may still exist beyond transaction statuses; periodic web/mobile parity review may be warranted.