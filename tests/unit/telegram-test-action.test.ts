/**
 * "Send test message" and Telegram's real error reasons (direct mode). fetch is fake: nothing reaches Telegram.
 * The token never appears in any answer.
 */
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '@/lib/family/relay';
import { cleanReason, handleTelegram, type TelegramDeps } from '@/lib/telegram/core';
import { TELEGRAM_EVENTS } from '@/lib/telegram/alert';
import { alertText } from '@/lib/telegram/messages';

const TOKEN = '123456:TEST-token-not-real-aaaaaaaaaaaaaaaa';
const DEVICE = 'AAAAAAAAAAAAAAAAAAAAAA';

function setup(answer: (url: string, chat?: string) => { status: number; body: unknown }) {
  const sent: Array<{ chat: string; text: string }> = [];
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as { chat_id: string; text: string }) : undefined;
    if (body) sent.push({ chat: body.chat_id, text: body.text });
    const a = answer(url, body?.chat_id);
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as unknown as typeof fetch;
  const deps: TelegramDeps = {
    store: new MemoryStore(),
    env: { mode: 'direct', token: TOKEN, webhookSecret: 'x'.repeat(20), bot: 'nirapod_test_bot', apiBase: 'https://tg.example.invalid' },
    fetch: fakeFetch,
  };
  const call = (action: string, body: unknown) => handleTelegram(deps, { method: 'POST', action, headers: new Headers({ 'x-nirapod-device': DEVICE }), body: JSON.stringify(body) });
  return { sent, call };
}

const webhookOk = { ok: true, result: { url: 'https://nirapod.example/api/family/telegram/webhook', pending_update_count: 0 } };

describe('Telegram "Send test message"', () => {
  it('reports per chat what Telegram answered, and whether the webhook points here', async () => {
    const s = setup((url, chat) =>
      url.endsWith('/getWebhookInfo')
        ? { status: 200, body: webhookOk }
        : chat === '111'
          ? { status: 200, body: { ok: true } }
          : { status: 403, body: { ok: false, description: 'Forbidden: bot was blocked by the user' } },
    );
    const r = await s.call('test', { displayName: 'Amma', chatIds: ['111', '222'], locale: 'bn' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      mode: 'direct',
      results: [
        { chatId: '111', ok: true },
        { chatId: '222', ok: false, reason: 'Forbidden: bot was blocked by the user' },
      ],
      webhook: { set: true, ours: true, host: 'nirapod.example', pending: 0, lastError: null },
    });
    expect(s.sent.map((x) => x.text)[0]).toContain('পরীক্ষামূলক');
    expect(JSON.stringify(r.body)).not.toContain(TOKEN);
  });

  it('a missing webhook is reported (then /start can never link)', async () => {
    const s = setup((url) => (url.endsWith('/getWebhookInfo') ? { status: 200, body: { ok: true, result: { url: '', last_error_message: 'Wrong response from the webhook: 401 Unauthorized' } } } : { status: 400, body: { ok: false, description: 'Bad Request: chat not found' } }));
    const r = await s.call('test', { displayName: 'Amma', chatIds: ['333'], locale: 'en' });
    expect(r.body).toMatchObject({ results: [{ ok: false, reason: 'Bad Request: chat not found' }], webhook: { set: false, ours: false, lastError: 'Wrong response from the webhook: 401 Unauthorized' } });
  });

  it('is rate-limited (3 per minute) and refuses extra fields', async () => {
    const s = setup(() => ({ status: 200, body: webhookOk }));
    expect((await s.call('test', { displayName: 'A', chatIds: ['1'], locale: 'en', glucose: 3.1 })).status).toBe(400);
    // The refused request counts too.
    for (let i = 0; i < 2; i++) expect((await s.call('test', { displayName: 'A', chatIds: ['1'], locale: 'en' })).status).toBe(200);
    expect((await s.call('test', { displayName: 'A', chatIds: ['1'], locale: 'en' })).status).toBe(429);
  });

  it('a failed alert says why (Telegram reason), never the token', async () => {
    const s = setup(() => ({ status: 401, body: { ok: false, description: `Unauthorized ${TOKEN}` } }));
    const r = await s.call('alert', { event: 'emergency_999', displayName: 'Amma', chatIds: ['1'], time: new Date().toISOString(), locale: 'en' });
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: 'telegram_failed', reasons: ['Unauthorized [token]'] });
  });

  it('cleanReason removes tokens and URLs', () => {
    expect(cleanReason('bad 987654:abcdefghijklmnopqrstuvwxyz12 at https://api.telegram.org/x')).toBe('bad [token] at [url]');
  });
});

describe('instant alerts: new events keep the Telegram privacy rule', () => {
  it('danger sign and missed check-in say only who, what kind and when', () => {
    for (const event of TELEGRAM_EVENTS) {
      for (const locale of ['bn', 'en'] as const) {
        const text = alertText({ event, displayName: 'Amma', chatIds: ['1'], time: '2026-12-26T14:05:00+06:00', locale });
        expect(text).toContain('Amma');
        expect(text).not.toMatch(/mmol|mg\/dL|Napa|Metformin|scabies|diagnos/i);
      }
    }
    expect(alertText({ event: 'danger_sign', displayName: 'Amma', chatIds: ['1'], time: '2026-12-26T14:05:00+06:00', locale: 'en' })).toContain('danger signs');
    expect(alertText({ event: 'missed_checkin', displayName: 'Amma', chatIds: ['1'], time: '2026-12-26T14:05:00+06:00', locale: 'en' })).toContain('has not checked in');
  });
});
