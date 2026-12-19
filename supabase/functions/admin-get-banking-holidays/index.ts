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
    const { data, error } = await supabase
      .from("banking_holidays")
      .select("id, holiday_date, purpose, created_at, updated_at")
      .order("holiday_date", { ascending: false });
    if (error) return json({ error: "Failed to load banking holidays" }, 500);
    return json({
      holidays: (data || []).map((r: any) => ({
        id: r.id,
        date: String(r.holiday_date).slice(0, 10),
        purpose: r.purpose,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    }, 200);
  } catch {
    return json({ error: "An unexpected error occurred. Please try again." }, 500);
  }
});
