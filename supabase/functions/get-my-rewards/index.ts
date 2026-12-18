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

    const [rewardsRes, settingsRes] = await Promise.all([
      supabase
        .from("user_rewards")
        .select("id, type, purpose, amount, status, received_on, expiry_date, redeemed_at, redeem_batch_id")
        .eq("user_id", userId)
        .order("received_on", { ascending: false })
        .limit(500),
      supabase
        .from("rewards_settings")
        .select("redeem_enabled, min_redeem_amount, welcome_enabled, referral_enabled")
        .eq("id", "singleton")
        .maybeSingle(),
    ]);

    if (rewardsRes.error) {
      return new Response(JSON.stringify({ error: "Failed to load rewards" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const rewards = rewardsRes.data || [];
    const settings = settingsRes.data;

    const active = rewards.filter((r: any) => r.status === "active");
    const activeTotal = active.reduce((sum: number, r: any) => sum + Number(r.amount), 0);

    const canRedeem = !!settings?.redeem_enabled && activeTotal >= Number(settings?.min_redeem_amount ?? 0);

    // Group redeemed rewards by batch so a single redemption shows as one row.
    const redemptionRows: any[] = [];
    const batchMap = new Map<string, any>();
    for (const r of rewards.filter((x: any) => x.status === "redeemed")) {
      const key = r.redeem_batch_id || r.id;
      const existing = batchMap.get(key);
      if (existing) {
        existing.amount = Number(existing.amount) + Number(r.amount);
        existing.count = (existing.count || 1) + 1;
      } else {
        batchMap.set(key, {
          id: r.id,
          amount: Number(r.amount),
          count: 1,
          received_on: r.received_on,
          redeemed_at: r.redeemed_at,
          redeem_batch_id: r.redeem_batch_id,
          type: r.type,
          purpose: r.purpose,
        });
        redemptionRows.push(batchMap.get(key));
      }
    }

    return new Response(
      JSON.stringify({
        totals: {
          activeCount: active.length,
          activeTotal,
          expiredCount: rewards.filter((r: any) => r.status === "expired").length,
          expiredTotal: rewards.filter((r: any) => r.status === "expired").reduce((s: number, r: any) => s + Number(r.amount), 0),
          redeemedCount: redemptionRows.length,
          redeemedTotal: redemptionRows.reduce((s: number, r: any) => s + r.amount, 0),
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
            id: r.id, amount: Number(r.amount), purpose: r.purpose, type: r.type,
            receivedOn: r.received_on, expiryDate: r.expiry_date,
          })),
          expired: rewards
            .filter((r: any) => r.status === "expired")
            .map((r: any) => ({
              id: r.id, amount: Number(r.amount), purpose: r.purpose, type: r.type,
              receivedOn: r.received_on, expiryDate: r.expiry_date,
            })),
          redemption: redemptionRows
            .sort((a: any, b: any) => new Date(b.redeemed_at || 0).getTime() - new Date(a.redeemed_at || 0).getTime())
            .map((r: any) => ({
              id: r.id, amount: r.amount, purpose: r.purpose, type: r.type, count: r.count,
              receivedOn: r.received_on, redeemedAt: r.redeemed_at,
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
