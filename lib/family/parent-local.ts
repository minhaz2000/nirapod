'use client';
/** Parent's phone: refill alerts to the family and the monthly summary, built from this phone's own data. */
import { refillStatus, needsRefillAlert } from '@/lib/care/refill';
import { getDb, ME, type MedicinePlan } from '@/lib/store/db';
import { doseLogsSince, listPlans, markRefillAlerted } from '@/lib/store/care';
import { glucoseSince } from '@/lib/store/diabetes';
import { sendRefill, type FamilyState } from './client';
import { buildMonthlySummary, monthStart, type MonthlySummary } from './summary';
import type { Transport } from './transport';

export interface LowMedicine {
  plan: MedicinePlan;
  daysLeft: number;
}

/**
 * Finds medicines that just ran low (once per low spell), marks them alerted and, if the family can be told, sends
 * each one sealed to the family. Returns them so the caller can show this phone's own alert.
 */
export async function checkRefills(t: Transport | null, s: FamilyState | null, tellFamily: boolean, now = Date.now()): Promise<LowMedicine[]> {
  const out: LowMedicine[] = [];
  for (const plan of await listPlans(ME)) {
    if (!needsRefillAlert(plan)) continue;
    const st = refillStatus(plan)!;
    out.push({ plan, daysLeft: st.daysLeft ?? 0 });
    if (t && s && tellFamily && Object.keys(s.members ?? {}).length) {
      await sendRefill(t, s, { brand: plan.brand, strength: plan.strength, daysLeft: st.daysLeft ?? 0, at: now });
    }
    await markRefillAlerted(plan.id!, now);
  }
  return out;
}

/** This month so far, from this phone's check-ins, glucose readings and dose marks (the owner's data only). */
export async function mySummary(s: FamilyState | null, now = Date.now()): Promise<MonthlySummary> {
  const from = monthStart(now);
  const [readings, plans, logs] = await Promise.all([
    glucoseSince(ME, from),
    getDb().medicines.where('personId').equals(ME).toArray(),
    doseLogsSince(ME, from),
  ]);
  return buildMonthlySummary(now, { checkinDays: s?.checkinDays ?? [], readings, plans, logs });
}
