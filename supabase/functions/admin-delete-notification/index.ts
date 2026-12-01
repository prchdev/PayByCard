import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { serveAdmin } from "../_shared/session.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

serveAdmin(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const { adminId, campaignId, all } = await req.json();

    if (!adminId) {
      return new Response(
        JSON.stringify({ error: "Missing adminId" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: admin } = await supabase
      .from("admin_users")
      .select("id")
      .eq("id", adminId)
      .maybeSingle();

    if (!admin) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!all && !campaignId) {
      return new Response(
        JSON.stringify({ error: "Missing campaignId" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let campaignIds: string[];
    if (all) {
      const { data: campaigns, error } = await supabase
        .from("mobile_notification_campaigns")
        .select("id");
      if (error) throw error;
      campaignIds = (campaigns || []).map((c: any) => c.id);
    } else {
      campaignIds = [campaignId];
    }

    if (campaignIds.length === 0) {
      return new Response(
        JSON.stringify({ message: "Nothing to delete", deleted: 0 }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Child rows first: in-app notifications, then delivery logs, then the campaigns.
    const { error: notifErr } = await supabase
      .from("mobile_notifications")
      .delete()
      .in("campaign_id", campaignIds);
    if (notifErr) throw notifErr;

    const { error: logErr } = await supabase
      .from("mobile_notification_logs")
      .delete()
      .in("campaign_id", campaignIds);
    if (logErr) throw logErr;

    const { error: campErr } = await supabase
      .from("mobile_notification_campaigns")
      .delete()
      .in("id", campaignIds);
    if (campErr) throw campErr;

    return new Response(
      JSON.stringify({
        message: all
          ? `Deleted all campaigns (${campaignIds.length}) and their notification records`
          : "Campaign and its notification records deleted",
        deleted: campaignIds.length,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Error in admin-delete-notification:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "An unexpected error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
