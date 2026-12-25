/**
 * Fix: tapping a family notification opens the item. The child sends a voice message; the parent's phone gets a
 * push whose tap opens /<locale>/family?item=<relay item id> (see tests/unit/sw-notification.test.ts for the
 * service-worker side). Opening that deep link plays the voice right away. Two phones, relay in memory, no real push.
 */
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { setDemoMode } from './helpers';

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

async function phone(browser: Browser, baseURL: string) {
  const ctx = await browser.newContext({ ...devices['Pixel 5'], baseURL, serviceWorkers: 'block' });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await setDemoMode(page);
  return page;
}

export async function pairPhones(parent: Page, child: Page) {
  await parent.goto('/en/family');
  await parent.getByTestId('family-setup-parent').click();
  await expect(parent.getByTestId('family-invite')).toHaveAttribute('data-link', /\/en\/family\/join#/);
  const link = await parent.getByTestId('family-invite').getAttribute('data-link');
  await child.goto(link!.replace(/^https?:\/\/[^/]+/, ''));
  await child.getByTestId('join-name').fill('Rafi');
  await child.getByTestId('join-submit').click();
  await expect(child).toHaveURL(/\/en\/family$/);
  await parent.goto('/en/family');
  await parent.getByTestId('request-approve').click({ timeout: 25_000 });
  await expect(child.getByTestId('family-connected')).toBeVisible({ timeout: 25_000 });
}

test('notification deep link opens the voice message and plays it', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const parent = await phone(browser, baseURL!);
  const child = await phone(browser, baseURL!);
  await pairPhones(parent, child);

  // The child records and sends; the relay answers with the random item id that the push carries.
  const rec = child.getByTestId('voice-recorder');
  await rec.getByTestId('voice-record').click();
  await child.waitForTimeout(1200);
  await rec.getByTestId('voice-stop').click();
  const sent = child.waitForResponse((r) => r.url().endsWith('/api/family/send') && (r.request().postData() ?? '').includes('"type":"voice"'));
  await rec.getByTestId('voice-send').click();
  const { id } = (await (await sent).json()) as { id: string };
  expect(id).toMatch(/^[A-Za-z0-9_-]+$/);

  // The parent taps the notification: the app opens on the deep link and the voice plays without another tap.
  const fresh = await parent.context().newPage();
  await fresh.goto(`/en/family?item=${id}`);
  const banner = fresh.getByTestId('banner-voice-message');
  await expect(banner).toBeVisible({ timeout: 20_000 });
  await expect(banner).toHaveAttribute('data-played', 'voice');
  await expect(fresh).toHaveURL(/\/en\/family$/); // the item id is removed from the address bar
});

test('suggested message: one tap on the child phone → banner on the parent phone; a danger sign on the parent phone → alert on the child phone', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const parent = await phone(browser, baseURL!);
  const child = await phone(browser, baseURL!);
  await pairPhones(parent, child);

  const preset = child.getByTestId('message-preset').first();
  await expect(preset).toHaveAttribute('data-preset', 'medicine');
  await expect(preset).toContainText('Amma, have you taken your medicine?');
  await preset.click();
  await expect(child.getByTestId('message-result')).toHaveAttribute('data-result', 'sent');
  await child.getByTestId('message-text').fill('Coming home at 7');
  await child.getByTestId('message-send').click();
  await expect(child.getByTestId('message-sent-item')).toHaveCount(2);

  await parent.goto('/en');
  await expect(parent.getByTestId('banner-message').first()).toContainText('Rafi', { timeout: 25_000 });
  await expect(parent.getByTestId('banner-message')).toHaveCount(2, { timeout: 25_000 });

  // Danger sign on the parent's own phone: guidance first, the child's phone shows the family alert.
  await parent.goto('/en/emergency');
  await parent.getByTestId('sign-strokeFace').click();
  await expect(parent.getByTestId('emergency-alert')).toBeVisible();
  const alert = child.getByTestId('family-alert');
  await expect(alert).toHaveAttribute('data-event', 'danger_sign', { timeout: 25_000 });
  await expect(alert).not.toContainText(/face|stroke/i);
});
