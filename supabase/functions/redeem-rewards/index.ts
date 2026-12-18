import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

import { serveUser } from "../_shared/session.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function sendRedemptionEmail(to: string, firstName: string, amount: number, redeemedOn: string, remainingActive: number): Promise<void> {
  try {
    await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${Deno.env.get("SUPABASE_ANON_KEY")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to,
        subject: "Rewards Redeemed Successfully \u2013 PayByCard",
        body: `<p>Dear ${firstName || "User"},</p>
          <p>Your rewards redemption has been confirmed.</p>
          <p><strong>Redeemed Amount:</strong> \u20b9${amount.toFixed(2)}<br/>
          <strong>Date:</strong> ${redeemedOn}</p>
          <p><strong>Remaining Active Rewards Balance:</strong> \u20b9${remainingActive.toFixed(2)}</p>
          <p>Gift card details will be shared with you once your reward is delivered.</p>`,
        body_type: "html",
        use_template: true,
      }),
    });
  } catch (e) {
    console.error("Redemption email send error:", e);
  }
}

serveUser(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const userId = body.userId;
    if (!userId) return json({ error: "Unauthorized" }, 401);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // The session wrapper has already rejected disabled/restricted accounts.
    // Re-verify here as defence in depth so a race can never redeem.
    const { data: userRow } = await supabase
      .from("users")
      .select("id, is_disabled, is_restricted, email, first_name")
      .eq("id", userId)
      .maybeSingle();

    if (!userRow || userRow.is_disabled || userRow.is_restricted) {
      return json({ error: "Your account cannot redeem rewards. Please contact support.", code: "ACCOUNT_RESTRICTED" }, 403);
    }

    // Fresh settings read — never cache redemption rules.
    const { data: settings } = await supabase
      .from("rewards_settings")
      .select("redeem_enabled, min_redeem_amount")
      .eq("id", "singleton")
      .maybeSingle();

    if (!settings?.redeem_enabled) {
      return json({ error: "Redemption is currently disabled. Please try again later." }, 400);
    }

    // Validate the requested amount: whole rupees in multiples of 100
    // (1000, 1100, 1200, 2000, 2500, 5000, ...).
    const amount = Math.floor(Number(body.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      return json({ error: "Please enter a valid redemption amount." }, 400);
    }
    if (amount % 100 !== 0) {
      return json({ error: "The redemption amount must be a whole multiple of 100 (e.g. 1,000 / 1,100 / 2,000 / 5,000)." }, 400);
    }

    const nowIso = new Date().toISOString();

    // Flip expired rewards first so they can never be redeemed.
    await supabase
      .from("user_rewards")
      .update({ status: "expired" })
      .eq("user_id", userId)
      .eq("status", "active")
      .lt("expiry_date", nowIso);

    // Oldest rewards are consumed first (FIFO).
    const { data: activeRewards, error: fetchErr } = await supabase
      .from("user_rewards")
      .select("id, amount, used_amount")
      .eq("user_id", userId)
      .eq("status", "active")
      .order("received_on", { ascending: true });

    if (fetchErr) return json({ error: "Failed to load rewards" }, 500);

    const rows = (activeRewards || []).map((r: any) => ({
      id: r.id as string,
      remaining: Number(r.amount) - Number(r.used_amount ?? 0),
    }));
    const activeTotal = rows.reduce((s, r) => s + Math.max(0, r.remaining), 0);
    const minRedeem = Number(settings.min_redeem_amount ?? 0);

    if (activeTotal < minRedeem) {
      return json({ error: `You need at least ₹${minRedeem.toLocaleString("en-IN")} in active rewards to redeem.` }, 400);
    }
    if (amount > activeTotal) {
      return json({ error: `The redemption amount cannot exceed your active balance of ₹${activeTotal.toLocaleString("en-IN")}.` }, 400);
    }
    if (amount < minRedeem) {
      return json({ error: `You need at least ₹${minRedeem.toLocaleString("en-IN")} in active rewards to redeem.` }, 400);
    }

    // Create the redemption record first; its id is the batch id stamped onto
    // every consumed reward row.
    const batchId = crypto.randomUUID();
    const { error: redErr } = await supabase
      .from("reward_redemptions")
      .insert({ id: batchId, user_id: userId, amount, status: "pending" });
    if (redErr) {
      console.error("reward_redemptions insert failed:", redErr);
      return json({ error: "Could not record the redemption. Please try again." }, 500);
    }

    // FIFO consumption: fully-used rewards become status "used"; a partially
    // used reward keeps status "active" with its remaining amount. Each row
    // update claims only rows still active, so concurrent requests cannot
    // double-consume.
    let remainingToConsume = amount;
    let consumed = 0;
    for (const row of rows) {
      if (remainingToConsume <= 0) break;
      if (row.remaining <= 0) continue;

      const take = Math.min(row.remaining, remainingToConsume);

      if (take === row.remaining) {
        // Fully consumed.
        const { data: claimed, error: claimErr } = await supabase
          .from("user_rewards")
          .update({
            status: "used",
            used_amount: Number(row.amount),
            redeem_batch_id: batchId,
          })
          .eq("id", row.id)
          .eq("status", "active")
          .eq("used_amount", Number(row.amount) - row.remaining)
          .select("id");
        if (claimErr || !claimed || claimed.length === 0) {
          // Row changed concurrently — stop and refund nothing: remaining
          // consumption stops here, keeping totals consistent.
          console.error("claim failed for reward", row.id, claimErr);
          break;
        }
      } else {
        // Partially consumed.
        const newUsedAmount = Number(row.amount) - (row.remaining - take);
        const { data: claimed, error: claimErr } = await supabase
          .from("user_rewards")
          .update({ used_amount: newUsedAmount, redeem_batch_id: batchId })
          .eq("id", row.id)
          .eq("status", "active")
          .eq("used_amount", Number(row.amount) - row.remaining)
          .select("id");
        if (claimErr || !claimed || claimed.length === 0) {
          console.error("partial claim failed for reward", row.id, claimErr);
          break;
        }
      }

      consumed += take;
      remainingToConsume -= take;
    }

    if (consumed <= 0) {
      // Nothing was consumed (everything changed concurrently). Remove the
      // empty redemption record so no pending row is left behind.
      await supabase.from("reward_redemptions").delete().eq("id", batchId);
      return json({ error: "Could not redeem rewards. Please try again." }, 500);
    }

    // Keep the redemption record in sync with what was actually consumed.
    await supabase
      .from("reward_redemptions")
      .update({ amount: consumed })
      .eq("id", batchId);

    // Remaining active balance after this redemption.
    const remainingActive = Math.max(0, activeTotal - consumed);

    if (userRow.email) {
      await sendRedemptionEmail(
        userRow.email,
        userRow.first_name,
        consumed,
        new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }),
        remainingActive
      );
    }

    return json({
      success: true,
      redeemedTotal: consumed,
      batchId,
    });
  } catch (error) {
    console.error("redeem-rewards error:", error);
    return json({ error: "An unexpected error occurred. Please try again." }, 500);
  }
});
