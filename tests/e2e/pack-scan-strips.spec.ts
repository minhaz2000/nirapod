/**
 * REAL phone photos of Bangladeshi medicine strips (tests/fixtures/packs/real), through the full on-device path
 * (no AI key) and through a mocked AI reading.
 * - Blister side (capsules / tablets, no printed name): only the possible expiry, the name "Not visible on this
 *   side", the "flip the strip" message — never "not found", an error, or a medicine guessed from the tablets.
 * - Printed foil side: brand + generic + strength verified against the medicine database, and the possible expiry
 *   from the code embossed in the foil (E + MMYY, e.g. E0728 = 07/2028), shown as "please check on the strip".
 * The embossed code is typed by the user (on-phone OCR cannot read silver-on-silver relief reliably) or read by the
 * AI, and is always checked against the E + MMYY rule.
 */
import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' }); // lets page.route see API calls

const REAL = 'tests/fixtures/packs/real';
const FLIP_EN = 'The name is printed on the other side — flip the strip and take a photo to see the name.';
const FLIP_BN = 'ওষুধের নাম পাতার অন্য পাশে ছাপা থাকে। নাম দেখতে পাতাটি উল্টে ছবি তুলুন।';

async function scan(page: Page, file: string, locale: 'en' | 'bn' = 'en') {
  // Congress day: the strips expire 09/2027 … 06/2029, all "OK". Timers keep running (OCR workers).
  await page.clock.setFixedTime(new Date('2026-12-26T10:00:00+06:00'));
  const known = page.waitForResponse((r) => r.url().includes('/api/pack/read') && r.request().method() === 'GET');
  await page.goto(`/${locale}/medicine`);
  await known;
  await page.getByTestId('scan-pack').getByTestId('gallery-input').first().setInputFiles(`${REAL}/${file}`);
}

async function settle(page: Page, consent: 'pack-consent-local' | 'pack-consent-continue' = 'pack-consent-local') {
  const sp = page.getByTestId('scan-pack');
  for (;;) {
    await expect(sp).toHaveAttribute('data-step', /result|notSure|notFound|unreadable|otherSide|error|quality|consent/, { timeout: 150_000 });
    const step = (await sp.getAttribute('data-step'))!;
    if (step === 'quality') await page.getByTestId('quality-issues').getByRole('button').nth(1).click();
    else if (step === 'consent') await page.getByTestId(consent).click();
    else return step;
    await expect(sp).not.toHaveAttribute('data-step', step);
  }
}

async function typeCode(page: Page, code: string) {
  await page.getByTestId('emboss-code-input').fill(code);
  await page.getByTestId('emboss-code-check').click();
}

const BLISTERS = [
  { file: 'capsule-strip-back-no-name-1.jpg', code: '5083225E0927', expiry: '09/2027' },
  { file: 'capsule-strip-back-no-name-2.jpg', code: '3033225E0927', expiry: '09/2027' },
  { file: 'square-tablet-strip-back-no-name.jpg', code: '5H02404E0728', expiry: '07/2028' },
];

for (const b of BLISTERS) {
  test(`blister side ${b.file}: name not visible, flip message, only the possible expiry (${b.expiry})`, async ({ page }) => {
    test.slow();
    const uploads: string[] = [];
    page.on('request', (r) => r.url().includes('/api/') && r.method() === 'POST' && uploads.push(r.url()));
    await scan(page, b.file);
    expect(await settle(page)).toBe('otherSide');
    const sp = page.getByTestId('scan-pack');
    await expect(page.getByTestId('flip-message')).toHaveText(FLIP_EN);
    await expect(page.getByTestId('name-not-visible')).toHaveText('Not visible on this side');
    // No "not found", no error, no medicine guessed from the tablets / capsules.
    await expect(page.getByTestId('result-brand')).toHaveCount(0);
    await expect(page.getByTestId('candidate')).toHaveCount(0);
    await expect(sp).not.toContainText(/not in our medicine list|something went wrong|not found/i);
    await expect(sp).not.toContainText(/\bfake\b|\bgenuine\b/i);
    // The embossed code from the strip → possible expiry, with the usual expiry check.
    await typeCode(page, b.code);
    await expect(page.getByTestId('possible-expiry')).toContainText(`Possible expiry: ${b.expiry} — please check on the strip`);
    await expect(page.getByTestId('result-expiry')).toHaveAttribute('data-status', 'ok');
    await expect(page.getByTestId('result-expiry')).toHaveAttribute('data-possible', 'true');
    expect(uploads).toEqual([]); // nothing left the phone, not even to identify a medicine
  });
}

test('blister side in Bangla: the flip message and "not visible" in Bangla', async ({ page }) => {
  test.slow();
  await scan(page, 'square-tablet-strip-back-no-name.jpg', 'bn');
  expect(await settle(page)).toBe('otherSide');
  await expect(page.getByTestId('flip-message')).toHaveText(FLIP_BN);
  await expect(page.getByTestId('name-not-visible')).toHaveText('এই পাশে দেখা যাচ্ছে না');
  await typeCode(page, 'E0728');
  await expect(page.getByTestId('possible-expiry')).toContainText('সম্ভাব্য মেয়াদ: 07/2028 — পাতায় মিলিয়ে দেখুন');
});

const PRINTED = [
  { file: 'candifast-sb-itraconazole-65mg.jpg', brand: 'Candifast SB', generic: 'Itraconazole', detail: '65mg · Capsule', maker: 'Everest', code: '260813 E0228', expiry: '02/2028' },
  { file: 'paridon-10-domperidone-10mg.jpg', brand: 'Paridon', generic: 'Domperidone', detail: '10mg · Tablet', maker: 'Drug International', code: 'P150625E0728', expiry: '07/2028' },
  { file: 'maxpro-20-esomeprazole-20mg.jpg', brand: 'Maxpro', generic: 'Esomeprazole', detail: '20mg · Tablet', maker: 'Renata', code: 'E0629', expiry: '06/2029' },
];

for (const p of PRINTED) {
  test(`printed side ${p.file}: ${p.brand} (${p.generic}, ${p.detail}) + possible expiry ${p.expiry}`, async ({ page }) => {
    test.slow();
    const uploads: string[] = [];
    page.on('request', (r) => r.url().includes('/api/pack/read') && r.method() === 'POST' && uploads.push(r.url()));
    await scan(page, p.file);
    expect(await settle(page)).toBe('result');
    await expect(page.getByTestId('result-brand')).toHaveText(p.brand);
    await expect(page.getByTestId('result-generic')).toContainText(p.generic);
    await expect(page.getByTestId('pack-results')).toContainText(p.detail);
    await expect(page.getByTestId('pack-results')).toContainText(p.maker);
    // The batch is embossed, not printed: its absence is not a suspicious sign.
    await expect(page.getByTestId('result-signs')).toContainText('No suspicious signs found');
    await typeCode(page, p.code);
    await expect(page.getByTestId('possible-expiry')).toContainText(`Possible expiry: ${p.expiry} — please check on the strip`);
    await expect(page.getByTestId('result-expiry')).toHaveAttribute('data-status', 'ok');
    await expect(page.getByTestId('pack-results')).not.toContainText(/\bfake\b|\bgenuine\b/i);
    expect(uploads).toEqual([]);
  });
}

test('a code that is not E + a real month is refused, never shown as an expiry', async ({ page }) => {
  test.slow();
  await scan(page, 'square-tablet-strip-back-no-name.jpg');
  expect(await settle(page)).toBe('otherSide');
  await typeCode(page, 'E1328');
  await expect(page.getByTestId('emboss-code-invalid')).toBeVisible();
  await expect(page.getByTestId('result-expiry')).toHaveAttribute('data-status', 'unknown');
});

// ---------- AI reading available (mocked): the embossed code it reads is checked against E + MMYY ----------

type Fields = Record<string, string>;
const EMPTY: Fields = { brand: '', generic: '', strength: '', dosage_form: '', manufacturer: '', expiry_date: '', manufacturing_date: '', batch_number: '', dar_number: '', embossed_code: '', visible_text: '' };

async function mockAi(page: Page, fields: Fields) {
  const posts: unknown[] = [];
  await page.route('**/api/pack/read', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { available: true, provider: 'gemini' } });
    posts.push(route.request().postDataJSON());
    return route.fulfill({ json: { status: 'ok', fields: { ...EMPTY, ...fields } } });
  });
  return posts;
}

test('AI: printed Paridon side + embossed code → medicine and possible expiry 07/2028 without typing', async ({ page }) => {
  const posts = await mockAi(page, { brand: 'Paridon-10', generic: 'Domperidone BP', strength: '10 mg', dosage_form: 'Tablet', manufacturer: 'Drug International Ltd.', embossed_code: 'P150625E0728', visible_text: 'Paridon-10\nDomperidone BP 10 mg\nDrug International Ltd.' });
  await scan(page, 'paridon-10-domperidone-10mg.jpg');
  expect(await settle(page, 'pack-consent-continue')).toBe('result');
  expect(posts.length).toBe(1); // only after consent
  await expect(page.getByTestId('result-brand')).toHaveText('Paridon');
  await expect(page.getByTestId('pack-results')).toContainText('10mg · Tablet');
  await expect(page.getByTestId('possible-expiry')).toContainText('Possible expiry: 07/2028 — please check on the strip');
  await expect(page.getByTestId('result-expiry')).toHaveAttribute('data-status', 'ok');
});

test('AI: blister side → no medicine named even if the AI tried; the code gives the possible expiry', async ({ page }) => {
  await mockAi(page, { embossed_code: '5H02404E0728', visible_text: 'SQUARE\n5H02404E0728' });
  await scan(page, 'square-tablet-strip-back-no-name.jpg');
  expect(await settle(page, 'pack-consent-continue')).toBe('otherSide');
  await expect(page.getByTestId('flip-message')).toHaveText(FLIP_EN);
  await expect(page.getByTestId('name-not-visible')).toHaveText('Not visible on this side');
  await expect(page.getByTestId('possible-expiry')).toContainText('Possible expiry: 07/2028 — please check on the strip');
  await expect(page.getByTestId('result-brand')).toHaveCount(0);
});

test('AI: an embossed code that breaks the E + MMYY rule is not used', async ({ page }) => {
  await mockAi(page, { embossed_code: 'SHU2404FOF2853', visible_text: 'SQUARE' });
  await scan(page, 'square-tablet-strip-back-no-name.jpg');
  expect(await settle(page, 'pack-consent-continue')).toBe('otherSide');
  await expect(page.getByTestId('result-expiry')).toHaveAttribute('data-status', 'unknown');
  await expect(page.getByTestId('possible-expiry')).toHaveCount(0);
});

test('a blurred photo of a strip still asks for a sharper photo (not the flip message)', async ({ page }) => {
  test.slow();
  // derived-square-strip-blurred.jpg: the square-tablet strip photo, blurred (sharp: resize 1600 px, blur 9).
  await scan(page, 'derived-square-strip-blurred.jpg');
  expect(await settle(page)).toBe('unreadable');
  await expect(page.getByTestId('unreadable-title')).toBeVisible();
  await expect(page.getByTestId('scan-pack')).toContainText(/sharper|closer/i);
  await expect(page.getByTestId('flip-message')).toHaveCount(0);
});
