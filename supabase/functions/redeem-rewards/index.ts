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

    // The session wrapper has already rejected disabled/restricted accounts.
    // Re-verify here as defence in depth so a race can never redeem.
    const { data: userRow } = await supabase
      .from("users")
      .select("id, is_disabled, is_restricted")
      .eq("id", userId)
      .maybeSingle();

    if (!userRow || userRow.is_disabled || userRow.is_restricted) {
      return new Response(
        JSON.stringify({ error: "Your account cannot redeem rewards. Please contact support.", code: "ACCOUNT_RESTRICTED" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Fresh settings read — never cache redemption rules.
    const { data: settings } = await supabase
      .from("rewards_settings")
      .select("redeem_enabled, min_redeem_amount")
      .eq("id", "singleton")
      .maybeSingle();

    if (!settings?.redeem_enabled) {
      return new Response(
        JSON.stringify({ error: "Redemption is currently disabled. Please try again later." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const nowIso = new Date().toISOString();

    // Flip expired rewards first so they can never be redeemed.
    await supabase
      .from("user_rewards")
      .update({ status: "expired" })
      .eq("user_id", userId)
      .eq("status", "active")
      .lt("expiry_date", nowIso);

    const { data: activeRewards, error: fetchErr } = await supabase
      .from("user_rewards")
      .select("id, amount")
      .eq("user_id", userId)
      .eq("status", "active");

    if (fetchErr) {
      return new Response(JSON.stringify({ error: "Failed to load rewards" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const activeTotal = (activeRewards || []).reduce((s: number, r: any) => s + Number(r.amount), 0);
    const minRedeem = Number(settings.min_redeem_amount ?? 0);

    if (activeTotal < minRedeem) {
      return new Response(
        JSON.stringify({ error: `You need at least ₹${minRedeem.toLocaleString("en-IN")} in active rewards to redeem.` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Claim atomically: only rows still active are updated. Concurrent requests
    // cannot double-redeem because the second run's update matches zero rows.
    const batchId = crypto.randomUUID();
    const rewardIds = (activeRewards || []).map((r: any) => r.id);

    const { data: claimed, error: claimErr } = await supabase
      .from("user_rewards")
      .update({
        status: "redeemed",
        redeemed_at: nowIso,
        redeem_batch_id: batchId,
      })
      .eq("user_id", userId)
      .eq("status", "active")
      .in("id", rewardIds)
      .select("id, amount");

    if (claimErr || !claimed || claimed.length === 0) {
      return new Response(
        JSON.stringify({ error: "Could not redeem rewards. Please try again." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const redeemedTotal = claimed.reduce((s: number, r: any) => s + Number(r.amount), 0);

    return new Response(
      JSON.stringify({
        success: true,
        redeemedTotal,
        redeemedCount: claimed.length,
        batchId,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("redeem-rewards error:", error);
    return new Response(
      JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
