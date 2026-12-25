/**
 * Telegram DIRECT mode (TELEGRAM_BOT_TOKEN): the server calls the Bot API sendMessage itself and Telegram posts
 * /start <code> and /stop to the webhook, checked with X-Telegram-Bot-Api-Secret-Token. fetch is fake: nothing
 * reaches Telegram.
 */
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '@/lib/family/relay';
import { TELEGRAM_SECRET_HEADER, handleTelegram, type TelegramDeps } from '@/lib/telegram/core';
import { alertText } from '@/lib/telegram/messages';

const TOKEN = '123456:TEST-token-not-real-aaaaaaaaaaaaaaaa';
const WH_SECRET = 'test-webhook-secret-not-real';
const DEVICE = 'AAAAAAAAAAAAAAAAAAAAAA';
const T0 = Date.UTC(2026, 11, 15, 3, 0, 0);

function setup() {
  let now = T0;
  const store = new MemoryStore(() => now);
  const calls: Array<{ url: string; body: { chat_id: string; text: string } }> = [];
  let tgOk = true;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ ok: tgOk }), { status: tgOk ? 200 : 403 });
  }) as unknown as typeof fetch;
  const deps: TelegramDeps = {
    store,
    env: { mode: 'direct', token: TOKEN, webhookSecret: WH_SECRET, bot: 'nirapod_test_bot', apiBase: 'https://tg.example.invalid' },
    fetch: fakeFetch,
    now: () => now,
  };
  const call = (action: string, body: unknown, headers: Record<string, string> = { 'x-nirapod-device': DEVICE }) =>
    handleTelegram(deps, { method: 'POST', action, headers: new Headers(headers), body: typeof body === 'string' ? body : JSON.stringify(body) });
  const update = (text: string, chatId: number | string = 987654321, secret = WH_SECRET) =>
    call('webhook', { update_id: 1, message: { message_id: 1, chat: { id: chatId, type: 'private' }, from: { first_name: 'Rafi' }, text } }, { [TELEGRAM_SECRET_HEADER]: secret });
  return { store, calls, call, update, tick: (ms: number) => (now += ms), failTelegram: () => (tgOk = false) };
}

const alert = (over: Record<string, unknown> = {}) => ({ event: 'emergency_999', displayName: 'Amma', chatIds: ['987654321'], time: new Date(T0).toISOString(), locale: 'bn', ...over });

async function linkedCode(s: ReturnType<typeof setup>) {
  const r = await s.call('code', { displayName: 'Amma', locale: 'en' });
  return (r.body as { code: string; link: string }).code;
}

describe('webhook secret (X-Telegram-Bot-Api-Secret-Token)', () => {
  it('a missing or wrong secret is refused and nothing is sent', async () => {
    const s = setup();
    expect((await s.update('/stop', 1, 'wrong-secret-wrong-secret')).status).toBe(401);
    expect((await s.call('webhook', { message: { chat: { id: 1 }, text: '/stop' } }, {})).status).toBe(401);
    expect(s.calls).toEqual([]);
  });

  it('the signed n8n "link" action is not available in direct mode', async () => {
    const s = setup();
    expect((await s.call('link', { code: 'x', chatId: '1' })).status).toBe(404);
  });
});

describe('/start <code> and /stop', () => {
  it('/start with a fresh code links the chat once; the phone collects the chat id', async () => {
    const s = setup();
    const code = await linkedCode(s);
    const r = await s.update(`/start ${code}`);
    expect(r).toEqual({ status: 200, body: { ok: true, result: 'linked' } });
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.url).toBe(`https://tg.example.invalid/bot${TOKEN}/sendMessage`);
    expect(s.calls[0]!.body.chat_id).toBe('987654321');
    expect(s.calls[0]!.body.text).toContain("You will now get Amma's Nirapod alerts.");
    const check = await s.call('check', { code });
    expect(check.body).toEqual({ status: 'linked', chatId: '987654321', firstName: 'Rafi' });
  });

  it('a code works once: a second /start gets the "no longer works" reply', async () => {
    const s = setup();
    const code = await linkedCode(s);
    await s.update(`/start ${code}`);
    const r = await s.update(`/start ${code}`, 555);
    expect((r.body as { result: string }).result).toBe('expired');
    expect(s.calls[1]!.body.text).toContain('This link no longer works');
  });

  it('a code expires after 10 minutes', async () => {
    const s = setup();
    const code = await linkedCode(s);
    s.tick(10 * 60_000 + 1000);
    expect(((await s.update(`/start ${code}`)).body as { result: string }).result).toBe('expired');
  });

  it('/stop and other text get the stop / help replies; bad updates are ignored with 200', async () => {
    const s = setup();
    expect(((await s.update('/stop')).body as { result: string }).result).toBe('stop');
    expect(s.calls[0]!.body.text).toContain('block this bot');
    expect(((await s.update('hello')).body as { result: string }).result).toBe('help');
    expect((await s.call('webhook', '{not json', { [TELEGRAM_SECRET_HEADER]: WH_SECRET })).status).toBe(200);
    expect(s.calls).toHaveLength(2);
  });
});

describe('alerts via sendMessage', () => {
  it('sends only event, redacted name, time, map link and locale — no glucose value, medicine or diagnosis', async () => {
    const s = setup();
    const r = await s.call('alert', alert({ event: 'low_sugar', displayName: 'Amma 01712345678', locationUrl: 'https://www.google.com/maps?q=23.7104,90.4074', locale: 'en' }));
    expect(r).toEqual({ status: 200, body: { ok: true, sent: 1 } });
    const text = s.calls[0]!.body.text;
    expect(text).toContain('saved a low blood sugar reading');
    expect(text).toContain('https://www.google.com/maps?q=23.7104,90.4074');
    expect(text).not.toContain('01712345678'); // redacted
    expect(text).not.toMatch(/mmol|mg\/dL|\d+\.\d+ ?mmol|insulin|metformin|diagnos/i);
    expect(Object.keys(s.calls[0]!.body).sort()).toEqual(['chat_id', 'disable_web_page_preview', 'text']);
  });

  it('extra fields (a glucose value) are refused before anything is sent', async () => {
    const s = setup();
    expect((await s.call('alert', alert({ glucose: 2.9 }))).status).toBe(400);
    expect(s.calls).toEqual([]);
  });

  it('rate limits stay: 1 per event per 10 minutes', async () => {
    const s = setup();
    expect((await s.call('alert', alert())).status).toBe(200);
    expect((await s.call('alert', alert())).status).toBe(429);
    s.tick(10 * 60_000 + 1000);
    expect((await s.call('alert', alert())).status).toBe(200);
  });

  it('Telegram refusing → 502, and the rate limit is released for a retry', async () => {
    const s = setup();
    s.failTelegram();
    expect((await s.call('alert', alert())).body).toEqual({ error: 'telegram_failed', reasons: ['HTTP 403'] });
    expect((await s.call('alert', alert())).status).toBe(502); // not 429
  });

  it('the Bangla alert text', () => {
    expect(alertText({ event: 'emergency_999', displayName: 'আম্মা', chatIds: ['1'], time: new Date(T0).toISOString(), locale: 'bn' })).toMatch(/^⚠️ Nirapod: আম্মা .*৯৯৯-এ কল বোতাম চেপেছেন/);
  });

  it('status reports the mode, never the token', async () => {
    const s = setup();
    const st = await handleTelegram({ store: s.store, env: { mode: 'direct', token: TOKEN, webhookSecret: WH_SECRET, bot: 'nirapod_test_bot', apiBase: 'x' }, fetch }, { method: 'GET', action: 'status', headers: new Headers(), body: '' });
    expect(st.body).toEqual({ connected: true, bot: 'nirapod_test_bot', mode: 'direct' });
    expect(JSON.stringify(st.body)).not.toContain(TOKEN);
  });
});
