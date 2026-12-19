import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { withUserSession } from "../_shared/session.ts";
import { getPaymentRestrictions } from "../_shared/paymentRestrictions.ts";
import { decryptGateway, getGatewayEncryptionKey } from "../_shared/gatewayCredentials.ts";
import { computeExpectedSettlementDate } from "../_shared/settlementDate.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

const MAX_AMOUNT = 1_000_000;
const MIN_AMOUNT = 1;
const MAX_STR = 500;

function base64Encode(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function err(msg: string, status = 400) {
  return new Response(JSON.stringify({ error: msg }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(withUserSession(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    const {
      userId,
      beneficiaryId,
      businessCategoryId,
      paymentOptionId,
      gatewayId,
      cardType,
      amount,
      charges,
      gst,
      discount,
      totalAmount,
      billFileUrl,
      couponId,
      couponCode,
    } = await req.json();

    // ── Authenticate: verify userId exists in public.users ───────────────────
    if (!userId) return err("Unauthorized: userId is required", 401);
    const { data: userRow, error: userErr } = await supabase
      .from("users")
      .select("id, is_disabled, is_restricted, full_name, first_name, last_name, email, mobile_number, kyc_completed")
      .eq("id", userId)
      .maybeSingle();
    if (userErr || !userRow) return err("Unauthorized", 401);
    if (userRow.is_disabled) return err("Account is disabled", 403);
    if (userRow.is_restricted) return err("Account is restricted", 403);

    if (!beneficiaryId || !paymentOptionId || !gatewayId || !cardType || !amount || !totalAmount) {
      return err("Required fields are missing");
    }

    // ── KYC verification gate ────────────────────────────────────────────────
    // Users must complete KYC before initiating any payment. When allow_manual_kyc
    // is true, users who haven't completed KYC may still submit it manually — but
    // they still cannot pay until it is verified.
    if (!userRow.kyc_completed) {
      return err("KYC verification is required before making payments. Please complete your KYC first.", 403);
    }

    // ── Fetch beneficiary server-side and verify ownership ───────────────────
    // Never trust client-sent beneficiaryDetails — fetch from DB and confirm the
    // beneficiary belongs to the authenticated user.
    const { data: beneficiary, error: beneError } = await supabase
      .from("beneficiaries")
      .select("id, user_id, full_name, bank_account, ifsc, bank_name, branch_name, account_type, email, mobile, pan_number, status")
      .eq("id", beneficiaryId)
      .maybeSingle();

    if (beneError || !beneficiary) {
      return err("Beneficiary not found", 404);
    }
    if (beneficiary.user_id !== userId) {
      return err("Unauthorized: beneficiary does not belong to this user", 403);
    }

    // ── Fetch payment option server-side ────────────────────────────────────
    // Never trust client-sent paymentOptionDetails.
    const { data: payOption, error: payOptionError } = await supabase
      .from("payment_options")
      .select("id, category_name, is_enabled, display_order, receiver_kyc_required, refund_after_hours, settlement_time, charges_percentage, discounted_charges_percentage, show_discount, gst_percentage, business_surcharge_percentage, terms_and_conditions, gateway_id, environment")
      .eq("id", paymentOptionId)
      .maybeSingle();

    if (payOptionError || !payOption) {
      return err("Payment option not found", 404);
    }

    // ── Fetch payment category server-side ──────────────────────────────────
    // businessCategoryId is the actual payment_categories row the user selected.
    // The payment_option is a card-type choice, NOT the business category.
    let payCategory: { id: string; category_name: string; is_enabled: boolean; display_order: number; receiver_kyc_required: boolean; refund_after_hours: number; settlement_time: string } | null = null;
    if (businessCategoryId) {
      const { data: catRow, error: catError } = await supabase
        .from("payment_categories")
        .select("id, category_name, is_enabled, display_order, receiver_kyc_required, refund_after_hours, settlement_time")
        .eq("id", businessCategoryId)
        .maybeSingle();
      if (catError) {
        return err("Failed to fetch payment category", 500);
      }
      if (!catRow) {
        return err("Payment category not found", 404);
      }
      payCategory = catRow;
    }

    // Build server-validated beneficiary details
    const serverBeneficiaryDetails = {
      full_name: beneficiary.full_name,
      email: beneficiary.email,
      mobile: beneficiary.mobile,
      pan_number: beneficiary.pan_number,
      bank_name: beneficiary.bank_name,
      branch_name: beneficiary.branch_name,
      bank_account: beneficiary.bank_account,
      ifsc: beneficiary.ifsc,
      account_type: beneficiary.account_type,
    };

    // Build server-validated category details from the actual payment_categories
    // row — NOT from the payment option.  The category's receiver_kyc_required
    // drives the merchant KYC flow in save-transaction-status.
    // settlement_time always comes from payment_options (the card-type row the
    // admin configures on the Payment Options page), NOT from payment_categories.
    const settlementTime = payOption.settlement_time || "";

    // ── Expected settlement date (server-authoritative) ────────────────────
    // Computed from the payment option's settlement cycle and the banking
    // holidays table; weekends and back-to-back holidays shift the date
    // forward to the next working day. Non-fatal if lookup fails.
    let expectedSettlementDate: string | null = null;
    try {
      const { data: holidayRows } = await supabase
        .from("banking_holidays")
        .select("holiday_date")
        .gte("holiday_date", new Date().toISOString().slice(0, 10));
      expectedSettlementDate = computeExpectedSettlementDate(
        settlementTime,
        (holidayRows || []).map((r: any) => String(r.holiday_date).slice(0, 10))
      );
    } catch (holidayErr) {
      console.error("Banking holiday lookup failed (non-fatal):", holidayErr);
    }

    const serverCategoryDetails = payCategory
      ? {
          category_name: payCategory.category_name,
          is_enabled: payCategory.is_enabled,
          display_order: payCategory.display_order,
          receiver_kyc_required: payCategory.receiver_kyc_required || false,
          refund_after_hours: payCategory.refund_after_hours || 0,
          settlement_time: settlementTime,
        }
      : {
          category_name: payOption.category_name,
          is_enabled: payOption.is_enabled,
          display_order: payOption.display_order,
          receiver_kyc_required: payOption.receiver_kyc_required || false,
          refund_after_hours: payOption.refund_after_hours || 0,
          settlement_time: settlementTime,
        };

    // ── Input validation ──────────────────────────────────────────────────────
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount < MIN_AMOUNT || parsedAmount > MAX_AMOUNT) {
      return err(`Amount must be between ₹${MIN_AMOUNT} and ₹${MAX_AMOUNT}`);
    }
    if (billFileUrl && typeof billFileUrl === "string" && billFileUrl.length > MAX_STR) {
      return err("billFileUrl too long");
    }
    // F4: Recompute charges, GST, discount and total server-side — never trust the browser.
    // Fetch the user's KYC business surge charge to fold into platform charges.
    const { data: kycBusiness } = await supabase
      .from("kyc_business_info")
      .select("business_category_surge_charge")
      .eq("user_id", userId)
      .maybeSingle();
    const surgeCharge = parseFloat(kycBusiness?.business_category_surge_charge || 0);

    const chargesRes = await fetch(`${supabaseUrl}/functions/v1/calculate-payment-option-charges`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: parsedAmount,
        categoryId: paymentOptionId,
        gatewayId: gatewayId,
        businessCategorySurgeCharge: surgeCharge,
      }),
    });
    if (!chargesRes.ok) {
      return err("Failed to calculate payment charges");
    }
    const chargesData = await chargesRes.json();
    const parsedCharges = parseFloat(chargesData.charges || 0);
    const parsedGst = parseFloat(chargesData.gst || 0);
    const parsedDiscount = parseFloat(chargesData.discount || 0);
    const parsedTotal = parsedAmount + parsedCharges + parsedGst;

    // ── Coupon validation and discount (server-side) ───────────────────────────
    let couponDiscountAmount = 0;
    let validatedCouponId: string | null = null;
    let validatedCouponCode: string | null = null;

    try {
      if (couponCode && typeof couponCode === "string" && couponCode.trim()) {
        const couponRes = await fetch(`${supabaseUrl}/functions/v1/validate-coupon`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${supabaseKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            userId,
            couponCode: couponCode.trim(),
            totalAmount: parsedTotal,
          }),
        });
        if (couponRes.ok) {
          const couponData = await couponRes.json();
          if (couponData.valid) {
            couponDiscountAmount = parseFloat(couponData.discountAmount || 0);
            validatedCouponId = couponData.couponId;
            validatedCouponCode = couponData.couponCode;
          }
        }
      } else if (couponId) {
        const { data: couponRow } = await supabase
          .from("coupons")
          .select("id, coupon_code, is_active, is_deleted, start_date, end_date, minimum_total, discount_type, discount_value, maximum_discount_value, per_account_limit, applicable_to, total_usage_limit")
          .eq("id", couponId)
          .eq("is_deleted", false)
          .maybeSingle();
        if (couponRow && couponRow.is_active) {
          const couponRes = await fetch(`${supabaseUrl}/functions/v1/validate-coupon`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${supabaseKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              userId,
              couponCode: couponRow.coupon_code,
              totalAmount: parsedTotal,
            }),
          });
          if (couponRes.ok) {
            const couponData = await couponRes.json();
            if (couponData.valid) {
              couponDiscountAmount = parseFloat(couponData.discountAmount || 0);
              validatedCouponId = couponData.couponId;
              validatedCouponCode = couponData.couponCode;
            }
          }
        }
      }
    } catch (couponError) {
      console.error("Coupon validation failed (non-fatal):", couponError);
    }

    const finalTotal = Math.max(0, parsedTotal - couponDiscountAmount);

    // ── Duplicate payment guard ───────────────────────────────────────────────
    // Detects double-submit within 30 s: same user + beneficiary + amount.
    const { data: isDuplicate } = await supabase.rpc("fn_check_recent_duplicate_payment", {
      p_user_id:        userId,
      p_beneficiary_id: beneficiaryId,
      p_amount:         parsedAmount,
      p_window_secs:    30,
    });
    if (isDuplicate) {
      return err("A duplicate payment was submitted within the last 30 seconds. Please wait before trying again.", 429);
    }

    // ── Self-transfer check ────────────────────────────────────────────────
    // Block payments to beneficiaries that match the logged-in user's identity,
    // even if the beneficiary was created before the save-beneficiary check.
    const restrictions = await getPaymentRestrictions(supabase);
    {
      const normalize = (s: string) => (s || "").trim().toLowerCase().replace(/\s+/g, " ");
      const userFullName = normalize(
        userRow.full_name ||
        `${userRow.first_name || ""} ${userRow.last_name || ""}`.trim()
      );
      const bName = normalize(beneficiary.full_name || "");
      const nameMatch = userFullName && bName && userFullName === bName;

      const userEmail = normalize(userRow.email || "");
      const bEmail = normalize(beneficiary.email || "");
      const emailMatch = userEmail && bEmail && userEmail === bEmail;

      const userMobile = (userRow.mobile_number || "").replace(/\D/g, "").slice(-10);
      const bMobile = (beneficiary.mobile || "").replace(/\D/g, "").slice(-10);
      const mobileMatch = userMobile && bMobile && userMobile === bMobile;

      let panMatch = false;
      if (beneficiary.pan_number) {
        const { data: panRecord } = await supabase
          .from("kyc_pan_verification")
          .select("pan_number")
          .eq("user_id", userId)
          .maybeSingle();
        if (panRecord?.pan_number) {
          panMatch = panRecord.pan_number.trim().toUpperCase() === beneficiary.pan_number.trim().toUpperCase();
        }
      }

      let bankMatch = false;
      if (beneficiary.bank_account && beneficiary.ifsc) {
        const { data: ownBank } = await supabase
          .from("user_bank_accounts")
          .select("id")
          .eq("user_id", userId)
          .eq("bank_account_number", beneficiary.bank_account)
          .eq("ifsc_code", beneficiary.ifsc)
          .maybeSingle();
        bankMatch = !!ownBank;
      }

      if ((emailMatch || mobileMatch || panMatch || nameMatch || bankMatch) && !restrictions.allow_self_transfer) {
        const matchedField = bankMatch ? "bank account"
          : panMatch ? "PAN number"
          : nameMatch ? "name"
          : emailMatch ? "email address"
          : "mobile number";
        return new Response(
          JSON.stringify({
            error:
              `Sending money to your own account using this platform is strictly prohibited as per RBI norms. ` +
              `The beneficiary ${matchedField} matches your registered account.`,
            self_transfer: true,
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // ── Credit card payment check ──────────────────────────────────────────
    if (!restrictions.allow_credit_card_payment) {
      const CREDIT_CARD_IFSCS = new Set([
        "ICIC0000104","ICIC0000105","ICIC0000106","HDFC0000207","HDFC0000208",
        "SBIN0003833","UTIB0000450","YESB0000001","KKBK0000801","KKBK0000802",
        "SCBL0032001","BARB0VIPCARD","CIUB0000001",
      ]);
      const isCcIfsc = CREDIT_CARD_IFSCS.has((beneficiary.ifsc || "").toUpperCase().trim());
      const digits = (beneficiary.bank_account || "").replace(/[\s-]/g, "");
      const isCcNumber = /^\d{15,16}$/.test(digits) && ["4","5","6"].includes(digits[0]);
      if (isCcIfsc || isCcNumber) {
        return new Response(
          JSON.stringify({
            error: "Credit card bill payments are not allowed through this platform.",
            credit_card_blocked: true,
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const { data: gatewaySettings, error: gatewayError } = await supabase
      .from("payment_gateway_settings")
      .select("*")
      .eq("id", gatewayId)
      .maybeSingle();

    if (gatewayError || !gatewaySettings) {
      return new Response(
        JSON.stringify({ error: "Gateway not found or disabled" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Decrypt gateway credentials if encryption key is configured
    const encryptionKey = await getGatewayEncryptionKey(supabase);
    const decryptedGateway = await decryptGateway(gatewaySettings, encryptionKey);

    // Build server-validated payment option details (needs gatewaySettings)
    const serverPaymentOptionDetails = {
      gateway_name: gatewaySettings.gateway_name,
      category_name: payOption.category_name,
      card_type: cardType,
      charges_percentage: payOption.charges_percentage,
      discounted_charges_percentage: payOption.discounted_charges_percentage,
      show_discount: payOption.show_discount,
      gst_percentage: payOption.gst_percentage,
      business_surcharge_percentage: payOption.business_surcharge_percentage || 0,
      settlement_time: payOption.settlement_time || "",
      terms_and_conditions: payOption.terms_and_conditions || "",
      receiver_kyc_required: payOption.receiver_kyc_required || false,
    };

    if (!payOption.is_enabled) {
      return new Response(
        JSON.stringify({ error: "Selected payment option is not enabled" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Use the environment from the payment option, not from the gateway settings
    const optionEnvironment = payOption.environment || "test";

    const allowedCards = determineAllowedCards(cardType);

    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";

    const paymentReference = await generatePaymentReference(supabase);

    const transactionSummary = {
      payment_reference: paymentReference,
      amount: parsedAmount,
      charges: parsedCharges,
      gst: parsedGst,
      discount: parsedDiscount,
      coupon_code: validatedCouponCode,
      coupon_discount_amount: couponDiscountAmount,
      total_amount: finalTotal,
      card_type: cardType,
      gateway_name: gatewaySettings.gateway_name,
      environment: optionEnvironment,
      allowed_cards: allowedCards,
      initiated_at: new Date().toISOString(),
      ip_address: clientIp,
    };

    const validCardType = cardType ? extractSingleCardType(cardType) : null;
    // Normalize: "Testing"/"test" → "test", "Production"/"production" → "production"
    const rawEnv = (optionEnvironment || "").toLowerCase();
    const normalizedEnvironment = rawEnv.startsWith("prod") ? "production" : "test";

    const { data: payment, error: paymentError } = await supabase
      .from("payments")
      .insert({
        user_id: userId,
        beneficiary_id: beneficiaryId,
        business_category_id: businessCategoryId || null,
        payment_category_id: paymentOptionId,
        payment_gateway_id: gatewayId,
        payout_mode: gatewaySettings.payout_mode || null,
        card_type: validCardType,
        allowed_cards: allowedCards,
        gateway_environment: normalizedEnvironment,
        amount: parsedAmount,
        charges: parsedCharges,
        gst: parsedGst,
        discount: parsedDiscount,
        total_amount: finalTotal,
        coupon_id: validatedCouponId,
        coupon_code: validatedCouponCode,
        coupon_discount_amount: couponDiscountAmount,
        payment_reference: paymentReference,
        bill_file_url: billFileUrl || null,
        invoice_status: billFileUrl ? "pending_verification" : "not_required",
        status: "pending",
        ip_address: clientIp,
        transaction_summary: transactionSummary,
        beneficiary_details: serverBeneficiaryDetails,
        category_details: serverCategoryDetails,
        selected_payment_option: serverPaymentOptionDetails,
        payment_option_name: serverPaymentOptionDetails.category_name || cardType || null,
        expected_settlement_date: expectedSettlementDate,
      })
      .select()
      .single();

    if (paymentError) {
      console.error("Error creating payment:", paymentError);
      return new Response(
        JSON.stringify({
          error: "Failed to create payment",
          details: undefined,
          code: paymentError.code,
          hint: paymentError.hint
        }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    const { error: logError } = await supabase
      .from("payment_logs")
      .insert({
        payment_id: payment.id,
        status: "pending",
        message: "Payment initiated",
        metadata: {
          user_id: userId,
          amount: amount,
          reference: paymentReference,
          gateway: gatewaySettings.gateway_name,
          environment: gatewaySettings.environment,
        },
      });

    if (logError) {
      console.error("Error creating payment log:", logError);
    }

    const gatewayConfig = await createGatewayPaymentConfig(
      supabase,
      decryptedGateway,
      payment,
      allowedCards,
      normalizedEnvironment,
      paymentOptionId,
      cardType
    );

    return new Response(
      JSON.stringify({
        success: true,
        payment: {
          id: payment.id,
          reference: paymentReference,
          amount: payment.amount,
          totalAmount: payment.total_amount,
          status: payment.status,
          expectedSettlementDate: payment.expected_settlement_date,
        },
        gatewayConfig: gatewayConfig,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    console.error("Exception in initiate-payment:", error);
    const message = error instanceof Error ? error.message : String(error);
    return new Response(
      JSON.stringify({
        error: message,
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
}));

function extractSingleCardType(cardTypeName: string): string | null {
  const normalized = cardTypeName.toLowerCase();
  if (normalized.includes('visa')) return 'visa';
  if (normalized.includes('master')) return 'mastercard';
  if (normalized.includes('rupay')) return 'rupay';
  if (normalized.includes('amex') || normalized.includes('american express')) return 'amex';
  if (normalized.includes('diners')) return 'diners';
  return null;
}

function determineAllowedCards(cardType: string): string[] {
  const lowerCardType = cardType.toLowerCase();

  if (lowerCardType.includes("visa") || lowerCardType.includes("master") || lowerCardType.includes("rupay")) {
    return ["visa", "mastercard", "rupay"];
  } else if (lowerCardType.includes("american express") || lowerCardType.includes("diners")) {
    return ["amex", "diners"];
  }

  return ["visa", "mastercard", "rupay", "amex", "diners"];
}

async function generatePhonePeChecksum(base64Payload: string, apiEndpoint: string, saltKey: string): Promise<string> {
  const data = base64Payload + apiEndpoint + saltKey;
  const hashBuffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  const hashHex = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, "0")).join("");
  return hashHex + "###" + 1;
}

async function createGatewayPaymentConfig(
  supabase: any,
  gatewaySettings: any,
  payment: any,
  allowedCards: string[],
  environment: string,
  paymentOptionId: string,
  cardType: string
): Promise<any> {
  const gatewayName = gatewaySettings.gateway_name.toLowerCase();
  const isTestMode = environment === "test";
  const callbackUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/payment-gateway-webhook?gateway=${encodeURIComponent(gatewayName)}`;

  const config = {
    gateway: gatewaySettings.gateway_name,
    environment: environment,
    allowedCards: allowedCards,
    amount: payment.total_amount,
    currency: "INR",
    orderId: payment.payment_reference,
    callbackUrl: callbackUrl,
  };

  switch (gatewayName) {
    case "razorpay": {
      const keyId = isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key;
      const keySecret = isTestMode ? gatewaySettings.test_api_secret : gatewaySettings.production_api_secret;

      if (!keyId || !keySecret) {
        throw new Error("Razorpay credentials not configured");
      }

      // Look up per-payment-option Razorpay configuration
      let razorpayConfig: { methods: string[]; allowed_card_networks: string[]; card_types: string[]; card_sub_types: string[] } | null = null;
      if (paymentOptionId) {
        const { data: rzConfig } = await supabase
          .from("razorpay_payment_configs")
          .select("methods, allowed_card_networks, card_types, card_sub_types")
          .eq("payment_gateway_id", gatewaySettings.id)
          .eq("payment_option_id", paymentOptionId)
          .eq("is_active", true)
          .maybeSingle();

        if (rzConfig) {
          razorpayConfig = rzConfig;
        }
      }

      // Create Razorpay order
      const authString = base64Encode(`${keyId}:${keySecret}`);
      const orderData: any = {
        amount: Math.round(payment.total_amount * 100),
        currency: "INR",
        receipt: payment.payment_reference,
        notes: {
          payment_id: payment.id,
          user_id: payment.user_id
        }
      };

      const orderResponse = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Basic ${authString}`
        },
        body: JSON.stringify(orderData)
      });

      if (!orderResponse.ok) {
        const errorText = await orderResponse.text();
        console.error("Razorpay order creation failed:", errorText, "key_id:", keyId, "key_len:", keySecret?.length);
        let errorDesc = "Failed to create Razorpay order";
        try {
          const errorData = JSON.parse(errorText);
          errorDesc = errorData.error?.description || errorDesc;
        } catch {}
        throw new Error(errorDesc);
      }

      const orderResult = await orderResponse.json();

      await supabase
        .from("payments")
        .update({ gateway_transaction_id: orderResult.id })
        .eq("id", payment.id);

      const options: any = {
        key: keyId,
        amount: orderResult.amount,
        currency: orderResult.currency,
        name: "PayByCard",
        description: `Payment Reference: ${payment.payment_reference}`,
        order_id: orderResult.id,
        prefill: {
          name: "",
          email: "",
          contact: ""
        },
        theme: {
          color: "#2563eb"
        },
        modal: {
          ondismiss: function() {
            console.log('Checkout form closed');
          }
        }
      };

      // Build Razorpay checkout config with instrument-level restrictions.
      // Per Razorpay docs, the card instrument supports: method, networks, types.
      // - networks: array of capitalized names, e.g. ["Visa", "MasterCard", "RuPay", "Maestro"]
      // - types: array of card types, e.g. ["credit"] or ["debit"]
      // sub_type (customer/business) is NOT a valid checkout config field — it only
      // appears in the Payment API response. The checkout cannot filter by sub_type.
      //
      // The config is attached both as `options.config` (for the website which passes
      // the whole options object) and as top-level `options.networks`/`options.types`
      // (for the mobile app which cherry-picks specific fields).
      const optionName = (payment.payment_option_name || cardType || "").toLowerCase();
      const isNonCreditCardOption = optionName.includes("non credit") || (optionName.includes("debit") && !optionName.includes("credit"));

      let methods = razorpayConfig?.methods || [];
      let cardTypes = razorpayConfig?.card_types || [];
      let networks = razorpayConfig?.allowed_card_networks || [];

      // Normalize network names to Razorpay's expected format.
      // Razorpay checkout API expects: "Visa", "MasterCard", "RuPay", "Maestro",
      // "American Express", "Diners Club", "Discover", "JCB", "Bajaj Finserv"
      const NETWORK_ALIASES: Record<string, string> = {
        "americanexpress": "American Express",
        "american_express": "American Express",
        "amex": "American Express",
        "dinersclub": "Diners Club",
        "diners_club": "Diners Club",
        "diners": "Diners Club",
      };
      networks = networks.map((n: string) => {
        const key = n.toLowerCase().replace(/[\s_-]/g, "");
        return NETWORK_ALIASES[key] || n;
      });

      // Fallback: if no config row exists, restrict based on the option name
      if (!razorpayConfig) {
        if (isNonCreditCardOption) {
          methods = ["card", "netbanking", "upi"];
          cardTypes = ["debit"];
        }
      }

      const hasMethods = methods.length > 0;
      const hasCardTypes = cardTypes.length > 0;
      const hasNetworks = networks.length > 0;

      if (hasMethods || hasCardTypes || hasNetworks) {
        const blocks: any = {};
        const sequence: string[] = [];

        if (methods.includes("card")) {
          const cardInstrument: any = { method: "card" };
          if (hasNetworks) cardInstrument.networks = networks;
          if (hasCardTypes) cardInstrument.types = cardTypes;

          blocks.cards = { name: "Cards", instruments: [cardInstrument] };
          sequence.push("block.cards");
        }

        if (methods.includes("upi")) {
          blocks.upi = { name: "UPI", instruments: [{ method: "upi" }] };
          sequence.push("block.upi");
        }

        if (methods.includes("netbanking")) {
          blocks.netbanking = { name: "Net Banking", instruments: [{ method: "netbanking" }] };
          sequence.push("block.netbanking");
        }

        if (methods.includes("wallet")) {
          blocks.wallets = { name: "Wallets", instruments: [{ method: "wallet" }] };
          sequence.push("block.wallets");
        }

        const razorpayConfigObj = {
          display: {
            blocks,
            sequence,
            preferences: { show_default_blocks: false },
          },
        };

        // Attach as options.config for clients that pass the full options object
        // (e.g. the website). The mobile app must also pass this through.
        options.config = razorpayConfigObj;
      }

      return {
        ...config,
        keyId: keyId,
        sdkUrl: "https://checkout.razorpay.com/v1/checkout.js",
        options: options,
        cardType: payment.card_type
      };
    }

    case "cashfree": {
      const cashfreeApiUrl = isTestMode
        ? "https://sandbox.cashfree.com/pg/orders"
        : "https://api.cashfree.com/pg/orders";

      const clientId = isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key;
      const clientSecret = isTestMode ? gatewaySettings.test_api_secret : gatewaySettings.production_api_secret;

      if (!clientId || !clientSecret) {
        throw new Error("Cashfree credentials not configured");
      }

      const orderRequest: any = {
        order_id: payment.payment_reference,
        order_amount: parseFloat(payment.total_amount),
        order_currency: "INR",
        customer_details: {
          customer_id: payment.user_id,
          customer_phone: "9999999999"
        },
        order_meta: {
          return_url: callbackUrl,
        }
      };

      const orderResponse = await fetch(cashfreeApiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-id": clientId,
          "x-client-secret": clientSecret,
          "x-api-version": "2025-01-01"
        },
        body: JSON.stringify(orderRequest)
      });

      if (!orderResponse.ok) {
        const errorData = await orderResponse.json();
        throw new Error(errorData.message || "Failed to create Cashfree order");
      }

      const orderData = await orderResponse.json();

      return {
        ...config,
        appId: clientId,
        environment: isTestMode ? "sandbox" : "production",
        sdkUrl: "https://sdk.cashfree.com/js/v3/cashfree.js",
        options: {
          paymentSessionId: orderData.payment_session_id,
          orderAmount: payment.total_amount,
          orderCurrency: "INR",
          returnUrl: callbackUrl,
          cardType: payment.card_type
        }
      };
    }

    case "payu": {
      const key = isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key;
      const salt = isTestMode ? gatewaySettings.test_api_secret : gatewaySettings.production_api_secret;

      // PayU hash format: sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||salt)
      const hashString = `${key}|${payment.payment_reference}|${payment.total_amount}|Payment|Customer|customer@example.com|||||||||||${salt}`;

      const encoder = new TextEncoder();
      const data = encoder.encode(hashString);
      const hashBuffer = await crypto.subtle.digest('SHA-512', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hash = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

      // Map card types to PayU's category names
      const payuCardCategories: string[] = [];
      allowedCards.forEach(card => {
        if (card === 'visa') payuCardCategories.push('CC');
        if (card === 'mastercard') payuCardCategories.push('CC');
        if (card === 'rupay') payuCardCategories.push('CC');
        if (card === 'amex') payuCardCategories.push('AMEX');
        if (card === 'diners') payuCardCategories.push('DINR');
      });

      // Remove duplicates
      const uniqueCategories = [...new Set(payuCardCategories)];

      return {
        ...config,
        merchantKey: key,
        sdkUrl: "https://jssdk.payu.in/bolt/bolt.min.js",
        options: {
          key: key,
          txnid: payment.payment_reference,
          amount: payment.total_amount,
          productinfo: "Payment",
          firstname: "Customer",
          email: "customer@example.com",
          phone: "9999999999",
          surl: callbackUrl,
          furl: callbackUrl,
          hash: hash,
          enforce_paymethod: uniqueCategories.join("|"),
        }
      };
    }

    case "ccavenue":
      return {
        ...config,
        merchantId: isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key,
        sdkUrl: isTestMode
          ? "https://test.ccavenue.com/transaction/transaction.do"
          : "https://secure.ccavenue.com/transaction/transaction.do",
        options: {
          merchant_id: isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key,
          order_id: payment.payment_reference,
          amount: payment.total_amount,
          currency: "INR",
          redirect_url: callbackUrl,
          cancel_url: callbackUrl,
          payment_option: "OPTCRDC",
          card_type: allowedCards.join(",")
        }
      };

    case "easebuzz":
      return {
        ...config,
        merchantKey: isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key,
        sdkUrl: isTestMode
          ? "https://testpay.easebuzz.in/payment/v1/js/easebuzz-checkout.js"
          : "https://pay.easebuzz.in/payment/v1/js/easebuzz-checkout.js",
        options: {
          key: isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key,
          txnid: payment.payment_reference,
          amount: payment.total_amount,
          productinfo: "Payment",
          firstname: "Customer",
          phone: "9999999999",
          email: "customer@example.com",
          surl: callbackUrl,
          furl: callbackUrl,
          show_payment_mode: "card",
          allowed_card_types: allowedCards.join(",")
        }
      };

    case "zaakpay":
      return {
        ...config,
        merchantId: isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key,
        sdkUrl: isTestMode
          ? "https://zaakstaging.com/checkoutjs/checkoutPayment.js"
          : "https://api.zaakpay.com/checkoutjs/checkoutPayment.js",
        options: {
          merchantIdentifier: isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key,
          orderId: payment.payment_reference,
          amount: payment.total_amount,
          currency: "INR",
          returnUrl: callbackUrl,
          paymentMode: "card",
          allowedCardTypes: allowedCards.join(",")
        }
      };

    case "enkash":
      return {
        ...config,
        apiKey: isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key,
        sdkUrl: isTestMode
          ? "https://uat.enkash.com/sdk/enkash-checkout.js"
          : "https://api.enkash.com/sdk/enkash-checkout.js",
        options: {
          apiKey: isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key,
          reference: payment.payment_reference,
          amount: payment.total_amount,
          callbackUrl: callbackUrl,
          paymentMethods: ["card"],
          allowedCardNetworks: allowedCards
        }
      };

    case "phonepe": {
      const merchantId = isTestMode ? gatewaySettings.test_api_key : gatewaySettings.production_api_key;
      const saltKey = isTestMode ? gatewaySettings.test_api_secret : gatewaySettings.production_api_secret;

      if (!merchantId || !saltKey) {
        throw new Error("PhonePe credentials not configured");
      }

      const phonepeBaseUrl = isTestMode
        ? "https://api-preprod.phonepe.com/apis/hermes"
        : "https://api.phonepe.com/apis/hermes";

      const merchantOrderId = payment.payment_reference;
      const amountInPaise = Math.round(payment.total_amount * 100);
      const redirectUrl = callbackUrl;
      const callbackUrlFull = callbackUrl;

      // Look up per-payment-option PhonePe configuration
      let phonepeConfig: any = null;
      if (payment.payment_category_id) {
        const { data: ppConfig } = await supabase
          .from("phonepe_payment_configs")
          .select("card_types, networks, variants, geo_scopes")
          .eq("payment_gateway_id", gatewaySettings.id)
          .eq("payment_option_id", payment.payment_category_id)
          .eq("is_active", true)
          .maybeSingle();

        if (ppConfig) {
          phonepeConfig = ppConfig;
        }
      }

      // Build paymentModeConfig only if any constraint values are defined
      const hasCardTypes = phonepeConfig?.card_types?.length > 0;
      const hasNetworks = phonepeConfig?.networks?.length > 0;
      const hasVariants = phonepeConfig?.variants?.length > 0;
      const hasGeoScopes = phonepeConfig?.geo_scopes?.length > 0;

      const cardMode: any = { type: "CARD" };
      if (hasCardTypes) cardMode.types = phonepeConfig.card_types;
      if (hasNetworks) cardMode.networks = phonepeConfig.networks;
      if (hasVariants) cardMode.variants = phonepeConfig.variants;
      if (hasGeoScopes) cardMode.geoScopes = phonepeConfig.geo_scopes;

      const usePaymentModeConfig = hasCardTypes || hasNetworks || hasVariants || hasGeoScopes;

      // PhonePe Standard Checkout: initiate a PG transaction
      const payload: any = {
        merchantId,
        merchantOrderId,
        amount: amountInPaise,
        redirectUrl,
        redirectMode: "REDIRECT",
        callbackUrl: callbackUrlFull,
        paymentInstrument: {
          type: "PAY_PAGE",
        },
      };

      if (usePaymentModeConfig) {
        payload.paymentFlow = {
          type: "PG_CHECKOUT",
          merchantUrls: {
            redirectUrl,
          },
          paymentModeConfig: {
            version: "V2",
            enabledPaymentModes: [cardMode],
          },
        };
      }

      const payloadBase64 = base64Encode(JSON.stringify(payload));
      const xVerify = await generatePhonePeChecksum(payloadBase64, "/pg/v1/pay", saltKey);

      const initiateResponse = await fetch(`${phonepeBaseUrl}/pg/v1/pay`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-VERIFY": xVerify,
        },
        body: JSON.stringify({ request: payloadBase64 }),
      });

      if (!initiateResponse.ok) {
        const errorData = await initiateResponse.json().catch(() => ({}));
        throw new Error(errorData.message || "Failed to create PhonePe order");
      }

      const orderData = await initiateResponse.json();

      return {
        ...config,
        merchantId,
        sdkUrl: "https://phonepe.merchant.sdk/v1/phonepe-checkout.js",
        environment: isTestMode ? "test" : "production",
        options: {
          merchantId,
          merchantOrderId,
          amount: amountInPaise,
          redirectUrl,
          redirectMode: "REDIRECT",
          token: orderData.data?.token ?? orderData.data?.merchantTransactionId,
          checkoutUrl: orderData.data?.redirectUrl ?? orderData.data?.instrumentResponse?.redirectInfo?.url,
          cardType: payment.card_type,
        }
      };
    }

    default:
      throw new Error(`Gateway ${gatewayName} not supported`);
  }
}

async function generatePaymentReference(supabase: any): Promise<string> {
  let attempts = 0;
  const maxAttempts = 10;

  while (attempts < maxAttempts) {
    const date = new Date();
    const dateStr = date.toISOString().slice(0, 10).replace(/-/g, "");
    const randomNum = Array.from(crypto.getRandomValues(new Uint32Array(1)))[0].toString().padStart(6, "0").slice(-6);
    const reference = `PAY-${dateStr}-${randomNum}`;

    const { data } = await supabase
      .from("payments")
      .select("id")
      .eq("payment_reference", reference)
      .maybeSingle();

    if (!data) {
      return reference;
    }

    attempts++;
  }

  throw new Error("Failed to generate unique payment reference");
}


