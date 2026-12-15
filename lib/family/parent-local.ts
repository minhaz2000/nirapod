'use client';
/**
 * Parent's phone: refill alerts to the family, the monthly summary, and remote-setup proposals — all worked out from
 * this phone's own data.
 */
import { refillStatus, needsRefillAlert } from '@/lib/care/refill';
import { getDb, ME, type MedicinePlan } from '@/lib/store/db';
import { doseLogsSince, listPlans, markRefillAlerted, updatePlan } from '@/lib/store/care';
import { updateSettings } from '@/lib/store/settings';
import { glucoseSince } from '@/lib/store/diabetes';
import { answerProposal, sendRefill, shareMeds, type FamilyState } from './client';
import { medOptions, reminderChange, type ProposalResult } from './remote';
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

/** Parent's phone (Premium): shares the saved-medicine list with the family when it changed. */
export async function syncMeds(t: Transport, s: FamilyState): Promise<FamilyState> {
  return shareMeds(t, s, medOptions(await listPlans(ME)));
}

/**
 * Parent's phone: the parent tapped Accept. The change is worked out from this phone's own saved medicine
 * (only its reminder times change; the dose text stays as written) or turns simple mode on/off here.
 * If the medicine changed since the proposal was made, nothing is applied and the child is told it was out of date.
 */
export async function acceptProposal(t: Transport, s: FamilyState, pid: string): Promise<{ state: FamilyState; result: ProposalResult }> {
  const pending = (s.proposals ?? []).find((x) => x.p.pid === pid);
  if (!pending) return { state: s, result: 'stale' };
  let result: ProposalResult = 'accepted';
  if (pending.p.kind === 'simple') {
    await updateSettings({ simpleMode: pending.p.on });
  } else {
    const change = reminderChange(pending.p, await listPlans(ME));
    if (change.ok) await updatePlan(change.planId, { times: change.times });
    else result = 'stale';
  }
  return { state: await answerProposal(t, s, pid, result), result };
}

export async function declineProposal(t: Transport, s: FamilyState, pid: string): Promise<FamilyState> {
  return answerProposal(t, s, pid, 'declined');
}
