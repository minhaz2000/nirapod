/**
 * Medicine refill (pure). The user enters how many pills they have; every dose they mark as taken lowers the count
 * by the number they said they take each time. When the pills will last REFILL_WARNING_DAYS or fewer, the phone warns
 * (and, with the Family Plan, the family is told). It only counts — it never says what or how much to take (rule 3).
 */
import { REFILL_WARNING_DAYS } from '@/config/refill';
import type { DoseLog, MedicinePlan } from '@/lib/store/db';

export type StockPlan = Pick<MedicinePlan, 'times' | 'pillsLeft' | 'pillsPerDose' | 'active'>;

export interface RefillStatus {
  pillsLeft: number;
  /** Whole days the pills will last at the scheduled times, or null when the medicine has no fixed times. */
  daysLeft: number | null;
  low: boolean;
}

/** Pills per dose as entered (default 1; halves allowed). */
export const perDose = (p: Pick<MedicinePlan, 'pillsPerDose'>) => (p.pillsPerDose && p.pillsPerDose > 0 ? p.pillsPerDose : 1);

const half = (n: number) => Math.round(n * 2) / 2;

/** null when the user has not entered the pills in hand. */
export function refillStatus(plan: StockPlan, warnDays = REFILL_WARNING_DAYS): RefillStatus | null {
  if (plan.pillsLeft == null || !Number.isFinite(plan.pillsLeft)) return null;
  const pillsLeft = Math.max(0, half(plan.pillsLeft));
  const perDay = plan.times.length * perDose(plan);
  const daysLeft = perDay > 0 ? Math.floor(pillsLeft / perDay) : null;
  return { pillsLeft, daysLeft, low: plan.active !== false && daysLeft !== null && daysLeft <= warnDays };
}

/**
 * Change in the pill count when a dose mark changes: newly "taken" lowers it, un-marking a taken dose gives the pills
 * back. Other changes do nothing.
 */
export function stockDelta(prev: DoseLog['status'] | undefined, next: DoseLog['status'], pills: number): number {
  if (prev !== 'taken' && next === 'taken') return -pills;
  if (prev === 'taken' && next !== 'taken') return pills;
  return 0;
}

export function applyStock(pillsLeft: number, delta: number): number {
  return Math.max(0, half(pillsLeft + delta));
}

/** A refill alert is due once per low spell (entering a new count starts a new spell). */
export function needsRefillAlert(plan: StockPlan & Pick<MedicinePlan, 'refillAlertedAt'>, warnDays = REFILL_WARNING_DAYS): boolean {
  const s = refillStatus(plan, warnDays);
  return !!s?.low && !plan.refillAlertedAt;
}

/** Parses a typed pill count ("30", "৩০", "12.5"). null if not a sensible number. */
export function parsePills(raw: string): number | null {
  const ascii = raw.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).trim();
  if (!/^\d{1,4}(\.\d)?$/.test(ascii)) return null;
  const n = half(Number(ascii));
  return n >= 0 && n <= 5000 ? n : null;
}
