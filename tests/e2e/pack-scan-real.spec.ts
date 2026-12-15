/**
 * Photo-like packs through the FULL on-device path (no AI key): quality check → tesseract.js (self-hosted files) →
 * careful second pass when needed → database match → expiry. Fixtures: tests/fixtures/packs (drawn by
 * scripts/generate-pack-fixtures.ts — a phone photo, a small internet image, a dim tilted photo, a blurred photo).
 * Plus: AI available but failing (503) → the app says so and reads the pack on the phone.
 */
import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' }); // lets page.route see API calls

const PACKS = 'tests/fixtures/packs';

async function scan(page: Page, file: string, locale: 'en' | 'bn' = 'en') {
  // The fixtures expire 05/2027 and 04/2028: pin "today" so "OK until" stays stable. Timers keep running (OCR).
  await page.clock.setFixedTime(new Date('2026-11-15T10:00:00+06:00'));
  const known = page.waitForResponse((r) => r.url().includes('/api/pack/read') && r.request().method() === 'GET');
  await page.goto(`/${locale}/medicine`);
  await known;
  await page.getByTestId('scan-pack').getByTestId('gallery-input').first().setInputFiles(`${PACKS}/${file}`);
}

/** Continues past the consent (on-phone) and photo-quality steps; returns the final step. */
async function settle(page: Page, consent: 'pack-consent-local' | 'pack-consent-continue' = 'pack-consent-local') {
  const sp = page.getByTestId('scan-pack');
  for (;;) {
    await expect(sp).toHaveAttribute('data-step', /result|notSure|notFound|unreadable|error|quality|consent/, { timeout: 120_000 });
    const step = (await sp.getAttribute('data-step'))!;
    if (step === 'quality') await page.getByTestId('quality-issues').getByRole('button').nth(1).click();
    else if (step === 'consent') await page.getByTestId(consent).click();
    else return step;
    await expect(sp).not.toHaveAttribute('data-step', step);
  }
}

const CASES = [
  { file: 'napa-phone.jpg', what: 'Napa phone photo (perspective, uneven light)', brand: 'Napa', detail: '500mg · Tablet', expiry: 'April 2028', batchPrinted: true },
  { file: 'seclo-web.jpg', what: 'Seclo 400 px internet image', brand: 'Seclo', detail: '20mg · Capsule', expiry: 'April 2028', batchPrinted: false },
  { file: 'metformin-phone.jpg', what: 'Comet (metformin) dim tilted photo, MFG/EXP header row', brand: 'Comet', detail: '500mg · Tablet', expiry: 'May 2027', batchPrinted: true },
];

for (const c of CASES) {
  test(`on the phone: ${c.what} → ${c.brand}, expiry ${c.expiry}`, async ({ page }) => {
    test.slow();
    const uploads: string[] = [];
    page.on('request', (r) => r.url().includes('/api/pack/read') && r.method() === 'POST' && uploads.push(r.url()));
    await scan(page, c.file);
    expect(await settle(page)).toBe('result');
    const result = page.getByTestId('scan-pack');
    await expect(page.getByTestId('result-brand')).toHaveText(c.brand);
    await expect(result).toContainText(c.detail);
    await expect(page.getByTestId('result-expiry')).toContainText(`Expiry date on the pack: ${c.expiry}`);
    // The batch number is read when printed (it used to be missed and reported as a suspicious sign).
    if (c.batchPrinted) await expect(page.getByTestId('result-signs')).toContainText('No suspicious signs found');
    else await expect(page.getByTestId('result-signs')).toContainText('No batch number found on the pack.');
    await expect(result).not.toContainText(/\bfake\b|\bgenuine\b/i); // rule 2
    expect(uploads).toEqual([]); // nothing left the phone
  });
}

test('the MFG date is never shown as the expiry (MFG. DATE / EXP. DATE header row)', async ({ page }) => {
  test.slow();
  await scan(page, 'metformin-phone.jpg');
  await settle(page);
  await expect(page.getByTestId('scan-pack')).toContainText('Expiry date on the pack: May 2027');
  await expect(page.getByTestId('scan-pack')).not.toContainText('Expiry date on the pack: June 2025');
});

test('a blurred photo: a clear Bangla message asking for a closer, sharper photo of the name and expiry', async ({ page }) => {
  test.slow();
  await scan(page, 'napa-blurry.jpg', 'bn');
  expect(await settle(page)).toBe('unreadable');
  await expect(page.getByTestId('unreadable-title')).toHaveText('ছবিটি ঝাপসা বা খুব ছোট, তাই পড়া যায়নি।');
  await expect(page.getByTestId('unreadable')).toContainText('আরও কাছ থেকে একটি পরিষ্কার ছবি তুলুন');
  await expect(page.getByTestId('candidate')).toHaveCount(0);
  await expect(page.getByTestId('unreadable').getByTestId('brand-search')).toBeVisible();
});

test('the back of a pack (generic + maker only): the matching product is offered to choose, not "not in the list"', async ({ page }) => {
  test.slow();
  await scan(page, 'no-pain-back.jpg');
  expect(await settle(page)).toBe('notSure');
  await expect(page.getByTestId('candidate').first()).toContainText('Nopain 50mg · Tablet');
  await page.getByTestId('candidate').first().click(); // nothing else is shown until the user chooses
  await expect(page.getByTestId('scan-pack')).toHaveAttribute('data-step', 'result');
  await expect(page.getByTestId('result-brand')).toHaveText('Nopain');
  await expect(page.getByTestId('result-expiry')).toContainText('Expiry date on the pack: February 2027');
});

test('AI unavailable (overloaded, 503): consent first, the user is told, then the phone reads Napa', async ({ page }) => {
  test.slow();
  const posts: unknown[] = [];
  await page.route('**/api/pack/read', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true, provider: 'gemini' } });
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, json: { error: 'unavailable', reason: 'network' } });
  });
  await scan(page, 'napa-phone.jpg');
  await expect(page.getByTestId('scan-pack')).toHaveAttribute('data-step', 'consent', { timeout: 60_000 });
  expect(posts).toHaveLength(0); // nothing is uploaded before the user agrees
  expect(await settle(page, 'pack-consent-continue')).toBe('result');
  expect(posts).toHaveLength(1);
  await expect(page.getByTestId('result-brand')).toHaveText('Napa');
  await expect(page.getByTestId('scan-pack')).toContainText('Expiry date on the pack: April 2028');
  await expect(page.getByTestId('scan-notice-aiFallback')).toBeVisible();
});

test('prescription reading is marked Beta (English and Bangla)', async ({ page }) => {
  await page.goto('/en/medicine');
  await expect(page.getByTestId('rx-beta')).toHaveText('Beta');
  await expect(page.getByTestId('rx-beta-note')).toHaveText('Beta — may not read every prescription; please check and edit every line.');
  await page.goto('/bn/medicine');
  await expect(page.getByTestId('rx-beta')).toHaveText('বেটা');
  await expect(page.getByTestId('rx-beta-note')).toContainText('সব প্রেসক্রিপশন ঠিকমতো পড়তে না-ও পারে');
});
