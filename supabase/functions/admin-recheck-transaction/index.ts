import { createClient } from "npm:@supabase/supabase-js@2.57.4";

import { serveAdmin } from "../_shared/session.ts";
import { decryptGateway, getGatewayEncryptionKey } from "../_shared/gatewayCredentials.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

const RECHECK_WINDOW_DAYS = 10;

async function checkRazorpayStatus(payment: any, gateway: any, isTestMode: boolean) {
  const baseUrl = "https://api.razorpay.com/v1";
  const keyId = isTestMode ? gateway.test_api_key : gateway.production_api_key;
  const keySecret = isTestMode ? gateway.test_api_secret : gateway.production_api_secret;
  const auth = btoa(`${keyId}:${keySecret}`);
  const headers = { Authorization: `Basic ${auth}` };

  async function resolveOrder(orderId: string) {
    const orderRes = await fetch(`${baseUrl}/orders/${orderId}`, { headers });
    if (!orderRes.ok) throw new Error(`Razorpay order lookup failed (HTTP ${orderRes.status})`);
    const order = await orderRes.json();

    if (order.status === "paid") {
      const pmtRes = await fetch(`${baseUrl}/orders/${orderId}/payments`, { headers });
      const pmtData = await pmtRes.json();
      const payments: any[] = pmtData.items || [];
      const captured = payments.find((p: any) => p.status === "captured");
      const authorized = payments.find((p: any) => p.status === "authorized");
      const latest = captured || authorized || payments[0];
      return {
        status: "completed" as const,
        transaction_id: latest?.id ?? orderId,
        gateway_response: { order, payment: latest ?? null },
      };
    }

    if (order.status === "attempted") {
      const pmtRes = await fetch(`${baseUrl}/orders/${orderId}/payments`, { headers });
      const pmtData = await pmtRes.json();
      const payments: any[] = pmtData.items || [];
      const captured = payments.find((p: any) => p.status === "captured");
      const authorized = payments.find((p: any) => p.status === "authorized");
      if (captured || authorized) {
        const latest = captured || authorized;
        return {
          status: (captured ? "completed" : "processing") as "completed" | "processing",
          transaction_id: latest?.id ?? orderId,
          gateway_response: { order, payment: latest, payments },
        };
      }
      const allFailed = payments.length > 0 && payments.every((p: any) => p.status === "failed");
      return {
        status: (allFailed ? "failed" : "processing") as "failed" | "processing",
        transaction_id: orderId,
        gateway_response: { order, payments },
      };
    }

    return {
      status: "cancelled" as const,
      transaction_id: orderId,
      gateway_response: { order, reason: "Checkout closed by user without payment attempt" },
    };
  }

  if (payment.gateway_transaction_id?.startsWith("order_")) {
    return resolveOrder(payment.gateway_transaction_id);
  }

  if (payment.gateway_transaction_id?.startsWith("pay_")) {
    const res = await fetch(`${baseUrl}/payments/${payment.gateway_transaction_id}`, { headers });
    if (!res.ok) throw new Error(`Razorpay payment lookup failed (HTTP ${res.status})`);
    const data = await res.json();
    const status =
      data.status === "captured" ? "completed" :
      data.status === "authorized" ? "processing" :
      data.status === "failed" ? "failed" :
      "pending";
    return { status, transaction_id: data.id ?? null, gateway_response: data };
  }

  const res = await fetch(
    `${baseUrl}/orders?receipt=${encodeURIComponent(payment.payment_reference)}&count=5`,
    { headers }
  );
  if (!res.ok) throw new Error(`Razorpay order search failed (HTTP ${res.status})`);
  const data = await res.json();
  const orders: any[] = data.items || [];

  if (orders.length === 0) {
    return { status: "pending" as const, transaction_id: null, gateway_response: {} };
  }

  return resolveOrder(orders[0].id);
}

serveAdmin(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabase = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const body = await req.json().catch(() => ({}));
    const paymentId = body.paymentId;

    if (!paymentId) {
      return new Response(
        JSON.stringify({ error: "Payment ID is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: payment, error: paymentError } = await supabase
      .from("payments")
      .select("*, payment_gateway_settings(*)")
      .eq("id", paymentId)
      .maybeSingle();

    if (paymentError || !payment) {
      return new Response(
        JSON.stringify({ error: "Payment not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Recheck covers failed AND cancelled ("checkout closed") transactions —
    // gateway capture can land after the browser reported either, losing real money.
    if (payment.status !== "failed" && payment.status !== "cancelled") {
      return new Response(
        JSON.stringify({ error: "Only failed or cancelled transactions can be rechecked" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const ageDays = (Date.now() - new Date(payment.created_at).getTime()) / 86_400_000;
    if (ageDays > RECHECK_WINDOW_DAYS) {
      return new Response(
        JSON.stringify({ error: `Recheck is only available for transactions from the past ${RECHECK_WINDOW_DAYS} days` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const gatewayName = payment.payment_gateway_settings?.gateway_name?.toLowerCase();
    if (gatewayName !== "razorpay") {
      return new Response(
        JSON.stringify({ error: `Recheck is currently only available for Razorpay transactions (this one used ${payment.payment_gateway_settings?.gateway_name || "unknown"})` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const encryptionKey = await getGatewayEncryptionKey(supabase);
    const gateway = await decryptGateway(payment.payment_gateway_settings, encryptionKey);
    const isTestMode = payment.gateway_environment === "test";

    const statusResult = await checkRazorpayStatus(payment, gateway, isTestMode);

    if (statusResult.status === "completed") {
      // Delegate to save-transaction-status so KYC checks, payout mode, settlement
      // resolution, and notifications are all applied consistently with the normal
      // success pipeline.
      const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
      const saveRes = await fetch(`${supabaseUrl}/functions/v1/save-transaction-status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({
          userId: payment.user_id,
          paymentId,
          transactionReference: payment.payment_reference,
          status: "completed",
          amount: payment.total_amount || payment.amount,
          gatewayResponse: statusResult.gateway_response,
          gatewayTransactionId: statusResult.transaction_id || payment.gateway_transaction_id,
          gatewayName: gateway?.gateway_name,
        }),
      });
      if (!saveRes.ok) {
        const errText = await saveRes.text();
        console.error("save-transaction-status failed:", errText.slice(0, 500));
        throw new Error("Transaction verified as successful at Razorpay, but the settlement update failed. Please try again or contact support.");
      }

      await supabase.from("payment_logs").insert({
        payment_id: paymentId,
        status: "completed",
        message: `Admin recheck: Razorpay confirmed the payment was successful (was ${payment.status}); routed through the normal settlement flow`,
        metadata: statusResult.gateway_response,
      });

      return new Response(
        JSON.stringify({
          success: true,
          newStatus: "completed",
          message: "Razorpay confirms this payment was successful. It has been marked completed and moved into the normal settlement flow.",
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    await supabase.from("payment_logs").insert({
      payment_id: paymentId,
      status: payment.status,
      message: `Admin recheck: Razorpay reports status "${statusResult.status}" — no change made`,
      metadata: statusResult.gateway_response,
    });

    const messages: Record<string, string> = {
      failed: "Razorpay still reports this transaction as failed. No change was made.",
      processing: "Razorpay reports this payment is still in progress, not settled. No change was made.",
      pending: "Razorpay has no completed payment for this reference yet. No change was made.",
      cancelled: "Razorpay shows this order was never paid (checkout closed without payment). No change was made.",
    } as Record<string, string>;

    return new Response(
      JSON.stringify({
        success: true,
        newStatus: statusResult.status,
        message: messages[statusResult.status] || `Razorpay status: ${statusResult.status}. No change was made.`,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    console.error("Admin recheck transaction error:", error);
    return new Response(
      JSON.stringify({ success: false, error: error?.message || "Could not verify the transaction with Razorpay. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
