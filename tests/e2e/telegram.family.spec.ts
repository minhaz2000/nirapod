/**
 * Telegram alert via n8n (opt-in, step 3) against the test server: n8n is a local mock (tests/e2e/mock-n8n.mjs) that
 * checks the signature and records what it got. The bot's "/start <code>" is simulated by signing the request to the
 * link route here, the way the n8n link workflow does. No real Telegram message, no real n8n, no real 999 call.
 */
import { createHmac } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { loginAs, onboardDemo } from './helpers';

const SECRET = 'e2e-only-secret-not-used-anywhere-else'; // same throwaway value as playwright.config.ts
const N8N = 'http://localhost:3198';
const DHAKA = { latitude: 23.7104, longitude: 90.4074 };
const POLL = { timeout: 20_000 };

/** What the n8n link workflow sends when someone presses Start (signed with the shared secret). */
async function pressStart(request: APIRequestContext, code: string, chatId: string, firstName: string) {
  const body = JSON.stringify({ code, chatId, firstName });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex');
  return request.post('/api/family/telegram/link', { headers: { 'content-type': 'application/json', 'x-nirapod-timestamp': ts, 'x-nirapod-signature': sig }, data: body });
}

async function received(request: APIRequestContext) {
  return ((await (await request.get(`${N8N}/received`)).json()) as { items: Array<{ verdict: string; body: Record<string, unknown> }> }).items;
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

test.use({ permissions: ['geolocation'], geolocation: DHAKA });

test('link a family member, then 999 and low sugar go to n8n with only the allowed fields', async ({ page, request }) => {
  test.setTimeout(120_000);
  await request.post(`${N8N}/reset`);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/en/family');
  await loginAs(page, 'parent');
  const card = page.getByTestId('telegram-card');
  await expect(card).toHaveAttribute('data-connected', 'true');
  // Off by default, with the plain-text warning and the exact list of fields.
  await expect(card.getByTestId('telegram-switch')).not.toBeChecked();
  await expect(card.getByTestId('telegram-warning')).toContainText('NOT end-to-end encrypted by Nirapod');
  await expect(card.getByTestId('telegram-warning')).toContainText('n8n and Telegram');
  await expect(card.getByTestId('sms-switch')).toBeDisabled();
  await expect(card.getByTestId('sms-soon')).toHaveText('শিগগিরই আসছে / Coming soon');

  await card.getByTestId('telegram-switch').check();
  await card.getByTestId('telegram-name').fill('Amma');
  await card.getByTestId('telegram-name-save').click();
  await card.getByTestId('telegram-location').check();
  await card.getByTestId('telegram-add').click();
  const linkBox = card.getByTestId('telegram-link');
  await expect(linkBox).toBeVisible();
  await expect(card.getByTestId('telegram-qr').locator('svg')).toHaveCount(1);
  const link = (await linkBox.getAttribute('data-link'))!;
  expect(link).toMatch(/^https:\/\/t\.me\/nirapod_test_bot\?start=[A-Za-z0-9_-]{22}$/);
  const code = new URL(link).searchParams.get('start')!;
  await noSideScroll(page);

  // The bot (n8n) reports the Start press; the bot's reply would say "আপনি এখন Amma-এর Nirapod সতর্কবার্তা পাবেন।"
  const res = await pressStart(request, code, '777000111', 'Rafi');
  expect(await res.json()).toEqual({ ok: true, displayName: 'Amma', locale: 'en' });
  expect((await pressStart(request, code, '999', 'Other')).status()).toBe(409); // one-time
  await expect(card.getByTestId('telegram-contact')).toHaveAttribute('data-chat', '777000111', POLL);
  await expect(card.getByTestId('telegram-msg')).toHaveText('Rafi will now get your Telegram alerts.');

  // Unsigned / wrongly signed requests to the link route are refused.
  expect((await request.post('/api/family/telegram/link', { data: { code, chatId: '1' } })).status()).toBe(401);

  // Tap Call 999 → the alert reaches n8n, signed.
  await page.goto('/en/emergency');
  await page.getByTestId('call-999').evaluate((a: HTMLAnchorElement) => a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  await expect.poll(async () => (await received(request)).length, POLL).toBe(1);
  const [first] = await received(request);
  expect(first!.verdict).toBe('ok');
  expect(first!.body).toEqual({
    event: 'emergency_999',
    displayName: 'Amma',
    chatIds: ['777000111'],
    time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    locationUrl: expect.stringMatching(/^https:\/\/www\.google\.com\/maps\?q=23\.7104,90\.4074$/),
    locale: 'en',
  });

  // Low sugar: the low-sugar guidance comes first; the Telegram alert has no glucose value.
  await onboardDemo(page);
  await page.getByTestId('tab-glucose').click();
  await page.getByTestId('glucose-value').fill('3.2');
  await page.getByTestId('glucose-save').click();
  await expect(page.getByTestId('low-glucose-alert')).toBeVisible();
  await expect.poll(async () => (await received(request)).length, POLL).toBe(2);
  const second = (await received(request))[1]!;
  expect(second.body.event).toBe('low_sugar');
  expect(Object.keys(second.body).sort()).toEqual(['chatIds', 'displayName', 'event', 'locale', 'locationUrl', 'time']);
  expect(JSON.stringify(second.body)).not.toMatch(/3\.2|mmol|Comet|Metformin/);

  // Remove: deleted from this phone.
  await page.goto('/bn/family');
  await expect(page.getByTestId('telegram-warning')).toContainText('n8n ও টেলিগ্রাম');
  await page.getByTestId('telegram-remove').click();
  await expect(page.getByTestId('telegram-contact')).toHaveCount(0);
});

test('an unknown link code is refused, and the alert route refuses extra fields', async ({ request }) => {
  const dev = { 'x-nirapod-device': 'DDDDDDDDDDDDDDDDDDDDDD' };
  expect((await request.post('/api/family/telegram/check', { headers: dev, data: { code: 'EEEEEEEEEEEEEEEEEEEEEE' } })).status()).toBe(404);
  const bad = await request.post('/api/family/alert', {
    headers: dev,
    data: { event: 'low_sugar', displayName: 'Amma', chatIds: ['1'], time: new Date().toISOString(), locale: 'en', glucose: 3.1 },
  });
  expect(bad.status()).toBe(400);
});
