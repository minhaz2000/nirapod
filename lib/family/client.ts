/**
 * Family Plan on the phone: pairing, approvals, key rotation, check-ins and emergency alerts.
 * Every function takes the current state and returns the next one (the caller saves it in IndexedDB, or keeps it in
 * memory in demo mode). Everything sent is sealed with the family key first (lib/family/crypto.ts).
 */
import { CHECKIN_DEADLINE_DEFAULT, PLATE_MAX_KEPT, REMOTE_MAX_PENDING } from '@/config/family';
import { parseHHMM } from './checkin';
import {
  newDeviceKeyPair,
  newFamilyKey,
  newPairDigits,
  newPairKeys,
  openInviteFrom,
  openWithAny,
  pairDigitsLookup,
  pairVerifyNumber,
  randomId,
  seal,
  sealInviteFor,
  type PairKeys,
  unwrapFamilyKey,
  wrapFamilyKey,
  type DeviceKeyPair,
  type Invite,
  type Sealed,
  type WrappedKey,
} from './crypto';
import type { DeviceView, InboxItem } from './relay';
import { checkPlate, checkReaction, type PlatePayload, type ReactionEmoji, type ReactionMessage } from './plate';
import { checkMeds, checkProposal, medsFingerprint, type MedOption, type PendingProposal, type Proposal, type ProposalBody, type ProposalResult, type SentProposal } from './remote';
import { checkSummary, localDay, type MonthlySummary } from './summary';
import type { Transport } from './transport';
import { checkMessage, type MessagePayload, type PresetId } from './chat';
import { checkVoicePayload, type VoiceKind, type VoiceMode, type VoicePayload } from './voice';

/**
 * Events that alert the family at once (urgent push). Only the kind of event, time and optional location travel
 * (sealed); never a glucose value, a medicine or which danger sign was chosen.
 */
export const ALERT_EVENTS = ['low_sugar', 'emergency_999', 'danger_sign', 'missed_checkin'] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];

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
  mode?: VoiceMode;
  playAt?: number;
  /** When the parent's phone played it (one-off messages). */
  playedAt?: number;
}

/** Member's phone: a plate the parent shared, and this member's reaction once sent. */
export interface ReceivedPlate extends PlatePayload {
  id: string;
  at: number;
  seen: boolean;
  reacted?: { emoji: ReactionEmoji; msg: ReactionMessage };
}

/** Parent's phone: a family member's reaction to a shared plate. */
export interface ReceivedReaction {
  id: string;
  from: string;
  fromName: string;
  sid: string;
  emoji: ReactionEmoji;
  msg: ReactionMessage;
  at: number;
  seen: boolean;
}

export interface Member {
  name: string;
  pub: JsonWebKey;
  approvedAt: number;
}

export interface FamilyState {
  id: 'family';
  /** Parent: family members who linked their Telegram and ask for alerts there (the parent allows or not). */
  tgRequests?: TelegramRequest[];
  /** Member: this phone linked its Telegram and asked the parent's phone (chat id stays on the parent's phone). */
  tgLinked?: { firstName: string; at: number };
  /** Parent: messages from family members (newest first). Member: messages this phone sent. */
  messages?: ReceivedMessage[];
  sentMessages?: Array<MessagePayload & { sentAt: number }>;
  /** Member, joined with a 6-digit code: the verification number to compare while waiting for approval. */
  pairVnum?: string;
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
  /** Fingerprint of the medicine list last shared for remote setup (re-shared only when it changes). */
  medsShared?: string;
  /** Remote-setup proposals waiting for the parent's Accept / Decline. */
  proposals?: PendingProposal[];
  /** Plates shared, and the family's reactions to them. */
  sharedPlates?: Array<{ sid: string; at: number }>;
  reactions?: ReceivedReaction[];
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
  /** The parent's saved medicines (name, strength, dose text as written, reminder times) for proposals. */
  meds?: MedOption[];
  sentProposals?: SentProposal[];
  plates?: ReceivedPlate[];
}

/** What a join request carries (sealed with the family key, so the relay cannot read it). */
interface Hello {
  name: string;
  pub: JsonWebKey;
  /** 6-digit pairing: the verification number this phone showed. */
  vnum?: string;
}

export interface JoinRequest {
  id: string;
  /** null when it cannot be decrypted with our key: someone without the invite — reject it. */
  name: string | null;
  pub: JsonWebKey | null;
  /** Joined with a 6-digit code: the verification number shown on that phone. */
  vnum?: string;
}

export const auth = (s: Pick<FamilyState, 'familyId' | 'deviceId' | 'token'>) => `Bearer ${s.familyId}.${s.deviceId}.${s.token}`;

const MAX_OLD_KEYS = 2;
const MAX_ALERTS = 20;
const MAX_REFILLS = 10;
const MAX_SUMMARIES = 3;
const MAX_CHECKIN_DAYS = 62;
const MAX_SENT_PROPOSALS = 20;
const MAX_REACTIONS = 20;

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

/** Parent's side of a 6-digit pairing that is in progress. */
export interface PairSession {
  code: string;
  lookup: string;
  keys: PairKeys;
  expiresAt: number;
  /** Set once the child's phone answered and the invite was sealed for it. */
  vnum?: string;
}

/** Parent: opens a 6-digit code on the relay (10 minutes, one use). A rare clash with a live code picks another. */
export async function startPairCode(t: Transport, s: FamilyState): Promise<PairSession> {
  const keys = await newPairKeys();
  for (let i = 0; ; i++) {
    const code = newPairDigits();
    const lookup = await pairDigitsLookup(code);
    try {
      const { expiresAt } = await t.request<{ expiresAt: number }>('POST', 'pair6-offer', auth(s), { lookup, pub: keys.pub });
      return { code, lookup, keys, expiresAt };
    } catch (e) {
      if ((e as { status?: number }).status !== 409 || i >= 4) throw e;
    }
  }
}

/**
 * Parent: checks whether the child's phone answered; if so, seals the invite for that phone only and returns the
 * verification number to show. Returns the session unchanged while nobody has answered yet.
 */
export async function advancePairCode(t: Transport, s: FamilyState, p: PairSession): Promise<PairSession> {
  if (p.vnum) return p;
  const { pubC } = await t.request<{ pubC: string | null }>('POST', 'pair6-check', auth(s), { lookup: p.lookup });
  if (!pubC) return p;
  await t.request('POST', 'pair6-seal', auth(s), { lookup: p.lookup, item: await sealInviteFor(p.keys, pubC, inviteOf(s)) });
  return { ...p, vnum: await pairVerifyNumber(p.keys.pub, pubC) };
}

/** Child: types the 6 digits. Returns the verification number at once and a promise for the invite. */
export async function answerPairCode(
  t: Transport,
  code: string,
  opts: { waitMs?: number; stepMs?: number } = {},
): Promise<{ vnum: string; invite: Promise<Invite> }> {
  const lookup = await pairDigitsLookup(code);
  const keys = await newPairKeys();
  const { pubP } = await t.request<{ pubP: string }>('POST', 'pair6-answer', null, { lookup, pub: keys.pub });
  const vnum = await pairVerifyNumber(pubP, keys.pub);
  const invite = (async () => {
    const end = Date.now() + (opts.waitMs ?? 120_000);
    for (;;) {
      const { item } = await t.request<{ item: Sealed | null }>('POST', 'pair6-fetch', null, { lookup, pub: keys.pub });
      if (item) return openInviteFrom(keys, pubP, item);
      if (Date.now() > end) throw Object.assign(new Error('timeout'), { status: 408 });
      await new Promise((r) => setTimeout(r, opts.stepMs ?? 1500));
    }
  })();
  return { vnum, invite };
}

export interface JoinDetails {
  myName: string;
  parentLabel: string;
  parentPhone?: string;
  /** Joined with a 6-digit code: the verification number (sent sealed, shown on the parent's request card). */
  vnum?: string;
}

export async function joinFamily(t: Transport, invite: Invite, d: JoinDetails, now = Date.now()): Promise<FamilyState> {
  const device = await newDeviceKeyPair();
  const myName = clip(d.myName, 40);
  const hello = await seal(invite.k, invite.f, 'welcome', { name: myName, pub: device.publicJwk, ...(d.vnum ? { vnum: d.vnum } : {}) } satisfies Hello);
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
    ...(d.vnum ? { pairVnum: d.vnum } : {}),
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
      out.push({ id: d.id, name: clip(String(h.name), 40), pub: h.pub, ...(typeof h.vnum === 'string' && /^\d{4}$/.test(h.vnum) ? { vnum: h.vnum } : {}) });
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
  const sent: SentVoice = { rid: ok.rid, time: ok.time, kind: ok.kind, seconds: ok.seconds, sentAt: now, ...(ok.mode ? { mode: ok.mode } : {}), ...(ok.playAt ? { playAt: ok.playAt } : {}) };
  return { ...s, sentVoices: [sent, ...(s.sentVoices ?? []).filter((x) => x.rid !== ok.rid)] };
}

/** Parent: tells the sender that a voice message was played on this phone ("played" on their screen). */
export async function sendVoicePlayed(t: Transport, s: FamilyState, to: string, rid: string, at = Date.now()) {
  if (s.role !== 'parent' || !s.members?.[to]) return;
  await sendSealed(t, s, 'voice-played', { rid, at }, to);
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

// ---------- remote setup (Premium) ----------

/** Parent: shares the list of saved medicines a child may propose reminder times for (only when it changed). */
export async function shareMeds(t: Transport, s: FamilyState, meds: MedOption[]): Promise<FamilyState> {
  if (s.role !== 'parent') throw new Error('the parent shares the medicine list');
  const fp = medsFingerprint(meds);
  if (fp === s.medsShared || !Object.keys(s.members ?? {}).length) return s;
  await sendSealed(t, s, 'meds', { meds });
  return { ...s, medsShared: fp };
}

/** Member: proposes a change; it reaches the parent's phone only, where nothing happens until they tap Accept. */
export async function sendProposal(t: Transport, s: FamilyState, body: ProposalBody, label: string, now = Date.now()): Promise<FamilyState> {
  if (s.role !== 'member') throw new Error('members propose changes');
  const p = checkProposal({ ...body, pid: randomId(), at: now });
  if (!p) throw new Error('bad proposal');
  await sendSealed(t, s, 'proposal', p, await parentDeviceId(t, s));
  const sent: SentProposal = { p, label: clip(label, 100) };
  return { ...s, sentProposals: [sent, ...(s.sentProposals ?? [])].slice(0, MAX_SENT_PROPOSALS) };
}

/**
 * Parent: answers a proposal (the caller has already applied an accepted one on this phone) and tells its sender.
 * The proposal leaves the waiting list either way.
 */
export async function answerProposal(t: Transport, s: FamilyState, pid: string, result: ProposalResult): Promise<FamilyState> {
  const pending = (s.proposals ?? []).find((x) => x.p.pid === pid);
  const next = { ...s, proposals: (s.proposals ?? []).filter((x) => x.p.pid !== pid) };
  if (pending && s.members?.[pending.from]) {
    try {
      await sendSealed(t, next, 'proposal-result', { pid, result }, pending.from);
    } catch {
      /* offline: the change (if accepted) is already applied here; the child just won't see the answer */
    }
  }
  return next;
}

// ---------- plate sharing (Premium) ----------

/** Parent: shares one plate (food names, signal colour, optional small photo) with every approved member. */
export async function sharePlate(t: Transport, s: FamilyState, plate: PlatePayload, now = Date.now()): Promise<FamilyState> {
  if (s.role !== 'parent') throw new Error('the parent shares plates');
  const ok = checkPlate(plate);
  if (!ok) throw new Error('bad plate');
  await sendSealed(t, s, 'plate', ok);
  return { ...s, sharedPlates: [{ sid: ok.sid, at: now }, ...(s.sharedPlates ?? []).filter((x) => x.sid !== ok.sid)].slice(0, PLATE_MAX_KEPT) };
}

/** Member: reacts to a shared plate with one emoji and one preset message (sent to the parent's phone only). */
export async function sendReaction(t: Transport, s: FamilyState, sid: string, emoji: ReactionEmoji, msg: ReactionMessage, now = Date.now()): Promise<FamilyState> {
  const ok = checkReaction({ sid, emoji, msg, at: now });
  if (!ok) throw new Error('bad reaction');
  await sendSealed(t, s, 'reaction', ok, await parentDeviceId(t, s));
  return { ...s, plates: (s.plates ?? []).map((p) => (p.sid === sid ? { ...p, seen: true, reacted: { emoji, msg } } : p)) };
}

export const markPlatesSeen = (s: FamilyState): FamilyState => ({ ...s, plates: (s.plates ?? []).map((p) => ({ ...p, seen: true })) });
export const markReactionsSeen = (s: FamilyState): FamilyState => ({ ...s, reactions: (s.reactions ?? []).map((r) => ({ ...r, seen: true })) });

// ---------- Telegram from the child's phone ----------

export interface TelegramRequest {
  from: string;
  fromName: string;
  chatId: string;
  firstName: string;
  at: number;
}

/**
 * Member: after linking their own Telegram (Start on the bot), the chat id goes sealed to the parent's phone, which
 * keeps the Telegram alert list. Nothing changes there until the parent taps Allow.
 */
export async function sendTelegramContact(t: Transport, s: FamilyState, c: { chatId: string; firstName: string }, now = Date.now()): Promise<FamilyState> {
  if (s.role !== 'member' || !/^-?\d{1,20}$/.test(c.chatId)) throw new Error('bad telegram contact');
  await sendSealed(t, s, 'tg-contact', { chatId: c.chatId, firstName: clip(c.firstName, 40) }, await parentDeviceId(t, s));
  return { ...s, tgLinked: { firstName: clip(c.firstName, 40), at: now } };
}

export const dropTelegramRequest = (s: FamilyState, chatId: string): FamilyState => ({ ...s, tgRequests: (s.tgRequests ?? []).filter((r) => r.chatId !== chatId) });

// ---------- messages (member → parent) ----------

export interface ReceivedMessage extends MessagePayload {
  id: string;
  from: string;
  fromName: string;
  receivedAt: number;
  seen: boolean;
}

const MAX_MESSAGES = 20;

/** Member: sends a short message (a suggested one or typed) to the parent's phone; the relay wakes it with a push. */
export async function sendFamilyMessage(t: Transport, s: FamilyState, msg: { preset?: PresetId; text: string }, now = Date.now()): Promise<FamilyState> {
  if (s.role !== 'member' || s.status !== 'approved') throw new Error('only an approved member sends messages');
  const ok = checkMessage({ mid: randomId(), ...msg, at: now });
  if (!ok) throw new Error('empty message');
  await sendSealed(t, s, 'message', ok, await parentDeviceId(t, s));
  return { ...s, sentMessages: [{ ...ok, sentAt: now }, ...(s.sentMessages ?? [])].slice(0, MAX_MESSAGES) };
}

export const markMessagesSeen = (s: FamilyState): FamilyState => ({ ...s, messages: (s.messages ?? []).map((m) => ({ ...m, seen: true })) });

// ---------- receiving ----------

/** A voice reminder received on the parent's phone (the caller stores the audio in IndexedDB). */
export interface ReceivedVoice extends VoicePayload {
  from: string;
  fromName: string;
  receivedAt: number;
  /** The relay item id it came in (for opening it from a notification). */
  itemId?: string;
}

export interface PollResult {
  state: FamilyState;
  /** Parent's phone: new messages from family members. */
  messages: ReceivedMessage[];
  /** New alerts received in this poll. */
  alerts: FamilyAlert[];
  /** Parent's phone: new or replaced voice reminders, and removals asked by their senders. */
  voices: ReceivedVoice[];
  voiceRemovals: Array<{ from: string; rid: string }>;
  /** Member's phone: new refill notices. */
  refills: RefillNotice[];
  /** Parent's phone: new remote-setup proposals and plate reactions. Member's phone: new shared plates. */
  proposals: PendingProposal[];
  reactions: ReceivedReaction[];
  plates: ReceivedPlate[];
  /** The family no longer exists on the relay or this device was removed. */
  removed: boolean;
}

interface Fresh {
  messages: ReceivedMessage[];
  alerts: FamilyAlert[];
  voices: ReceivedVoice[];
  voiceRemovals: Array<{ from: string; rid: string }>;
  refills: RefillNotice[];
  proposals: PendingProposal[];
  reactions: ReceivedReaction[];
  plates: ReceivedPlate[];
}

/** Items a member accepts only from the parent's device. */
const FROM_PARENT_ONLY = ['meds', 'proposal-result', 'plate', 'voice-played'];

async function applyItem(s: FamilyState, it: InboxItem, fresh: Fresh, parentId: string | null): Promise<FamilyState> {
  try {
    const sender = s.members?.[it.from];
    if (FROM_PARENT_ONLY.includes(it.type) && (s.role !== 'member' || it.from !== parentId)) return s;
    if (it.type === 'meds') {
      const meds = checkMeds(await openWithAny(s.keys, s.familyId, 'meds', it.item));
      return meds ? { ...s, meds } : s;
    }
    if (it.type === 'proposal-result') {
      const p = await openWithAny<{ pid: unknown; result: unknown }>(s.keys, s.familyId, 'proposal-result', it.item);
      if (typeof p.pid !== 'string' || !['accepted', 'declined', 'stale'].includes(p.result as string)) return s;
      return { ...s, sentProposals: (s.sentProposals ?? []).map((x) => (x.p.pid === p.pid ? { ...x, result: p.result as ProposalResult } : x)) };
    }
    if (it.type === 'tg-contact') {
      if (s.role !== 'parent' || !sender) return s;
      const p = await openWithAny<{ chatId: unknown; firstName: unknown }>(s.keys, s.familyId, 'tg-contact', it.item);
      if (typeof p.chatId !== 'string' || !/^-?\d{1,20}$/.test(p.chatId)) return s;
      const r: TelegramRequest = { from: it.from, fromName: sender.name, chatId: p.chatId, firstName: clip(String(p.firstName ?? ''), 40), at: it.at };
      return { ...s, tgRequests: [r, ...(s.tgRequests ?? []).filter((x) => x.chatId !== r.chatId)].slice(0, 3) };
    }
    if (it.type === 'message') {
      if (s.role !== 'parent' || !sender) return s;
      const p = checkMessage(await openWithAny(s.keys, s.familyId, 'message', it.item));
      if (!p || (s.messages ?? []).some((m) => m.mid === p.mid)) return s;
      const m: ReceivedMessage = { ...p, id: it.id, from: it.from, fromName: sender.name, receivedAt: it.at, seen: false };
      fresh.messages.push(m);
      return { ...s, messages: [m, ...(s.messages ?? [])].slice(0, MAX_MESSAGES) };
    }
    if (it.type === 'voice-played') {
      const p = await openWithAny<{ rid: unknown; at: unknown }>(s.keys, s.familyId, 'voice-played', it.item);
      if (typeof p.rid !== 'string') return s;
      const at = Number(p.at) || it.at;
      return { ...s, sentVoices: (s.sentVoices ?? []).map((v) => (v.rid === p.rid ? { ...v, playedAt: at } : v)) };
    }
    if (it.type === 'plate') {
      const p = checkPlate(await openWithAny(s.keys, s.familyId, 'plate', it.item));
      if (!p) return s;
      const plate: ReceivedPlate = { ...p, id: it.id, at: it.at, seen: false };
      fresh.plates.push(plate);
      return { ...s, plates: [plate, ...(s.plates ?? []).filter((x) => x.sid !== p.sid)].slice(0, PLATE_MAX_KEPT) };
    }
    if (it.type === 'proposal') {
      // Only the parent's phone keeps proposals, and only from an approved family member. Nothing is applied here.
      if (s.role !== 'parent' || !sender) return s;
      const p: Proposal | null = checkProposal(await openWithAny(s.keys, s.familyId, 'proposal', it.item));
      if (!p || (s.proposals ?? []).some((x) => x.p.pid === p.pid)) return s;
      const pending: PendingProposal = { p, from: it.from, fromName: sender.name, receivedAt: it.at };
      fresh.proposals.push(pending);
      return { ...s, proposals: [...(s.proposals ?? []), pending].slice(-REMOTE_MAX_PENDING) };
    }
    if (it.type === 'reaction') {
      if (s.role !== 'parent' || !sender) return s;
      const p = checkReaction(await openWithAny(s.keys, s.familyId, 'reaction', it.item));
      if (!p) return s;
      const r: ReceivedReaction = { id: it.id, from: it.from, fromName: sender.name, ...p, seen: false };
      fresh.reactions.push(r);
      return { ...s, reactions: [r, ...(s.reactions ?? [])].slice(0, MAX_REACTIONS) };
    }
    if (it.type === 'voice') {
      // Only the parent keeps voice reminders, and only from an approved family member.
      if (s.role !== 'parent' || !sender) return s;
      const p = checkVoicePayload(await openWithAny(s.keys, s.familyId, 'voice', it.item));
      if (p) fresh.voices.push({ ...p, from: it.from, fromName: sender.name, receivedAt: it.at, itemId: it.id });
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
      if ((ALERT_EVENTS as readonly string[]).includes(p.event)) {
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

const empty = (): Fresh => ({ messages: [], alerts: [], voices: [], voiceRemovals: [], refills: [], proposals: [], reactions: [], plates: [] });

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
    // A member checks who the parent's device is only when an item that must come from it arrived.
    const parentId = s.role === 'member' && items.some((i) => FROM_PARENT_ONLY.includes(i.type)) ? await parentDeviceId(t, s).catch(() => null) : null;
    for (const it of items) s = await applyItem(s, it, fresh, parentId);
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
