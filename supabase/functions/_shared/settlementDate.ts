// Shared settlement-date computation (used by edge functions).
// Settlement cycles: instant / same_day / t+0 … t+5.
// - Instant settles the same day within 2 hours of the transaction — the date is
//   ALWAYS the transaction date itself, even on weekends/banking holidays.
// - T+N settles N calendar days after the transaction date at 11:00 PM (the
//   settlement cut-off). If that date falls on a weekend or banking holiday,
//   it shifts forward to the next working day (back-to-back holidays handled).

export function settlementDaysFromTime(t: string | null | undefined): number | null {
  if (!t) return null;
  const s = String(t).trim().toLowerCase().replace(/\s+/g, "");
  if (s === "instant" || s === "same_day" || s === "sameday" || s === "t+0" || s === "t0") return 0;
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
  return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1 < 10 ? "0" : ""}${d.getUTCMonth() + 1}-${d.getUTCDate() < 10 ? "0" : ""}${d.getUTCDate()}`;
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

  // Base target: transaction date + N calendar days; 11:00 PM is the day's
  // settlement cut-off (only the date is stored/shown for cycles).
  const target = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + days)
  );

  // Shift forward past weekends and banking holidays (cap 60 iterations).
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
