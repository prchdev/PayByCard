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

export function fmtSettlementDateOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
