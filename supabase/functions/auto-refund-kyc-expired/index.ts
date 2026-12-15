import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const SUPABASE_URL = () => Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

// ─── Main handler ─────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const startedAt = Date.now();
  const results: { id: string; reference: string; action: string; error?: string }[] = [];

  try {
    const supabase = createClient(SUPABASE_URL(), SERVICE_ROLE_KEY());

    // Fetch only kyc_pending payments.
    // We only target kyc_pending — where the merchant has not submitted KYC at all.
    // merchant_kyc_review (manually submitted, awaiting admin approval) must NOT be auto-refunded.
    // Category config is read from the snapshotted category_details JSONB — NOT from a live join —
    // because admin may change category settings after the payment was created.
    const { data: candidates, error: fetchErr } = await supabase
      .from("payments")
      .select("*, payment_gateway_settings(*)")
      .eq("status", "kyc_pending")
      .order("created_at", { ascending: true })
      .limit(100);

    if (fetchErr) throw new Error(`Fetch failed: ${fetchErr.message}`);
    if (!candidates || candidates.length === 0) {
      return new Response(
        JSON.stringify({ success: true, message: "No kyc_pending payments", processed: 0, durationMs: Date.now() - startedAt }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const now = Date.now();

    for (const payment of candidates) {
      // Use the snapshotted category_details — avoids stale reads when category config changes
      const category = payment.category_details;

      // Skip if snapshot indicates category doesn't require KYC or has no refund timeout
      if (!category?.receiver_kyc_required || !category?.refund_after_hours) {
        continue;
      }

      const refundAfterMs = category.refund_after_hours * 60 * 60 * 1000;
      const ageMs = now - new Date(payment.created_at).getTime();

      // Not yet past the timeout window
      if (ageMs < refundAfterMs) continue;

      // Only mark failed when merchant has taken NO action on the onboarding link.
      // If status is 'submitted' (manual PAN upload) or 'verified' (DigiLocker completed),
      // the merchant has acted — do not mark failed.
      const { data: onboarding } = await supabase
        .from("merchant_onboarding")
        .select("status")
        .eq("payment_id", payment.id)
        .maybeSingle();

      if (onboarding && onboarding.status !== "pending" && onboarding.status !== "rejected") {
        // Merchant submitted and is under review, or already verified — skip.
        continue;
      }

      // ── Pessimistic lock: claim payment before marking failed ──────────────────
      // Prevents two concurrent cron executions from both passing the checks above.
      // fn_try_claim_for_refund does an atomic UPDATE; only one winner per payment.
      const { data: refundClaimed, error: refundClaimErr } = await supabase
        .rpc("fn_try_claim_for_refund", { p_payment_id: payment.id });

      if (refundClaimErr || !refundClaimed) {
        results.push({
          id: payment.id,
          reference: payment.payment_reference,
          action: "skipped",
          error: "Refund lock held by concurrent process",
        });
        continue;
      }

      // No automatic refund: mark the payment failed so an admin can review
      // and refund manually via the admin Refund button.
      try {
        await supabase.from("payments").update({
          status: "merchant_kyc_failed",
          updated_at: new Date().toISOString(),
        }).eq("id", payment.id);

        await supabase.from("payment_logs").insert({
          payment_id: payment.id,
          status: "merchant_kyc_failed",
          message: `KYC deadline (${category.refund_after_hours}h) exceeded. Payment marked merchant_kyc_failed. No automatic refund — admin to refund manually.`,
          metadata: { category_name: category.category_name, refund_after_hours: category.refund_after_hours, source: "kyc_expiry_check" },
        });

        results.push({ id: payment.id, reference: payment.payment_reference, action: "marked_merchant_kyc_failed" });
      } catch (err: any) {
        console.error(`Error processing refund for ${payment.payment_reference}:`, err);
        results.push({ id: payment.id, reference: payment.payment_reference, action: "error", error: err?.message });
      }
    }

    return new Response(
      JSON.stringify({ success: true, processed: results.length, results, durationMs: Date.now() - startedAt }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("auto-refund-kyc-expired fatal error:", err);
    return new Response(
      JSON.stringify({ success: false, error: "An unexpected error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

