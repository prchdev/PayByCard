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

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BULK_ROWS = 1000;

function isValidPurpose(p: unknown): p is string {
  return typeof p === "string" && p.trim().length > 0 && p.trim().length <= 200;
}

serveAdmin(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );
    const body = await req.json();
    const { adminId, action } = body;

    if (!adminId) return json({ error: "Unauthorized" }, 401);

    // ── Upsert a single holiday (add or update) ──────────────────────────
    if (action === "upsert") {
      const { holiday } = body;
      const date = String(holiday?.date || "").slice(0, 10);
      if (!DATE_RE.test(date) || isNaN(new Date(`${date}T00:00:00Z`).getTime())) {
        return json({ error: "A valid holiday date is required." }, 400);
      }
      if (!isValidPurpose(holiday?.purpose)) {
        return json({ error: "Purpose of holiday is required (max 200 characters)." }, 400);
      }
      const { error: upErr } = await supabase
        .from("banking_holidays")
        .upsert(
          { holiday_date: date, purpose: holiday.purpose.trim(), created_by_admin_id: adminId },
          { onConflict: "holiday_date" }
        );
      if (upErr) return json({ error: "Could not save the holiday. Please try again." }, 500);
      return json({ success: true }, 200);
    }

    // ── Bulk import from Excel upload ─────────────────────────────────────
    if (action === "bulk") {
      const rows: any[] = Array.isArray(body.holidays) ? body.holidays : [];
      if (rows.length === 0) return json({ error: "No holiday rows were provided." }, 400);
      if (rows.length > MAX_BULK_ROWS) {
        return json({ error: `A maximum of ${MAX_BULK_ROWS} holidays can be uploaded at once.` }, 400);
      }
      // Deduplicate by date (last occurrence wins), validate each row.
      const byDate = new Map<string, string>();
      for (const row of rows) {
        const date = String(row?.date || "").slice(0, 10);
        if (!DATE_RE.test(date) || isNaN(new Date(`${date}T00:00:00Z`).getTime())) continue;
        if (!isValidPurpose(row?.purpose)) continue;
        byDate.set(date, row.purpose.trim());
      }
      if (byDate.size === 0) {
        return json({ error: "No valid rows found. Each row needs a valid date and a purpose." }, 400);
      }
      const payload = Array.from(byDate.entries()).map(([holiday_date, purpose]) => ({
        holiday_date,
        purpose,
        created_by_admin_id: adminId,
      }));
      const { error: upErr } = await supabase
        .from("banking_holidays")
        .upsert(payload, { onConflict: "holiday_date" });
      if (upErr) return json({ error: "Could not import the holidays. Please try again." }, 500);
      return json({ success: true, imported: payload.length }, 200);
    }

    // ── Delete ────────────────────────────────────────────────────────────
    if (action === "delete") {
      const id = String(body.id || "");
      if (!id) return json({ error: "Holiday id is required." }, 400);
      const { error: delErr } = await supabase
        .from("banking_holidays")
        .delete()
        .eq("id", id);
      if (delErr) return json({ error: "Could not delete the holiday. Please try again." }, 500);
      return json({ success: true }, 200);
    }

    return json({ error: "Unknown action." }, 400);
  } catch {
    return json({ error: "An unexpected error occurred. Please try again." }, 500);
  }
});
