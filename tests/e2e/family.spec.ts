/**
 * Family Plan on the default test server, where the relay is NOT connected (no Redis / VAPID):
 * live feature cards open a notice in the family hub that says why they cannot work here ("not connected yet"); the other
 * cards still open a two-phone mock-up labelled "not live yet"; demo mode runs the full flow with two simulated
 * phones in one browser, with no server. The real relay flow is in family-relay.family.spec.ts.
 */
import { expect, test, type Page } from '@playwright/test';
import { loginAs, onboardDemo, setDemoMode } from './helpers';

const IDS = ['checkin', 'voice', 'remote', 'refill', 'emergency', 'plate', 'visit', 'story'];
const TEXT = {
  en: { title: 'Family Plan', label: 'Preview — sample, not live yet', live: 'Ready', progress: 'In progress', soon: 'Coming soon', parent: "Parent's phone", child: "Child's phone" },
  bn: { title: 'পরিবার প্ল্যান', label: 'প্রিভিউ — নমুনা, এখনো চালু হয়নি', live: 'চালু', progress: 'কাজ চলছে', soon: 'শীঘ্রই আসছে', parent: 'বাবা-মায়ের ফোন', child: 'সন্তানের ফোন' },
} as const;

async function noHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

for (const locale of ['en', 'bn'] as const) {
  test(`${locale}: live cards explain in the family hub why they cannot work here; every other card opens its preview with the "not live yet" label`, async ({ page }) => {
    const x = TEXT[locale];
    await page.goto(`/${locale}/family`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(x.title);
    await noHorizontalScroll(page);
    await loginAs(page, 'parent');

    const cards = page.locator('[data-testid^="family-card-"]');
    await expect(cards).toHaveCount(8);
    for (const [i, id] of IDS.entries()) {
      const card = page.getByTestId(`family-card-${id}`);
      const n = i + 1;
      const live = n !== 7;
      await expect(card.getByTestId('family-status')).toHaveText(live ? x.live : x.soon);
      expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(card.locator('svg')).toHaveCount(1); // inline SVG icon
      if (live) {
        // Never a silent no-op: the hub says why the feature cannot work on this server.
        await card.click();
        const notice = page.getByTestId('family-feature-notice');
        await expect(notice).toHaveAttribute('data-feature', id);
        await expect(notice).toHaveAttribute('data-reason', 'notConnected');
        await expect(notice).toBeInViewport();
        continue;
      }

      await card.click();
      const sheet = page.getByTestId('family-sheet');
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId('not-live-label')).toHaveText(x.label);
      await expect(sheet.getByTestId('not-live-label')).toBeInViewport();
      await expect(sheet.getByTestId(`preview-${id}`)).toBeVisible();
      for (const who of ['parent', 'child'] as const) {
        const phone = sheet.getByTestId(`phone-${who}`);
        await expect(phone).toContainText(who === 'parent' ? x.parent : x.child);
        await expect(phone).toContainText(x.label);
      }
      // Mock-ups contain no real controls.
      await expect(sheet.getByTestId(`preview-${id}`).locator('button, input, a, select, textarea')).toHaveCount(0);
      await noHorizontalScroll(page);
      const close = sheet.getByTestId('family-sheet-close');
      const box = (await close.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      await close.click();
      await expect(sheet).toHaveCount(0);
    }
  });
}

test('page: headline, "not connected yet", privacy box, planned price, "Coming soon" explains why, no sign-up form', async ({ page }) => {
  await page.goto('/en/family');
  await expect(page.getByTestId('family-headline')).toHaveText("Stay close to your parents' health, even from far away.");
  // Demo login first (no password, and the screen says so).
  await expect(page.getByTestId('role-login-demo-note')).toContainText('Demo login — passwords are not set yet, coming soon');
  await loginAs(page, 'parent');
  await expect(page.getByTestId('family-hub')).toHaveAttribute('data-connected', 'false');
  await expect(page.getByTestId('family-not-connected')).toContainText('Family sharing is not connected yet.');
  await expect(page.getByTestId('family-emergency-free')).toHaveText('Emergency alerts to family are free for everyone.');
  await expect(page.getByTestId('family-privacy')).toContainText(
    'Family Plan is opt-in. Shared items are encrypted on the phone with a family key that the server never sees. The server holds only ciphertext, deleted after 7 days or once every paired device has received it. Skin photos are never shared.',
  );
  await expect(page.getByTestId('family-price')).toContainText('Planned price: about BDT 99–149 per month');
  await expect(page.getByTestId('family-price')).toContainText('Not available yet');
  await expect(page.getByTestId('family-plan').locator('input:not([data-testid="sms-switch"]), form, textarea')).toHaveCount(0);
  await page.getByTestId('family-coming-soon').click();
  await expect(page.getByTestId('family-coming-soon-info')).toContainText('Payment is not available yet');
  await expect(page.getByTestId('family-coming-soon-info').getByRole('link')).toHaveAttribute('href', '/en/settings');
  await expect(page.getByTestId('emergency-button').first()).toBeVisible(); // rule 11
});

test('at 360 px the two phones stack and nothing scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/bn/family');
  await noHorizontalScroll(page);
  await page.getByTestId('family-card-visit').click();
  const parent = (await page.getByTestId('phone-parent').boundingBox())!;
  const child = (await page.getByTestId('phone-child').boundingBox())!;
  expect(child.y).toBeGreaterThanOrEqual(parent.y + parent.height - 1);
  expect(parent.width).toBeLessThanOrEqual(360);
  await noHorizontalScroll(page);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('family-sheet')).toHaveCount(0);
});

test('reachable from the home card, the About page and the More tab', async ({ page }) => {
  await page.goto('/en');
  await expect(page.getByTestId('home-family-card')).toContainText('For children who live away from their parents — pair phones, daily check-in, emergency alerts, voice reminders, refill alerts, remote setup and plate sharing');
  await page.getByTestId('home-family-card').click();
  await expect(page).toHaveURL(/\/en\/family$/);

  await page.goto('/bn/about');
  await expect(page.getByTestId('about-family')).toContainText('পরিবার প্ল্যান');
  await page.goto('/en/about');
  await expect(page.getByTestId('about-family')).toContainText('Live now');
  await page.getByTestId('about-family').getByRole('link').click();
  await expect(page).toHaveURL(/\/en\/family$/);

  await onboardDemo(page);
  await page.getByTestId('tab-more').click();
  await page.getByTestId('more-family-link').click();
  await expect(page).toHaveURL(/\/en\/family$/);
});

test('Telegram alert without n8n: "not connected", SMS only "Coming soon" (both languages)', async ({ page }) => {
  await page.goto('/en/family');
  await loginAs(page, 'parent');
  await expect(page.getByTestId('telegram-card')).toHaveAttribute('data-connected', 'false');
  await expect(page.getByTestId('telegram-not-connected')).toContainText('Telegram alert not connected');
  await expect(page.getByTestId('telegram-switch')).toHaveCount(0);
  await expect(page.getByTestId('sms-switch')).toBeDisabled();
  await page.goto('/bn/family');
  await expect(page.getByTestId('telegram-not-connected')).toContainText('টেলিগ্রাম সতর্কবার্তা যুক্ত হয়নি');
  await expect(page.getByTestId('sms-soon')).toHaveText('শিগগিরই আসছে / Coming soon');
  expect((await page.request.post('/api/family/alert', { data: {} })).status()).toBe(503);
});

test('join page without a relay: "not connected yet", no crash', async ({ page }) => {
  await page.goto('/en/family/join#k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&f=AAAAAAAAAAAAAAAAAAAAAA');
  await expect(page.getByTestId('family-not-connected')).toBeVisible();
  await expect(page.getByTestId('emergency-button').first()).toBeVisible();
});

for (const locale of ['en', 'bn'] as const) {
  test(`${locale}: demo mode runs the whole flow with two simulated phones and no server (360 px)`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const x = TEXT[locale];
    const relay: string[] = [];
    page.on('request', (r) => r.url().includes('/api/family/') && !r.url().endsWith('/status') && relay.push(r.url()));
    await setDemoMode(page);
    await page.goto(`/${locale}/family`);
    const demo = page.getByTestId('family-demo');
    const parent = page.getByTestId('demo-parent');
    const child = page.getByTestId('demo-child');
    await parent.getByTestId('demo-setup').click();
    await expect(parent.getByTestId('invite-qr').locator('svg')).toHaveCount(1);
    await child.getByTestId('demo-join').click();
    await expect(child.getByTestId('demo-child-pending')).toBeVisible();
    await parent.getByTestId('demo-approve').click();
    await expect(child.getByTestId('demo-child-connected')).toBeVisible();
    await expect(child.getByTestId('checkin-status')).toHaveAttribute('data-status', /waiting|missed/);
    await parent.getByTestId('demo-checkin').click();
    await expect(child.getByTestId('checkin-status')).toHaveAttribute('data-status', 'done');
    await parent.getByTestId('demo-999').click();
    await expect(child.getByTestId('family-alert')).toHaveAttribute('data-event', 'emergency_999');
    await expect(child.getByTestId('family-alert-location')).toHaveAttribute('href', /23\.71040?,90\.40740?/);
    await child.getByTestId('family-alert-seen').click();
    await parent.getByTestId('demo-low').click();
    await expect(child.getByTestId('family-alert')).toHaveAttribute('data-event', 'low_sugar');
    await child.getByTestId('family-alert-seen').click();

    // Refill: 12 pills, 2 a day (6 days); one dose taken → 5 days → both phones are alerted; ordering is "Coming soon".
    await expect(parent.getByTestId('demo-pills')).toHaveAttribute('data-pills', '12');
    await parent.getByTestId('demo-take-dose').click();
    await expect(parent.getByTestId('demo-pills')).toHaveAttribute('data-pills', '11');
    await expect(parent.getByTestId('demo-refill-parent')).toBeVisible();
    await expect(child.getByTestId('refill-notice')).toHaveAttribute('data-days', '5');
    await expect(child.getByTestId('refill-order')).toBeDisabled();
    await expect(child.getByTestId('refill-order-soon')).toHaveText(x.soon);
    if (locale === 'en') await expect(child.getByTestId('refill-notice')).toContainText("Amma's Comet 500 mg: about 5 days left.");

    // Monthly summary: numbers only, plus "show this to your doctor".
    await parent.getByTestId('demo-summary-share').click();
    const summary = child.getByTestId('monthly-summary');
    await expect(summary.getByTestId('summary-checkins')).toContainText(locale === 'en' ? /1 of \d+/ : /১|1/);
    await expect(summary.getByTestId('summary-doctor')).toHaveText(locale === 'en' ? 'Show this to your doctor.' : 'এটি আপনার ডাক্তারকে দেখান।');

    await parent.getByTestId('demo-remove').click();
    await expect(parent.getByTestId('demo-rotated')).toBeVisible();
    await expect(child.getByTestId('demo-child-removed')).toBeVisible();
    await noHorizontalScroll(page);
    for (const b of await demo.locator('button').all()) {
      if (await b.isVisible()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    expect(relay).toEqual([]); // demo mode never talks to the server
  });
}
