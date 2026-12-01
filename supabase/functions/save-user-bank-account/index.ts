import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

import { serveUser } from "../_shared/session.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

serveUser(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const clientIP =
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";

    const {
      userId,
      bank_account_number,
      ifsc,
      bank_name,
      branch_name,
      account_type,
      full_name,
      email,
      mobile,
      pan_number,
      ipAddress,
    } = await req.json();

    const resolvedIP = ipAddress || clientIP;

    if (!userId) {
      return new Response(
        JSON.stringify({ error: "Missing userId" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!bank_account_number || !ifsc || !bank_name || !branch_name || !account_type || !full_name || !email || !mobile) {
      return new Response(
        JSON.stringify({ error: "Missing required fields" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── Format validation ──────────────────────────────────────────────────────
    const acctNum = String(bank_account_number).replace(/[\s-]/g, '');
    if (!/^[A-Za-z0-9]{6,20}$/.test(acctNum)) {
      return new Response(
        JSON.stringify({ error: "Account number must be 6–20 alphanumeric characters" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const emailRegex = /^[a-zA-Z0-9._%+\-]{1,64}@[a-zA-Z0-9.\-]{1,255}\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(String(email).trim())) {
      return new Response(
        JSON.stringify({ error: "Invalid email format" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!/^\d{10}$/.test(String(mobile).replace(/\D/g, "").slice(-10))) {
      return new Response(
        JSON.stringify({ error: "Mobile number must be 10 digits" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!/^[A-Za-z ]{1,90}$/.test(String(full_name).trim())) {
      return new Response(
        JSON.stringify({ error: "Full name must contain only letters and spaces (max 90 characters)" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (pan_number && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(String(pan_number).trim().toUpperCase())) {
      return new Response(
        JSON.stringify({ error: "Invalid PAN number format (e.g. ABCDE1234F)" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!["Saving", "Current"].includes(account_type)) {
      return new Response(
        JSON.stringify({ error: "Invalid account type" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const ifscUpper = ifsc.toUpperCase();
    if (ifscUpper.length !== 11) {
      return new Response(
        JSON.stringify({ error: "IFSC code must be 11 characters" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    try {
      const ifscResponse = await fetch(`https://ifsc.razorpay.com/${ifscUpper}`);
      if (!ifscResponse.ok) {
        return new Response(
          JSON.stringify({ error: "Invalid IFSC code. Please verify before saving." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    } catch (_ifscErr) {
      return new Response(
        JSON.stringify({ error: "Could not validate IFSC code. Please try again." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: userExists, error: userCheckError } = await supabase
      .from("users")
      .select("id, first_name, middle_name, last_name, full_name")
      .eq("id", userId)
      .maybeSingle();

    if (userCheckError || !userExists) {
      return new Response(
        JSON.stringify({ error: "Invalid user" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── CashFree bank account name verification ──────────────────────────────
    // When CashFree KYC is enabled, verify the account holder's name via
    // CashFree's bank verification API. The name returned by the bank must
    // match the logged-in user's KYC name (any of: First Last, First Middle
    // Last, Last First, Last First Middle). If CashFree is disabled or gives
    // no name, the user-entered name is validated against the KYC name instead.
    let resolvedFullName = String(full_name).trim();
    let nameToValidate = resolvedFullName;

    const { data: cfProvider } = await supabase
      .from("kyc_method_settings")
      .select("provider_name, environment, is_enabled, production_api_key, production_api_secret, test_api_key, test_api_secret, production_public_key, test_public_key")
      .eq("is_enabled", true)
      .ilike("provider_name", "%CashFree%")
      .maybeSingle();

    if (cfProvider) {
      const isProd = cfProvider.environment === "production";
      const cfKey = isProd ? cfProvider.production_api_key : cfProvider.test_api_key;
      const cfSecret = isProd ? cfProvider.production_api_secret : cfProvider.test_api_secret;
      const cfPubKey = isProd ? (cfProvider.production_public_key || "") : (cfProvider.test_public_key || "");

      if (cfKey && cfSecret) {
        let apiName = "";
        try {
          const cfBase = isProd ? "https://api.cashfree.com" : "https://sandbox.cashfree.com";
          const epoch = Math.floor(Date.now() / 1000);
          const sigPayload = `${cfKey}.${epoch}`;
          const pemBody = (cfPubKey || "").replace(/-----BEGIN (CERTIFICATE|PUBLIC KEY)-----/g, "").replace(/-----END (CERTIFICATE|PUBLIC KEY)-----/g, "").replace(/\s+/g, "");
          let cfSignature = "";
          if (pemBody) {
            try {
              const binaryDer = Uint8Array.from(atob(pemBody), (c) => c.charCodeAt(0));
              const cryptoKey = await crypto.subtle.importKey("spki", binaryDer.buffer, { name: "RSA-OAEP", hash: "SHA-1" }, false, ["encrypt"]);
              const encrypted = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, cryptoKey, new TextEncoder().encode(sigPayload));
              cfSignature = btoa(String.fromCharCode(...new Uint8Array(encrypted)));
            } catch { /* 2FA optional */ }
          }

          const bankRes = await fetch(`${cfBase}/verification/bank-account/sync`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-client-id": cfKey,
              "x-client-secret": cfSecret,
              ...(cfSignature ? { "x-cf-signature": cfSignature } : {}),
            },
            body: JSON.stringify({
              bank_account: acctNum,
              ifsc: ifscUpper,
              name: full_name,
            }),
          });

          if (bankRes.ok) {
            const bankData = await bankRes.json();
            apiName = bankData?.data?.name_at_bank
              || bankData?.data?.nameAtBank
              || bankData?.name_at_bank
              || bankData?.nameAtBank
              || bankData?.name
              || "";
            if (apiName && apiName.trim().length >= 2) {
              nameToValidate = apiName.trim();
            }
          } else {
            const errBody = await bankRes.text().catch(() => "");
            console.warn("[save-user-bank-account] CashFree bank verification returned HTTP", bankRes.status, errBody.slice(0, 300));
          }
        } catch (e) {
          console.warn("[save-user-bank-account] CashFree bank verification failed:", (e as Error).message);
        }

        // ── KYC name match check ─────────────────────────────────────────────
        const honorifics = /^(mr|mrs|miss|ms|shri|smt|shrimati|dr|prof|sri|ku|md|mohd)\s*\.?\s+/i;
        const tokenize = (s: string): string[] =>
          (s || "")
            .toLowerCase()
            .replace(/[.']/g, " ")
            .replace(honorifics, "")
            .split(/\s+/)
            .map((t) => t.trim())
            .filter(Boolean);

        const userFirst = tokenize(userExists.first_name);
        const userMiddle = tokenize(userExists.middle_name || "");
        const userLast = tokenize(userExists.last_name || "");
        const nameTokens = tokenize(nameToValidate);

        const seqEquals = (a: string[], b: string[]) =>
          a.length > 0 && b.length > 0 && a.length === b.length && a.every((t, i) => t === b[i]);

        const candidateOrders: string[][] = [];
        if (userFirst.length && userLast.length) {
          candidateOrders.push([...userFirst, ...userLast]); // First Last
          if (userMiddle.length) candidateOrders.push([...userFirst, ...userMiddle, ...userLast]); // First Middle Last
          candidateOrders.push([...userLast, ...userFirst]); // Last First
          if (userMiddle.length) candidateOrders.push([...userLast, ...userFirst, ...userMiddle]); // Last First Middle
        }
        const userFullNameTokens = tokenize(userExists.full_name || "");
        if (userFullNameTokens.length) candidateOrders.push(userFullNameTokens);

        // Business-KYCed accounts may also hold bank accounts in the
        // approved business name.
        const { data: bizRecord } = await supabase
          .from("kyc_business_info")
          .select("business_name, status")
          .eq("user_id", userId)
          .eq("status", "verified")
          .maybeSingle();
        const businessNameTokens = tokenize(bizRecord?.business_name || "");
        if (businessNameTokens.length) candidateOrders.push(businessNameTokens);

        const nameMatches = candidateOrders.some((order) => seqEquals(nameTokens, order));

        if (!nameMatches) {
          return new Response(
            JSON.stringify({
              error:
                "Account holder name does not match your KYC name or approved business name. Bank accounts can only be added if the account is held in your own name or your approved business name as per KYC records.",
              name_mismatch: true,
            }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        if (apiName && apiName.trim().length >= 2) {
          resolvedFullName = nameToValidate;
        }
      }
    }


    // Check for duplicate — column is ifsc_code in the DB
    const { data: existing } = await supabase
      .from("user_bank_accounts")
      .select("id")
      .eq("user_id", userId)
      .eq("bank_account_number", acctNum)
      .eq("ifsc_code", ifscUpper)
      .maybeSingle();

    if (existing) {
      return new Response(
        JSON.stringify({ error: "Bank account already exists with this account number and IFSC code" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: existingAccounts } = await supabase
      .from("user_bank_accounts")
      .select("id")
      .eq("user_id", userId);

    const isFirst = !existingAccounts || existingAccounts.length === 0;

    const { data, error } = await supabase
      .from("user_bank_accounts")
      .insert([
        {
          user_id: userId,
          bank_account_number: acctNum,
          ifsc_code: ifscUpper,
          bank_name,
          branch_name,
          account_type,
          full_name: resolvedFullName,
          email,
          mobile_number: mobile,
          pan_number: pan_number || null,
          is_default: isFirst,
          created_ip: resolvedIP,
          updated_ip: resolvedIP,
        },
      ])
      .select()
      .single();

    if (error) {
      return new Response(
        JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, account: data }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});


