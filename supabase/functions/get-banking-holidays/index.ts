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

// Returns upcoming banking holidays so the Make Payment summary can preview the
// expected settlement date. Read-only; holidays are managed in the admin panel.
serveUser(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );
    const today = new Date().toISOString().slice(0, 10);
    const { data, error } = await supabase
      .from("banking_holidays")
      .select("holiday_date, purpose")
      .gte("holiday_date", today)
      .order("holiday_date", { ascending: true });
    if (error) return json({ error: "Failed to load banking holidays" }, 500);
    return json({
      holidays: (data || []).map((r: any) => ({
        date: String(r.holiday_date).slice(0, 10),
        purpose: r.purpose,
      })),
    }, 200);
  } catch {
    return json({ error: "An unexpected error occurred. Please try again." }, 500);
  }
});
