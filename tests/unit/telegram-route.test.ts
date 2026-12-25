/**
 * Which Telegram mode the server uses: direct (TELEGRAM_BOT_TOKEN + TELEGRAM_WEBHOOK_SECRET) before n8n; with
 * neither, "not connected" (503 / connected:false), never a crash. fetch is stubbed: nothing reaches Telegram.
 */
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const TOKEN = '123456:unit-test-token-not-real-aaaa';
const SECRET = 'unit-test-webhook-secret-x';

async function load(env: Record<string, string>) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const k of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_BOT_USERNAME', 'N8N_WEBHOOK_URL', 'N8N_WEBHOOK_SECRET', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'VERCEL']) vi.stubEnv(k, '');
  vi.stubEnv('FAMILY_RELAY_MEMORY_FOR_TESTS', '1');
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return (await import('@/lib/server/telegram')).telegramRoute;
}
const get = (path: string) => new NextRequest(`http://localhost${path}`);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('telegram mode selection', () => {
  it('nothing configured → not connected, 503 on actions and on the webhook', async () => {
    const route = await load({});
    expect(await (await route(get('/api/family/telegram/status'), 'status')).json()).toEqual({ connected: false, bot: null });
    expect((await route(post('/api/family/telegram/webhook', {}), 'webhook')).status).toBe(503);
    expect((await route(post('/api/family/alert', {}), 'alert')).status).toBe(503);
  });

  it('a token without the webhook secret is not enough (the webhook could not be checked)', async () => {
    const route = await load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_BOT_USERNAME: 'nirapod_bot' });
    expect(await (await route(get('/x'), 'status')).json()).toEqual({ connected: false, bot: null });
  });

  it('direct mode wins over n8n; the username comes from getMe when not set', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ ok: true, result: { username: 'nirapod_live_bot' } }));
    });
    const route = await load({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET, N8N_WEBHOOK_URL: 'https://n8n.example.invalid/x', N8N_WEBHOOK_SECRET: 's', TELEGRAM_BOT_USERNAME: '' });
    expect(await (await route(get('/x'), 'status')).json()).toEqual({ connected: true, bot: 'nirapod_live_bot', mode: 'direct' });
    expect(calls).toEqual([`https://api.telegram.org/bot${TOKEN}/getMe`]);
    expect((await route(post('/w', { message: { chat: { id: 1 }, text: '/stop' } }, { 'x-telegram-bot-api-secret-token': 'wrong-wrong-wrong-wrong' }), 'webhook')).status).toBe(401);
  });

  it('n8n only → n8n mode', async () => {
    const route = await load({ N8N_WEBHOOK_URL: 'https://n8n.example.invalid/x', N8N_WEBHOOK_SECRET: 's', TELEGRAM_BOT_USERNAME: 'nirapod_bot' });
    expect(await (await route(get('/x'), 'status')).json()).toEqual({ connected: true, bot: 'nirapod_bot', mode: 'n8n' });
  });
});
