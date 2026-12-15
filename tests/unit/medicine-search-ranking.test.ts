/**
 * Medicine search on the real built database: an exact brand name is always listed first ("Seclo" before Eclo /
 * Beclo), in English letters or typed in Bangla.
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getMedicineDb } from '@/lib/medicine/db';
import { searchBrandsAndGenerics } from '@/lib/medicine/repo';

describe.runIf(existsSync('data/build/medicines.sqlite'))('search ranking (real data)', () => {
  const first = (q: string) => searchBrandsAndGenerics(getMedicineDb()!, q)[0]?.brand;

  it.each([
    ['Seclo', 'Seclo'],
    ['seclo', 'Seclo'],
    ['SECLO', 'Seclo'],
    ['Eclo', 'Eclo'],
    ['Napa', 'Napa'],
    ['Comet', 'Comet'],
    ['নাপা', 'Napa'],
  ])('"%s" lists %s first', (q, brand) => {
    expect(first(q)).toBe(brand);
  });

  it('Seclo comes before the similar brands Eclo and Beclo', () => {
    const brands = searchBrandsAndGenerics(getMedicineDb()!, 'Seclo').map((b) => b.brand);
    expect(brands.indexOf('Seclo')).toBe(0);
    expect(brands.indexOf('Eclo')).toBeGreaterThan(0);
  });
});
