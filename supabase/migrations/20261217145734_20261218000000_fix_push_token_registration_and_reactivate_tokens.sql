/*
# Fix push token registration: dedupe rows and stop sibling deactivation

1. Plain-English summary
Users were not receiving push notifications. Investigation found two problems:

- The token-registration function inserted a new row every time a device
  re-registered, so one user could accumulate dozens of rows (one user had 83).
- Worse, every newly inserted token DEACTIVATED all the user's other tokens.
  Some devices generate a fresh Expo push token on every app launch, so each
  launch left the previous token inactive — pushes sent in between were
  "delivered" to a token that no longer pointed at any device. Other users
  ended up with ZERO active tokens and received nothing at all.

The registration function has been rewritten to upsert on (user_id, push_token)
and to stop deactivating the user's other active tokens. Dead tokens are
already cleaned up by the Expo receipt checks (DeviceNotRegistered).

2. Schema changes
- `mobile_push_tokens`: add a UNIQUE index on (user_id, push_token). This is
  required by the registration function's upsert and guarantees duplicate rows
  can never accumulate again, no matter which client calls it.
- No columns are added, removed, or retyped. No data is deleted.

3. Data cleanup (non-destructive)
- Deactivate tokens that are exact duplicates of another token for the same
  user, keeping the newest row. (A set-based UPDATE only — nothing is deleted.)
- Reactivate the single newest token for every user who currently has zero
  active tokens. These users were completely unreachable; the newest token is
  the best candidate, and the Expo receipt checks will deactivate it again if
  the device is truly gone. (A set-based UPDATE only — nothing is deleted.)

4. Security
- No RLS changes. The table is only written by edge functions using the
  service role, which bypasses RLS but not grants; existing grants are
  unchanged.

5. Idempotency
- Safe to re-run: CREATE UNIQUE INDEX IF NOT EXISTS, and both UPDATE
  statements converge to the same end state on re-run.
*/

-- 1. Enforce one row per (user, token) so the upsert works forever
CREATE UNIQUE INDEX IF NOT EXISTS mobile_push_tokens_user_token_key
  ON public.mobile_push_tokens (user_id, push_token);

-- 2. Clean up exact duplicate tokens (keep the newest row per duplicate group)
UPDATE public.mobile_push_tokens t
SET is_active = false, updated_at = now()
FROM (
  SELECT id
  FROM (
    SELECT id,
           row_number() OVER (PARTITION BY user_id, push_token ORDER BY created_at DESC) AS rn
    FROM public.mobile_push_tokens
  ) ranked
  WHERE ranked.rn > 1
) dup
WHERE t.id = dup.id AND t.is_active = true;

-- 3. Reactivate the newest token for users left with zero active tokens
UPDATE public.mobile_push_tokens t
SET is_active = true, updated_at = now()
FROM (
  SELECT id
  FROM (
    SELECT id,
           row_number() OVER (PARTITION BY user_id ORDER BY created_at DESC) AS rn,
           count(*) FILTER (WHERE is_active) OVER (PARTITION BY user_id) AS active_count
    FROM public.mobile_push_tokens
  ) ranked
  WHERE ranked.rn = 1 AND ranked.active_count = 0
) newest
WHERE t.id = newest.id;
