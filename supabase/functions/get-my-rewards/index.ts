import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

import { serveUser } from "../_shared/session.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

serveUser(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const userId = body.userId;
    if (!userId) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const nowIso = new Date().toISOString();

    // Flip any of this user's active rewards whose expiry has passed. Expired
    // rewards are never re-activated and never lose their row.
    await supabase
      .from("user_rewards")
      .update({ status: "expired" })
      .eq("user_id", userId)
      .eq("status", "active")
      .lt("expiry_date", nowIso);

    const [rewardsRes, settingsRes, redemptionsRes] = await Promise.all([
      supabase
        .from("user_rewards")
        .select("id, type, purpose, amount, used_amount, status, received_on, expiry_date, redeemed_at, redeem_batch_id, gift_card_details, gift_card_delivered_at")
        .eq("user_id", userId)
        .order("received_on", { ascending: false })
        .limit(500),
      supabase
        .from("rewards_settings")
        .select("redeem_enabled, min_redeem_amount, welcome_enabled, referral_enabled")
        .eq("id", "singleton")
        .maybeSingle(),
      supabase
        .from("reward_redemptions")
        .select("id, amount, status, gift_card_details, gift_card_delivered_at, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(200),
    ]);

    if (rewardsRes.error) {
      return new Response(JSON.stringify({ error: "Failed to load rewards" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const rewards = rewardsRes.data || [];
    const settings = settingsRes.data;
    const redemptions = redemptionsRes.data || [];

    const active = rewards.filter((r: any) => r.status === "active");
    // Only the un-consumed part of a partially used reward counts as balance.
    const activeTotal = active.reduce(
      (sum: number, r: any) => sum + Math.max(0, Number(r.amount) - Number(r.used_amount ?? 0)),
      0
    );

    const canRedeem = !!settings?.redeem_enabled && activeTotal >= Number(settings?.min_redeem_amount ?? 0);

    const expired = rewards.filter((x: any) => x.status === "expired");
    const used = rewards.filter((x: any) => x.status === "used");
    const claimedCount = expired.length + used.length;
    const claimedTotal =
      expired.reduce((s: number, x: any) => s + Number(x.amount), 0) +
      used.reduce((s: number, x: any) => s + Number(x.amount), 0);

    return new Response(
      JSON.stringify({
        totals: {
          activeCount: active.length,
          activeTotal,
          claimedCount,
          claimedTotal,
          // Kept for backwards compatibility with the admin summary page.
          expiredCount: expired.length,
          expiredTotal: expired.reduce((s: number, r: any) => s + Number(r.amount), 0),
          redeemedCount: redemptions.length,
          redeemedTotal: redemptions.reduce((s: number, r: any) => s + Number(r.amount), 0),
        },
        redeem: settings
          ? {
              enabled: !!settings.redeem_enabled,
              minRedeemAmount: Number(settings.min_redeem_amount ?? 0),
              canRedeem,
            }
          : { enabled: false, minRedeemAmount: 0, canRedeem: false },
        rewards: {
          active: active.map((r: any) => ({
            id: r.id, amount: Math.max(0, Number(r.amount) - Number(r.used_amount ?? 0)),
            purpose: r.purpose, type: r.type,
            receivedOn: r.received_on, expiryDate: r.expiry_date,
          })),
          claimed: [
            ...expired.map((r: any) => ({
              id: r.id, amount: Number(r.amount), purpose: r.purpose, type: r.type,
              receivedOn: r.received_on, expiryDate: r.expiry_date, usedOn: null,
              state: "expired" as const,
            })),
            ...used.map((r: any) => ({
              id: r.id, amount: Number(r.amount), purpose: r.purpose, type: r.type,
              receivedOn: r.received_on, expiryDate: r.expiry_date,
              usedOn: r.redeemed_at || null,
              state: "used" as const,
            })),
          ],
          redemption: redemptions.map((r: any) => ({
            id: r.id, amount: Number(r.amount),
            delivered: r.status === "delivered",
            giftCardDetails: r.gift_card_details || null,
            deliveredAt: r.gift_card_delivered_at || null,
            receivedOn: r.created_at,
            redeemedAt: r.created_at,
          })),
        },
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("get-my-rewards error:", error);
    return new Response(
      JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
