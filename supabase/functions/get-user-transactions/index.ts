import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
// Deploy 2026-12-18: redeployed session-aware build (serveUser) with x-pbc-* CORS headers.

import { serveUser } from "../_shared/session.ts";
import { computeExpectedSettlementDate, computeExpectedSettlementTimestamp } from "../_shared/settlementDate.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

/**
 * Derive the user-facing display status from the payment + its latest payout.
 *
 * Rules:
 * 1. payment.status = failed/cancelled              → "failed" / "cancelled"
 * 2. payment.status = kyc_pending                   → "kyc_pending"
 * 3. payment.status = refund_pending                → "refund_pending"
 * 4. payment.status = refunded                      → "refunded"
 * 5. payment.status = settlement_pending            → check payout:
 *      payout.status = completed                    → "completed"
 *      payout.status = failed/pending/processing    → "settlement_pending"
 *      no payout yet                                → "settlement_pending"
 * 6. payment.status = completed                     → "completed"
 * 7. payment.status = pending/processing            → "processing"
 */
function deriveDisplayStatus(payment: any, payout: any): string {
  const s = payment.status;

  if (s === "failed") return "failed";
  if (s === "cancelled") return "cancelled";
  if (s === "kyc_pending") return "merchant_kyc_pending";
  if (s === "merchant_kyc_review") return "merchant_kyc_review";
  if (s === "card_verification_pending") return "card_verification_pending";
  if (s === "card_verification_failed") return "card_verification_failed";
  if (s === "merchant_kyc_failed") return "merchant_kyc_failed";
  if (s === "refund_pending") return "refund_pending";
  if (s === "refunded") return "refunded";

  if (s === "completed") return "completed";

  // When a transaction is on hold by admin, show it as "processing" to the user
  // so the user-facing dashboard is not confused by an unknown status.
  if (s === "on_hold") return "processing";

  if (s === "settlement_pending" || s === "settlement_in_progress") {
    if (payout && payout.status === "completed") return "completed";
    return "settlement_pending";
  }

  // pending / processing
  return "processing";
}

serveUser(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { userId, page = 1, limit = 20, status } = await req.json();

    if (!userId) {
      return new Response(
        JSON.stringify({ error: "User ID is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const offset = (page - 1) * limit;

    let query = supabase
      .from("payments")
      .select(`
        id,
        payment_reference,
        amount,
        charges,
        gst,
        discount,
        total_amount,
        status,
        card_type,
        gateway_transaction_id,
        failure_reason,
        bill_file_url,
        gateway_environment,
        created_at,
        completed_at,
        updated_at,
        expected_settlement_date,
        beneficiary_details,
        category_details,
        selected_payment_option,
        transaction_summary,
        payment_gateway_id,
        payment_gateway_settings!payment_gateway_id(gateway_name, registered_name, gst_number)
      `, { count: "exact" })
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    // Determine which DB statuses to query for the requested display status filter
    // Some display statuses map 1:1 to a DB status; others depend on payout data
    // and must be resolved in-memory after enrichment.
    let dbStatuses: string[] | null = null;
    let needsInMemoryFilter = false;

    if (status && status !== "all") {
      switch (status) {
        case "card_verification_pending":
          // Splits into card_verification_pending (photos not uploaded yet) and
          // card_in_review (photos uploaded, awaiting admin review) in-memory.
          dbStatuses = ["card_verification_pending"];
          needsInMemoryFilter = true;
          break;
        case "card_in_review":
          dbStatuses = ["card_verification_pending"];
          needsInMemoryFilter = true;
          break;
        case "merchant_kyc_pending":
          // Display status for DB status kyc_pending.
          dbStatuses = ["kyc_pending"];
          break;
        case "merchant_kyc_review":
          dbStatuses = ["merchant_kyc_review"];
          break;
        case "kyc_pending":
          // Legacy filter value: covers both merchant-KYC display statuses.
          dbStatuses = ["kyc_pending", "merchant_kyc_review"];
          needsInMemoryFilter = true;
          break;
        case "completed":
          // "completed" can come from payment.status = "completed" OR
          // settlement_pending + payout completed. Fetch both and filter in-memory.
          dbStatuses = ["completed", "settlement_pending"];
          needsInMemoryFilter = true;
          break;
        case "settlement_pending":
          // Includes both settlement_pending and settlement_in_progress DB statuses,
          // but only those whose payout has NOT completed yet.
          dbStatuses = ["settlement_pending", "settlement_in_progress"];
          needsInMemoryFilter = true;
          break;
        case "kyc_pending":
          // Includes kyc_pending and merchant_kyc_review at DB level
          dbStatuses = ["kyc_pending", "merchant_kyc_review"];
          needsInMemoryFilter = true;
          break;
        case "failed":
          // Includes both failed and cancelled
          dbStatuses = ["failed", "cancelled"];
          break;
        default:
          // 1:1 mapping (processing, refunded, refund_pending, etc.)
          dbStatuses = [status];
          break;
      }
    }

    if (dbStatuses) {
      query = query.in("status", dbStatuses);
    }

    // For in-memory filters we need ALL matching records (no pagination) so we
    // can correctly filter and then paginate the enriched results.
    if (needsInMemoryFilter) {
      query = query.range(0, 9999);
    }

    const { data: payments, error, count } = await query;

    if (error) {
      return new Response(
        JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!payments || payments.length === 0) {
      return new Response(
        JSON.stringify({ payments: [], total: count || 0, page, limit, totalPages: Math.ceil((count || 0) / limit) }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const paymentIds = payments.map((p: any) => p.id);

    // Holidays for recomputing the expected settlement date on read — older
    // records may hold a wrongly-shifted instant date or an unshifted cycle date.
    const { data: holidayRows } = await supabase.from("banking_holidays").select("holiday_date");
    const holidayDates = (holidayRows || []).map((r: any) => String(r.holiday_date).slice(0, 10));

    // Card link verification status distinguishes "Card Verification Pending"
    // (photos not uploaded yet) from "Card In Review" (photos uploaded, awaiting
    // admin review) — mirrors the mobile app's transaction statuses.
    const cardLinkMap: Record<string, string> = {};
    const { data: cardLinks } = await supabase
      .from("card_payment_links")
      .select("payment_id, verification_status")
      .in("payment_id", paymentIds);
    for (const link of cardLinks || []) {
      if (link.payment_id && !cardLinkMap[link.payment_id]) {
        cardLinkMap[link.payment_id] = link.verification_status;
      }
    }

    // Merchant onboarding link for payments waiting on beneficiary KYC, so the
    // user can re-share the link (same as the mobile app's Copy Link action).
    const kycPaymentIds = payments.filter((p: any) => p.status === "kyc_pending").map((p: any) => p.id);
    const onboardingMap: Record<string, string> = {};
    if (kycPaymentIds.length > 0) {
      const { data: onboardings } = await supabase
        .from("merchant_onboarding")
        .select("payment_id, token")
        .in("payment_id", kycPaymentIds)
        .order("created_at", { ascending: false });
      for (const row of onboardings || []) {
        if (row.payment_id && row.token && !onboardingMap[row.payment_id]) {
          onboardingMap[row.payment_id] = row.token;
        }
      }
    }
    const appUrl = (Deno.env.get("APP_URL") || "https://paybycard.in").trim();

    // Fetch latest payout for each payment (by payment_id)
    const { data: payouts } = await supabase
      .from("payouts")
      .select("id, payment_id, status, completed_at, utr_number, gateway_transaction_id, failure_reason, payout_reference, payout_type, refund_reason, refunded_at")
      .in("payment_id", paymentIds)
      .order("created_at", { ascending: false });

    // Build a map: payment_id → latest payout
    const payoutMap: Record<string, any> = {};
    if (payouts) {
      for (const payout of payouts) {
        if (payout.payment_id && !payoutMap[payout.payment_id]) {
          payoutMap[payout.payment_id] = payout;
        }
      }
    }

    // Enrich each payment with display_status and payout info
    let enriched = payments.map((payment: any) => {
      const payout = payoutMap[payment.id] || null;
      let displayStatus = deriveDisplayStatus(payment, payout);
      if (payment.status === "card_verification_pending" && cardLinkMap[payment.id] === "submitted") {
        displayStatus = "card_in_review";
      }
      const merchantKycUrl =
        displayStatus === "merchant_kyc_pending" && onboardingMap[payment.id]
          ? `${appUrl}/merchant-onboarding?token=${onboardingMap[payment.id]}`
          : null;
      const st = payment.category_details?.settlement_time;
      const txDate = new Date(payment.created_at);
      return {
        ...payment,
        expected_settlement_date:
          computeExpectedSettlementDate(st, holidayDates, txDate) ?? payment.expected_settlement_date ?? null,
        expected_settlement_at: computeExpectedSettlementTimestamp(st, holidayDates, txDate),
        display_status: displayStatus,
        merchant_kyc_url: merchantKycUrl,
        payout: payout
          ? {
              id: payout.id,
              status: payout.status,
              payout_reference: payout.payout_reference,
              completed_at: payout.completed_at,
              utr_number: payout.utr_number,
              gateway_transaction_id: payout.gateway_transaction_id,
              failure_reason: payout.failure_reason,
              payout_type: payout.payout_type,
              refund_reason: payout.refund_reason,
              refunded_at: payout.refunded_at,
            }
          : null,
      };
    });

    // Apply in-memory filter for display statuses that depend on payout.
    // Group filters match several display statuses; the rest match exactly.
    const STATUS_GROUPS: Record<string, string[]> = {
      kyc_pending: ["merchant_kyc_pending", "merchant_kyc_review"],
    };
    if (needsInMemoryFilter && status && status !== "all") {
      const group = STATUS_GROUPS[status];
      enriched = group
        ? enriched.filter((p: any) => group.includes(p.display_status))
        : enriched.filter((p: any) => p.display_status === status);
    }

    // When we fetched all records for in-memory filtering, paginate the
    // filtered results manually so the page/limit contract is preserved.
    if (needsInMemoryFilter) {
      const filteredTotal = enriched.length;
      const totalPages = Math.max(1, Math.ceil(filteredTotal / limit));
      const startIdx = (page - 1) * limit;
      const paged = enriched.slice(startIdx, startIdx + limit);
      return new Response(
        JSON.stringify({
          payments: paged,
          total: filteredTotal,
          page,
          limit,
          totalPages,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        payments: enriched,
        total: count || 0,
        page,
        limit,
        totalPages: Math.ceil((count || 0) / limit),
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});


