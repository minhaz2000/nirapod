import 'server-only';
import { Redis } from '@upstash/redis';
import * as webpush from 'web-push';
import type { WakeInfo } from '@/lib/family/handler';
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

let store: RelayStore | null | undefined;

/** Upstash Redis (or the in-memory test store), or null. Shared by the relay and the Telegram link codes. */
export function getFamilyStore(): RelayStore | null {
  if (store !== undefined) return store;
  const env = redisEnv();
  if (env) store = new UpstashStore(new Redis({ url: env.url, token: env.token, automaticDeserialization: false }));
  else if (memoryAllowed()) store = g.__nirapodFamilyMemory ??= new MemoryStore();
  else store = null;
  return store;
}

/** Telegram alert via n8n: all three variables are needed (and Redis for link codes and rate limits). */
/** The n8n mode's settings, or null. */
export function n8nTelegramEnv(): { webhookUrl: string; secret: string; bot: string } | null {
  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const secret = process.env.N8N_WEBHOOK_SECRET;
  const bot = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '');
  if (!webhookUrl || !secret || !bot || !/^https?:\/\//.test(webhookUrl) || !/^[A-Za-z0-9_]{5,32}$/.test(bot)) return null;
  return { webhookUrl, secret, bot };
}

/**
 * The direct mode's settings (bot token + webhook secret), or null. TELEGRAM_BOT_USERNAME is optional here: when it
 * is missing the username is asked from Telegram (getMe) once. TELEGRAM_TEST_API_BASE points at a local mock in
 * e2e tests and is refused on Vercel.
 */
export function directTelegramEnv(): { token: string; webhookSecret: string; bot: string | null; apiBase: string } | null {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!token || !webhookSecret || !/^\d{3,15}:[A-Za-z0-9_-]{20,80}$/.test(token) || !/^[A-Za-z0-9_-]{16,256}$/.test(webhookSecret)) return null;
  const bot = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '') || null;
  const testBase = !process.env.VERCEL ? process.env.TELEGRAM_TEST_API_BASE : undefined;
  return { token, webhookSecret, bot: bot && /^[A-Za-z0-9_]{5,32}$/.test(bot) ? bot : null, apiBase: testBase || 'https://api.telegram.org' };
}

let relay: FamilyRelay | null | undefined;

/** The relay, or null when family sharing is not connected (Redis or VAPID missing). */
export function getRelay(): FamilyRelay | null {
  if (relay !== undefined) return relay;
  if (!vapidEnv()) return (relay = null);
  const s = getFamilyStore();
  return (relay = s ? new FamilyRelay(s) : null);
}

export const familyConnected = () => getRelay() !== null;

/**
 * Wakes devices with a push that says only "new item": whether it is urgent, the item's random relay id and its
 * kind (voice, message, alert …) so the tap can open it. Never the content (that stays sealed with the family key).
 * Web Push payloads are encrypted to the receiving browser. Failures are ignored: the phone also checks the relay
 * whenever the app is open.
 */
export async function wake(subs: PushSub[], info: WakeInfo): Promise<void> {
  const v = vapidEnv();
  if (!v || !subs.length) return;
  webpush.setVapidDetails(v.subject, v.publicKey, v.privateKey);
  const urgent = info.urgent;
  const payload = JSON.stringify({ t: 'new', urgent, ...(info.id ? { id: info.id } : {}), ...(info.kind ? { k: info.kind } : {}) });
  await Promise.allSettled(subs.map((s) => webpush.sendNotification(s, payload, { TTL: 24 * 3600, urgency: urgent ? 'high' : 'normal' })));
}
