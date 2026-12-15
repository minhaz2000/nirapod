/**
 * Monthly summary (pure). Built on the parent's phone from local data only — check-ins, glucose average, number of
 * low readings, medicine reminders taken — and shared sealed with the family key. Numbers only: the only advice the
 * app attaches is "Show this to your doctor".
 */
import { GLUCOSE_CONFIG } from '@/config/glucose';
import { adherence } from '@/lib/care/schedule';
import type { DoseLog, MedicinePlan } from '@/lib/store/db';

export interface MonthlySummary {
  /** "YYYY-MM" (phone's local time). */
  month: string;
  /** Period covered: the 1st of the month to the moment it was made. */
  from: number;
  to: number;
  /** Days in the period so far. */
  days: number;
  checkinDays: number;
  glucose: { count: number; avgMmol: number | null; lows: number };
  doses: { taken: number; scheduled: number };
}

/** Local calendar day "YYYY-MM-DD". */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function monthStart(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

export interface SummaryInput {
  /** Days ("YYYY-MM-DD") the parent tapped "I'm fine today". */
  checkinDays: readonly string[];
  readings: ReadonlyArray<{ takenAt: number; mmol: number }>;
  plans: readonly MedicinePlan[];
  logs: readonly DoseLog[];
}

export function buildMonthlySummary(now: number, input: SummaryInput): MonthlySummary {
  const from = monthStart(now);
  const month = localDay(from).slice(0, 7);
  const days = new Date(now).getDate();
  const checkinDays = new Set(input.checkinDays.filter((d) => d.startsWith(month) && d <= localDay(now))).size;
  const readings = input.readings.filter((r) => r.takenAt >= from && r.takenAt <= now && Number.isFinite(r.mmol));
  const avg = readings.length ? Math.round((readings.reduce((s, r) => s + r.mmol, 0) / readings.length) * 10) / 10 : null;
  const lows = readings.filter((r) => r.mmol < GLUCOSE_CONFIG.hypoglycaemiaBelowMmol).length;
  let taken = 0;
  let scheduled = 0;
  for (const p of input.plans) {
    const a = adherence({ ...p, active: true }, input.logs, Math.max(from, p.startDate), now);
    taken += a.taken;
    scheduled += a.scheduled;
  }
  return { month, from, to: now, days, checkinDays, glucose: { count: readings.length, avgMmol: avg, lows }, doses: { taken, scheduled } };
}

const int = (v: unknown, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null);

/** Validates a received summary: only these numbers are kept (anything else in the item is ignored). */
export function checkSummary(p: unknown): MonthlySummary | null {
  if (!p || typeof p !== 'object') return null;
  const v = p as Record<string, unknown>;
  const g = (v.glucose ?? {}) as Record<string, unknown>;
  const d = (v.doses ?? {}) as Record<string, unknown>;
  if (typeof v.month !== 'string' || !/^\d{4}-\d{2}$/.test(v.month)) return null;
  const from = int(v.from, 1e14);
  const to = int(v.to, 1e14);
  const days = int(v.days, 31);
  const checkinDays = int(v.checkinDays, 31);
  const count = int(g.count, 10_000);
  const lows = int(g.lows, 10_000);
  const taken = int(d.taken, 10_000);
  const scheduled = int(d.scheduled, 10_000);
  const avg = g.avgMmol === null ? null : typeof g.avgMmol === 'number' && g.avgMmol > 0 && g.avgMmol < 60 ? Math.round(g.avgMmol * 10) / 10 : undefined;
  if ([from, to, days, checkinDays, count, lows, taken, scheduled].some((x) => x === null) || avg === undefined) return null;
  return {
    month: v.month,
    from: from!,
    to: to!,
    days: days!,
    checkinDays: checkinDays!,
    glucose: { count: count!, avgMmol: avg, lows: lows! },
    doses: { taken: taken!, scheduled: scheduled! },
  };
}
