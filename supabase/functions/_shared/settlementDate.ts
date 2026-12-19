// Shared settlement-date computation (used by edge functions).
// Settlement cycles: instant / same_day / t+0 … t+5. T+N settles N calendar
// days after the payment date; instant/same-day settles the same day (+2h).
// If the resulting date is a weekend or banking holiday, it shifts forward to
// the next working day (multiple back-to-back holidays handled).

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

function isoOf(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function computeExpectedSettlementDate(
  settlementTime: string | null | undefined,
  holidays: string[],
  from: Date = new Date()
): string | null {
  const days = settlementDaysFromTime(settlementTime);
  if (days === null) return null;

  const holidaySet = new Set((holidays || []).map((h) => String(h).slice(0, 10)));

  // Base target: payment date + N calendar days (the 23:00 time is the
  // day's settlement cut-off; only the date is stored/shown).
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
