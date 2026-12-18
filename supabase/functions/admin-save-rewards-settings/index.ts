import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

import { serveAdmin } from "../_shared/session.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

serveAdmin(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const adminId = body.adminId;
    if (!adminId) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: admin } = await supabase
      .from("admin_users")
      .select("id, is_active")
      .eq("id", adminId)
      .maybeSingle();

    if (!admin || !admin.is_active) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const s = body.settings || {};

    // ── Validate every field server-side; never trust the client ──────────────
    const errors: string[] = [];

    const welcomeAmount = num(s.welcome_amount);
    const welcomeExpiryDays = num(s.welcome_expiry_days);
    if (!Number.isInteger(welcomeExpiryDays) || (welcomeExpiryDays as number) < 1 || (welcomeExpiryDays as number) > 3650) {
      errors.push("Welcome Reward Expiry Days must be a whole number between 1 and 3650.");
    }
    if (welcomeAmount === null || (welcomeAmount as number) < 0) {
      errors.push("Welcome Reward Amount must be zero or more.");
    }

    const referralPercentage = num(s.referral_percentage);
    const referralMin = num(s.referral_min_transaction);
    const referralMax = s.referral_max_transaction === null || s.referral_max_transaction === "" ? null : num(s.referral_max_transaction);
    const referralMaxReward = s.referral_max_reward_per_transaction === null || s.referral_max_reward_per_transaction === "" ? null : num(s.referral_max_reward_per_transaction);
    const referralExpiryDays = num(s.referral_expiry_days);

    if (referralPercentage === null || (referralPercentage as number) < 0 || (referralPercentage as number) > 100) {
      errors.push("Reward Percentage must be between 0 and 100.");
    }
    if (referralMin === null || (referralMin as number) < 0) {
      errors.push("Minimum Transaction Amount must be zero or more.");
    }
    if (referralMax !== null && (referralMax as number) < 0) {
      errors.push("Maximum Transaction Amount must be zero or more.");
    }
    if (referralMin !== null && referralMax !== null && (referralMax as number) < (referralMin as number)) {
      errors.push("Maximum Transaction Amount cannot be less than Minimum Transaction Amount.");
    }
    if (referralMaxReward !== null && (referralMaxReward as number) < 0) {
      errors.push("Maximum Reward Per Transaction must be zero or more.");
    }
    if (!Number.isInteger(referralExpiryDays) || (referralExpiryDays as number) < 1 || (referralExpiryDays as number) > 3650) {
      errors.push("Referral Reward Expiry Days must be a whole number between 1 and 3650.");
    }
    if (!["first_eligible_transaction", "every_eligible_transaction"].includes(s.referral_frequency)) {
      errors.push("Invalid Reward Frequency.");
    }
    if (!["transaction_amount", "platform_fees"].includes(s.referral_basis)) {
      errors.push("Invalid Calculation Basis.");
    }

    const minRedeemAmount = num(s.min_redeem_amount);
    if (minRedeemAmount === null || (minRedeemAmount as number) < 0) {
      errors.push("Minimum Redeem Amount must be zero or more.");
    }

    // Payment options must be a list of known payment option names.
    let paymentOptions: string[] = [];
    if (Array.isArray(s.referral_payment_options)) {
      paymentOptions = s.referral_payment_options.map(String);
      if (paymentOptions.length > 0) {
        const { data: known } = await supabase
          .from("payment_options")
          .select("category_name");
        const knownSet = new Set((known || []).map((k: any) => k.category_name));
        const unknown = paymentOptions.filter((o) => !knownSet.has(o));
        if (unknown.length > 0) {
          errors.push("Unknown payment option selected.");
        }
      }
    } else {
      errors.push("Invalid payment options list.");
    }

    if (errors.length > 0) {
      return new Response(JSON.stringify({ error: errors[0], errors }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { error: updateError } = await supabase
      .from("rewards_settings")
      .update({
        welcome_enabled: !!s.welcome_enabled,
        welcome_amount: welcomeAmount,
        welcome_expiry_days: welcomeExpiryDays,
        referral_enabled: !!s.referral_enabled,
        referral_frequency: s.referral_frequency,
        referral_basis: s.referral_basis,
        referral_percentage: referralPercentage,
        referral_min_transaction: referralMin,
        referral_max_transaction: referralMax,
        referral_max_reward_per_transaction: referralMaxReward,
        referral_expiry_days: referralExpiryDays,
        referral_payment_options: paymentOptions,
        redeem_enabled: !!s.redeem_enabled,
        min_redeem_amount: minRedeemAmount,
        updated_by_admin_id: adminId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", "singleton");

    if (updateError) {
      return new Response(JSON.stringify({ error: "Failed to save rewards settings" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("admin-save-rewards-settings error:", error);
    return new Response(
      JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
