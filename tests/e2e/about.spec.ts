import { expect, test } from '@playwright/test';

for (const [locale, title, map, products] of [
  ['en', "How Nirapod's AI works", '0.867', '17,589'],
  ['bn', 'নিরাপদের AI কীভাবে কাজ করে', '০.৮৬৭', '১৭,৫৮৯'],
] as const) {
  test(`About (${locale}): AI flow diagram and the three cards, readable at 360 px`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`/${locale}/about`);
    const section = page.getByTestId('how-ai-works');
    await expect(section.getByRole('heading', { level: 2 })).toHaveText(title);
    const diagram = page.getByTestId('ai-diagram');
    await expect(diagram.locator('[data-step]')).toHaveCount(5);
    await expect(page.getByTestId('ai-accuracy')).toContainText(map);
    await expect(page.getByTestId('ai-medicines')).toContainText(products);
    await expect(page.getByTestId('ai-scale')).toBeVisible();
    await expect(page.getByTestId('ai-safety')).toBeVisible();
    // Every line of the diagram fits inside its box, and the page does not scroll sideways.
    const widest = await diagram.evaluate((svg) =>
      Math.max(...[...svg.querySelectorAll('text')].map((t) => (t as SVGTextElement).getBBox().x + (t as SVGTextElement).getBBox().width)),
    );
    expect(widest).toBeLessThan(318);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // No emoji anywhere in the section.
    expect(await section.innerText()).not.toMatch(/\p{Extended_Pictographic}/u);
  });
}

test('About mentions the MCP server in both languages', async ({ page }) => {
  await page.goto('/en/about');
  await expect(page.getByTestId('about-mcp')).toContainText('Model Context Protocol');
  await expect(page.getByTestId('about-mcp')).toContainText('never your data');
  await expect(page.getByTestId('about-mcp-more')).toContainText('emergency rules');
  await page.goto('/bn/about');
  await expect(page.getByTestId('about-mcp')).toContainText('MCP');
  await expect(page.getByTestId('about-mcp-more')).toContainText('ল্যাব রিপোর্টের');
});

for (const [locale, title, prototype] of [
  ['en', 'Data credits', 'research prototype'],
  ['bn', 'ডেটা কৃতজ্ঞতা', 'গবেষণা প্রোটোটাইপ'],
] as const) {
  test(`About (${locale}): data credits list both skin datasets with licences exactly as in skin.json`, async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const meta = (await (await request.get('/models/skin.json')).json()) as { datasets: { source: string; licence: string }[] };
    await page.goto(`/${locale}/about`);
    const credits = page.getByTestId('about-credits');
    await expect(credits.getByRole('heading', { level: 2 })).toHaveText(title);
    for (const [source, name, doi] of [
      ['scabies_benchmark', 'A Benchmark Image Dataset for Scabies Detection', '10.17632/6scrcbtzbx.1'],
      ['skindisnet', 'SkinDisNet', '10.17632/yj3md44hxg.2'],
    ] as const) {
      const item = page.getByTestId(`credit-${source}`);
      await expect(item).toContainText(name);
      await expect(item.getByTestId('credit-licence')).toHaveText(meta.datasets.find((d) => d.source === source)!.licence);
      await expect(item.locator(`a[href="https://doi.org/${doi}"]`)).toHaveCount(1);
    }
    await expect(page.getByTestId('credit-prototype')).toContainText(prototype);
    await expect(page.getByTestId('credit-prototype')).toContainText('CC BY-NC 4.0');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
