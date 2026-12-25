/**
 * Family relay core (isomorphic). The server route handlers use it with Upstash Redis; tests and demo mode use it
 * with the in-memory store. The relay only ever sees: the family id, device-token hashes, push subscriptions and
 * ciphertext items (7-day TTL, deleted early once every recipient has acknowledged). No names, no plain health data,
 * no IP addresses.
 */
import {
  FAMILY_MAX_DEVICES,
  PAIR_CODE_TTL_SECONDS,
  PENDING_DEVICE_TTL_SECONDS,
  RELAY_SIZE_LIMITS,
  RELAY_TTL_SECONDS,
} from '@/config/family';
import { b64url, fromB64url, randomBytes, randomId, sha256Hex, type Sealed } from './crypto';

export interface RelayStore {
  get(key: string): Promise<string | null>;
  /** ttlSec omitted = no expiry. */
  set(key: string, value: string, ttlSec?: number): Promise<void>;
  /** Sets only if the key does not exist; returns false if it did. */
  setnx(key: string, value: string, ttlSec: number): Promise<boolean>;
  getdel(key: string): Promise<string | null>;
  del(...keys: string[]): Promise<void>;
  incr(key: string, ttlSec: number): Promise<number>;
  sadd(key: string, member: string, ttlSec?: number): Promise<void>;
  srem(key: string, ...members: string[]): Promise<void>;
  smembers(key: string): Promise<string[]>;
}

/**
 * Text items (check-in, alerts, settings, key rotation, welcome, refill alerts, monthly summaries, voice-reminder
 * removals, the parent's medicine list for remote setup, proposals and their answers, plate reactions) and media
 * items (voice reminders, shared plates with an optional small photo). The relay sees only the type (to apply the
 * size limit), never content.
 */
export const TEXT_TYPES = [
  'checkin',
  'alert',
  'settings',
  'rekey',
  'welcome',
  'refill',
  'summary',
  'voice-del',
  'meds',
  'proposal',
  'proposal-result',
  'reaction',
  'message',
  'voice-played',
  'tg-contact',
] as const;
export const AUDIO_TYPES = ['voice', 'plate'] as const;
export type ItemType = (typeof TEXT_TYPES)[number] | (typeof AUDIO_TYPES)[number];

export function sizeLimit(type: string): number | null {
  if ((TEXT_TYPES as readonly string[]).includes(type)) return RELAY_SIZE_LIMITS.text;
  if ((AUDIO_TYPES as readonly string[]).includes(type)) return RELAY_SIZE_LIMITS.audio;
  return null;
}

export type Role = 'parent' | 'member';

export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface DeviceRec {
  tokenHash: string;
  role: Role;
  status: 'pending' | 'approved';
  joinedAt: number;
  /** Join request sealed with the family key (name + public key); deleted once approved. */
  hello?: Sealed;
  push?: PushSub;
}

interface FamilyDoc {
  createdAt: number;
  devices: Record<string, DeviceRec>;
}

interface StoredItem {
  id: string;
  from: string;
  type: string;
  item: Sealed;
  at: number;
  expiresAt: number;
  /** Devices that have not acknowledged yet. */
  pending: string[];
}

export interface InboxItem {
  id: string;
  from: string;
  type: string;
  item: Sealed;
  at: number;
}

export interface DeviceView {
  id: string;
  role: Role;
  status: 'pending' | 'approved';
  joinedAt: number;
  hello?: Sealed;
  me: boolean;
}

export class RelayError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

export interface Auth {
  familyId: string;
  deviceId: string;
  doc: FamilyDoc;
  rec: DeviceRec;
}

const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const K = {
  family: (f: string) => `fam:${f}`,
  inbox: (f: string, d: string) => `fam:${f}:in:${d}`,
  item: (f: string, id: string) => `fam:${f}:m:${id}`,
  pair6: (lookup: string) => `fam:p6:${lookup}`,
  pairFail: (who: string) => `fam:p6fail:${who}`,
  rate: (key: string, minute: number) => `fam:rl:${key}:${minute}`,
};

export function checkSealed(x: unknown, limit: number): Sealed {
  const s = x as Sealed;
  if (!s || typeof s !== 'object' || s.v !== 1 || typeof s.iv !== 'string' || typeof s.ct !== 'string') throw new RelayError(400, 'bad_item');
  if (!/^[A-Za-z0-9_-]{16}$/.test(s.iv) || !/^[A-Za-z0-9_-]+$/.test(s.ct)) throw new RelayError(400, 'bad_item');
  if (Math.floor((s.ct.length * 3) / 4) > limit) throw new RelayError(413, 'too_large');
  return { v: 1, iv: s.iv, ct: s.ct };
}

export function checkId(id: unknown): string {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new RelayError(400, 'bad_id');
  return id;
}

function checkPush(sub: unknown): PushSub {
  const s = sub as PushSub;
  if (
    !s ||
    typeof s.endpoint !== 'string' ||
    !/^https:\/\//.test(s.endpoint) ||
    s.endpoint.length > 1000 ||
    typeof s.keys?.p256dh !== 'string' ||
    typeof s.keys?.auth !== 'string' ||
    s.keys.p256dh.length > 200 ||
    s.keys.auth.length > 100
  )
    throw new RelayError(400, 'bad_push');
  return { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
}

export class FamilyRelay {
  readonly pair6: Pair6;
  constructor(
    private store: RelayStore,
    private now: () => number = Date.now,
  ) {
    this.pair6 = new Pair6(store, now);
  }

  private live(rec: DeviceRec): boolean {
    return rec.status === 'approved' || this.now() - rec.joinedAt < PENDING_DEVICE_TTL_SECONDS * 1000;
  }

  private async load(familyId: string): Promise<FamilyDoc | null> {
    const raw = await this.store.get(K.family(familyId));
    if (!raw) return null;
    const doc = JSON.parse(raw) as FamilyDoc;
    for (const [id, rec] of Object.entries(doc.devices)) if (!this.live(rec)) delete doc.devices[id];
    return doc;
  }

  private save(familyId: string, doc: FamilyDoc) {
    return this.store.set(K.family(familyId), JSON.stringify(doc));
  }

  private async newDevice(doc: FamilyDoc, role: Role, status: DeviceRec['status'], hello?: Sealed) {
    const deviceId = randomId();
    const token = b64url(randomBytes(32));
    doc.devices[deviceId] = { tokenHash: await sha256Hex(token), role, status, joinedAt: this.now(), ...(hello ? { hello } : {}) };
    return { deviceId, token };
  }

  /** Requests per key per minute. Throws 429 when over the limit. */
  async rateLimit(key: string, limit: number): Promise<void> {
    const n = await this.store.incr(K.rate(key, Math.floor(this.now() / 60_000)), 60);
    if (n > limit) throw new RelayError(429, 'rate_limited');
  }

  async createFamily(familyIdIn: unknown) {
    const familyId = checkId(familyIdIn);
    const doc: FamilyDoc = { createdAt: this.now(), devices: {} };
    const creds = await this.newDevice(doc, 'parent', 'approved');
    if (!(await this.store.setnx(K.family(familyId), JSON.stringify(doc), 365 * 24 * 3600))) throw new RelayError(409, 'exists');
    // Families do not expire while in use: drop the creation TTL.
    await this.save(familyId, doc);
    return creds;
  }

  async join(familyIdIn: unknown, helloIn: unknown) {
    const familyId = checkId(familyIdIn);
    const hello = checkSealed(helloIn, RELAY_SIZE_LIMITS.text);
    const doc = await this.load(familyId);
    if (!doc) throw new RelayError(404, 'no_family');
    if (Object.keys(doc.devices).length >= FAMILY_MAX_DEVICES) throw new RelayError(409, 'family_full');
    const creds = await this.newDevice(doc, 'member', 'pending', hello);
    await this.save(familyId, doc);
    return creds;
  }

  /** "Bearer <familyId>.<deviceId>.<token>" */
  async auth(header: string | null, opts: { approved?: boolean; parent?: boolean } = {}): Promise<Auth> {
    const m = /^Bearer ([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(header ?? '');
    if (!m) throw new RelayError(401, 'unauthorized');
    const [, familyId, deviceId, token] = m as unknown as [string, string, string, string];
    const doc = await this.load(familyId);
    const rec = doc?.devices[deviceId];
    if (!doc || !rec || rec.tokenHash !== (await sha256Hex(token))) throw new RelayError(401, 'unauthorized');
    if ((opts.approved || opts.parent) && rec.status !== 'approved') throw new RelayError(403, 'not_approved');
    if (opts.parent && rec.role !== 'parent') throw new RelayError(403, 'parent_only');
    return { familyId, deviceId, doc, rec };
  }

  devices(a: Auth): DeviceView[] {
    const view = (id: string, r: DeviceRec): DeviceView => ({
      id,
      role: r.role,
      status: r.status,
      joinedAt: r.joinedAt,
      me: id === a.deviceId,
      ...(r.hello && a.rec.role === 'parent' ? { hello: r.hello } : {}),
    });
    if (a.rec.status !== 'approved') return [view(a.deviceId, a.rec)];
    return Object.entries(a.doc.devices).map(([id, r]) => view(id, r));
  }

  async approve(a: Auth, deviceIdIn: unknown) {
    const id = checkId(deviceIdIn);
    const rec = a.doc.devices[id];
    if (!rec) throw new RelayError(404, 'no_device');
    rec.status = 'approved';
    delete rec.hello;
    await this.save(a.familyId, a.doc);
  }

  private async dropDevice(familyId: string, deviceId: string) {
    const ids = await this.store.smembers(K.inbox(familyId, deviceId));
    await this.store.del(K.inbox(familyId, deviceId));
    for (const id of ids) await this.ackOne(familyId, deviceId, id);
  }

  /** Parent removes a device (or rejects a join request). The caller then rotates the family key. */
  async remove(a: Auth, deviceIdIn: unknown) {
    const id = checkId(deviceIdIn);
    if (id === a.deviceId) throw new RelayError(400, 'use_leave');
    if (!a.doc.devices[id]) throw new RelayError(404, 'no_device');
    delete a.doc.devices[id];
    await this.save(a.familyId, a.doc);
    await this.dropDevice(a.familyId, id);
  }

  /** Stores one sealed item for every other approved device (or just `to`). Returns the push subscriptions to wake. */
  async send(a: Auth, typeIn: unknown, itemIn: unknown, toIn?: unknown) {
    const type = String(typeIn);
    const limit = sizeLimit(type);
    if (limit === null) throw new RelayError(400, 'bad_type');
    const item = checkSealed(itemIn, limit);
    const approved = Object.entries(a.doc.devices).filter(([id, r]) => r.status === 'approved' && id !== a.deviceId);
    const to = toIn === undefined || toIn === null ? null : checkId(toIn);
    const recipients = to ? approved.filter(([id]) => id === to) : approved;
    if (to && recipients.length === 0) throw new RelayError(404, 'no_device');
    if (recipients.length === 0) return { id: null, delivered: 0, push: [] as PushSub[] };
    const id = randomId();
    const at = this.now();
    const stored: StoredItem = { id, from: a.deviceId, type, item, at, expiresAt: at + RELAY_TTL_SECONDS * 1000, pending: recipients.map(([d]) => d) };
    await this.store.set(K.item(a.familyId, id), JSON.stringify(stored), RELAY_TTL_SECONDS);
    for (const [d] of recipients) await this.store.sadd(K.inbox(a.familyId, d), id, RELAY_TTL_SECONDS);
    return { id, delivered: recipients.length, push: recipients.flatMap(([, r]) => (r.push ? [r.push] : [])) };
  }

  async inbox(a: Auth): Promise<InboxItem[]> {
    const key = K.inbox(a.familyId, a.deviceId);
    const out: InboxItem[] = [];
    const gone: string[] = [];
    for (const id of await this.store.smembers(key)) {
      const raw = await this.store.get(K.item(a.familyId, id));
      if (!raw) {
        gone.push(id);
        continue;
      }
      const s = JSON.parse(raw) as StoredItem;
      out.push({ id: s.id, from: s.from, type: s.type, item: s.item, at: s.at });
    }
    if (gone.length) await this.store.srem(key, ...gone);
    return out.sort((x, y) => x.at - y.at);
  }

  private async ackOne(familyId: string, deviceId: string, id: string) {
    const raw = await this.store.get(K.item(familyId, id));
    if (!raw) return;
    const s = JSON.parse(raw) as StoredItem;
    s.pending = s.pending.filter((d) => d !== deviceId);
    if (s.pending.length === 0) await this.store.del(K.item(familyId, id));
    else await this.store.set(K.item(familyId, id), JSON.stringify(s), Math.max(1, Math.ceil((s.expiresAt - this.now()) / 1000)));
  }

  /** Received: removed from this device's inbox; the item is deleted once every recipient has it. */
  async ack(a: Auth, idsIn: unknown) {
    if (!Array.isArray(idsIn) || idsIn.length > 100) throw new RelayError(400, 'bad_ids');
    const ids = idsIn.map(checkId);
    if (!ids.length) return;
    await this.store.srem(K.inbox(a.familyId, a.deviceId), ...ids);
    for (const id of ids) await this.ackOne(a.familyId, a.deviceId, id);
  }

  async setPush(a: Auth, subIn: unknown) {
    if (subIn === null) delete a.rec.push;
    else a.rec.push = checkPush(subIn);
    await this.save(a.familyId, a.doc);
  }

  /** Deletes this device's records. When the parent leaves, the whole family is deleted from the relay. */
  async leave(a: Auth) {
    if (a.rec.role === 'parent') {
      for (const id of Object.keys(a.doc.devices)) await this.dropDevice(a.familyId, id);
      await this.store.del(K.family(a.familyId));
      return;
    }
    delete a.doc.devices[a.deviceId];
    await this.save(a.familyId, a.doc);
    await this.dropDevice(a.familyId, a.deviceId);
  }
}

/**
 * 6-digit pairing (rendezvous only). The digits never protect the family key: the relay keeps the parent's and the
 * child's ephemeral ECDH public keys under a hash of the code, and the invite travels sealed with the key the two
 * phones agree (P-256), checked by both people with a short verification number. One use, 10 minutes. A phone
 * (client) that types 5 wrong codes is locked for the rest of the window; a global cap stops spread-out guessing.
 */
interface Pair6Rec {
  familyId: string;
  pubP: string;
  stage: 'offer' | 'answered' | 'sealed';
  pubC?: string;
  item?: Sealed;
  expiresAt: number;
}

const PUB_RE = /^[A-Za-z0-9_-]{80,100}$/;
const LOOKUP_RE = /^[0-9a-f]{64}$/;

export const PAIR6_MAX_WRONG = 5;
export const PAIR6_GLOBAL_WRONG = 300;

export class Pair6 {
  constructor(
    private store: RelayStore,
    private now: () => number = Date.now,
  ) {}

  private lookup(x: unknown) {
    if (typeof x !== 'string' || !LOOKUP_RE.test(x)) throw new RelayError(400, 'bad_code');
    return x;
  }

  private pub(x: unknown) {
    if (typeof x !== 'string' || !PUB_RE.test(x)) throw new RelayError(400, 'bad_key');
    return x;
  }

  private async get(lookup: string): Promise<Pair6Rec | null> {
    const raw = await this.store.get(K.pair6(lookup));
    if (!raw) return null;
    const r = JSON.parse(raw) as Pair6Rec;
    return r.expiresAt > this.now() ? r : null;
  }

  private async put(lookup: string, r: Pair6Rec) {
    const left = Math.ceil((r.expiresAt - this.now()) / 1000);
    if (left > 0) await this.store.set(K.pair6(lookup), JSON.stringify(r), left);
  }

  /** Parent (an approved parent device) opens a code slot with its public key. */
  async offer(familyId: string, lookupIn: unknown, pubIn: unknown) {
    const lookup = this.lookup(lookupIn);
    const r: Pair6Rec = { familyId, pubP: this.pub(pubIn), stage: 'offer', expiresAt: this.now() + PAIR_CODE_TTL_SECONDS * 1000 };
    if (!(await this.store.setnx(K.pair6(lookup), JSON.stringify(r), PAIR_CODE_TTL_SECONDS))) throw new RelayError(409, 'exists');
    return { expiresAt: r.expiresAt };
  }

  private async wrong(client: string): Promise<number> {
    const n = await this.store.incr(K.pairFail(client), PAIR_CODE_TTL_SECONDS);
    await this.store.incr(K.pairFail('*'), PAIR_CODE_TTL_SECONDS);
    return n;
  }

  private async locked(client: string) {
    const mine = Number((await this.store.get(K.pairFail(client))) ?? 0);
    const all = Number((await this.store.get(K.pairFail('*'))) ?? 0);
    return mine >= PAIR6_MAX_WRONG || all >= PAIR6_GLOBAL_WRONG;
  }

  /** Child types the code: gets the parent's public key and leaves its own. A wrong code counts against the phone. */
  async answer(client: string, lookupIn: unknown, pubIn: unknown) {
    const lookup = this.lookup(lookupIn);
    const pubC = this.pub(pubIn);
    if (await this.locked(client)) throw new RelayError(429, 'locked');
    const r = await this.get(lookup);
    if (!r) {
      const n = await this.wrong(client);
      if (n >= PAIR6_MAX_WRONG) throw new RelayError(429, 'locked');
      throw Object.assign(new RelayError(404, 'no_code'), { left: PAIR6_MAX_WRONG - n });
    }
    if (r.stage !== 'offer') throw new RelayError(409, 'used'); // single use
    await this.put(lookup, { ...r, stage: 'answered', pubC });
    return { pubP: r.pubP, familyId: r.familyId };
  }

  /** Parent waits for the child's public key. */
  async check(familyId: string, lookupIn: unknown) {
    const r = await this.get(this.lookup(lookupIn));
    if (!r || r.familyId !== familyId) throw new RelayError(404, 'no_code');
    return { pubC: r.pubC ?? null };
  }

  /** Parent leaves the invite sealed with the agreed key. */
  async seal(familyId: string, lookupIn: unknown, itemIn: unknown) {
    const lookup = this.lookup(lookupIn);
    const r = await this.get(lookup);
    if (!r || r.familyId !== familyId || r.stage !== 'answered') throw new RelayError(409, 'bad_stage');
    await this.put(lookup, { ...r, stage: 'sealed', item: checkSealed(itemIn, 1024) });
    return { ok: true };
  }

  /** Child collects the sealed invite once (the slot is then deleted). */
  async fetch(lookupIn: unknown, pubIn: unknown) {
    const lookup = this.lookup(lookupIn);
    const pubC = this.pub(pubIn);
    const r = await this.get(lookup);
    if (!r || r.pubC !== pubC) throw new RelayError(404, 'no_code');
    if (r.stage !== 'sealed') return { item: null };
    await this.store.del(K.pair6(lookup));
    return { item: r.item! };
  }
}

/** In-memory store with TTLs: unit tests, the e2e test server and demo mode (two simulated phones). */
export class MemoryStore implements RelayStore {
  private data = new Map<string, { v: string | Set<string>; exp: number | null }>();
  constructor(private now: () => number = Date.now) {}

  private entry(key: string) {
    const e = this.data.get(key);
    if (e && e.exp !== null && e.exp <= this.now()) {
      this.data.delete(key);
      return undefined;
    }
    return e;
  }
  private exp(ttlSec?: number) {
    return ttlSec ? this.now() + ttlSec * 1000 : null;
  }
  /** Number of live keys (tests check that nothing is left behind). */
  size(prefix = ''): number {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix) && this.entry(k)).length;
  }
  keys(): string[] {
    return [...this.data.keys()].filter((k) => this.entry(k));
  }
  async get(key: string) {
    const e = this.entry(key);
    return typeof e?.v === 'string' ? e.v : null;
  }
  async set(key: string, value: string, ttlSec?: number) {
    this.data.set(key, { v: value, exp: this.exp(ttlSec) });
  }
  async setnx(key: string, value: string, ttlSec: number) {
    if (this.entry(key)) return false;
    this.data.set(key, { v: value, exp: this.exp(ttlSec) });
    return true;
  }
  async getdel(key: string) {
    const v = await this.get(key);
    this.data.delete(key);
    return v;
  }
  async del(...keys: string[]) {
    for (const k of keys) this.data.delete(k);
  }
  async incr(key: string, ttlSec: number) {
    const e = this.entry(key);
    const n = (e && typeof e.v === 'string' ? Number(e.v) : 0) + 1;
    this.data.set(key, { v: String(n), exp: e ? e.exp : this.exp(ttlSec) });
    return n;
  }
  async sadd(key: string, member: string, ttlSec?: number) {
    const e = this.entry(key);
    const set = e && e.v instanceof Set ? e.v : new Set<string>();
    set.add(member);
    this.data.set(key, { v: set, exp: ttlSec ? this.exp(ttlSec) : (e?.exp ?? null) });
  }
  async srem(key: string, ...members: string[]) {
    const e = this.entry(key);
    if (e && e.v instanceof Set) {
      for (const m of members) e.v.delete(m);
      if (e.v.size === 0) this.data.delete(key);
    }
  }
  async smembers(key: string) {
    const e = this.entry(key);
    return e && e.v instanceof Set ? [...e.v] : [];
  }
}

/** Decoded ciphertext length in bytes (for tests and UI checks). */
export const sealedBytes = (s: Sealed) => fromB64url(s.ct).length;
