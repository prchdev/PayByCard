import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { serveAdmin } from "../_shared/session.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

const SUPABASE_URL = () => Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = () => Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_KEY = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;


// ─── Helpers ──────────────────────────────────────────────────────────────────

async function generateInvoicePdf(paymentId: string, invoiceType: "settlement" | "refund"): Promise<string | null> {
  try {
    const res = await fetch(`${SUPABASE_URL()}/functions/v1/generate-invoice-html`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${SUPABASE_ANON_KEY()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ payment_id: paymentId, invoice_type: invoiceType }),
    });
    const data = await res.json();
    return data.html_base64 ?? null;
  } catch (err) {
    console.error("Invoice generation error:", err);
    return null;
  }
}

async function sendSettledSms(
  supabase: any,
  payment: any,
  confirmedAmount: number | string,
) {
  try {
    const { data: senderUser } = await supabase
      .from("users")
      .select("mobile_number, first_name, last_name")
      .eq("id", payment.user_id)
      .maybeSingle();
    const mobile = senderUser?.mobile_number;
    if (!mobile) return;
    const senderName = senderUser
      ? `${senderUser.first_name || ""} ${senderUser.last_name || ""}`.trim()
      : "Customer";
    const categoryName =
      payment.category_details?.category_name ||
      payment.selected_payment_option?.card_type ||
      "Payment";
    const beneficiaryDetails = payment.beneficiary_details || payment.beneficiaries || {};
    const beneficiaryName = beneficiaryDetails.full_name || "Beneficiary";
    await fetch(`${SUPABASE_URL()}/functions/v1/send-sms`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${SUPABASE_SERVICE_KEY()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        mobile,
        message: "",
        message_type: "payment_settled",
        variables: {
          var1: categoryName,
          var2: parseFloat(String(confirmedAmount)).toFixed(2),
          var3: senderName,
          var4: beneficiaryName,
        },
      }),
    });
  } catch (_) {}
}

async function sendEmail(
  to: string,
  subject: string,
  body: string,
  attachmentBase64?: string | null,
  attachmentFilename?: string,
) {
  try {
    await fetch(`${SUPABASE_URL()}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${SUPABASE_ANON_KEY()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to, subject, body, body_type: "html", use_template: true,
        ...(attachmentBase64 ? {
          attachment_base64: attachmentBase64,
          attachment_filename: attachmentFilename || "invoice.pdf",
          attachment_content_type: "text/html",
        } : {}),
      }),
    });
  } catch (_) {}
}

function fmt(amount: number | string): string {
  return `₹${parseFloat(String(amount)).toFixed(2)}`;
}

// ─── Main handler ─────────────────────────────────────────────────────────────

serveAdmin(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const {
      adminId,
      payoutId,
      paymentId,
      action,
      payout_date,
      payout_reference_number,
      payout_confirmed_amount,
      refund_reason,
      refund_id,
      is_payment_record,
    } = await req.json();

    if (!adminId || !action) {
      return new Response(
        JSON.stringify({ error: "Missing required fields" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!["confirm", "refund"].includes(action)) {
      return new Response(
        JSON.stringify({ error: "Invalid action" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: admin } = await supabase
      .from("admin_users")
      .select("id, full_name")
      .eq("id", adminId)
      .maybeSingle();

    if (!admin) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Resolve the actual payment record
    let payment: any = null;
    let existingPayoutId: string | null = null;

    if (is_payment_record && paymentId) {
      const { data: p } = await supabase
        .from("payments")
        .select("*, payment_gateway_settings(*), beneficiaries(*)")
        .eq("id", paymentId)
        .maybeSingle();
      payment = p;
    } else if (payoutId) {
      const { data: payout } = await supabase
        .from("payouts")
        .select("*, payments(*)")
        .eq("id", payoutId)
        .maybeSingle();

      if (!payout) {
        return new Response(
          JSON.stringify({ error: "Payout not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      existingPayoutId = payout.id;

      if (payout.payment_id) {
        const { data: p } = await supabase
          .from("payments")
          .select("*, payment_gateway_settings(*), beneficiaries(*)")
          .eq("id", payout.payment_id)
          .maybeSingle();
        payment = p;
      }
    }

    if (!payment) {
      return new Response(
        JSON.stringify({ error: "Payment not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const date = new Date();
    const dateStr = date.toISOString().slice(0, 10).replace(/-/g, "");
    const rand = Math.floor(Math.random() * 1000000).toString().padStart(6, "0");
    const newPayoutRef = `POUT-${dateStr}-${rand}`;

    if (action === "confirm") {
      if (!payout_date || !payout_reference_number || !payout_confirmed_amount) {
        return new Response(
          JSON.stringify({ error: "Payout date, reference number, and amount are required" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (existingPayoutId) {
        await supabase
          .from("payouts")
          .update({
            status: "completed",
            payout_date,
            payout_reference_number,
            payout_confirmed_amount: Number(payout_confirmed_amount),
            payout_confirmed_by: adminId,
            payout_confirmed_at: new Date().toISOString(),
            completed_at: new Date().toISOString(),
            utr_number: payout_reference_number,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existingPayoutId);
      } else {
        const beneficiary = payment.beneficiaries;
        await supabase.from("payouts").insert({
          user_id: payment.user_id,
          payment_id: payment.id,
          beneficiary_id: payment.beneficiary_id,
          payment_gateway_id: payment.payment_gateway_id,
          amount: payment.amount,
          charges: 0,
          gst: 0,
          total_deduction: 0,
          net_amount: payment.amount,
          payout_reference: newPayoutRef,
          transfer_type: "IMPS",
          account_number: beneficiary?.bank_account || "",
          ifsc_code: beneficiary?.ifsc || "",
          account_holder_name: beneficiary?.full_name || "",
          bank_name: beneficiary?.bank_name || "",
          gateway_environment: payment.gateway_environment,
          status: "completed",
          payout_date,
          payout_reference_number,
          payout_confirmed_amount: Number(payout_confirmed_amount),
          payout_confirmed_by: adminId,
          payout_confirmed_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
          utr_number: payout_reference_number,
          ip_address: "admin",
        });
      }

      await supabase
        .from("payments")
        .update({ status: "completed", completed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", payment.id);

      await supabase.from("payment_logs").insert({
        payment_id: payment.id,
        status: "completed",
        message: `Manual payout confirmed by admin. UTR: ${payout_reference_number}, Amount: ${payout_confirmed_amount}`,
        metadata: { admin_id: adminId, payout_date, payout_reference_number, payout_confirmed_amount },
      });

      EdgeRuntime.waitUntil((async () => {
        const [senderRes, beneficiaryDetails] = await Promise.all([
          supabase.from("users").select("first_name, last_name, email").eq("id", payment.user_id).maybeSingle(),
          Promise.resolve(payment.beneficiary_details || payment.beneficiaries || {}),
        ]);
        const senderName = senderRes.data ? `${senderRes.data.first_name} ${senderRes.data.last_name}`.trim() : "Customer";
        const senderEmail = senderRes.data?.email;
        const receiverName = beneficiaryDetails?.full_name || "Beneficiary";
        const receiverEmail = beneficiaryDetails?.email;

        const invoiceBase64 = await generateInvoicePdf(payment.id, "settlement");
        const invoiceFilename = `invoice-${payment.payment_reference || "txn"}.html`;

        const receiptRows = `
          <table style="width:100%;border-collapse:collapse;background:#f9fafb;border-radius:8px;overflow:hidden;margin:16px 0;">
            <tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;">Transaction Reference</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;font-size:14px;text-align:right;">${payment.payment_reference}</td></tr>
            <tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;">Amount Transferred</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;font-size:14px;text-align:right;">${fmt(payout_confirmed_amount)}</td></tr>
            <tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;">Payout Reference</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;font-size:14px;text-align:right;">${payout_reference_number}</td></tr>
            <tr><td style="padding:8px 12px;color:#6b7280;font-size:14px;">Payout Date</td><td style="padding:8px 12px;font-weight:600;color:#111827;font-size:14px;text-align:right;">${payout_date}</td></tr>
          </table>`;

        if (senderEmail) {
          await sendEmail(
            senderEmail,
            `Transaction Completed – Ref: ${payment.payment_reference}`,
            `<p>Dear ${senderName},</p><p>Your payment has been completed and funds have been transferred to the beneficiary.</p>${receiptRows}${invoiceBase64 ? `<p style="color:#6b7280;font-size:13px;margin-top:8px;">Invoice copy is attached to this email.</p>` : ""}<p style="color:#6b7280;font-size:13px;">Contact support for any queries.</p>`,
            invoiceBase64,
            invoiceFilename,
          );
        }
        if (receiverEmail) {
          await sendEmail(
            receiverEmail,
            `Payment Received – Ref: ${payment.payment_reference}`,
            `<p>Dear ${receiverName},</p><p>The payment to your bank account has been completed successfully.</p>${receiptRows}<p><strong>Sent by:</strong> ${senderName}</p>${invoiceBase64 ? `<p style="color:#6b7280;font-size:13px;margin-top:8px;">Invoice copy is attached to this email.</p>` : ""}<p style="color:#6b7280;font-size:13px;">Contact support if you have any concerns.</p>`,
            invoiceBase64,
            invoiceFilename,
          );
        }
        await sendSettledSms(supabase, payment, payout_confirmed_amount);
      })());

      return new Response(
        JSON.stringify({ success: true, message: "Payout confirmed successfully" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "refund") {
      // Manual refund: the admin initiates the refund in the gateway dashboard
      // and enters the refund ID here. No gateway API is called.
      const reason = refund_reason || "Refunded by admin";
      const gatewayRefundId = (refund_id ?? "").trim();

      if (!gatewayRefundId) {
        return new Response(
          JSON.stringify({ error: "Refund ID is required. Enter the refund ID from the payment gateway." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (existingPayoutId) {
        await supabase
          .from("payouts")
          .update({
            status: "refunded",
            refund_reason: reason,
            refunded_by: adminId,
            refunded_at: new Date().toISOString(),
            gateway_transaction_id: gatewayRefundId,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existingPayoutId);
      }

      await supabase
        .from("payments")
        .update({ status: "refunded", updated_at: new Date().toISOString() })
        .eq("id", payment.id);

      await supabase.from("payment_logs").insert({
        payment_id: payment.id,
        status: "refunded",
        message: `Payout refunded by admin (manual). Refund ID: ${gatewayRefundId}. Reason: ${reason}`,
        metadata: { admin_id: adminId, refund_reason: reason, refund_id: gatewayRefundId, refund_type: "manual" },
      });

      EdgeRuntime.waitUntil((async () => {
        const { data: senderRes } = await supabase
          .from("users")
          .select("first_name, last_name, email")
          .eq("id", payment.user_id)
          .maybeSingle();
        const senderName = senderRes ? `${senderRes.first_name} ${senderRes.last_name}`.trim() : "Customer";
        const senderEmail = senderRes?.email;

        const invoiceBase64 = await generateInvoicePdf(payment.id, "refund");
        const invoiceFilename = `invoice-${payment.payment_reference || "txn"}.html`;

        const refundTable = `
          <table style="width:100%;border-collapse:collapse;background:#f9fafb;border-radius:8px;overflow:hidden;margin:16px 0;">
            <tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;">Transaction Reference</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;font-size:14px;text-align:right;">${payment.payment_reference}</td></tr>
            <tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;">Refund Amount</td><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#111827;font-size:14px;text-align:right;">${fmt(payment.amount)}</td></tr>
            <tr><td style="padding:8px 12px;color:#6b7280;font-size:14px;">Reason</td><td style="padding:8px 12px;font-weight:600;color:#111827;font-size:14px;text-align:right;">${reason}</td></tr>
          </table>`;

        if (senderEmail) {
          await sendEmail(
            senderEmail,
            `Refund Processed – Ref: ${payment.payment_reference}`,
            `<p>Dear ${senderName},</p><p>The payment has been refunded. The amount will be returned to your source account.</p>${refundTable}${invoiceBase64 ? `<p style="color:#6b7280;font-size:13px;margin-top:8px;">Refund invoice is attached to this email.</p>` : ""}<p style="color:#6b7280;font-size:13px;">Contact support for any queries.</p>`,
            invoiceBase64,
            invoiceFilename,
          );
        }
      })());

      return new Response(
        JSON.stringify({ success: true, message: "Payout refunded successfully" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ error: "Unknown action" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});


