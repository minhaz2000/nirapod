/**
 * Bangla digits are drawn with Noto Sans Bengali (Hind Siliguri draws ১ wrongly); all other text keeps Hind Siliguri.
 */
import { expect, test } from '@playwright/test';

test('Bangla digits use Noto Sans Bengali; Bangla letters keep Hind Siliguri', async ({ page }) => {
  await page.goto('/bn/emergency');
  await expect(page.getByTestId('emergency-button').first()).toContainText('৯৯৯');
  const r = await page.evaluate(async () => {
    const stack = getComputedStyle(document.body).fontFamily;
    await document.fonts.load(`16px ${stack}`, '১২৩');
    await document.fonts.load('16px "Hind Siliguri"', '১অ');
    await document.fonts.ready;
    const faces = [...document.fonts].filter((f) => f.family.replace(/"/g, '') === 'Nirapod Bangla Digits');
    const ctx = document.createElement('canvas').getContext('2d')!;
    const width = (font: string, text: string) => {
      ctx.font = `48px ${font}`;
      return ctx.measureText(text).width;
    };
    return {
      stack,
      ranges: [...new Set(faces.map((f) => f.unicodeRange))],
      loaded: faces.some((f) => f.status === 'loaded'),
      digitPage: width(stack, '১'),
      digitNoto: width('"Nirapod Bangla Digits"', '১'),
      digitHind: width('"Hind Siliguri"', '১'),
      letterPage: width(stack, 'অআক'),
      letterHind: width('"Hind Siliguri"', 'অআক'),
    };
  });
  expect(r.stack.split(',')[0]).toContain('Nirapod Bangla Digits');
  expect(r.ranges).toEqual(['U+9E6-9EF']);
  expect(r.loaded).toBe(true);
  // The page draws ১ exactly like Noto Sans Bengali, not like Hind Siliguri.
  expect(r.digitNoto).not.toBeCloseTo(r.digitHind, 1);
  expect(r.digitPage).toBeCloseTo(r.digitNoto, 3);
  // Letters are untouched.
  expect(r.letterPage).toBeCloseTo(r.letterHind, 3);
});
