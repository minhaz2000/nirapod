/**
 * 6-digit pairing between two phones: the code is only a meeting point; both phones show the same 4-digit number
 * (from the ECDH public keys) and the parent still approves. 5 wrong codes lock that phone. Relay in memory.
 */
import { devices, expect, test, type Browser, type BrowserContext } from '@playwright/test';
import { setDemoMode, loginAs } from './helpers';

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

async function phone(browser: Browser, baseURL: string, ip: string) {
  // Each test phone gets its own address so the wrong-code lock of one test never locks another.
  const ctx = await browser.newContext({ ...devices['Pixel 5'], baseURL, serviceWorkers: 'block', extraHTTPHeaders: { 'x-forwarded-for': ip } });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await setDemoMode(page);
  return page;
}

test('6-digit code: the same verification number on both phones, then the parent approves (Bangla)', async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const parent = await phone(browser, baseURL!, '10.66.0.1');
  const child = await phone(browser, baseURL!, '10.66.0.2');
  await parent.goto('/bn/family');
  await loginAs(parent, 'parent');
  await parent.getByTestId('family-setup-parent').click();
  await parent.getByTestId('invite-code-show').click();
  const code = await parent.getByTestId('invite-code').getAttribute('data-code');
  expect(code).toMatch(/^\d{6}$/);
  // Shown as "১২৩ ৪৫৬" on a Bangla screen.
  await expect(parent.getByTestId('invite-code-digits')).toHaveText(/^[০-৯]{3} [০-৯]{3}$/);
  await expect(parent.getByTestId('invite-code-waiting')).toBeVisible();

  await child.goto('/bn/family/join');
  await expect(child.getByTestId('join-code')).toHaveAttribute('inputmode', 'numeric');
  await child.getByTestId('join-code').fill(`${code!.slice(0, 3)} ${code!.slice(3)}`);
  await child.getByTestId('join-name').fill('Rafi');
  await child.getByTestId('join-submit').click();
  const childVerify = child.getByTestId('join-verify');
  await expect(childVerify).toBeVisible();
  const vnum = await childVerify.getAttribute('data-vnum');
  expect(vnum).toMatch(/^\d{4}$/);
  await expect(parent.getByTestId('invite-code-verify')).toHaveAttribute('data-vnum', vnum!, { timeout: 15_000 });
  await expect(child).toHaveURL(/\/bn\/family$/, { timeout: 20_000 });
  await expect(child.getByTestId('family-pending-vnum')).toHaveAttribute('data-vnum', vnum!);

  // The parent's approval step stays, and the request shows the same number.
  await parent.goto('/bn/family');
  const req = parent.getByTestId('family-request');
  await expect(req).toHaveAttribute('data-name', 'Rafi', { timeout: 25_000 });
  await expect(req.getByTestId('request-vnum')).toHaveAttribute('data-vnum', vnum!);
  await req.getByTestId('request-approve').click();
  await expect(child.getByTestId('family-connected')).toBeVisible({ timeout: 25_000 });
});

test('6-digit code: 5 wrong codes lock this phone, even for the right code', async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const parent = await phone(browser, baseURL!, '10.66.1.1');
  const thief = await phone(browser, baseURL!, '10.66.1.2');
  await parent.goto('/en/family');
  await loginAs(parent, 'parent');
  await parent.getByTestId('family-setup-parent').click();
  await parent.getByTestId('invite-code-show').click();
  const code = (await parent.getByTestId('invite-code').getAttribute('data-code'))!;
  const wrong = (i: number) => String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0');

  await thief.goto('/en/family/join');
  await thief.getByTestId('join-name').fill('X');
  for (let i = 0; i < 4; i++) {
    await thief.getByTestId('join-code').fill(wrong(i));
    await thief.getByTestId('join-submit').click();
    await expect(thief.getByTestId('join-error')).toHaveAttribute('data-kind', 'codeNotFound');
    await expect(thief.getByTestId('join-error')).toContainText(`${4 - i} more`);
  }
  await thief.getByTestId('join-code').fill(wrong(4));
  await thief.getByTestId('join-submit').click();
  await expect(thief.getByTestId('join-error')).toHaveAttribute('data-kind', 'codeLocked');
  await thief.getByTestId('join-code').fill(code);
  await thief.getByTestId('join-submit').click();
  await expect(thief.getByTestId('join-error')).toHaveAttribute('data-kind', 'codeLocked');
  await expect(parent.getByTestId('invite-code-waiting')).toBeVisible(); // nobody got the invite
});
