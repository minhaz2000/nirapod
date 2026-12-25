/**
 * Telegram DIRECT mode (TELEGRAM_BOT_TOKEN set, no n8n) on the test server: the Bot API is a local mock
 * (tests/e2e/mock-telegram.mjs) that records sendMessage calls. Telegram's webhook call for "/start <code>" is
 * simulated here with the secret-token header. No real Telegram message, no real 999 call.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';
import { onboardDemo } from './helpers';

const WEBHOOK_SECRET = 'e2e-only-webhook-secret-not-real'; // same throwaway value as playwright.config.ts
const TG = 'http://localhost:3197';
const DHAKA = { latitude: 23.7104, longitude: 90.4074 };
const POLL = { timeout: 20_000 };

const webhook = (request: APIRequestContext, text: string, chatId = 777000222, secret = WEBHOOK_SECRET) =>
  request.post('/api/family/telegram/webhook', {
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    data: { update_id: Date.now(), message: { message_id: 1, chat: { id: chatId, type: 'private' }, from: { first_name: 'Rafi' }, text } },
  });

async function sent(request: APIRequestContext) {
  return ((await (await request.get(`${TG}/received`)).json()) as { items: Array<{ body: { chat_id: string; text: string } }> }).items.map((i) => i.body);
}

test.use({ permissions: ['geolocation'], geolocation: DHAKA });

test('direct mode: /start via the webhook links, then 999 and low sugar are sent with sendMessage (allowed fields only)', async ({ page, request }) => {
  test.setTimeout(120_000);
  await request.post(`${TG}/reset`);
  await page.goto('/en/family');
  const card = page.getByTestId('telegram-card');
  await expect(card).toHaveAttribute('data-connected', 'true');
  await expect(card.getByTestId('telegram-warning')).toContainText("passes through Nirapod's server and Telegram");
  await expect(card.getByTestId('telegram-warning')).not.toContainText('n8n');

  await card.getByTestId('telegram-switch').check();
  await card.getByTestId('telegram-name').fill('Amma 01712345678');
  await card.getByTestId('telegram-name-save').click();
  await card.getByTestId('telegram-location').check();
  await card.getByTestId('telegram-add').click();
  const link = (await card.getByTestId('telegram-link').getAttribute('data-link'))!;
  // The bot username came from getMe (TELEGRAM_BOT_USERNAME not set).
  expect(link).toMatch(/^https:\/\/t\.me\/nirapod_direct_test_bot\?start=[A-Za-z0-9_-]{22}$/);
  const code = new URL(link).searchParams.get('start')!;

  // Wrong or missing secret header: refused, nothing sent.
  expect((await webhook(request, `/start ${code}`, 1, 'wrong-secret-wrong-secret-xx')).status()).toBe(401);
  expect((await request.post('/api/family/telegram/webhook', { data: { message: { chat: { id: 1 }, text: '/stop' } } })).status()).toBe(401);
  expect(await sent(request)).toEqual([]);

  // Telegram posts /start <code>: linked once, the bot replies.
  expect(await (await webhook(request, `/start ${code}`)).json()).toEqual({ ok: true, result: 'linked' });
  expect(await (await webhook(request, `/start ${code}`, 999)).json()).toEqual({ ok: true, result: 'expired' }); // one-time
  await expect(card.getByTestId('telegram-contact')).toHaveAttribute('data-chat', '777000222', POLL);
  let msgs = await sent(request);
  expect(msgs[0]).toMatchObject({ chat_id: '777000222' });
  expect(msgs[0]!.text).toContain('Nirapod');
  expect(msgs[0]!.text).not.toContain('01712345678');

  // /stop gets the stop reply.
  expect(await (await webhook(request, '/stop')).json()).toEqual({ ok: true, result: 'stop' });

  // Tap Call 999 → sendMessage to the linked chat.
  await request.post(`${TG}/reset`);
  await page.goto('/en/emergency');
  await page.getByTestId('call-999').evaluate((a: HTMLAnchorElement) => a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  await expect.poll(async () => (await sent(request)).length, POLL).toBe(1);
  msgs = await sent(request);
  expect(msgs[0]!.chat_id).toBe('777000222');
  expect(msgs[0]!.text).toContain('tapped Call 999');
  expect(msgs[0]!.text).toContain('https://www.google.com/maps?q=23.7104,90.4074');
  expect(msgs[0]!.text).not.toContain('01712345678');

  // Low sugar: guidance first; the message has no glucose value or medicine.
  await onboardDemo(page);
  await page.getByTestId('tab-glucose').click();
  await page.getByTestId('glucose-value').fill('3.2');
  await page.getByTestId('glucose-save').click();
  await expect(page.getByTestId('low-glucose-alert')).toBeVisible();
  await expect.poll(async () => (await sent(request)).length, POLL).toBe(2);
  const low = (await sent(request))[1]!;
  expect(low.text).toContain('low blood sugar reading');
  expect(low.text).not.toMatch(/3\.2|mmol|mg\/dL|Comet|Metformin/);
});

test('direct mode: the n8n link route is closed; extra alert fields are refused', async ({ request }) => {
  expect((await request.post('/api/family/telegram/link', { data: { code: 'x', chatId: '1' } })).status()).toBe(404);
  const bad = await request.post('/api/family/alert', {
    headers: { 'x-nirapod-device': 'DDDDDDDDDDDDDDDDDDDDDD' },
    data: { event: 'low_sugar', displayName: 'Amma', chatIds: ['1'], time: new Date().toISOString(), locale: 'en', glucose: 3.1 },
  });
  expect(bad.status()).toBe(400);
});
