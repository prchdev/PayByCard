// Shared settlement-date computation (used by edge functions).
// Settlement cycles: instant / same_day / t+0 … t+5.
// - Instant settles the same day within 2 hours of the transaction — the date is
//   ALWAYS the transaction date itself, even on weekends/banking holidays.
// - T+N settles on the Nth WORKING day after the transaction date (weekends and
//   banking holidays are skipped while counting, back-to-back included) at
//   11:00 PM IST (the settlement cut-off).
// - T+0 (non-instant) settles the same day at 11:00 PM if it is a working day,
//   otherwise on the next working day.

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
// they never shift for weekends or banking holidays. T+0 is NOT instant: it
// settles at the 11:00 PM cut-off on the next working day.
export function isInstantSettlement(t: string | null | undefined): boolean {
  if (!t) return false;
  const s = String(t).trim().toLowerCase().replace(/\s+/g, "");
  return s === "instant" || s === "same_day" || s === "sameday";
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
  if (isInstantSettlement(settlementTime)) return isoOf(from);

  // Count `days` working days, skipping weekends and banking holidays while
  // counting (cap 400 iterations). T+0 may land on the transaction date itself
  // when it is a working day; T+1+ count strictly after it.
  const holidaySet = new Set((holidays || []).map((h) => String(h).slice(0, 10)));
  const target = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())
  );
  // T+0: settle on the transaction date when it is a working day, otherwise the
  // next working day. T+N (N>=1): count N working days strictly after the
  // transaction date (cap 400 iterations).
  let remaining = days;
  if (remaining === 0) {
    for (let i = 0; i < 400; i++) {
      const dow = target.getUTCDay();
      const iso = isoOf(target);
      if (dow !== 0 && dow !== 6 && !holidaySet.has(iso)) return iso;
      target.setUTCDate(target.getUTCDate() + 1);
    }
    return isoOf(target);
  }
  for (let i = 0; i < 400; i++) {
    target.setUTCDate(target.getUTCDate() + 1);
    const dow = target.getUTCDay();
    const iso = isoOf(target);
    if (dow !== 0 && dow !== 6 && !holidaySet.has(iso)) {
      remaining--;
      if (remaining === 0) return iso;
    }
  }
  return isoOf(target);
}

// Full expected settlement timestamp for display: instant = transaction time + 2
// hours; cycles = T+N date (working-day counted) at 23:00 IST. Returns an ISO
// UTC timestamp, or null when the cycle is unrecognised.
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
