import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

import { serveUser } from "../_shared/session.ts";
import { getPaymentRestrictions } from "../_shared/paymentRestrictions.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-pbc-session, x-pbc-admin-session",
};

serveUser(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 200,
      headers: corsHeaders,
    });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const clientIP = req.headers.get('x-forwarded-for')?.split(',')[0].trim()
      || req.headers.get('x-real-ip')
      || 'unknown';
    const currentTimestamp = new Date().toISOString();

    const {
      userId,
      full_name,
      bank_account,
      ifsc,
      bank_name,
      branch_name,
      account_type,
      email,
      mobile,
      pan_number,
      ipAddress,
    } = await req.json();

    const resolvedIP = ipAddress || clientIP;

    if (!userId) {
      return new Response(
        JSON.stringify({ error: 'Missing userId' }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    if (!full_name || !bank_account || !ifsc || !bank_name || !branch_name || !account_type || !email || !mobile) {
      return new Response(
        JSON.stringify({ error: 'Missing required fields' }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    if (!['Saving', 'Current'].includes(account_type)) {
      return new Response(
        JSON.stringify({ error: 'Invalid account type' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    // ── Server-side length and format validation ───────────────────────────────
    if (full_name.trim().length < 2 || full_name.length > 100) {
      return new Response(JSON.stringify({ error: 'Account holder name must be 2–100 characters' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const cleanAccount = String(bank_account).replace(/[\s-]/g, '');
    if (cleanAccount.length < 6 || cleanAccount.length > 20 || !/^[A-Za-z0-9]+$/.test(cleanAccount)) {
      return new Response(JSON.stringify({ error: 'Bank account number must be 6–20 alphanumeric characters' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    if (bank_name.length < 2 || bank_name.length > 100) {
      return new Response(JSON.stringify({ error: 'Bank name must be 2–100 characters' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    if (branch_name.length < 2 || branch_name.length > 100) {
      return new Response(JSON.stringify({ error: 'Branch name must be 2–100 characters' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const emailRegex = /^[a-zA-Z0-9._%+\-]{1,64}@[a-zA-Z0-9.\-]{1,255}\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(email)) {
      return new Response(JSON.stringify({ error: 'Invalid email format' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const mobileRegex = /^\d{10}$/;
    if (!mobileRegex.test(mobile.replace(/^\+91/, '').replace(/\D/g, ''))) {
      return new Response(JSON.stringify({ error: 'Mobile number must be 10 digits' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    if (!pan_number || !String(pan_number).trim()) {
      return new Response(JSON.stringify({ error: 'PAN Number is required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
    if (!panRegex.test(String(pan_number).toUpperCase())) {
      return new Response(JSON.stringify({ error: 'Invalid PAN format (e.g. ABCDE1234F)' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const ifscUpper = ifsc.toUpperCase();
    if (ifscUpper.length !== 11) {
      return new Response(
        JSON.stringify({ error: 'IFSC code must be 11 characters' }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    // ── Credit card bill payment detection ─────────────────────────────────────
    const restrictions = await getPaymentRestrictions(supabase);

    const CREDIT_CARD_IFSCS = new Set([
      'ICIC0000104', 'ICIC0000105', 'ICIC0000106',
      'HDFC0000207', 'HDFC0000208',
      'SBIN0003833',
      'UTIB0000450',
      'YESB0000001',
      'KKBK0000801', 'KKBK0000802',
      'SCBL0032001',
      'BARB0VIPCARD',
      'CIUB0000001',
    ]);

    if (CREDIT_CARD_IFSCS.has(ifscUpper) && !restrictions.allow_credit_card_payment) {
      return new Response(
        JSON.stringify({
          error: 'This IFSC code is for credit card bill payments. Adding credit card accounts as beneficiaries is not allowed.',
          credit_card: true,
        }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    if (/^\d{15,16}$/.test(cleanAccount) && !restrictions.allow_credit_card_payment) {
      const first = cleanAccount[0];
      const len = cleanAccount.length;
      if (first === '4' || (first === '5' && len === 16) || (first === '6' && len === 16)) {
        return new Response(
          JSON.stringify({
            error: 'The account number entered appears to be a credit card number. Credit card bill payments are not allowed through this platform.',
            credit_card: true,
          }),
          {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }
    }

    // ── CashFree bank account name verification ──────────────────────────────────
    // When CashFree DigiLocker KYC is enabled, verify the beneficiary's banking
    // name via CashFree's bank verification API using account number + IFSC.
    // The API-returned name (with honorifics stripped) overrides the user-entered
    // name. If the account holder name cannot be fetched, the beneficiary is NOT
    // saved and the user is asked to verify the account details.
    let resolvedFullName = full_name;

    const { data: cfProvider } = await supabase
      .from('kyc_method_settings')
      .select('provider_name, environment, is_enabled, production_api_key, production_api_secret, test_api_key, test_api_secret, production_public_key, test_public_key')
      .eq('is_enabled', true)
      .ilike('provider_name', '%CashFree%')
      .maybeSingle();

    if (cfProvider) {
      const isProd = cfProvider.environment === 'production';
      const cfKey = isProd ? cfProvider.production_api_key : cfProvider.test_api_key;
      const cfSecret = isProd ? cfProvider.production_api_secret : cfProvider.test_api_secret;
      const cfPubKey = isProd ? (cfProvider.production_public_key || '') : (cfProvider.test_public_key || '');

      // Fail closed: when CashFree is enabled but the account holder name cannot
      // be fetched, the beneficiary must not be saved with an unverified name.
      if (!cfKey || !cfSecret) {
        return new Response(
          JSON.stringify({ error: 'Unable to fetch Beneficiary Account Holder Name. Please verify account details.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      try {
          const cfBase = isProd ? 'https://api.cashfree.com' : 'https://sandbox.cashfree.com';
          const epoch = Math.floor(Date.now() / 1000);
          const sigPayload = `${cfKey}.${epoch}`;
          const pemBody = (cfPubKey || '').replace(/-----BEGIN (CERTIFICATE|PUBLIC KEY)-----/g, '').replace(/-----END (CERTIFICATE|PUBLIC KEY)-----/g, '').replace(/\s+/g, '');
          let cfSignature = '';
          if (pemBody) {
            try {
              const binaryDer = Uint8Array.from(atob(pemBody), (c) => c.charCodeAt(0));
              const cryptoKey = await crypto.subtle.importKey('spki', binaryDer.buffer, { name: 'RSA-OAEP', hash: 'SHA-1' }, false, ['encrypt']);
              const encrypted = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, cryptoKey, new TextEncoder().encode(sigPayload));
              cfSignature = btoa(String.fromCharCode(...new Uint8Array(encrypted)));
            } catch { /* 2FA optional */ }
          }

          const bankRes = await fetch(`${cfBase}/verification/bank-account/sync`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-client-id': cfKey,
              'x-client-secret': cfSecret,
              ...(cfSignature ? { 'x-cf-signature': cfSignature } : {}),
            },
            body: JSON.stringify({
              bank_account: cleanAccount,
              ifsc: ifscUpper,
              name: full_name,
            }),
          });

          if (bankRes.ok) {
            const bankData = await bankRes.json();
            const apiName = bankData?.data?.name_at_bank
              || bankData?.data?.nameAtBank
              || bankData?.name_at_bank
              || bankData?.nameAtBank
              || bankData?.name
              || '';
            const verificationStatus = String(bankData?.status || bankData?.data?.status || '').toUpperCase();
            const isVerified = bankRes.ok && ['VALID', 'SUCCESS', 'COMPLETED', 'VERIFIED'].includes(verificationStatus);
            if (verificationStatus && !isVerified) {
              console.warn('[save-beneficiary] CashFree bank verification status:', verificationStatus || 'UNKNOWN');
              return new Response(
                JSON.stringify({ error: 'Unable to fetch Beneficiary Account Holder Name. Please verify account details.' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
              );
            }
            const trimmedName = typeof apiName === 'string' ? apiName.trim() : '';
            if (trimmedName.length < 2) {
              console.warn('[save-beneficiary] CashFree returned no usable name for account verification');
              return new Response(
                JSON.stringify({ error: 'Unable to fetch Beneficiary Account Holder Name. Please verify account details.' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
              );
            }
            const honorifics = /^(mr|mrs|miss|ms|shri|smt|dr|sri|ku)\s*\.?\s+/i;
            resolvedFullName = trimmedName.replace(honorifics, '').trim();
            if (resolvedFullName.length < 2) {
              resolvedFullName = trimmedName;
            }
          } else {
            const errBody = await bankRes.text().catch(() => '');
            console.warn('[save-beneficiary] CashFree bank verification returned HTTP', bankRes.status, errBody.slice(0, 300));
            return new Response(
              JSON.stringify({ error: 'Unable to fetch Beneficiary Account Holder Name. Please verify account details.' }),
              { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
          }
      } catch (e) {
          console.warn('[save-beneficiary] CashFree bank verification failed:', (e as Error).message);
          return new Response(
            JSON.stringify({ error: 'Unable to fetch Beneficiary Account Holder Name. Please verify account details.' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
      }
    }

    const ifscResponse = await fetch(`https://ifsc.razorpay.com/${ifscUpper}`);

    try {
      if (!ifscResponse.ok) {
        return new Response(
          JSON.stringify({ error: 'Invalid IFSC code. Please verify the IFSC code before saving.' }),
          {
            status: 400,
            headers: {
              ...corsHeaders,
              'Content-Type': 'application/json',
            },
          }
        );
      }
    } catch (ifscError) {
      return new Response(
        JSON.stringify({ error: 'Could not validate IFSC code. Please verify the IFSC code before saving.' }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    const { data: userRecord, error: userCheckError } = await supabase
      .from('users')
      .select('id, first_name, last_name, full_name, email, mobile_number, kyc_completed, is_disabled, is_restricted')
      .eq('id', userId)
      .maybeSingle();

    if (userCheckError || !userRecord) {
      return new Response(
        JSON.stringify({ error: 'Invalid user' }),
        {
          status: 401,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    if (userRecord.is_disabled) {
      return new Response(
        JSON.stringify({ error: 'Your account has been disabled. Please contact support.' }),
        {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    if (userRecord.is_restricted) {
      return new Response(
        JSON.stringify({ error: 'Your account is restricted. Please contact support.' }),
        {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    // ── KYC verification gate ────────────────────────────────────────────────
    if (!userRecord.kyc_completed) {
      return new Response(
        JSON.stringify({ error: 'KYC verification is required before adding beneficiaries. Please complete your KYC first.' }),
        {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    // ── Self-transfer check ────────────────────────────────────────────────
    // Build a canonical name for the registered user
    const normalize = (s: string) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const userFullName = normalize(
      userRecord.full_name ||
      `${userRecord.first_name || ''} ${userRecord.last_name || ''}`.trim()
    );
    const userEmail    = normalize(userRecord.email || '');
    const userMobile   = (userRecord.mobile_number || '').replace(/\D/g, '').slice(-10);

    const bName   = normalize(resolvedFullName);
    const bEmail  = normalize(email);
    const bMobile = (mobile || '').replace(/\D/g, '').slice(-10);

    const emailMatch  = userEmail  && bEmail  && userEmail  === bEmail;
    const mobileMatch = userMobile && bMobile && userMobile === bMobile;

    // Check PAN match against user's own KYC PAN
    let panMatch = false;
    if (pan_number) {
      const { data: panRecord } = await supabase
        .from('kyc_pan_verification')
        .select('pan_number')
        .eq('user_id', userId)
        .maybeSingle();
      if (panRecord?.pan_number) {
        panMatch = panRecord.pan_number.trim().toUpperCase() === pan_number.trim().toUpperCase();
      }
    }

    // Check name match — beneficiary full name vs logged-in user's name
    const nameMatch = userFullName && bName && userFullName === bName;

    // Block if any individual identity field matches the logged-in user
    if ((emailMatch || mobileMatch || panMatch || nameMatch) && !restrictions.allow_self_transfer) {
      const matchedField = panMatch ? 'PAN number'
        : nameMatch ? 'name'
        : emailMatch ? 'email address'
        : 'mobile number';
      return new Response(
        JSON.stringify({
          error:
            `Sending money to your own account using this platform is strictly prohibited as per RBI norms. ` +
            `The beneficiary ${matchedField} matches your registered account.`,
          self_transfer: true,
        }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const { data: existing, error: checkError } = await supabase
      .from('beneficiaries')
      .select('id')
      .eq('user_id', userId)
      .eq('bank_account', cleanAccount)
      .eq('ifsc', ifscUpper)
      .maybeSingle();

    if (checkError) {
      return new Response(
        JSON.stringify({ error: 'Failed to check existing beneficiary' }),
        {
          status: 500,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    if (existing) {
      return new Response(
        JSON.stringify({ error: 'Beneficiary already exists with this account number and IFSC code' }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    const { data, error } = await supabase
      .from('beneficiaries')
      .insert([{
        user_id: userId,
        full_name: resolvedFullName,
        bank_account: cleanAccount,
        ifsc: ifscUpper,
        bank_name,
        branch_name,
        account_type,
        email,
        mobile,
        pan_number: pan_number || null,
        status: 'Active',
        created_by: userId,
        updated_by: userId,
        created_ip: resolvedIP,
        created_timestamp: currentTimestamp,
        updated_ip: resolvedIP,
        updated_timestamp: currentTimestamp
      }])
      .select()
      .single();

    if (error) {
      return new Response(
        JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    return new Response(
      JSON.stringify({ success: true, beneficiary: data }),
      {
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
        },
      }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
        },
      }
    );
  }
});



