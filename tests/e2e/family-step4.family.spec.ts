/**
 * Family Plan, step 4, with two phones (parent + child contexts) on the test server whose relay runs in memory:
 * remote setup (the child proposes, the parent accepts on their own phone; the dose text never changes), simple mode,
 * and plate sharing with an emoji reaction. Food photos only — the skin page has no share button.
 */
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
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
  const ctx = await browser.newContext({ ...devices['Pixel 5'], baseURL, serviceWorkers: 'block' });
  return { ctx, page: await ctx.newPage() };
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

test('demo mode: proposal → Accept moves one reminder (dose unchanged); simple mode; plate share and reaction (360 px)', async ({ browser, baseURL }) => {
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

  // Remote setup: the child picks the saved medicine; the dose text is shown but cannot be edited.
  const propose = child.getByTestId('remote-propose');
  await propose.getByTestId('remote-med').selectOption({ label: 'Comet 500 mg' });
  await expect(propose.getByTestId('remote-dose-text')).toContainText('Dose as written: 1+0+1');
  await expect(propose.locator('input:not([type="time"]), textarea')).toHaveCount(0);
  await propose.getByTestId('remote-slot').selectOption('0'); // 08:00
  await propose.getByTestId('remote-time').fill('09:00');
  await propose.getByTestId('remote-send').click();
  await expect(propose.getByTestId('remote-sent-item').first()).toHaveAttribute('data-result', 'waiting');
  // Nothing changed yet on the parent's phone.
  await expect(parent.getByTestId('demo-times')).toHaveAttribute('data-times', '08:00,21:00');
  const proposal = parent.getByTestId('remote-proposal');
  await expect(proposal).toContainText('Rafi: move the 08:00 reminder for Comet 500 mg to 09:00');
  await expect(proposal).toContainText('Dose as written: 1+0+1 — not changed.');
  for (const id of ['remote-accept', 'remote-decline']) {
    const box = (await proposal.getByTestId(id).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await proposal.getByTestId('remote-accept').click();
  await expect(parent.getByTestId('demo-times')).toHaveAttribute('data-times', '09:00,21:00');
  await expect(parent.getByTestId('demo-times')).toContainText('dose as written: 1+0+1');
  await expect(propose.getByTestId('remote-sent-item').first()).toHaveAttribute('data-result', 'accepted');

  // Simple mode on: applied only after Accept.
  await propose.getByTestId('remote-simple-on').click();
  await expect(parent.getByTestId('demo-simple-on')).toHaveCount(0);
  await parent.getByTestId('remote-proposal').getByTestId('remote-accept').click();
  await expect(parent.getByTestId('demo-simple-on')).toBeVisible();

  // Plate share + reaction.
  await parent.getByTestId('demo-plate-share').click();
  const card = child.getByTestId('plate-card');
  await expect(card).toHaveAttribute('data-signal', 'amber');
  await expect(card).toContainText("Amma's plate: Rice, Dal, Fish, Vegetables");
  await expect(card.getByTestId('plate-photo')).toHaveCount(0);
  await expect(card.getByTestId('plate-react-send')).toBeDisabled();
  await card.getByTestId('plate-emoji-0').click();
  await card.getByTestId('plate-msg-proud').click();
  await card.getByTestId('plate-react-send').click();
  await expect(card.getByTestId('plate-reacted')).toHaveText('You sent 👏 Proud of you!');
  await expect(parent.getByTestId('plate-reaction')).toHaveText('Rafi: 👏 Proud of you!');
  await noSideScroll(page);
});

test('two phones: proposal accepted on the parent phone, simple mode, plate with photo and reaction; only ciphertext on the relay', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const log: string[] = [];
  const parent = await phone(browser, baseURL!);
  const child = await phone(browser, baseURL!);
  contexts = [parent.ctx, child.ctx];
  recordRelay(parent.page, log);
  recordRelay(child.page, log);

  // The parent's own records (sample medicines: Comet 500mg 1+0+1 at 08:00 and 21:00), then pairing.
  await setDemoMode(parent.page);
  await parent.page.goto('/en/diabetes');
  await parent.page.getByTestId('onboarding-demo-data').click();
  await expect(parent.page.getByTestId('diabetes-app')).toBeVisible();
  await parent.page.goto('/en/family');
  await loginAs(parent.page, 'parent');
  await parent.page.getByTestId('family-setup-parent').click();
  await expect(parent.page.getByTestId('invite-qr').locator('svg')).toHaveCount(1);
  const link = (await parent.page.getByTestId('family-invite').getAttribute('data-link'))!;
  await setDemoMode(child.page);
  await child.page.goto(link);
  await expect(child.page.getByTestId('join-form')).toHaveAttribute('data-invite', 'link');
  await child.page.getByTestId('join-name').fill('Rafi');
  await child.page.getByTestId('join-submit').click();
  await parent.page.goto('/en/family');
  const req = parent.page.getByTestId('family-request');
  await expect(req).toHaveAttribute('data-name', 'Rafi', POLL);
  await req.getByTestId('request-approve').click();
  await expect(child.page.getByTestId('family-connected')).toBeVisible(POLL);

  // 1. The parent's phone shares its saved-medicine list; the child proposes moving Comet's 08:00 reminder.
  const propose = child.page.getByTestId('remote-propose');
  await expect(propose.getByTestId('remote-med').locator('option', { hasText: 'Comet 500mg' })).toHaveCount(1, POLL);
  await propose.getByTestId('remote-med').selectOption({ label: 'Comet 500mg' });
  await expect(propose.getByTestId('remote-dose-text')).toContainText('1+0+1 · 3 months');
  await propose.getByTestId('remote-slot').selectOption({ label: '08:00' });
  await propose.getByTestId('remote-time').fill('09:30');
  await propose.getByTestId('remote-send').click();
  await expect(child.page.getByTestId('remote-status')).toContainText('Waiting for Amma to accept');

  // The parent is told anywhere in the app; nothing changes until Accept.
  await parent.page.goto('/en');
  await expect(parent.page.getByTestId('banner-proposal')).toContainText('Rafi sent a suggestion', POLL);
  await parent.page.goto('/en/diabetes');
  await parent.page.getByTestId('tab-medicines').click();
  const comet = parent.page.getByTestId('medicine').filter({ hasText: 'Comet' });
  await expect(comet).toContainText('08:00, 21:00');
  await parent.page.goto('/en/family');
  await parent.page.getByTestId('simple-pending').click(); // "1 thing needs your OK"
  const proposal = parent.page.getByTestId('remote-proposal');
  await expect(proposal).toContainText('Rafi: move the 08:00 reminder for Comet 500mg to 09:30');
  await expect(proposal).toContainText('Dose as written: 1+0+1 · 3 months — not changed.');
  await proposal.getByTestId('remote-accept').click();
  await expect(proposal).toHaveCount(0);
  await parent.page.goto('/en/diabetes');
  await parent.page.getByTestId('tab-medicines').click();
  await expect(comet).toContainText('09:30, 21:00');
  await expect(comet).toContainText('1+0+1 · 3 months');
  await child.page.reload();
  await expect(child.page.getByTestId('remote-sent-item').first()).toHaveAttribute('data-result', 'accepted', POLL);

  // 2. Simple mode: proposed by the child, applied on the parent's phone only after Accept.
  await child.page.getByTestId('remote-simple-on').click();
  await expect(child.page.getByTestId('remote-status')).toBeVisible();
  await parent.page.goto('/en/family');
  await parent.page.getByTestId('simple-pending').click(POLL);
  await expect(parent.page.getByTestId('remote-proposal')).toHaveAttribute('data-kind', 'simple', POLL);
  expect(await parent.page.evaluate(() => document.documentElement.classList.contains('simple-mode'))).toBe(false);
  await parent.page.getByTestId('remote-accept').click();
  await expect(parent.page.locator('html')).toHaveClass(/simple-mode/);
  await parent.page.goto('/en/settings');
  await expect(parent.page.getByTestId('simple-mode')).toBeChecked();
  await parent.page.setViewportSize({ width: 360, height: 780 });
  await noSideScroll(parent.page);
  await parent.page.getByTestId('simple-mode').uncheck();
  await expect(parent.page.locator('html')).not.toHaveClass(/simple-mode/);

  // 3. Plate: scan the sample photo, share with the (small) photo; the child reacts.
  await parent.page.goto('/en/diabetes');
  await parent.page.getByTestId('model-download').click();
  await expect(parent.page.getByTestId('model-ready')).toBeVisible({ timeout: 90_000 });
  await parent.page.getByTestId('demo-plate-2').click();
  await expect(parent.page.getByTestId('portion-confirm')).toBeVisible({ timeout: 60_000 });
  const unsure = parent.page.locator('[data-testid="portion"][data-food=""]');
  while ((await unsure.count()) > 0) await unsure.first().getByTestId('portion-choose').selectOption('fish');
  await parent.page.getByTestId('quick-add-rice').click();
  await parent.page.getByTestId('meal-confirm').click();
  const signal = (await parent.page.getByTestId('meal-signal').getAttribute('data-signal'))!;
  const share = parent.page.getByTestId('plate-share');
  await expect(share).toContainText('Share this plate with your family?');
  await share.getByTestId('plate-share-photo').check();
  await share.getByTestId('plate-share-button').click();
  await expect(share.getByTestId('plate-share-status')).toHaveText('Shared with your family.');

  await child.page.goto('/en');
  await expect(child.page.getByTestId('banner-plate')).toContainText('Amma shared a plate with you.', POLL);
  await child.page.goto('/en/family');
  const card = child.page.getByTestId('plate-card');
  await expect(card).toHaveAttribute('data-signal', signal);
  await expect(card).toContainText('Rice');
  const img = card.getByTestId('plate-photo');
  await expect(img).toBeVisible();
  const size = await img.evaluate((el: HTMLImageElement) => ({ w: el.naturalWidth, h: el.naturalHeight, src: el.src.slice(0, 23) }));
  expect(Math.max(size.w, size.h)).toBeLessThanOrEqual(640);
  expect(Math.max(size.w, size.h)).toBeGreaterThan(100);
  expect(size.src).toBe('data:image/jpeg;base64,');
  await card.getByTestId('plate-emoji-1').click();
  await card.getByTestId('plate-msg-wellDone').click();
  await card.getByTestId('plate-react-send').click();
  await expect(card.getByTestId('plate-reacted')).toHaveText('You sent ❤️ Well done!');
  await parent.page.goto('/en');
  await expect(parent.page.getByTestId('banner-reaction')).toContainText('Rafi: ❤️ Well done!', POLL);

  // The relay saw only ciphertext: no names, medicines, dose text, food names or photos in plain text. (Checked with
  // quotes or characters that never occur in base64, so random ciphertext cannot match by chance.)
  const all = log.join('\n');
  for (const plain of ['"Rafi', '"Comet', '1+0+1', '09:30', '"Rice', '"rice"', '"wellDone"', 'data:image/jpeg', '"simple"', '"medKey"']) {
    expect(all).not.toContain(plain);
  }
});

test('food photos only: the skin page has no "Share with family" button', async ({ browser, baseURL }) => {
  const { ctx, page } = await phone(browser, baseURL!);
  contexts = [ctx];
  await setDemoMode(page);
  await page.goto('/en/skin');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('plate-share')).toHaveCount(0);
  await expect(page.getByText('Share with family')).toHaveCount(0);
  await page.goto('/bn/skin');
  await expect(page.getByText('পরিবারের সাথে শেয়ার করুন')).toHaveCount(0);
});

/** Replaces the phone's speech voices with `langs` and records what is spoken. */
async function fakeVoices(page: Page, langs: string[]) {
  await page.addInitScript((list: string[]) => {
    const spoken: string[] = [];
    (window as unknown as { __spoken: string[] }).__spoken = spoken;
    const synth = {
      getVoices: () => list.map((lang) => ({ lang, name: `fake ${lang}`, localService: true, default: false, voiceURI: lang })),
      speak: (u: SpeechSynthesisUtterance) => spoken.push(`${u.lang}|${u.text}`),
      cancel: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    // The real utterance only accepts real voices; a plain stand-in keeps lang, text and voice.
    class FakeUtterance {
      lang = '';
      rate = 1;
      voice: unknown = null;
      constructor(public text: string) {}
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
  }, langs);
}

async function demoPlate(page: Page, locale: 'bn' | 'en') {
  await setDemoMode(page);
  // Simple mode on (as if accepted from a proposal), from Settings.
  await page.goto(`/${locale}/settings`);
  await page.getByTestId('simple-mode').check();
  await expect(page.locator('html')).toHaveClass(/simple-mode/);
  await page.goto(`/${locale}/family`);
  const parent = page.getByTestId('demo-parent');
  await parent.getByTestId('demo-setup').click();
  await page.getByTestId('demo-child').getByTestId('demo-join').click();
  await parent.getByTestId('demo-approve').click();
  await parent.getByTestId('demo-plate-share').click();
  return page.getByTestId('demo-child').getByTestId('plate-card');
}

test('simple mode read-aloud: only with a Bangla voice for Bangla; never an English voice reading Bangla', async ({ browser, baseURL }) => {
  const a = await phone(browser, baseURL!);
  const b = await phone(browser, baseURL!);
  contexts = [a.ctx, b.ctx];

  await fakeVoices(a.page, ['en-US', 'en-GB']);
  const noBangla = await demoPlate(a.page, 'bn');
  await expect(noBangla).toBeVisible();
  await expect(noBangla.getByTestId('read-aloud')).toHaveCount(0);

  await fakeVoices(b.page, ['en-US', 'bn-BD']);
  const card = await demoPlate(b.page, 'bn');
  await noSideScroll(b.page); // simple mode (125 %) still fits the phone
  const button = card.getByTestId('read-aloud');
  await expect(button).toHaveText('পড়ে শোনান');
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // The fixed emergency bar stays on top at the bottom of the screen (rule 11): bring the button to the middle first.
  await button.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await button.click();
  const spoken = await b.page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);
  expect(spoken).toHaveLength(1);
  expect(spoken[0]).toMatch(/^bn-BD\|আম্মা-এর প্লেট: /);
});
