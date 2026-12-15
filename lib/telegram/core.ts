/**
 * Telegram linking and alert forwarding (isomorphic core; the route handlers wrap it). The server stores only:
 * a one-time link code (as a SHA-256 hash) with the name to greet with, for 10 minutes; the chat id that pressed
 * Start under that code until the phone collects it (then deleted, at most 10 minutes); and rate-limit counters.
 * Alerts are forwarded to n8n and not stored.
 */
import { z } from 'zod';
import { TELEGRAM_ALERT_LIMITS, TELEGRAM_CODE_TTL_SECONDS } from '@/config/family';
import { b64url, randomBytes, sha256Hex } from '@/lib/family/crypto';
import type { RelayStore } from '@/lib/family/relay';
import { alertRequestSchema, chatIdSchema, cleanDisplayName, n8nPayload } from './alert';
import { SIG_HEADER, TS_HEADER, signedHeaders, verifySignature } from './sign';

export interface TelegramEnv {
  webhookUrl: string;
  secret: string;
  bot: string;
}

export interface TelegramDeps {
  store: RelayStore;
  env: TelegramEnv;
  fetch: typeof fetch;
  now?: () => number;
}

export interface TgRequest {
  method: 'GET' | 'POST';
  action: string;
  headers: { get(name: string): string | null };
  body: string;
}

export interface TgResponse {
  status: number;
  body: unknown;
}

interface CodeRecord {
  displayName: string;
  locale: 'bn' | 'en';
  chatId?: string;
  firstName?: string;
  expiresAt: number;
}

const K = {
  code: (hash: string) => `tg:code:${hash}`,
  hour: (dev: string, h: number) => `tg:rl:h:${dev}:${h}`,
  event: (dev: string, ev: string) => `tg:rl:e:${dev}:${ev}`,
  chats: (chats: string, ev: string) => `tg:rl:c:${chats}:${ev}`,
  minute: (key: string, m: number) => `tg:rl:m:${key}:${m}`,
};

const CODE = /^[A-Za-z0-9_-]{22}$/;
const DEVICE = /^[A-Za-z0-9_-]{22}$/;

const json = (status: number, body: unknown): TgResponse => ({ status, body });

function parse<T>(schema: z.ZodType<T>, raw: string): T | null {
  try {
    const r = schema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** "https://t.me/<bot>?start=<code>" */
export const startLink = (bot: string, code: string) => `https://t.me/${bot}?start=${code}`;

export async function handleTelegram(d: TelegramDeps, req: TgRequest): Promise<TgResponse> {
  const now = d.now?.() ?? Date.now();
  const { store } = d;
  const device = req.headers.get('x-nirapod-device');

  async function perMinute(key: string, limit: number) {
    const n = await store.incr(K.minute(key, Math.floor(now / 60_000)), 60);
    return n <= limit;
  }

  if (req.action === 'status' && req.method === 'GET') return json(200, { connected: true, bot: d.env.bot });
  if (req.method !== 'POST') return json(405, { error: 'method' });

  // --- phone: make a one-time link code ---
  if (req.action === 'code') {
    if (!device || !DEVICE.test(device)) return json(400, { error: 'device' });
    if (!(await perMinute(`code:${await sha256Hex(device)}`, 5))) return json(429, { error: 'rate_limited' });
    const b = parse(z.object({ displayName: z.string().trim().min(1).max(40), locale: z.enum(['bn', 'en']) }).strict(), req.body);
    if (!b) return json(400, { error: 'bad_request' });
    const code = b64url(randomBytes(16));
    const rec: CodeRecord = { displayName: cleanDisplayName(b.displayName), locale: b.locale, expiresAt: now + TELEGRAM_CODE_TTL_SECONDS * 1000 };
    await store.set(K.code(await sha256Hex(code)), JSON.stringify(rec), TELEGRAM_CODE_TTL_SECONDS);
    return json(200, { code, link: startLink(d.env.bot, code), expiresAt: rec.expiresAt });
  }

  // --- phone: has someone pressed Start? The chat id is handed over once and deleted from the server. ---
  if (req.action === 'check') {
    if (!device || !DEVICE.test(device)) return json(400, { error: 'device' });
    if (!(await perMinute(`check:${await sha256Hex(device)}`, 60))) return json(429, { error: 'rate_limited' });
    const b = parse(z.object({ code: z.string().regex(CODE) }).strict(), req.body);
    if (!b) return json(400, { error: 'bad_request' });
    const key = K.code(await sha256Hex(b.code));
    const raw = await store.get(key);
    if (!raw) return json(404, { status: 'expired' });
    const rec = JSON.parse(raw) as CodeRecord;
    if (!rec.chatId) return json(200, { status: 'pending' });
    await store.del(key);
    return json(200, { status: 'linked', chatId: rec.chatId, firstName: rec.firstName ?? '' });
  }

  // --- n8n (signed): someone sent /start <code> to the bot ---
  if (req.action === 'link') {
    const v = await verifySignature(d.env.secret, req.headers.get(TS_HEADER), req.headers.get(SIG_HEADER), req.body, now);
    if (v !== 'ok') return json(401, { error: v });
    const b = parse(z.object({ code: z.string().regex(CODE), chatId: chatIdSchema, firstName: z.string().max(64).optional() }).strict(), req.body);
    if (!b) return json(400, { error: 'bad_request' });
    const key = K.code(await sha256Hex(b.code));
    const raw = await store.get(key);
    if (!raw) return json(404, { error: 'expired' });
    const rec = JSON.parse(raw) as CodeRecord;
    if (rec.chatId) return json(409, { error: 'used' }); // one-time
    const left = Math.ceil((rec.expiresAt - now) / 1000);
    if (left <= 0) return json(404, { error: 'expired' });
    const firstName = (b.firstName ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    await store.set(key, JSON.stringify({ ...rec, chatId: b.chatId, firstName } satisfies CodeRecord), left);
    return json(200, { ok: true, displayName: rec.displayName, locale: rec.locale });
  }

  // --- phone: low sugar or 999 tap → n8n → Telegram ---
  if (req.action === 'alert') {
    if (!device || !DEVICE.test(device)) return json(400, { error: 'device' });
    const a = parse(alertRequestSchema, req.body);
    if (!a) return json(400, { error: 'bad_request' });
    const payload = n8nPayload(a);
    const dev = await sha256Hex(device);
    const chats = await sha256Hex([...payload.chatIds].sort().join(','));
    // 1 per event per 10 minutes (per phone, and per group of chats so a new device id does not get around it).
    const eventKeys = [K.event(dev, a.event), K.chats(chats, a.event)];
    for (const k of eventKeys) {
      if (!(await store.setnx(k, '1', TELEGRAM_ALERT_LIMITS.perEventSeconds))) return json(429, { error: 'rate_limited' });
    }
    const hourly = await store.incr(K.hour(dev, Math.floor(now / 3_600_000)), 3600);
    if (hourly > TELEGRAM_ALERT_LIMITS.perHour) return json(429, { error: 'rate_limited' });
    const raw = JSON.stringify(payload);
    try {
      const res = await d.fetch(d.env.webhookUrl, { method: 'POST', headers: await signedHeaders(d.env.secret, raw, now), body: raw });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      await store.del(...eventKeys); // n8n did not take it: allow a retry
      return json(502, { error: 'n8n_failed' });
    }
    return json(200, { ok: true, sent: payload.chatIds.length });
  }

  return json(404, { error: 'unknown_action' });
}
