import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

import { isInternalCall } from "../_shared/session.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

// Grant window: sweep handles payments completed within the last 3 days so a
// cron outage never loses rewards, while the unique indexes still prevent any
// double-grant for the same payment.
const LOOKBACK_DAYS = 3;
const REFERRALS_PER_RUN = 100;

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  try {
    await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${Deno.env.get("SUPABASE_ANON_KEY")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ to, subject, body: html, body_type: "html", use_template: true }),
    });
  } catch (e) {
    console.error("Reward email send error:", e);
  }
}

function rewardEmailHtml(firstName: string, purpose: string, amount: number, receivedOn: string, expiryDate: string): string {
  return `<p>Dear ${firstName || "User"},</p>
      <p>You have received a reward in your PayByCard account.</p>
      <p><strong>Amount:</strong> \u20b9${amount.toFixed(2)}<br/>
      <strong>Purpose:</strong> ${purpose}<br/>
      <strong>Date Received:</strong> ${fmtDate(receivedOn)}<br/>
      <strong>Expiry Date:</strong> ${fmtDate(expiryDate)}</p>
      <p>You can redeem this reward from My Rewards in your dashboard before it expires.</p>`;
}

type Settings = {
  welcome_enabled: boolean;
  welcome_amount: number | null;
  welcome_expiry_days: number;
  referral_enabled: boolean;
  referral_frequency: string;
  referral_basis: string;
  referral_percentage: number;
  referral_min_transaction: number;
  referral_max_transaction: number | null;
  referral_max_reward_per_transaction: number | null;
  referral_expiry_days: number;
  referral_payment_options: string[];
};

async function runSweep(): Promise<{ grantedWelcome: number; grantedReferral: number; expired: number; note?: string }> {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  const [settingsRes, welcomeExpiredRes, referralExpiredRes] = await Promise.all([
    supabase.from("rewards_settings").select("*").eq("id", "singleton").maybeSingle(),
    supabase.from("user_rewards").update({ status: "expired" })
      .eq("type", "welcome").eq("status", "active").lt("expiry_date", new Date().toISOString()).select("id"),
    supabase.from("user_rewards").update({ status: "expired" })
      .eq("type", "referral").eq("status", "active").lt("expiry_date", new Date().toISOString()).select("id"),
  ]);

  const expired = ((welcomeExpiredRes.data || []) as any[]).length + ((referralExpiredRes.data || []) as any[]).length;

  const settings = settingsRes.data as Settings | null;
  if (!settings) {
    return { grantedWelcome: 0, grantedReferral: 0, expired, note: "settings_missing" };
  }

  let grantedWelcome = 0;
  let grantedReferral = 0;

  // ── Welcome rewards: users whose KYC became complete recently ──────────────
  if (settings.welcome_enabled && Number(settings.welcome_amount) > 0) {
    const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 3600 * 1000).toISOString();
    const { data: users } = await supabase
      .from("users")
      .select("id, kyc_completed_at, first_name, email")
      .eq("kyc_completed", true)
      .gte("kyc_completed_at", since)
      .limit(REFERRALS_PER_RUN);

    for (const user of users || []) {
      const receivedOn = user.kyc_completed_at || new Date().toISOString();
      const expiry = new Date(new Date(receivedOn).getTime() + settings.welcome_expiry_days * 24 * 3600 * 1000).toISOString();

      const { error: insertErr } = await supabase.from("user_rewards").insert({
        user_id: user.id,
        type: "welcome",
        purpose: "Welcome Reward — KYC verification completed",
        amount: Number(settings.welcome_amount),
        status: new Date(expiry) < new Date() ? "expired" : "active",
        received_on: receivedOn,
        expiry_date: expiry,
      });

      // Unique partial index (one welcome reward per user) makes duplicates
      // impossible; conflicts here mean the reward already exists.
      if (!insertErr) {
        grantedWelcome++;
        if (user.email) {
          await sendEmail(
            user.email,
            "Reward Received \u2013 Welcome Reward",
            rewardEmailHtml(user.first_name, "Welcome Reward \u2014 KYC verification completed", Number(settings.welcome_amount), receivedOn, expiry)
          );
        }
      }
    }
  }

  // ── Referral rewards: completed transactions by referred users ─────────────
  if (settings.referral_enabled && Number(settings.referral_percentage) > 0) {
    const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 3600 * 1000).toISOString();

    const { data: payments } = await supabase
      .from("payments")
      .select("id, user_id, amount, charges, gst, payment_option_name, completed_at, beneficiary_details")
      .eq("status", "completed")
      .gte("completed_at", since)
      .order("completed_at", { ascending: false })
      .limit(REFERRALS_PER_RUN);

    for (const payment of payments || []) {
      // Whose referral is this? The payer's referred_by points at the referrer.
      const { data: payer } = await supabase
        .from("users")
        .select("id, referred_by, first_name, last_name, email")
        .eq("id", payment.user_id)
        .maybeSingle();

      if (!payer?.referred_by) continue;
      if (payer.referred_by === payment.user_id) continue; // self-referral guard

      // Frequency: "first eligible transaction only" — skip if referrer already
      // has any referral reward sourced from this payer.
      if (settings.referral_frequency === "first_eligible_transaction") {
        const { count } = await supabase
          .from("user_rewards")
          .select("id", { count: "exact", head: true })
          .eq("type", "referral")
          .eq("source_referral_user_id", payer.id);
        if ((count || 0) > 0) continue;
      }

      // Payment-option allowlist (empty list = all options eligible).
      if (Array.isArray(settings.referral_payment_options) && settings.referral_payment_options.length > 0) {
        if (!settings.referral_payment_options.includes(payment.payment_option_name)) continue;
      }

      const txnAmount = Number(payment.amount || 0);
      if (txnAmount < Number(settings.referral_min_transaction)) continue;
      if (settings.referral_max_transaction !== null && settings.referral_max_transaction !== undefined && txnAmount > Number(settings.referral_max_transaction)) continue;

      const basis = settings.referral_basis === "platform_fees"
        ? Number(payment.charges || 0) + Number(payment.gst || 0)
        : txnAmount;

      let reward = (basis * Number(settings.referral_percentage)) / 100;
      const maxReward = settings.referral_max_reward_per_transaction;
      if (maxReward !== null && maxReward !== undefined && Number(maxReward) > 0 && reward > Number(maxReward)) {
        reward = Number(maxReward);
      }
      reward = Math.round(reward * 100) / 100;
      if (reward <= 0) continue;

      const receivedOn = payment.completed_at || new Date().toISOString();
      const expiry = new Date(new Date(receivedOn).getTime() + settings.referral_expiry_days * 24 * 3600 * 1000).toISOString();

      const referredName = [payer.first_name, payer.last_name].filter(Boolean).join(" ") || "a referred user";

      const { data: referrer } = await supabase
        .from("users")
        .select("email, first_name")
        .eq("id", payer.referred_by)
        .maybeSingle();

      const { error: insertErr } = await supabase.from("user_rewards").insert({
        user_id: payer.referred_by,
        type: "referral",
        purpose: `Referral Reward — completed transaction by ${referredName}`,
        amount: reward,
        status: "active",
        received_on: receivedOn,
        expiry_date: expiry,
        source_payment_id: payment.id,
        source_referral_user_id: payer.id,
      });

      // The unique index on (type, source_payment_id) makes duplicates
      // impossible even if two cron runs process the same payment.
      if (!insertErr) {
        grantedReferral++;
        if (referrer?.email) {
          await sendEmail(
            referrer.email,
            "Reward Received \u2013 Referral Reward",
            rewardEmailHtml(referrer.first_name, `Referral Reward \u2014 completed transaction by ${referredName}`, reward, receivedOn, expiry)
          );
        }
      }
    }
  }

  return { grantedWelcome, grantedReferral, expired };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  // Internal-only: triggered by the poller, the dedicated rewards cron, or
  // admin tooling. The cron presents a shared secret checked against app_config.
  if (!isInternalCall(req)) {
    const presented = req.headers.get("x-pbc-cron-secret") || "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );
    const { data: secretRow } = await supabase
      .from("app_config")
      .select("value")
      .eq("key", "rewards_cron_secret")
      .maybeSingle();
    const valid = !!secretRow && secretRow.value === presented && presented !== "";
    if (!valid) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  }

  try {
    const result = await runSweep();
    return new Response(JSON.stringify({ success: true, ...result }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("process-rewards error:", error);
    return new Response(
      JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
