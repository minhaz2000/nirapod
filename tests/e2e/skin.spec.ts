import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { setDemoMode } from './helpers';

/**
 * Private Skin Screening, end to end with the REAL public/models/skin.onnx running in the browser
 * (onnxruntime-web WASM). The fixtures are synthetic drawings (not patient photos); their expected
 * outputs come from Python onnxruntime (tests/fixtures/skin/reference.json).
 */
const REF = JSON.parse(readFileSync('tests/fixtures/skin/reference.json', 'utf8')) as {
  model: { sha256: string; min_confidence: number };
  images: Record<string, { probs: number[]; topProb: number; decision: string; cam: number[][] }>;
};

async function screen(page: Page, file: string) {
  await page.getByTestId('gallery-input').setInputFiles(`tests/fixtures/skin/${file}`);
  const shot = page.getByTestId('skin-screening');
  await expect(shot).toHaveAttribute('data-step', /quality|result/, { timeout: 30_000 });
  // The synthetic image is 224 px (smaller than a phone photo) → quality warning first.
  if ((await shot.getAttribute('data-step')) === 'quality') {
    await expect(page.getByTestId('quality-issues')).toBeVisible();
    await page.getByTestId('quality-continue').click();
  }
  await expect(page.getByTestId('skin-result')).toBeVisible({ timeout: 30_000 });
}

async function loadModel(page: Page, locale = 'en') {
  await page.goto(`/${locale}/skin`);
  const dl = page.getByTestId('model-download');
  const ready = page.getByTestId('model-ready');
  await expect(dl.or(ready)).toBeVisible();
  if (await dl.isVisible()) await dl.click();
  await expect(page.getByTestId('model-ready')).toBeVisible({ timeout: 60_000 });
}

/** Every IndexedDB value in the app database, flagged if it holds image data. */
async function idbHasImage(page: Page) {
  return page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open('nirapod');
        open.onsuccess = () => {
          const db = open.result;
          const stores = Array.from(db.objectStoreNames);
          if (!stores.length) return resolve(false);
          const tx = db.transaction(stores);
          let found = false;
          const isImg = (v: unknown, d = 0): boolean => {
            if (v instanceof Blob || v instanceof ImageData || v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return true;
            if (typeof v === 'string') return v.startsWith('data:image');
            if (v && typeof v === 'object' && d < 4) return Object.values(v).some((x) => isImg(x, d + 1));
            return false;
          };
          for (const s of stores) {
            const req = tx.objectStore(s).getAll();
            req.onsuccess = () => { if (req.result.some((r) => isImg(r))) found = true; };
          }
          tx.oncomplete = () => { db.close(); resolve(found); };
          tx.onerror = () => resolve(true);
        };
        open.onerror = () => resolve(false);
      }),
  );
}

test('possible scabies: real model matches the Python reference, heatmap, guidance, photo stays on the phone', async ({ page }) => {
  test.setTimeout(120_000);
  const nonGet: string[] = [];
  page.on('request', (r) => { if (!['GET', 'HEAD'].includes(r.method())) nonGet.push(`${r.method()} ${r.url()}`); });
  await loadModel(page);
  await expect(page.getByTestId('skin-aid')).toHaveText('This is a screening aid, not a diagnosis. Your photo stays on your phone.');

  const afterModel: string[] = [];
  page.on('request', (r) => afterModel.push(r.url()));
  await screen(page, 'synthetic-scabies.png');

  const ref = REF.images['synthetic-scabies.png']!;
  const result = page.getByTestId('skin-result');
  await expect(result).toHaveAttribute('data-kind', 'label');
  await expect(result).toHaveAttribute('data-label', 'scabies');
  const probs = JSON.parse((await result.getAttribute('data-probs'))!) as number[];
  probs.forEach((p, i) => expect(p).toBeCloseTo(ref.probs[i]!, 3));
  const cam = JSON.parse((await result.getAttribute('data-cam'))!) as number[];
  expect(cam).toHaveLength(49);
  ref.cam.flat().forEach((v, i) => expect(Math.abs(cam[i]! - v)).toBeLessThan(2e-3));

  // Rule 1: "possible", never "you have".
  await expect(page.getByTestId('skin-result-label')).toHaveText('Possible scabies');
  await expect(page.locator('body')).not.toContainText(/you have scabies|you are infected/i);
  await expect(page.getByTestId('skin-aid-result')).toBeVisible();

  // Heatmap only for scabies; toggle works.
  const photo = page.getByTestId('skin-photo');
  const toggle = page.getByTestId('heatmap-toggle');
  const before = await photo.getAttribute('data-heatmap');
  await toggle.click();
  await expect(photo).toHaveAttribute('data-heatmap', before === 'on' ? 'off' : 'on');
  await expect(toggle).toHaveAttribute('aria-pressed', before === 'on' ? 'false' : 'true');

  // Guidance: see a doctor soon → a warning sign moves it to hospital now.
  await expect(page.getByTestId('skin-guidance')).toHaveAttribute('data-level', 'doctorSoon');
  await page.getByTestId('warning-highFever-yes').click();
  await expect(page.getByTestId('skin-guidance')).toHaveAttribute('data-level', 'hospitalNow');
  await expect(page.getByTestId('skin-guidance')).toContainText('High fever');
  await page.getByTestId('warning-highFever-no').click();
  await expect(page.getByTestId('skin-guidance')).toHaveAttribute('data-level', 'doctorSoon');
  // Rule 3: no medicine advice.
  await expect(page.getByTestId('skin-guidance')).not.toContainText(/permethrin|cream|ointment|tablet|dose/i);

  // Rule 11: Emergency one tap away.
  await expect(page.getByTestId('emergency-button')).toBeVisible();

  // Rule 9: the photo never leaves the phone and is not stored.
  expect(nonGet).toEqual([]);
  for (const u of afterModel) expect(new URL(u).pathname).toMatch(/^\/_next\/static\//);
  expect(await idbHasImage(page)).toBe(false);

  // 360 px: no sideways scroll; tap targets ≥ 44 px.
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const targets = [toggle, page.getByTestId('warning-highFever-yes'), page.getByTestId('warning-highFever-no'), page.getByTestId('skin-another')];
  for (const t of targets) {
    const box = (await t.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }

  await page.getByTestId('skin-another').click();
  await expect(page.getByTestId('skin-result')).toHaveCount(0);
});

test('below min_confidence: "Not sure — please see a doctor", no label, no heatmap (Bangla too)', async ({ page }) => {
  test.setTimeout(120_000);
  // Near the threshold: a 0.6 threshold would have labelled this image; the shipped 0.7 must say "Not sure".
  const near = REF.images['synthetic-near-threshold.png']!;
  expect(near.topProb).toBeGreaterThanOrEqual(0.6);
  expect(near.topProb).toBeLessThan(REF.model.min_confidence);
  await loadModel(page);
  for (const file of ['synthetic-near-threshold.png', 'synthetic-not-sure.png']) {
    await screen(page, file);
    const result = page.getByTestId('skin-result');
    await expect(result).toHaveAttribute('data-kind', 'not_sure');
    await expect(result).toHaveAttribute('data-label', '');
    const probs = JSON.parse((await result.getAttribute('data-probs'))!) as number[];
    probs.forEach((p, i) => expect(p).toBeCloseTo(REF.images[file]!.probs[i]!, 3));
    await expect(page.getByTestId('skin-result-label')).toHaveText('Not sure — please see a doctor');
    await expect(page.getByTestId('heatmap-toggle')).toHaveCount(0);
    await expect(page.getByTestId('skin-guidance')).toHaveAttribute('data-level', 'doctorSoon');
    await page.getByTestId('skin-another').click();
  }

  await loadModel(page, 'bn');
  await screen(page, 'synthetic-near-threshold.png');
  await expect(page.getByTestId('skin-result')).toHaveAttribute('data-kind', 'not_sure');
  await expect(page.locator('body')).not.toContainText(/আপনার স্ক্যাবিস (আছে|হয়েছে)|আপনি সংক্রমিত/);
});

test('model file missing → "model not loaded yet", no crash, no result label', async ({ page }) => {
  await page.route('**/models/skin.onnx**', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/models/skin.json**', (r) => r.fulfill({ status: 404, body: '' }));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/en/skin');
  await expect(page.getByTestId('model-not-loaded')).toBeVisible();
  await page.getByTestId('gallery-input').setInputFiles('tests/fixtures/skin/synthetic-scabies.png');
  const shot = page.getByTestId('skin-screening');
  await expect(shot).toHaveAttribute('data-step', /quality|result/, { timeout: 30_000 });
  if ((await shot.getAttribute('data-step')) === 'quality') await page.getByTestId('quality-continue').click();
  await expect(page.getByTestId('skin-result')).toHaveAttribute('data-kind', 'model_not_loaded');
  await expect(page.getByTestId('skin-not-loaded')).toBeVisible();
  await expect(page.getByTestId('skin-result-label')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('demo mode: three sample results without patient photos', async ({ page }) => {
  await setDemoMode(page);
  await page.goto('/en/skin');
  for (const [k, kind, level] of [
    ['healthy', 'label', 'homeCare'],
    ['scabies', 'label', 'doctorSoon'],
    ['not_sure', 'not_sure', 'doctorSoon'],
  ] as const) {
    await page.getByTestId(`skin-sample-${k}`).click();
    await expect(page.getByTestId('skin-result')).toHaveAttribute('data-kind', kind);
    await expect(page.getByTestId('skin-sample-note')).toBeVisible();
    await expect(page.getByTestId('skin-photo')).toHaveCount(0);
    await expect(page.getByTestId('skin-guidance')).toHaveAttribute('data-level', level);
    if (k === 'healthy') await expect(page.getByTestId('skin-guidance')).toContainText('If itching continues, see a doctor.');
    await page.getByTestId('skin-another').click();
  }
});
