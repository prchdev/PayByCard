// Client-side mirror of supabase/functions/_shared/settlementDate.ts — used to
// preview the expected settlement date on the Make Payment summary before the
// server records the authoritative value at initiation time.

export function settlementDaysFromTime(t: string | null | undefined): number | null {
  if (!t) return null;
  const s = String(t).trim().toLowerCase().replace(/\s+/g, '');
  if (s === 'instant' || s === 'same_day' || s === 'sameday' || s === 't+0' || s === 't0') return 0;
  const m = s.match(/^t\+(\d+)$/) || s.match(/^t(\d+)$/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n >= 0 && n <= 30) return n;
  }
  return null;
}

// Instant/same-day cycles settle within 2 hours on the transaction date itself —
// they never shift for weekends or banking holidays.
export function isInstantSettlement(t: string | null | undefined): boolean {
  return settlementDaysFromTime(t) === 0;
}

function isoOf(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function computeExpectedSettlementDate(
  settlementTime: string | null | undefined,
  holidays: string[],
  from: Date = new Date()
): string | null {
  const days = settlementDaysFromTime(settlementTime);
  if (days === null) return null;

  // Instant: the transaction date itself, never shifted.
  if (days === 0) return isoOf(from);

  const holidaySet = new Set((holidays || []).map((h) => String(h).slice(0, 10)));
  const target = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + days)
  );

  for (let i = 0; i < 60; i++) {
    const dow = target.getUTCDay();
    const iso = isoOf(target);
    if (dow !== 0 && dow !== 6 && !holidaySet.has(iso)) return iso;
    target.setUTCDate(target.getUTCDate() + 1);
  }
  return isoOf(target);
}

// Full expected settlement timestamp for display: instant = transaction time + 2
// hours; cycles = T+N date (holiday-shifted) at 23:00 IST. Returns an ISO UTC
// timestamp, or null when the cycle is unrecognised.
export function computeExpectedSettlementTimestamp(
  settlementTime: string | null | undefined,
  holidays: string[],
  from: Date = new Date()
): string | null {
  if (isInstantSettlement(settlementTime)) {
    return new Date(from.getTime() + 2 * 60 * 60 * 1000).toISOString();
  }
  const dateIso = computeExpectedSettlementDate(settlementTime, holidays, from);
  if (!dateIso) return null;
  // 23:00 IST = 17:30 UTC (IST = UTC+5:30).
  return `${dateIso}T17:30:00.000Z`;
}

export function fmtSettlementDateOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

// Formats a full ISO timestamp ("dd MMM yyyy, hh:mm AM/PM" IST) — used for
// expected settlement moments (instant = +2h, cycles = 11:00 PM IST).
export function fmtSettlementDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}
