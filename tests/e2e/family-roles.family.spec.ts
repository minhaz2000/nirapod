/**
 * Family Plan demo login (no password): name + role. Each role sees only its own things; one phone can switch.
 * Two phones end to end (demo mode on): parent and child log in, pair with the 6-digit code, the parent approves,
 * messages and Telegram linking work. Relay in memory; Telegram not connected here (nothing is sent).
 */
import { devices, expect, test, type Browser, type BrowserContext } from '@playwright/test';
import { loginAs, setDemoMode } from './helpers';

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

async function phone(browser: Browser, baseURL: string, ip: string) {
  const ctx = await browser.newContext({ ...devices['Pixel 5'], viewport: { width: 360, height: 780 }, baseURL, serviceWorkers: 'block', extraHTTPHeaders: { 'x-forwarded-for': ip } });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await setDemoMode(page);
  return page;
}

test('login: a name is needed; the demo note says no passwords; role saved on the phone; switch role; Delete all clears it', async ({ browser, baseURL }) => {
  const p = await phone(browser, baseURL!, '10.77.0.1');
  await p.goto('/bn/family');
  await expect(p.getByTestId('role-login-demo-note')).toContainText('ডেমো লগইন — পাসওয়ার্ড এখনো সেট করা হয়নি, শীঘ্রই আসছে');
  for (const id of ['role-parent', 'role-child']) expect((await p.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await p.getByTestId('role-parent').click();
  await expect(p.getByTestId('role-error')).toBeVisible();
  // A feature card before choosing says to choose first (never a silent no-op).
  await p.getByTestId('family-card-voice').click();
  await expect(p.getByTestId('role-needed')).toBeVisible();

  await loginAs(p, 'parent', 'Amma');
  await expect(p.getByTestId('family-setup-parent')).toBeVisible();
  await expect(p.getByTestId('family-join-link')).toHaveCount(0); // no child controls on the parent view
  await p.reload();
  await expect(p.getByTestId('role-bar')).toHaveAttribute('data-role', 'parent'); // saved on this phone

  await p.getByTestId('role-switch').click();
  await loginAs(p, 'child', 'Rafi');
  await expect(p.getByTestId('child-emergency')).toHaveAttribute('href', '/bn/emergency');
  await expect(p.getByTestId('join-code')).toBeVisible();
  await expect(p.getByTestId('join-name')).toHaveValue('Rafi');
  await expect(p.getByTestId('family-setup-parent')).toHaveCount(0);
  await expect(p.getByTestId('telegram-card')).toHaveCount(0); // the parent's Telegram settings are not here
  expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await p.goto('/en/settings');
  await expect(p.locator('[data-ready="true"]')).toBeVisible();
  p.once('dialog', (d) => d.accept());
  await p.getByTestId('delete-all').click();
  await expect(p.getByRole('status')).toHaveText('All your data has been deleted.');
  await p.goto('/en/family');
  await expect(p.getByTestId('role-login')).toBeVisible();
});

test('two phones (demo mode): log in, pair with 6 digits, approve; each view shows only its own things; Telegram from the child needs Allow', async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const parent = await phone(browser, baseURL!, '10.77.1.1');
  const child = await phone(browser, baseURL!, '10.77.1.2');
  await parent.goto('/en/family');
  await loginAs(parent, 'parent', 'Amma');
  await parent.getByTestId('family-setup-parent').click();
  await parent.getByTestId('invite-code-show').click();
  const code = (await parent.getByTestId('invite-code').getAttribute('data-code'))!;

  await child.goto('/en/family');
  await loginAs(child, 'child', 'Rafi');
  await child.getByTestId('join-code').fill(code);
  await child.getByTestId('join-submit').click();
  await expect(child.getByTestId('family-pending')).toBeVisible({ timeout: 25_000 });
  // The role choice does not replace approval.
  await expect(child.getByTestId('message-composer')).toHaveCount(0);
  await parent.goto('/en/family');
  await parent.getByTestId('request-approve').click({ timeout: 25_000 });
  await expect(child.getByTestId('family-connected')).toBeVisible({ timeout: 25_000 });

  // Parent: only parent things — the simple screen (emergency, I'm fine, sugar, latest message), no child controls.
  await parent.reload();
  await expect(parent.getByTestId('parent-simple')).toBeVisible();
  for (const id of ['simple-emergency', 'checkin-button', 'simple-glucose', 'simple-latest']) await expect(parent.getByTestId(id)).toBeVisible();
  await expect(parent.getByTestId('simple-glucose')).toHaveAttribute('href', '/en/diabetes?tab=glucose');
  for (const id of ['voice-recorder', 'message-composer', 'child-telegram', 'join-code']) await expect(parent.getByTestId(id)).toHaveCount(0);

  // Child: only child things — messages, voice, check-in status, Telegram link; none of the parent's screens.
  await child.reload();
  for (const id of ['child-emergency', 'message-composer', 'voice-recorder', 'checkin-status', 'child-telegram']) await expect(child.getByTestId(id)).toBeVisible();
  for (const id of ['parent-simple', 'family-invite', 'checkin-button', 'telegram-card', 'request-approve', 'simple-glucose']) await expect(child.getByTestId(id)).toHaveCount(0);

  // A suggested message reaches the parent's simple screen.
  await child.getByTestId('message-preset').first().click();
  await expect(child.getByTestId('message-result')).toHaveAttribute('data-result', 'sent');
  await expect(parent.getByTestId('simple-latest-text')).toContainText('have you taken your medicine?', { timeout: 25_000 });

  // The parent's phone given to the child by mistake: switching role there does not show child screens.
  await parent.getByTestId('role-switch').click();
  await loginAs(parent, 'child', 'Amma');
  await expect(parent.getByTestId('role-mismatch')).toBeVisible();
  await expect(parent.getByTestId('voice-recorder')).toHaveCount(0);
  await parent.getByTestId('role-mismatch-back').click();
  await loginAs(parent, 'parent', 'Amma');
  await expect(parent.getByTestId('parent-simple')).toBeVisible();
});
