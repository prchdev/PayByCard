/*
# Allow gateway card_type values in payments.card_type check

1. Summary
   Razorpay reports the card "type" as "credit" or "debit", not as a card
   network (visa / mastercard / rupay / amex / diners). The payments table's
   check constraint (payments_card_type_check) only allowed network names, so
   every payment whose gateway response carried a card details set failed its
   card-details update with a check-constraint violation.

   That update failed silently in the card-details saver (the update result
   was never inspected), so the payment row kept card_last_four = NULL. The
   downstream card-verification gate treats a payment without card_last_four
   as "not a card payment / nothing to verify" and proceeds — meaning the
   card-verification hold rule was effectively bypassed for those payments
   (PAY-20261215-652693, PAY-20261215-266875 and more since Dec 13).

2. Changes
   - Recreate the check constraint on payments.card_type to also accept
     'credit' and 'debit' (the raw values Razorpay sends).
   - No data is changed; this only widens what the constraint accepts.

3. Security
   - No RLS or privilege changes.
*/

ALTER TABLE payments DROP CONSTRAINT payments_card_type_check;
ALTER TABLE payments ADD CONSTRAINT payments_card_type_check
CHECK ((card_type = ANY (ARRAY['visa'::text, 'mastercard'::text, 'rupay'::text, 'amex'::text, 'diners'::text, 'credit'::text, 'debit'::text])));