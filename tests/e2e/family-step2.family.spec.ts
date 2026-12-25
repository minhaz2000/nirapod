/**
 * Family Plan, step 2, with two phones (parent + child contexts) on the test server whose relay runs in memory:
 * a voice reminder recorded with a fake microphone, played on the parent's phone at its time; pills in hand running
 * low alert both phones ("Order" is only "Coming soon"); the monthly summary arrives as numbers only.
 * No push service, no real ordering, no real call.
 */
import { devices, expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { setDemoMode, loginAs } from './helpers';

const POLL = { timeout: 25_000 };

function recordRelay(page: Page, log: string[]) {
  page.on('request', (r) => {
    if (r.url().includes('/api/family/')) log.push(r.postData() ?? '');
  });
  page.on('response', async (r) => {
    if (r.url().includes('/api/family/')) log.push(await r.text().catch(() => ''));
  });
}

async function phone(browser: Browser, baseURL: string) {
  const ctx = await browser.newContext({ ...devices['Pixel 5'], baseURL, serviceWorkers: 'block', permissions: ['microphone'] });
  return { ctx, page: await ctx.newPage() };
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

/** Records about 2 seconds from the fake microphone and returns the recording's format. */
async function recordVoice(root: Page | Locator, time: string) {
  const rec = root.getByTestId('voice-recorder');
  await rec.getByTestId('voice-record').click();
  await expect(rec.getByTestId('voice-recording')).toBeVisible();
  await new Promise((r) => setTimeout(r, 2000));
  await rec.getByTestId('voice-stop').click();
  const preview = rec.getByTestId('voice-preview');
  await expect(preview).toBeVisible();
  // A daily voice reminder: Choose a time → Every day → about Medicine.
  await rec.getByTestId('voice-schedule').click();
  await rec.getByTestId('voice-time').fill(time);
  await rec.getByTestId('voice-schedule-panel').getByText('Every day').click();
  await rec.getByTestId('voice-kind').selectOption('medicine');
  return (await preview.getAttribute('data-mime'))!;
}

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

test('demo mode: the child records a voice reminder; the parent phone receives it and plays it (360 px)', async ({ browser, baseURL }) => {
  const { ctx, page } = await phone(browser, baseURL!);
  contexts = [ctx];
  await page.setViewportSize({ width: 360, height: 780 });
  await setDemoMode(page);
  await page.goto('/en/family');
  const parent = page.getByTestId('demo-parent');
  const child = page.getByTestId('demo-child');
  await parent.getByTestId('demo-setup').click();
  await child.getByTestId('demo-join').click();
  await parent.getByTestId('demo-approve').click();
  await expect(child.getByTestId('demo-child-connected')).toBeVisible();

  const mime = await recordVoice(child, '20:00');
  expect(mime).toMatch(/^audio\/(webm|mp4|aac)/);
  await child.getByTestId('voice-send').click();
  await expect(child.getByTestId('voice-sent')).toContainText('It will play on Amma');
  await expect(child.getByTestId('voice-sent-item')).toContainText('20:00 · Medicine');
  await expect(parent.getByTestId('demo-voice-received')).toBeVisible();
  const item = parent.getByTestId('voice-item');
  await expect(item).toHaveAttribute('data-time', '20:00');
  await expect(item).toContainText('From Rafi');
  await item.getByTestId('voice-play').click();
  // The voice plays; if this browser refuses it, the normal reminder sound plays instead.
  await expect(item.getByTestId('voice-played')).toHaveAttribute('data-result', /^(voice|beep)$/);
  await item.getByTestId('voice-toggle').click();
  await expect(item).toHaveAttribute('data-active', 'false');
  await noSideScroll(page);
});

test('voice reminder, refill alert and monthly summary between two phones; only ciphertext on the relay', async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const log: string[] = [];
  const parent = await phone(browser, baseURL!);
  const child = await phone(browser, baseURL!);
  contexts = [parent.ctx, child.ctx];
  recordRelay(parent.page, log);
  recordRelay(child.page, log);

  // Pair (demo mode on both phones: Premium is a stub).
  // The parent's own records: two weeks of sample glucose readings and medicines (Comet 500mg 1+0+1).
  await setDemoMode(parent.page);
  await parent.page.goto('/en/diabetes');
  await parent.page.getByTestId('onboarding-demo-data').click();
  await expect(parent.page.getByTestId('diabetes-app')).toBeVisible();
  await parent.page.goto('/en/family');
  await loginAs(parent.page, 'parent');
  await expect(parent.page.getByTestId('family-hub')).toHaveAttribute('data-connected', 'true');
  await parent.page.getByTestId('family-setup-parent').click();
  await expect(parent.page.getByTestId('invite-qr').locator('svg')).toHaveCount(1);
  const link = (await parent.page.getByTestId('family-invite').getAttribute('data-link'))!;
  expect(link).toMatch(/^http.*\/en\/family\/join#k=/);
  await setDemoMode(child.page);
  await child.page.goto(link);
  await expect(child.page.getByTestId('join-form')).toHaveAttribute('data-invite', 'link');
  await child.page.getByTestId('join-name').fill('Rafi');
  await child.page.getByTestId('join-submit').click();
  await expect(child.page.getByTestId('family-pending')).toBeVisible();
  await parent.page.goto('/en/family');
  const req = parent.page.getByTestId('family-request');
  await expect(req).toHaveAttribute('data-name', 'Rafi', POLL);
  await req.getByTestId('request-approve').click();
  await expect(child.page.getByTestId('family-connected')).toBeVisible(POLL);

  // 1. Voice reminder: due two minutes ago, so the parent's phone plays it as soon as it checks.
  const due = await parent.page.evaluate(() => {
    const d = new Date(Date.now() - 2 * 60_000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  await recordVoice(child.page, due);
  await child.page.getByTestId('voice-send').click();
  await expect(child.page.getByTestId('voice-sent')).toBeVisible();
  await parent.page.getByTestId('parent-more-toggle').click();
  await expect(parent.page.getByTestId('voice-item')).toHaveAttribute('data-time', due, POLL);
  await parent.page.evaluate(() => localStorage.removeItem('nirapod.voice.lastCheck')); // as if the app just opened
  await parent.page.goto('/en');
  const banner = parent.page.getByTestId('banner-voice');
  await expect(banner).toContainText('Voice reminder from Rafi: Medicine', POLL);
  await banner.getByTestId('banner-voice-play').click();

  // 2. Refill: the parent enters 11 pills of Comet (2 a day → 5 days) → both phones are alerted.
  await parent.page.goto('/en/diabetes');
  await parent.page.getByTestId('tab-medicines').click();
  const comet = parent.page.getByTestId('medicine').filter({ hasText: 'Comet' });
  await comet.getByTestId('pills-input').fill('11');
  await comet.getByTestId('pills-save').click();
  await expect(comet.getByTestId('pills-left')).toHaveAttribute('data-days', '5');
  await expect(comet.getByTestId('pills-low')).toBeVisible();
  await expect(comet.getByTestId('refill-order')).toBeDisabled();
  await expect(parent.page.getByTestId('banner-refill-mine')).toContainText('Comet 500mg is running low: about 5 days left. Your family has been told.', POLL);
  await child.page.goto('/en');
  await expect(child.page.getByTestId('banner-refill')).toContainText("Amma's Comet is running low.", POLL);
  await child.page.goto('/en/family');
  await expect(child.page.getByTestId('refill-notice')).toHaveAttribute('data-days', '5');
  await expect(child.page.getByTestId('refill-order-soon')).toHaveText('Coming soon');

  // 3. Monthly summary, made on the parent's phone, shared encrypted.
  await parent.page.goto('/en/family');
  await parent.page.getByTestId('parent-more-toggle').click();
  await expect(parent.page.getByTestId('monthly-summary')).toBeVisible();
  await parent.page.getByTestId('summary-share').click();
  await expect(parent.page.getByTestId('summary-shared')).toHaveText('Shared with your family.');
  const summary = child.page.getByTestId('monthly-summary');
  await expect(summary).toBeVisible(POLL);
  await expect(summary).toContainText("Amma's monthly summary");
  await expect(summary.getByTestId('summary-doctor')).toHaveText('Show this to your doctor.');
  await noSideScroll(child.page);

  // Bangla on the child's phone.
  await child.page.goto('/bn/family');
  await expect(child.page.getByTestId('summary-doctor')).toHaveText('এটি আপনার ডাক্তারকে দেখান।');
  await expect(child.page.getByTestId('refill-order-soon')).toHaveText('শীঘ্রই আসছে');

  // The relay saw only ciphertext: no names, medicine, times or numbers.
  const traffic = log.join('\n');
  expect(traffic).toContain('"type":"voice"');
  for (const secret of ['Rafi', 'Amma', 'Comet', due, 'audio/', '"daysLeft"', 'checkinDays', 'avgMmol']) expect(traffic).not.toContain(secret);
});
