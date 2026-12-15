/**
 * Family Plan remote setup (Premium). A child's phone may only PROPOSE: a reminder time for a medicine that is
 * already saved on the parent's phone, or simple mode on/off. The parent's phone shows each proposal and applies it
 * only after the parent taps Accept, re-reading the medicine from its own database.
 *
 * Safety (rule 3): a proposal never carries dose text and never adds or removes a dose. A reminder proposal moves
 * one existing reminder time to another time (the number of daily doses stays as the doctor wrote it); only a
 * medicine with no reminder times yet can get its first one. The dose text is copied as written, never edited.
 */
import type { MedicinePlan } from '@/lib/store/db';
import { parseHHMM } from './checkin';

/** A saved medicine of the parent's, as shared (sealed) with the family so the child can pick one. */
export interface MedOption {
  key: string;
  brand: string;
  strength: string;
  /** Dose text exactly as written on the prescription (shown, never changed). */
  instructions: string;
  times: string[];
}

export type ProposalBody = { kind: 'reminder'; medKey: string; slot: number | null; from: string | null; time: string } | { kind: 'simple'; on: boolean };

export type Proposal = ProposalBody & { pid: string; at: number };

/** On the parent's phone, waiting for Accept / Decline. */
export interface PendingProposal {
  p: Proposal;
  from: string;
  fromName: string;
  receivedAt: number;
}

/** On the child's phone: what this member proposed, and the parent's answer once it arrives. */
export interface SentProposal {
  p: Proposal;
  /** Shown to the child: the medicine's name and strength at the time (from the shared list). */
  label: string;
  result?: ProposalResult;
}

export type ProposalResult = 'accepted' | 'declined' | 'stale';

const MAX_MEDS = 20;
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '');
const isTime = (v: unknown): v is string => typeof v === 'string' && parseHHMM(v) !== null && /^\d{2}:\d{2}$/.test(v);

export const planKey = (id: number) => `plan:${id}`;

/** Parent's phone: the medicines a child may propose reminders for (active plans of the phone's owner). */
export function medOptions(plans: MedicinePlan[]): MedOption[] {
  return plans
    .filter((p) => p.active && p.id != null)
    .slice(0, MAX_MEDS)
    .map((p) => ({ key: planKey(p.id!), brand: clip(p.brand, 60), strength: clip(p.strength, 30), instructions: clip(p.instructions, 120), times: p.times.filter(isTime) }));
}

/** A short fingerprint of the list, so the parent's phone re-shares it only when it changed. */
export function medsFingerprint(meds: MedOption[]): string {
  return JSON.stringify(meds.map((m) => [m.key, m.brand, m.strength, m.instructions, m.times]));
}

/** Child's phone: checks a received list (anything malformed is dropped). */
export function checkMeds(v: unknown): MedOption[] | null {
  const list = (v as { meds?: unknown })?.meds;
  if (!Array.isArray(list) || list.length > MAX_MEDS) return null;
  const out: MedOption[] = [];
  for (const m of list as Array<Record<string, unknown>>) {
    if (typeof m?.key !== 'string' || !/^plan:\d+$/.test(m.key) || !clip(m.brand, 60)) return null;
    const times = Array.isArray(m.times) ? m.times.filter(isTime).slice(0, 8) : [];
    out.push({ key: m.key, brand: clip(m.brand, 60), strength: clip(m.strength, 30), instructions: clip(m.instructions, 120), times });
  }
  return out;
}

/**
 * Checks a proposal. Only the listed fields are kept, so nothing else (for example dose text) can ride along.
 * A reminder must name an existing slot (moving that time) or no slot (first reminder of a medicine with none).
 */
export function checkProposal(v: unknown): Proposal | null {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p.pid !== 'string' || !/^[\w-]{6,40}$/.test(p.pid)) return null;
  const at = Number(p.at);
  if (!Number.isFinite(at) || at <= 0) return null;
  if (p.kind === 'simple') {
    if (typeof p.on !== 'boolean') return null;
    return { pid: p.pid, at, kind: 'simple', on: p.on };
  }
  if (p.kind !== 'reminder' || typeof p.medKey !== 'string' || !/^plan:\d+$/.test(p.medKey) || !isTime(p.time)) return null;
  if (p.slot === null || p.slot === undefined) return { pid: p.pid, at, kind: 'reminder', medKey: p.medKey, slot: null, from: null, time: p.time };
  if (!Number.isInteger(p.slot) || (p.slot as number) < 0 || (p.slot as number) > 7 || !isTime(p.from)) return null;
  return { pid: p.pid, at, kind: 'reminder', medKey: p.medKey, slot: p.slot as number, from: p.from, time: p.time };
}

export type ReminderChange = { ok: true; planId: number; times: string[] } | { ok: false; reason: 'unknown' | 'stale' | 'same' };

/**
 * Parent's phone, on Accept: works out the new reminder times from the parent's OWN saved medicine. Returns only
 * the new times — the caller updates `times` and nothing else (brand, strength and dose text stay as written).
 */
export function reminderChange(p: Extract<Proposal, { kind: 'reminder' }>, plans: MedicinePlan[]): ReminderChange {
  const id = Number(p.medKey.slice(5));
  const plan = plans.find((x) => x.id === id && x.active);
  if (!plan) return { ok: false, reason: 'unknown' };
  let times: string[];
  if (p.slot === null) {
    if (plan.times.length > 0) return { ok: false, reason: 'stale' };
    times = [p.time];
  } else {
    if (plan.times[p.slot] !== p.from) return { ok: false, reason: 'stale' };
    if (p.from === p.time || plan.times.includes(p.time)) return { ok: false, reason: 'same' };
    times = plan.times.map((t, i) => (i === p.slot ? p.time : t));
  }
  return { ok: true, planId: id, times: [...times].sort() };
}
