/**
 * Family Plan with two phones (parent + child contexts) on the relay test server: no button is a silent no-op.
 * Every "Ready" feature card either opens the feature on this phone (scrolls to it, highlighted) or says why it is
 * locked — waiting for approval, Premium (demo mode unlocks it), no member yet — and what to do.
 */
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { setDemoMode, loginAs } from './helpers';

const LIVE = ['checkin', 'voice', 'remote', 'refill', 'emergency', 'plate', 'story'] as const;

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

async function phone(browser: Browser, baseURL: string, demo: boolean) {
  const ctx = await browser.newContext({ ...devices['Pixel 5'], baseURL, serviceWorkers: 'block' });
  contexts.push(ctx);
  const page = await ctx.newPage();
  if (demo) await setDemoMode(page);
  return page;
}

/** Parent sets up a family and shows the 6-digit code; the child joins with it. */
async function pair(parent: Page, child: Page) {
  await parent.goto('/en/family');
  await loginAs(parent, 'parent');
  await parent.getByTestId('family-setup-parent').click();
  await parent.getByTestId('invite-code-show').click();
  const digits = (await parent.getByTestId('invite-code-digits').innerText()).trim();
  await child.goto('/en/family/join');
  await child.getByTestId('join-code').fill(digits);
  await child.getByTestId('join-name').fill('Rafi');
  await child.getByTestId('join-submit').click();
  await expect(child).toHaveURL(/\/en\/family$/);
  await expect(child.getByTestId('family-pending')).toBeVisible();
}

async function approve(parent: Page, child: Page) {
  await parent.goto('/en/family');
  await parent.getByTestId('request-approve').click({ timeout: 25_000 });
  await expect(child.getByTestId('family-connected')).toBeVisible({ timeout: 25_000 });
}

async function tapCard(page: Page, id: string) {
  await page.getByTestId(`family-card-${id}`).click();
  const notice = page.getByTestId('family-feature-notice');
  await expect(notice).toHaveAttribute('data-feature', id);
  await expect(notice).toBeVisible();
  return notice;
}

test('demo mode OFF: the child is told to wait for approval, then that it is Premium (with the way to try it)', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const parent = await phone(browser, baseURL!, false);
  const child = await phone(browser, baseURL!, false);
  await pair(parent, child);
  for (const id of LIVE) {
    const n = await tapCard(child, id);
    await expect(n).toHaveAttribute('data-reason', 'pending');
    await expect(n).toContainText('tap "Approve"');
  }
  await approve(parent, child);
  for (const id of LIVE) {
    const n = await tapCard(child, id);
    await expect(n).toHaveAttribute('data-reason', id === 'emergency' ? 'here' : 'locked');
    if (id !== 'emergency') await expect(n.getByTestId('focus-open-settings')).toHaveAttribute('href', '/en/settings');
  }
  // Emergency is always free: it scrolls to the child's alert section.
  await tapCard(child, 'emergency');
  await expect(child.locator('#family-feature-emergency')).toBeInViewport();
  // Parent: locked features say so too; nothing silent.
  await parent.getByTestId('parent-more-toggle').click();
  for (const id of LIVE) await expect(await tapCard(parent, id)).toHaveAttribute('data-reason', id === 'emergency' ? 'here' : 'locked');
  // The "Coming soon" price button explains instead of doing nothing.
  await parent.getByTestId('family-coming-soon').click();
  await expect(parent.getByTestId('family-coming-soon-info')).toBeVisible();
});

test('demo mode ON: every feature opens on both phones; parent-only places link to the right screen', async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const parent = await phone(browser, baseURL!, true);
  const child = await phone(browser, baseURL!, true);
  await pair(parent, child);
  await expect(await tapCard(child, 'voice')).toHaveAttribute('data-reason', 'pending'); // demo does not skip approval
  await approve(parent, child);
  for (const id of LIVE) {
    const n = await tapCard(child, id);
    await expect(n).toHaveAttribute('data-reason', 'here');
    // The section scrolls into view (or the notice, when the section is still empty, e.g. no refill alert yet).
    if (['checkin', 'voice', 'remote', 'story'].includes(id)) await expect(child.locator(`#family-feature-${id}`)).toBeInViewport();
  }
  // The child's real controls work (voice recorder, remote setup are there).
  await expect(child.getByTestId('voice-recorder')).toBeVisible();
  await expect(child.getByTestId('remote-propose')).toBeVisible();
  await parent.reload();
  await parent.getByTestId('parent-more-toggle').click(); // the simple parent screen keeps the rest behind "More"
  for (const id of LIVE) await expect(await tapCard(parent, id)).toHaveAttribute('data-reason', 'here');
  await tapCard(parent, 'checkin');
  await expect(parent.getByTestId('focus-go')).toHaveAttribute('href', '/en');
  await tapCard(parent, 'plate');
  await expect(parent.getByTestId('focus-go')).toHaveAttribute('href', '/en/diabetes');
  await tapCard(parent, 'emergency');
  await parent.getByTestId('focus-go').click();
  await expect(parent).toHaveURL(/\/en\/emergency$/);
});

test('parent with no member yet is told to share the invite; copy without clipboard shows the link to copy by hand', async ({ browser, baseURL }) => {
  const parent = await phone(browser, baseURL!, true);
  await parent.goto('/en/family');
  await loginAs(parent, 'parent');
  await parent.getByTestId('family-setup-parent').click();
  await expect(await tapCard(parent, 'voice')).toHaveAttribute('data-reason', 'needMember');
  await parent.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  });
  await parent.getByTestId('invite-copy').click();
  await expect(parent.getByTestId('invite-manual')).toBeVisible();
  await expect(parent.getByTestId('invite-link-text')).toContainText('/en/family/join#');
  await parent.getByTestId('invite-share').click();
  await expect(parent.getByTestId('invite-manual')).toBeVisible();
});

test('a phone with no family yet is told how to set one up (Bangla)', async ({ browser, baseURL }) => {
  const p = await phone(browser, baseURL!, false);
  await p.goto('/bn/family');
  await loginAs(p, 'parent');
  await p.getByTestId('family-card-voice').click();
  const n = p.getByTestId('family-feature-notice');
  await expect(n).toHaveAttribute('data-reason', 'noFamily');
  await expect(n).toContainText('আগে পরিবার যুক্ত করুন');
});
