/**
 * Family Plan on the phone: pairing, approvals, key rotation, check-ins and emergency alerts.
 * Every function takes the current state and returns the next one (the caller saves it in IndexedDB, or keeps it in
 * memory in demo mode). Everything sent is sealed with the family key first (lib/family/crypto.ts).
 */
import { CHECKIN_DEADLINE_DEFAULT } from '@/config/family';
import { parseHHMM } from './checkin';
import {
  newDeviceKeyPair,
  newFamilyKey,
  newPairCode,
  openInvite,
  openWithAny,
  pairLookup,
  randomId,
  seal,
  sealInvite,
  unwrapFamilyKey,
  wrapFamilyKey,
  type DeviceKeyPair,
  type Invite,
  type Sealed,
  type WrappedKey,
} from './crypto';
import type { DeviceView, InboxItem } from './relay';
import { checkSummary, localDay, type MonthlySummary } from './summary';
import type { Transport } from './transport';
import { checkVoicePayload, type VoiceKind, type VoicePayload } from './voice';

export type AlertEvent = 'low_sugar' | 'emergency_999';

export interface FamilyAlert {
  id: string;
  event: AlertEvent;
  at: number;
  location?: { lat: number; lng: number };
  seen: boolean;
}

/** "Running low" notice about one of the parent's medicines (what the family's phones receive). */
export interface RefillNotice {
  id: string;
  brand: string;
  strength: string;
  daysLeft: number;
  at: number;
  seen: boolean;
}

/** A voice reminder this member sent (the audio itself is not kept here). */
export interface SentVoice {
  rid: string;
  time: string;
  kind: VoiceKind;
  seconds: number;
  sentAt: number;
}

export interface Member {
  name: string;
  pub: JsonWebKey;
  approvedAt: number;
}

export interface FamilyState {
  id: 'family';
  role: 'parent' | 'member';
  familyId: string;
  deviceId: string;
  token: string;
  /** Family keys, newest first (older ones decrypt items sent just before a rotation). */
  keys: string[];
  device: DeviceKeyPair;
  status: 'pending' | 'approved';
  createdAt: number;
  /** The relay no longer knows this device (removed by the parent, or the family was closed). */
  removed?: boolean;
  /** Day ("YYYY-MM-DD") the missed check-in banner was dismissed. */
  missedDismissed?: string;
  /** Parent sets it; members receive it. "HH:MM". */
  checkinDeadline: string;
  // Parent's phone
  members?: Record<string, Member>;
  shareLocation?: boolean;
  lastCheckinSentAt?: number;
  /** Days ("YYYY-MM-DD") the parent tapped "I'm fine today" (for the monthly summary; last ~2 months). */
  checkinDays?: string[];
  lastSummarySentAt?: number;
  // Member's phone
  myName?: string;
  parentLabel?: string;
  parentPhone?: string;
  lastCheckinAt?: number;
  alerts?: FamilyAlert[];
  keyChangedAt?: number;
  sentVoices?: SentVoice[];
  refills?: RefillNotice[];
  summaries?: MonthlySummary[];
}

/** What a join request carries (sealed with the family key, so the relay cannot read it). */
interface Hello {
  name: string;
  pub: JsonWebKey;
}

export interface JoinRequest {
  id: string;
  /** null when it cannot be decrypted with our key: someone without the invite — reject it. */
  name: string | null;
  pub: JsonWebKey | null;
}

export const auth = (s: Pick<FamilyState, 'familyId' | 'deviceId' | 'token'>) => `Bearer ${s.familyId}.${s.deviceId}.${s.token}`;

const MAX_OLD_KEYS = 2;
const MAX_ALERTS = 20;
const MAX_REFILLS = 10;
const MAX_SUMMARIES = 3;
const MAX_CHECKIN_DAYS = 62;

function clip(text: string, n: number) {
  return text.trim().replace(/\s+/g, ' ').slice(0, n);
}

// ---------- setup and pairing ----------

export async function createFamily(t: Transport, now = Date.now()): Promise<FamilyState> {
  const familyId = randomId();
  const key = newFamilyKey();
  const device = await newDeviceKeyPair();
  const { deviceId, token } = await t.request<{ deviceId: string; token: string }>('POST', 'create', null, { familyId });
  return {
    id: 'family',
    role: 'parent',
    familyId,
    deviceId,
    token,
    keys: [key],
    device,
    status: 'approved',
    createdAt: now,
    checkinDeadline: CHECKIN_DEADLINE_DEFAULT,
    members: {},
    shareLocation: false,
  };
}

export const inviteOf = (s: FamilyState): Invite => ({ f: s.familyId, k: s.keys[0]! });

/** Puts the invite on the relay under a 6-word code (encrypted with a key from the words; one use, 10 minutes). */
export async function createPairCode(t: Transport, s: FamilyState): Promise<string[]> {
  const words = newPairCode();
  await t.request('POST', 'pair', null, { lookup: await pairLookup(words), item: await sealInvite(words, inviteOf(s)) });
  return words;
}

export async function inviteFromWords(t: Transport, words: string[]): Promise<Invite> {
  const { item } = await t.request<{ item: Sealed }>('POST', 'pair-take', null, { lookup: await pairLookup(words) });
  return openInvite(words, item);
}

export interface JoinDetails {
  myName: string;
  parentLabel: string;
  parentPhone?: string;
}

export async function joinFamily(t: Transport, invite: Invite, d: JoinDetails, now = Date.now()): Promise<FamilyState> {
  const device = await newDeviceKeyPair();
  const myName = clip(d.myName, 40);
  const hello = await seal(invite.k, invite.f, 'welcome', { name: myName, pub: device.publicJwk } satisfies Hello);
  const { deviceId, token } = await t.request<{ deviceId: string; token: string }>('POST', 'join', null, { familyId: invite.f, hello });
  return {
    id: 'family',
    role: 'member',
    familyId: invite.f,
    deviceId,
    token,
    keys: [invite.k],
    device,
    status: 'pending',
    createdAt: now,
    checkinDeadline: CHECKIN_DEADLINE_DEFAULT,
    myName,
    parentLabel: clip(d.parentLabel, 30),
    ...(d.parentPhone ? { parentPhone: d.parentPhone.replace(/[^\d+]/g, '').slice(0, 16) } : {}),
    alerts: [],
  };
}

export async function listDevices(t: Transport, s: FamilyState): Promise<DeviceView[]> {
  return (await t.request<{ devices: DeviceView[] }>('GET', 'devices', auth(s))).devices;
}

/** Parent: join requests waiting for approval, with the name decrypted on this phone. */
export async function joinRequests(t: Transport, s: FamilyState): Promise<JoinRequest[]> {
  const devices = await listDevices(t, s);
  const out: JoinRequest[] = [];
  for (const d of devices) {
    if (d.status !== 'pending') continue;
    try {
      const h = await openWithAny<Hello>(s.keys, s.familyId, 'welcome', d.hello!);
      out.push({ id: d.id, name: clip(String(h.name), 40), pub: h.pub });
    } catch {
      out.push({ id: d.id, name: null, pub: null });
    }
  }
  return out;
}

/** Parent approves a device on their own phone; it then receives the check-in time. */
export async function approveDevice(t: Transport, s: FamilyState, req: JoinRequest, now = Date.now()): Promise<FamilyState> {
  if (!req.pub || req.name === null) throw new Error('cannot approve an unreadable request');
  await t.request('POST', 'approve', auth(s), { deviceId: req.id });
  const next = { ...s, members: { ...s.members, [req.id]: { name: req.name, pub: req.pub, approvedAt: now } } };
  await sendSealed(t, next, 'settings', { checkinDeadline: next.checkinDeadline }, req.id);
  return next;
}

/** Parent removes a device (or rejects a request): the family key is rotated and re-shared with the others. */
export async function removeDevice(t: Transport, s: FamilyState, deviceId: string, now = Date.now()): Promise<FamilyState> {
  await t.request('POST', 'remove', auth(s), { deviceId });
  const members = { ...s.members };
  const wasMember = deviceId in members;
  delete members[deviceId];
  if (!wasMember) return { ...s, members };
  return rotateKey(t, { ...s, members }, now);
}

export async function rotateKey(t: Transport, s: FamilyState, now = Date.now()): Promise<FamilyState> {
  const newKey = newFamilyKey();
  for (const [id, m] of Object.entries(s.members ?? {})) {
    const wrapped = await wrapFamilyKey(newKey, m.pub, s.familyId);
    // Sealed with the current key as well: members know it came from inside the family.
    await sendSealed(t, s, 'rekey', { wrapped }, id);
  }
  return { ...s, keys: [newKey, ...s.keys].slice(0, MAX_OLD_KEYS + 1), keyChangedAt: now };
}

// ---------- sending ----------

async function sendSealed(t: Transport, s: FamilyState, type: string, payload: unknown, to?: string) {
  const item = await seal(s.keys[0]!, s.familyId, type, payload);
  return t.request<{ id: string | null; delivered: number }>('POST', 'send', auth(s), { type, item, ...(to ? { to } : {}) });
}

export async function sendCheckin(t: Transport, s: FamilyState, now = Date.now()): Promise<FamilyState> {
  await sendSealed(t, s, 'checkin', { at: now });
  const day = localDay(now);
  const days = [day, ...(s.checkinDays ?? []).filter((d) => d !== day)].slice(0, MAX_CHECKIN_DAYS);
  return { ...s, lastCheckinSentAt: now, checkinDays: days };
}

export async function setCheckinDeadline(t: Transport, s: FamilyState, deadline: string): Promise<FamilyState> {
  if (!parseHHMM(deadline)) throw new Error('bad time');
  const next = { ...s, checkinDeadline: deadline };
  if (Object.keys(next.members ?? {}).length) await sendSealed(t, next, 'settings', { checkinDeadline: deadline });
  return next;
}

export interface AlertPayload {
  event: AlertEvent;
  at: number;
  location?: { lat: number; lng: number };
}

/** The alert carries only the event, the time and (if the parent turned it on) the location. */
export function alertPayload(event: AlertEvent, at: number, location?: { lat: number; lng: number } | null): AlertPayload {
  return {
    event,
    at,
    ...(location ? { location: { lat: Math.round(location.lat * 1e5) / 1e5, lng: Math.round(location.lng * 1e5) / 1e5 } } : {}),
  };
}

export async function sendAlert(t: Transport, s: FamilyState, payload: AlertPayload) {
  return sendSealed(t, s, 'alert', payload);
}

/** The parent's device (members send voice reminders only to it). */
export async function parentDeviceId(t: Transport, s: FamilyState): Promise<string> {
  const p = (await listDevices(t, s)).find((d) => d.role === 'parent');
  if (!p) throw new Error('no parent device');
  return p.id;
}

/** Member: sends a recorded voice reminder (sealed) to the parent's phone only. */
export async function sendVoice(t: Transport, s: FamilyState, v: VoicePayload, now = Date.now()): Promise<FamilyState> {
  if (s.role !== 'member') throw new Error('members send voice reminders');
  const ok = checkVoicePayload(v);
  if (!ok) throw new Error('bad voice reminder');
  await sendSealed(t, s, 'voice', ok, await parentDeviceId(t, s));
  const sent: SentVoice = { rid: ok.rid, time: ok.time, kind: ok.kind, seconds: ok.seconds, sentAt: now };
  return { ...s, sentVoices: [sent, ...(s.sentVoices ?? []).filter((x) => x.rid !== ok.rid)] };
}

/** Member: asks the parent's phone to delete one of this member's voice reminders. */
export async function deleteVoice(t: Transport, s: FamilyState, rid: string): Promise<FamilyState> {
  await sendSealed(t, s, 'voice-del', { rid }, await parentDeviceId(t, s));
  return { ...s, sentVoices: (s.sentVoices ?? []).filter((x) => x.rid !== rid) };
}

export interface RefillPayload {
  brand: string;
  strength: string;
  daysLeft: number;
  at: number;
}

/** Parent: tells the family one medicine is running low (name, strength and days left only). */
export async function sendRefill(t: Transport, s: FamilyState, p: RefillPayload) {
  return sendSealed(t, s, 'refill', { brand: clip(p.brand, 60), strength: clip(p.strength, 30), daysLeft: Math.max(0, Math.floor(p.daysLeft)), at: p.at });
}

/** Parent: shares the monthly summary (numbers only). */
export async function sendSummary(t: Transport, s: FamilyState, summary: MonthlySummary, now = Date.now()): Promise<FamilyState> {
  const ok = checkSummary(summary);
  if (!ok) throw new Error('bad summary');
  await sendSealed(t, s, 'summary', ok);
  return { ...s, lastSummarySentAt: now };
}

export const markRefillsSeen = (s: FamilyState): FamilyState => ({ ...s, refills: (s.refills ?? []).map((r) => ({ ...r, seen: true })) });

// ---------- receiving ----------

/** A voice reminder received on the parent's phone (the caller stores the audio in IndexedDB). */
export interface ReceivedVoice extends VoicePayload {
  from: string;
  fromName: string;
  receivedAt: number;
}

export interface PollResult {
  state: FamilyState;
  /** New alerts received in this poll. */
  alerts: FamilyAlert[];
  /** Parent's phone: new or replaced voice reminders, and removals asked by their senders. */
  voices: ReceivedVoice[];
  voiceRemovals: Array<{ from: string; rid: string }>;
  /** Member's phone: new refill notices. */
  refills: RefillNotice[];
  /** The family no longer exists on the relay or this device was removed. */
  removed: boolean;
}

interface Fresh {
  alerts: FamilyAlert[];
  voices: ReceivedVoice[];
  voiceRemovals: Array<{ from: string; rid: string }>;
  refills: RefillNotice[];
}

async function applyItem(s: FamilyState, it: InboxItem, fresh: Fresh): Promise<FamilyState> {
  try {
    const sender = s.members?.[it.from];
    if (it.type === 'voice') {
      // Only the parent keeps voice reminders, and only from an approved family member.
      if (s.role !== 'parent' || !sender) return s;
      const p = checkVoicePayload(await openWithAny(s.keys, s.familyId, 'voice', it.item));
      if (p) fresh.voices.push({ ...p, from: it.from, fromName: sender.name, receivedAt: it.at });
      return s;
    }
    if (it.type === 'voice-del') {
      if (s.role !== 'parent' || !sender) return s;
      const p = await openWithAny<{ rid: unknown }>(s.keys, s.familyId, 'voice-del', it.item);
      if (typeof p.rid === 'string') fresh.voiceRemovals.push({ from: it.from, rid: p.rid });
      return s;
    }
    if (it.type === 'refill') {
      if (s.role !== 'member') return s;
      const p = await openWithAny<Record<string, unknown>>(s.keys, s.familyId, 'refill', it.item);
      const daysLeft = Number(p.daysLeft);
      if (typeof p.brand !== 'string' || !p.brand.trim() || !Number.isInteger(daysLeft) || daysLeft < 0 || daysLeft > 999) return s;
      const r: RefillNotice = {
        id: it.id,
        brand: clip(p.brand, 60),
        strength: typeof p.strength === 'string' ? clip(p.strength, 30) : '',
        daysLeft,
        at: Number(p.at) || it.at,
        seen: false,
      };
      fresh.refills.push(r);
      return { ...s, refills: [r, ...(s.refills ?? [])].slice(0, MAX_REFILLS) };
    }
    if (it.type === 'summary') {
      if (s.role !== 'member') return s;
      const p = checkSummary(await openWithAny(s.keys, s.familyId, 'summary', it.item));
      if (p) return { ...s, summaries: [p, ...(s.summaries ?? []).filter((x) => x.month !== p.month)].slice(0, MAX_SUMMARIES) };
      return s;
    }
    if (it.type === 'checkin') {
      const p = await openWithAny<{ at: number }>(s.keys, s.familyId, 'checkin', it.item);
      if (typeof p.at === 'number' && (s.lastCheckinAt ?? 0) < p.at) return { ...s, lastCheckinAt: p.at };
    } else if (it.type === 'settings') {
      const p = await openWithAny<{ checkinDeadline: string }>(s.keys, s.familyId, 'settings', it.item);
      if (parseHHMM(p.checkinDeadline)) return { ...s, checkinDeadline: p.checkinDeadline };
    } else if (it.type === 'alert') {
      const p = await openWithAny<AlertPayload>(s.keys, s.familyId, 'alert', it.item);
      if (p.event === 'low_sugar' || p.event === 'emergency_999') {
        const a: FamilyAlert = { id: it.id, ...alertPayload(p.event, Number(p.at) || it.at, p.location), seen: false };
        fresh.alerts.push(a);
        return { ...s, alerts: [a, ...(s.alerts ?? [])].slice(0, MAX_ALERTS) };
      }
    } else if (it.type === 'rekey') {
      const p = await openWithAny<{ wrapped: WrappedKey }>(s.keys, s.familyId, 'rekey', it.item);
      const key = await unwrapFamilyKey(p.wrapped, s.device.privateJwk, s.familyId);
      return { ...s, keys: [key, ...s.keys.filter((k) => k !== key)].slice(0, MAX_OLD_KEYS + 1), keyChangedAt: Date.now() };
    }
  } catch {
    /* tampered, old or unreadable: dropped */
  }
  return s;
}

const empty = (): Fresh => ({ alerts: [], voices: [], voiceRemovals: [], refills: [] });

/** Checks approval (while pending) and the inbox. Items are acknowledged so the relay deletes them. */
export async function poll(t: Transport, s0: FamilyState): Promise<PollResult> {
  let s = s0;
  try {
    if (s.status === 'pending') {
      const me = (await listDevices(t, s)).find((d) => d.me);
      if (me?.status !== 'approved') return { state: s, ...empty(), removed: false };
      s = { ...s, status: 'approved' };
    }
    const { items } = await t.request<{ items: InboxItem[] }>('GET', 'inbox', auth(s));
    const fresh = empty();
    for (const it of items) s = await applyItem(s, it, fresh);
    if (items.length) await t.request('POST', 'ack', auth(s), { ids: items.map((i) => i.id) });
    return { state: s, ...fresh, removed: false };
  } catch (e) {
    if ((e as { status?: number }).status === 401) return { state: s, ...empty(), removed: true };
    throw e;
  }
}

export const markAlertsSeen = (s: FamilyState): FamilyState => ({ ...s, alerts: (s.alerts ?? []).map((a) => ({ ...a, seen: true })) });

/** "Leave family": deletes this device's records on the relay (the parent's phone deletes the whole family). */
export async function leaveFamily(t: Transport, s: FamilyState): Promise<void> {
  try {
    await t.request('POST', 'leave', auth(s), {});
  } catch (e) {
    if ((e as { status?: number }).status !== 401) throw e;
  }
}

export async function savePush(t: Transport, s: FamilyState, subscription: PushSubscriptionJSON | null) {
  await t.request('POST', 'push', auth(s), { subscription });
}
