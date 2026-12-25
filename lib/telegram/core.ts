/**
 * Telegram linking and alert forwarding (isomorphic core; the route handlers wrap it). The server stores only:
 * a one-time link code (as a SHA-256 hash) with the name to greet with, for 10 minutes; the chat id that pressed
 * Start under that code until the phone collects it (then deleted, at most 10 minutes); and rate-limit counters.
 * Alerts are sent and not stored.
 *
 * Two modes:
 * - direct (TELEGRAM_BOT_TOKEN): this server calls the Telegram Bot API sendMessage itself, and Telegram posts
 *   /start <code> and /stop to /api/family/telegram/webhook, checked with the X-Telegram-Bot-Api-Secret-Token header.
 * - n8n: alerts are forwarded, HMAC-signed, to an n8n workflow; n8n posts /start <code> to the signed "link" action.
 */
import { z } from 'zod';
import { TELEGRAM_ALERT_LIMITS, TELEGRAM_CODE_TTL_SECONDS } from '@/config/family';
import { b64url, randomBytes, sha256Hex } from '@/lib/family/crypto';
import type { RelayStore } from '@/lib/family/relay';
import { alertRequestSchema, chatIdSchema, cleanDisplayName, n8nPayload } from './alert';
import { EXPIRED_TEXT, HELP_TEXT, STOP_TEXT, alertText, linkedText } from './messages';
import { SIG_HEADER, TS_HEADER, signedHeaders, verifySignature } from './sign';

export interface N8nTelegramEnv {
  mode?: 'n8n';
  webhookUrl: string;
  secret: string;
  bot: string;
}

export interface DirectTelegramEnv {
  mode: 'direct';
  /** Bot token from @BotFather (server only, never logged or returned). */
  token: string;
  /** Checked against Telegram's X-Telegram-Bot-Api-Secret-Token header on every webhook call. */
  webhookSecret: string;
  bot: string;
  /** https://api.telegram.org (a local mock in tests). */
  apiBase: string;
}

export type TelegramEnv = N8nTelegramEnv | DirectTelegramEnv;

export const TELEGRAM_SECRET_HEADER = 'x-telegram-bot-api-secret-token';

/** Constant-time string comparison (same length first; the lengths of our secrets are not secret). */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Telegram Bot API sendMessage. True when Telegram accepted the message. */
export async function sendTelegramMessage(f: typeof fetch, env: DirectTelegramEnv, chatId: string, text: string): Promise<boolean> {
  try {
    const res = await f(`${env.apiBase}/bot${env.token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return body?.ok === true;
  } catch {
    return false;
  }
}

const updateSchema = z.object({
  message: z
    .object({
      chat: z.object({ id: z.union([z.number(), z.string()]) }),
      text: z.string().max(4096).optional(),
      from: z.object({ first_name: z.string().max(256).optional() }).optional(),
    })
    .optional(),
});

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

  if (req.action === 'status' && req.method === 'GET') return json(200, { connected: true, bot: d.env.bot, mode: d.env.mode ?? 'n8n' });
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

  /** Someone sent /start <code> to the bot: the code is used once, within its 10 minutes. */
  async function linkCode(code: string, chatId: string, firstNameRaw: string | undefined): Promise<TgResponse> {
    const key = K.code(await sha256Hex(code));
    const raw = await store.get(key);
    if (!raw) return json(404, { error: 'expired' });
    const rec = JSON.parse(raw) as CodeRecord;
    if (rec.chatId) return json(409, { error: 'used' }); // one-time
    const left = Math.ceil((rec.expiresAt - now) / 1000);
    if (left <= 0) return json(404, { error: 'expired' });
    const firstName = (firstNameRaw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    await store.set(key, JSON.stringify({ ...rec, chatId, firstName } satisfies CodeRecord), left);
    return json(200, { ok: true, displayName: rec.displayName, locale: rec.locale });
  }

  // --- n8n (signed): someone sent /start <code> to the bot ---
  if (req.action === 'link') {
    if (d.env.mode === 'direct') return json(404, { error: 'unknown_action' });
    const v = await verifySignature(d.env.secret, req.headers.get(TS_HEADER), req.headers.get(SIG_HEADER), req.body, now);
    if (v !== 'ok') return json(401, { error: v });
    const b = parse(z.object({ code: z.string().regex(CODE), chatId: chatIdSchema, firstName: z.string().max(64).optional() }).strict(), req.body);
    if (!b) return json(400, { error: 'bad_request' });
    return linkCode(b.code, b.chatId, b.firstName);
  }

  // --- Telegram (direct mode): an update from the bot webhook — /start <code>, /stop, anything else ---
  if (req.action === 'webhook') {
    if (d.env.mode !== 'direct') return json(404, { error: 'unknown_action' });
    const env = d.env;
    if (!safeEqual(req.headers.get(TELEGRAM_SECRET_HEADER) ?? '', env.webhookSecret)) return json(401, { error: 'bad_secret' });
    const u = parse(updateSchema, req.body);
    const msg = u?.message;
    const chatId = msg ? String(msg.chat.id) : '';
    // Always 200 to Telegram for well-signed updates (otherwise it retries the same update for hours).
    if (!msg || !chatIdSchema.safeParse(chatId).success) return json(200, { ok: true, ignored: true });
    if (!(await perMinute(`wh:${await sha256Hex(chatId)}`, 20))) return json(200, { ok: true, ignored: 'rate_limited' });
    const text = (msg.text ?? '').trim();
    const start = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{22})$/.exec(text);
    let reply = HELP_TEXT;
    let result = 'help';
    if (start) {
      const r = await linkCode(start[1]!, chatId, msg.from?.first_name);
      const ok = r.status === 200;
      const body = r.body as { displayName?: string; locale?: 'bn' | 'en' };
      reply = ok ? linkedText(body.displayName ?? 'Nirapod', body.locale ?? 'bn') : EXPIRED_TEXT;
      result = ok ? 'linked' : 'expired';
    } else if (/^\/stop(?:@\w+)?$/.test(text)) {
      reply = STOP_TEXT;
      result = 'stop';
    }
    await sendTelegramMessage(d.fetch, env, chatId, reply);
    return json(200, { ok: true, result });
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
    if (d.env.mode === 'direct') {
      const env = d.env;
      const text = alertText(payload);
      const results = await Promise.all(payload.chatIds.map((c) => sendTelegramMessage(d.fetch, env, c, text)));
      const sent = results.filter(Boolean).length;
      if (!sent) {
        await store.del(...eventKeys); // Telegram did not take it: allow a retry
        return json(502, { error: 'telegram_failed' });
      }
      return json(200, { ok: true, sent });
    }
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
