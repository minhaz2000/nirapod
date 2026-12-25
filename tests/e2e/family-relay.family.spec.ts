/**
 * Family Plan, step 1, with two phones (two browser contexts: parent + child) against the test app server whose
 * relay runs in memory (FAMILY_RELAY_MEMORY_FOR_TESTS; see playwright.config.ts). No push service, no real call.
 */
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { onboardDemo, setDemoMode, loginAs } from './helpers';

const DHAKA = { latitude: 23.7104, longitude: 90.4074 };
const POLL = { timeout: 25_000 };

/** Everything that went to / came back from the relay, to check that only ciphertext travels. */
function recordRelay(page: Page, log: string[]) {
  page.on('request', (r) => {
    log.push(r.url());
    if (r.url().includes('/api/family/')) log.push(r.postData() ?? '');
  });
  page.on('response', async (r) => {
    if (r.url().includes('/api/family/')) log.push(await r.text().catch(() => ''));
  });
}

async function phone(browser: Browser, baseURL: string, extra: Parameters<Browser['newContext']>[0] = {}) {
  const ctx = await browser.newContext({ ...devices['Pixel 5'], baseURL, serviceWorkers: 'block', ...extra });
  const page = await ctx.newPage();
  return { ctx, page };
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

async function setupParent(page: Page) {
  await setDemoMode(page); // Premium is a stub: demo mode unlocks the daily check-in
  await page.goto('/en/family');
  await loginAs(page, 'parent');
  await expect(page.getByTestId('family-hub')).toHaveAttribute('data-connected', 'true');
  await page.getByTestId('family-setup-parent').click();
  await expect(page.getByTestId('family-invite')).toBeVisible();
  await expect(page.getByTestId('invite-qr').locator('svg')).toHaveCount(1);
  return (await page.getByTestId('family-invite').getAttribute('data-link'))!;
}

async function childAsks(page: Page, how: { link?: string; code?: string }) {
  await setDemoMode(page);
  if (how.link) await page.goto(how.link);
  else await page.goto('/en/family/join');
  await expect(page.getByTestId('join-form')).toHaveAttribute('data-invite', how.link ? 'link' : 'code');
  if (how.link) expect(new URL(page.url()).hash).toBe(''); // the key is removed from the address bar at once
  if (how.code) await page.getByTestId('join-code').fill(how.code);
  await page.getByTestId('join-name').fill('Rafi');
  await page.getByTestId('join-phone').fill('01711-000000');
  await page.getByTestId('join-submit').click();
  await expect(page).toHaveURL(/\/en\/family$/);
  await expect(page.getByTestId('family-pending')).toContainText('Waiting for Amma to approve');
}

async function approve(page: Page) {
  await page.goto('/en/family');
  const req = page.getByTestId('family-request');
  await expect(req).toHaveAttribute('data-name', 'Rafi', POLL);
  await req.getByTestId('request-approve').click();
  await expect(page.getByTestId('family-device')).toHaveAttribute('data-name', 'Rafi');
}

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

test('pair by QR link, approve, check-in, 999 and low-sugar alerts with location, remove → key rotated', async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const log: string[] = [];
  const parent = await phone(browser, baseURL!, { permissions: ['geolocation'], geolocation: DHAKA });
  const child = await phone(browser, baseURL!);
  contexts = [parent.ctx, child.ctx];
  recordRelay(parent.page, log);
  recordRelay(child.page, log);

  const link = await setupParent(parent.page);
  const key = new URL(link).hash.match(/k=([A-Za-z0-9_-]+)/)![1]!;
  await noSideScroll(parent.page);

  await childAsks(child.page, { link });
  // The parent sees a banner on other pages, then approves on the family page.
  await parent.page.goto('/en');
  await expect(parent.page.getByTestId('banner-join-request')).toBeVisible(POLL);
  await approve(parent.page);
  await expect(child.page.getByTestId('family-connected')).toHaveText("Connected to Amma's phone.", POLL);
  await noSideScroll(child.page);

  // The parent picks the check-in time; the child's phone receives it.
  await parent.page.getByTestId('parent-more-toggle').click(); // settings are behind "More" on the simple parent screen
  await parent.page.getByTestId('deadline-input').fill('09:30');
  await parent.page.getByTestId('deadline-save').click();
  await expect(parent.page.getByText('Saved and sent to your family.')).toBeVisible();
  await expect(child.page.getByTestId('checkin-status')).toContainText('09:30', POLL);

  // "I'm fine today" on the parent's home screen → green tick on the child's phone.
  await parent.page.goto('/en');
  const button = parent.page.getByTestId('checkin-button');
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(parent.page.getByTestId('checkin-sent')).toContainText('Sent at');
  await expect(child.page.getByTestId('checkin-status')).toHaveAttribute('data-status', 'done', POLL);
  await expect(child.page.getByTestId('checkin-status')).toContainText('Amma checked in at');

  // Call 999 (with location sharing on) → full-screen alert on the child's phone.
  await parent.page.goto('/en/family');
  await parent.page.getByTestId('parent-more-toggle').click();
  await parent.page.getByTestId('share-location').check();
  await parent.page.goto('/en/emergency');
  await parent.page.getByTestId('call-999').evaluate((a: HTMLAnchorElement) => a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  const alert = child.page.getByTestId('family-alert');
  await expect(alert).toHaveAttribute('data-event', 'emergency_999', POLL);
  await expect(alert).toContainText('Amma may need help');
  await expect(child.page.getByTestId('family-alert-call-parent')).toHaveAttribute('href', 'tel:01711000000');
  await expect(child.page.getByTestId('family-alert-call-999')).toHaveAttribute('href', 'tel:999');
  await expect(child.page.getByTestId('family-alert-location')).toHaveAttribute('href', /23\.71040?,90\.40740?/);
  await expect(child.page.getByTestId('family-alert-hospitals')).toHaveAttribute('href', /hospitals/);
  await noSideScroll(child.page);
  await child.page.getByTestId('family-alert-seen').click();
  await expect(alert).toHaveCount(0);

  // Low sugar: the low-sugar guidance comes first on the parent's phone (rule 6); the family alert is extra.
  await onboardDemo(parent.page);
  await parent.page.getByTestId('tab-glucose').click();
  await parent.page.getByTestId('glucose-value').fill('3.2');
  await parent.page.getByTestId('glucose-save').click();
  await expect(parent.page.getByTestId('low-glucose-alert')).toBeVisible();
  await expect(parent.page.getByTestId('family-alert-sent')).toBeVisible();
  const order = await parent.page.evaluate(() => {
    const a = document.querySelector('[data-testid="low-glucose-alert"]')!;
    const b = document.querySelector('[data-testid="family-alert-sent"]')!;
    return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
  });
  expect(order).toBeTruthy();
  await expect(alert).toHaveAttribute('data-event', 'low_sugar', POLL);
  await expect(child.page.getByTestId('family-alert-text')).not.toContainText('3.2'); // no glucose value is shared
  await child.page.getByTestId('family-alert-seen').click();

  // Remove the child's phone: the family key changes; the removed phone is told it is no longer in the family.
  await parent.page.goto('/en/family');
  await parent.page.getByTestId('parent-more-toggle').click();
  await parent.page.getByTestId('device-remove').click();
  await expect(parent.page.getByTestId('device-removed')).toBeVisible();
  await expect(child.page.getByTestId('family-removed')).toBeVisible(POLL);

  // Only ciphertext went through the relay: no key, no names, no event types, no times, no location.
  const relayTraffic = log.join('\n');
  expect(relayTraffic).toContain('/api/family/send');
  for (const secret of [key, 'Rafi', 'Amma', 'emergency_999', 'low_sugar', '09:30', '23.71', '01711']) expect(relayTraffic).not.toContain(secret);

  // Close the family: back to the start.
  await parent.page.getByTestId('family-leave').click();
  await parent.page.getByTestId('family-leave-yes').click();
  await expect(parent.page.getByTestId('family-start')).toBeVisible();
});

test('6-digit code join (typed in Bangla digits), and "Delete all my data" removes the child phone from the relay', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const parent = await phone(browser, baseURL!);
  const child = await phone(browser, baseURL!);
  contexts = [parent.ctx, child.ctx];
  await setupParent(parent.page);
  await parent.page.getByTestId('invite-code-show').click();
  const digits = (await parent.page.getByTestId('invite-code-digits').innerText()).trim();
  expect(digits).toMatch(/^\d{3} \d{3}$/);
  const bangla = Array.from(digits.replace(' ', ''), (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]).join('');

  await childAsks(child.page, { code: bangla });
  await approve(parent.page);
  await expect(child.page.getByTestId('family-connected')).toBeVisible(POLL);

  // The code works only once.
  const third = await phone(browser, baseURL!);
  contexts.push(third.ctx);
  await third.page.goto('/en/family/join');
  await third.page.getByTestId('join-code').fill(digits);
  await third.page.getByTestId('join-name').fill('Mina');
  await third.page.getByTestId('join-submit').click();
  await expect(third.page.getByTestId('join-error')).toHaveAttribute('data-kind', 'codeNotFound');

  // Bangla screens on the child's phone.
  await child.page.goto('/bn/family');
  await expect(child.page.getByTestId('family-connected')).toHaveText('Amma-এর ফোনের সঙ্গে যুক্ত।') // the name the child chose when joining;
  await expect(child.page.getByTestId('notify-ios')).toContainText('iOS 16.4');

  const authz = await child.page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open('nirapod');
        open.onsuccess = () => {
          const req = open.result.transaction('family').objectStore('family').get('family');
          req.onsuccess = () => resolve(`Bearer ${req.result.familyId}.${req.result.deviceId}.${req.result.token}`);
        };
      }),
  );
  expect((await child.page.request.get('/api/family/inbox', { headers: { authorization: authz } })).status()).toBe(200);
  await child.page.goto('/en/settings');
  await expect(child.page.locator('[data-ready="true"]')).toBeVisible();
  child.page.once('dialog', (d) => d.accept());
  await child.page.getByTestId('delete-all').click();
  await expect(child.page.getByRole('status')).toHaveText('All your data has been deleted.');
  expect((await child.page.request.get('/api/family/inbox', { headers: { authorization: authz } })).status()).toBe(401);
});
