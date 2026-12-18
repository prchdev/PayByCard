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

serveAdmin(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Batched reads only — no bulk operations in single requests beyond the
    // page size caps below.
    const PAGE = 1000;
    const redemptions: any[] = [];
    let from = 0;
    for (;;) {
      const { data, error } = await supabase
        .from("reward_redemptions")
        .select("id, user_id, amount, status, gift_card_details, gift_card_delivered_at, created_at")
        .order("created_at", { ascending: false })
        .range(from, from + PAGE - 1);
      if (error) return json({ error: "Failed to load redemption records" }, 500);
      redemptions.push(...(data || []));
      if (!data || data.length < PAGE) break;
      from += PAGE;
      if (from >= 10000) break; // hard safety cap
    }

    const userIds = Array.from(new Set(redemptions.map((r: any) => r.user_id)));
    const userMap = new Map<string, any>();
    for (let i = 0; i < userIds.length; i += 500) {
      const slice = userIds.slice(i, i + 500);
      const { data: users, error } = await supabase
        .from("users")
        .select("id, first_name, last_name, email, mobile_number")
        .in("id", slice);
      if (error) return json({ error: "Failed to load user details" }, 500);
      for (const u of users || []) userMap.set(u.id, u);
    }

    const rows = redemptions.map((r: any) => {
      const u = userMap.get(r.user_id) || {};
      return {
        id: r.id,
        firstName: u.first_name || "",
        lastName: u.last_name || "",
        email: u.email || "",
        mobile: u.mobile_number || "",
        amount: Number(r.amount),
        status: r.status,
        giftCardDetails: r.gift_card_details || null,
        deliveredAt: r.gift_card_delivered_at,
        createdAt: r.created_at,
      };
    });

    return json({ redemptions: rows }, 200);
  } catch (error) {
    console.error("admin-get-redemptions error:", error);
    return json({ error: "An unexpected error occurred" }, 500);
  }
});
