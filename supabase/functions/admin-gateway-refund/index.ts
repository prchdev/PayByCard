import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { serveAdmin, isInternalCall } from "../_shared/session.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-admin-session",
};

const SUPABASE_URL = () => Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const fmt = (n: any) => parseFloat(String(n ?? 0)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Manual refund: the admin enters the refund ID from the payment gateway
 * (processed outside this system) and this endpoint marks the payment as
 * refunded. No gateway API is called — refunds are initiated manually by
 * the admin in the gateway dashboard.
 */
async function sendNotifications(supabase: any, payment: any, refundId: string | null) {
  try {
    const bene = payment.beneficiary_details || {};
    const { data: senderUser } = await supabase
      .from("users")
      .select("first_name, last_name, email, mobile_number")
      .eq("id", payment.user_id)
      .maybeSingle();

    const senderName = senderUser ? `${senderUser.first_name} ${senderUser.last_name}`.trim() : "Customer";
    const receiverName = bene.full_name || "Beneficiary";
    const txDate = new Date(payment.created_at).toLocaleString("en-IN", {
      dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
    });

    const invoiceBase64 = await generateInvoiceHtml(payment.id);
    const invoiceFilename = `refund-invoice-${payment.payment_reference}.html`;

    const receiptRows = `
      <table style="width:100%;border-collapse:collapse;background:#f9fafb;border-radius:8px;overflow:hidden;margin:16px 0;">
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;">Transaction Reference</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;font-size:14px;text-align:right;">${payment.payment_reference}</td></tr>
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;">Date</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;font-size:14px;text-align:right;">${txDate}</td></tr>
        <tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;">Refund Amount</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;font-size:14px;text-align:right;">${fmt(payment.amount)}</td></tr>
        ${refundId ? `<tr><td style="padding:8px 12px;color:#6b7280;font-size:14px;">Refund ID</td><td style="padding:8px 12px;font-weight:600;color:#111827;font-size:14px;text-align:right;">${refundId}</td></tr>` : ""}
      </table>`;

    if (senderUser?.email) {
      await sendEmail(
        senderUser.email,
        `Refund Processed – Ref: ${payment.payment_reference}`,
        `<p>Dear ${senderName},</p>
         <p>Your payment has been refunded. The base amount will be returned to your source account within 5–7 business days.</p>
         ${receiptRows}
         <p style="color:#6b7280;font-size:13px;">Refund invoice is attached. Contact support for any queries.</p>`,
        invoiceBase64,
        invoiceFilename,
      );
    }
    if (bene.email) {
      await sendEmail(
        bene.email,
        `Payment Cancelled – Ref: ${payment.payment_reference}`,
        `<p>Dear ${receiverName},</p>
         <p>The payment intended for your account has been cancelled and refunded to the sender.</p>
         ${receiptRows}`,
      );
    }
    if (senderUser?.mobile_number) {
      await fetch(`${SUPABASE_URL()}/functions/v1/send-sms`, {
        method: "POST",
        headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY()}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          mobile: senderUser.mobile_number,
          message: "",
          message_type: "payment_refund",
          variables: {
            var1: parseFloat(String(payment.amount)).toFixed(2),
            var2: payment.payment_reference,
          },
        }),
      }).catch(() => {});
    }
  } catch (e) {
    console.error("sendNotifications error:", e);
  }
}

async function sendEmail(to: string, subject: string, body: string, attachmentBase64?: string, attachmentFilename?: string) {
  try {
    await fetch(`${SUPABASE_URL()}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${SERVICE_ROLE_KEY()}`,
      },
      body: JSON.stringify({
        to, subject, body, body_type: "html", use_template: true,
        attachment_base64: attachmentBase64, attachment_filename: attachmentFilename,
      }),
    });
  } catch (_) {}
}

async function generateInvoiceHtml(paymentId: string): Promise<string | null> {
  try {
    const res = await fetch(`${SUPABASE_URL()}/functions/v1/generate-invoice-html`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${SERVICE_ROLE_KEY()}`,
      },
      body: JSON.stringify({ payment_id: paymentId, invoice_type: "refund" }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.html_base64 ?? null;
  } catch (_) {
    return null;
  }
}

// ─── Main handler ─────────────────────────────────────────────────────────────

const NON_REFUNDABLE_STATUSES = new Set(["refunded", "failed", "cancelled"]);

serveAdmin(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const { adminId, paymentId, refundId } = await req.json();

    if (!paymentId) {
      return new Response(
        JSON.stringify({ error: "paymentId is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const internal = isInternalCall(req);
    let gatewayRefundId = (refundId ?? "").trim();
    if (!gatewayRefundId && !internal) {
      return new Response(
        JSON.stringify({ error: "Refund ID is required. Enter the refund ID from the payment gateway." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabase = createClient(SUPABASE_URL(), SERVICE_ROLE_KEY());

    // Internal (service-key) callers may refund without an admin session; the
    // refund is attributed to "System". Admin calls require the admin id.
    let admin: { id: string; full_name: string } | null = null;
    if (adminId) {
      const { data: adminRow } = await supabase
        .from("admin_users")
        .select("id, full_name")
        .eq("id", adminId)
        .maybeSingle();
      admin = adminRow ?? null;
    } else if (!internal) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: payment } = await supabase
      .from("payments")
      .select("*")
      .eq("id", paymentId)
      .maybeSingle();

    if (!payment) {
      return new Response(
        JSON.stringify({ error: "Payment not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (NON_REFUNDABLE_STATUSES.has(payment.status)) {
      return new Response(
        JSON.stringify({ error: `Payment is already ${payment.status} and cannot be refunded` }),
        { status: 422, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const refundRef = `RFND-${payment.payment_reference}`;

    // Internal system callers (e.g. card-verification rejection) have no
    // admin-entered refund ID; record a system reference instead.
    if (!gatewayRefundId) gatewayRefundId = `SYS-${payment.payment_reference}`;

    // Mark payment as refunded
    await supabase
      .from("payments")
      .update({
        status: "refunded",
        updated_at: new Date().toISOString(),
      })
      .eq("id", paymentId);

    // Mark any linked merchant_onboarding as rejected
    await supabase
      .from("merchant_onboarding")
      .update({ status: "rejected", updated_at: new Date().toISOString() })
      .eq("payment_id", paymentId)
      .in("status", ["pending", "submitted", "expired"]);

    // Upsert payout record
    const { data: existingPayout } = await supabase
      .from("payouts")
      .select("id")
      .eq("payment_id", paymentId)
      .maybeSingle();

    const bene = payment.beneficiary_details || {};
    let payoutId: string | null = null;

    if (existingPayout) {
      payoutId = existingPayout.id;
      await supabase
        .from("payouts")
        .update({
          status: "refunded",
          refund_reason: `Refunded by admin. Refund ID: ${gatewayRefundId}`,
          refunded_by: adminId,
          refunded_at: new Date().toISOString(),
          gateway_transaction_id: gatewayRefundId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingPayout.id);
    } else {
      const { data: newPayout } = await supabase
        .from("payouts")
        .insert({
          user_id: payment.user_id,
          beneficiary_id: payment.beneficiary_id,
          payment_id: paymentId,
          payment_gateway_id: payment.payment_gateway_id,
          amount: payment.amount,
          charges: 0,
          gst: 0,
          total_deduction: 0,
          net_amount: payment.amount,
          payout_reference: refundRef,
          transfer_type: "IMPS",
          account_number: bene.bank_account || "",
          ifsc_code: bene.ifsc || "",
          account_holder_name: bene.full_name || "",
          bank_name: bene.bank_name || "",
          status: "refunded",
          gateway_transaction_id: gatewayRefundId,
          gateway_environment: payment.gateway_environment,
          payout_type: "admin",
          refund_reason: `Refunded by admin. Refund ID: ${gatewayRefundId}`,
          refunded_by: adminId,
          refunded_at: new Date().toISOString(),
          ip_address: "admin",
        })
        .select("id")
        .maybeSingle();
      payoutId = newPayout?.id ?? null;
    }

    // Record in refund_transactions for audit trail
    await supabase.from("refund_transactions").insert({
      payment_id: paymentId,
      payout_id: payoutId,
      admin_id: adminId ?? null,
      gateway_id: payment.payment_gateway_id,
      gateway_name: payment.payment_option_name ?? "manual",
      refund_reference: refundRef,
      gateway_refund_id: gatewayRefundId,
      amount: parseFloat(String(payment.amount)),
      status: "processed",
      refund_type: "manual",
      gateway_settlement_status: payment.gateway_settlement_status,
      initiated_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
    }).then(() => {}).catch((e: any) => console.error("refund_transactions insert error:", e));

    // Audit log
    await supabase.from("payment_logs").insert({
      payment_id: paymentId,
      status: "refunded",
      message: `Admin recorded manual refund. Refund ID: ${gatewayRefundId}. Amount: ${fmt(payment.amount)}.`,
      metadata: {
        admin_id: adminId ?? null,
        admin_name: admin?.full_name ?? "System",
        refund_id: gatewayRefundId,
        refund_amount: payment.amount,
        refund_type: "manual",
        source: "admin_manual_refund",
      },
    });

    EdgeRuntime.waitUntil(sendNotifications(supabase, payment, gatewayRefundId));

    return new Response(
      JSON.stringify({
        success: true,
        message: `Refund of ${fmt(payment.amount)} recorded successfully. Refund ID: ${gatewayRefundId}`,
        refund_id: gatewayRefundId,
        refund_reference: refundRef,
        refund_type: "manual",
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    console.error("admin-gateway-refund error:", err);
    return new Response(
      JSON.stringify({ error: "An unexpected error occurred" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
