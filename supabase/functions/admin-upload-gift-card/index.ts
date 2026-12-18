import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

import { serveAdmin } from "../_shared/session.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function sendGiftCardEmail(
  to: string,
  firstName: string,
  amount: number,
  giftCardDetails: string,
  deliveredOn: string
): Promise<void> {
  const escapedDetails = giftCardDetails
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\n/g, "<br/>");
  try {
    await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${Deno.env.get("SUPABASE_ANON_KEY")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to,
        subject: "Your Reward Gift Card Has Been Delivered \u2013 PayByCard",
        body: `<p>Dear ${firstName || "User"},</p>
          <p>Your reward gift card has been delivered.</p>
          <p><strong>Redeemed Amount:</strong> \u20b9${amount.toFixed(2)}<br/>
          <strong>Delivered On:</strong> ${deliveredOn}</p>
          <p><strong>Gift Card Details:</strong><br/>${escapedDetails}</p>
          <p>You can also view these details anytime under My Rewards \u2192 Redemption in your dashboard.</p>`,
        body_type: "html",
        use_template: true,
      }),
    });
  } catch (e) {
    console.error("Gift card email send error:", e);
  }
}

// Admin uploads gift card details for one redemption. Marks the redemption
// delivered and mirrors the gift card details onto the consumed reward rows
// so the user sees them in their redemption history.
serveAdmin(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const redemptionId = typeof body.redemptionId === "string" ? body.redemptionId : "";
    const giftCardDetails = typeof body.giftCardDetails === "string" ? body.giftCardDetails.trim() : "";

    if (!redemptionId) return json({ error: "Missing redemption id" }, 400);
    if (!giftCardDetails) return json({ error: "Please enter the gift card details." }, 400);
    if (giftCardDetails.length > 2000) return json({ error: "Gift card details are too long (max 2,000 characters)." }, 400);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const nowIso = new Date().toISOString();

    const { data: redemption } = await supabase
      .from("reward_redemptions")
      .select("id, user_id, status, amount")
      .eq("id", redemptionId)
      .maybeSingle();

    if (!redemption) return json({ error: "Redemption not found" }, 404);

    const { error: updErr } = await supabase
      .from("reward_redemptions")
      .update({ status: "delivered", gift_card_details: giftCardDetails, gift_card_delivered_at: nowIso })
      .eq("id", redemptionId);
    if (updErr) return json({ error: "Failed to save gift card details" }, 500);

    // Mirror onto the reward rows consumed by this redemption so the details
    // are visible against each consumed reward in the user's history.
    await supabase
      .from("user_rewards")
      .update({ gift_card_details: giftCardDetails, gift_card_delivered_at: nowIso })
      .eq("redeem_batch_id", redemptionId)
      .eq("user_id", redemption.user_id);

    // Notify the user about the gift card delivery.
    const { data: userRow } = await supabase
      .from("users")
      .select("email, first_name")
      .eq("id", redemption.user_id)
      .maybeSingle();
    if (userRow?.email) {
      await sendGiftCardEmail(
        userRow.email,
        userRow.first_name,
        Number(redemption.amount || 0),
        giftCardDetails,
        new Date(nowIso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })
      );
    }

    return json({ success: true }, 200);
  } catch (error) {
    console.error("admin-upload-gift-card error:", error);
    return json({ error: "An unexpected error occurred" }, 500);
  }
});
