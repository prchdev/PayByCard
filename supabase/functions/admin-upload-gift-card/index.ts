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
      .select("id, user_id, status")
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

    return json({ success: true }, 200);
  } catch (error) {
    console.error("admin-upload-gift-card error:", error);
    return json({ error: "An unexpected error occurred" }, 500);
  }
});
