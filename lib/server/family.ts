import 'server-only';
import { Redis } from '@upstash/redis';
import * as webpush from 'web-push';
import { FamilyRelay, MemoryStore, type PushSub, type RelayStore } from '@/lib/family/relay';

/**
 * Server side of the Family Plan relay. Needs Upstash Redis (Vercel's KV_REST_API_* names or Upstash's own
 * UPSTASH_REDIS_REST_* names) and VAPID keys for Web Push. If either is missing, family sharing reports
 * "not connected" and the routes answer 503 — the rest of the app is unaffected.
 *
 * FAMILY_RELAY_MEMORY_FOR_TESTS=1 uses an in-memory store instead of Redis (e2e test server only; refused on Vercel).
 */

function redisEnv(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

export function vapidEnv(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

const memoryAllowed = () => process.env.FAMILY_RELAY_MEMORY_FOR_TESTS === '1' && !process.env.VERCEL;

class UpstashStore implements RelayStore {
  constructor(private r: Redis) {}
  async get(key: string) {
    return (await this.r.get<string>(key)) ?? null;
  }
  async set(key: string, value: string, ttlSec?: number) {
    if (ttlSec) await this.r.set(key, value, { ex: ttlSec });
    else await this.r.set(key, value);
  }
  async setnx(key: string, value: string, ttlSec: number) {
    return (await this.r.set(key, value, { nx: true, ex: ttlSec })) === 'OK';
  }
  async getdel(key: string) {
    return (await this.r.getdel<string>(key)) ?? null;
  }
  async del(...keys: string[]) {
    if (keys.length) await this.r.del(...keys);
  }
  async incr(key: string, ttlSec: number) {
    const n = await this.r.incr(key);
    if (n === 1) await this.r.expire(key, ttlSec);
    return n;
  }
  async sadd(key: string, member: string, ttlSec?: number) {
    await this.r.sadd(key, member);
    if (ttlSec) await this.r.expire(key, ttlSec);
  }
  async srem(key: string, ...members: string[]) {
    if (members.length) await this.r.srem(key, ...members);
  }
  async smembers(key: string) {
    return (await this.r.smembers(key)) as string[];
  }
}

const g = globalThis as unknown as { __nirapodFamilyMemory?: MemoryStore };

let relay: FamilyRelay | null | undefined;

/** The relay, or null when family sharing is not connected (Redis or VAPID missing). */
export function getRelay(): FamilyRelay | null {
  if (relay !== undefined) return relay;
  if (!vapidEnv()) return (relay = null);
  const env = redisEnv();
  if (env) relay = new FamilyRelay(new UpstashStore(new Redis({ url: env.url, token: env.token, automaticDeserialization: false })));
  else if (memoryAllowed()) relay = new FamilyRelay((g.__nirapodFamilyMemory ??= new MemoryStore()));
  else relay = null;
  return relay;
}

export const familyConnected = () => getRelay() !== null;

/**
 * Wakes devices with a push that says only "new item" (and whether it is urgent). Never contains the content.
 * Failures are ignored: the phone also checks the relay whenever the app is open.
 */
export async function wake(subs: PushSub[], urgent: boolean): Promise<void> {
  const v = vapidEnv();
  if (!v || !subs.length) return;
  webpush.setVapidDetails(v.subject, v.publicKey, v.privateKey);
  const payload = JSON.stringify({ t: 'new', urgent });
  await Promise.allSettled(subs.map((s) => webpush.sendNotification(s, payload, { TTL: 24 * 3600, urgency: urgent ? 'high' : 'normal' })));
}
