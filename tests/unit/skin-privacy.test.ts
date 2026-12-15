/**
 * Rule 9: skin photos never leave the phone and are not stored. Every file on the skin screening path is scanned:
 * no fetch / XMLHttpRequest / sendBeacon / WebSocket / EventSource / Web Share, and no IndexedDB writes (the only store
 * access allowed is reading the demo-mode setting). The model files are downloaded by the shared ModelStatus loader
 * (GET /models/skin.onnx), which never sees the photo.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SKIN_PATH = [
  'lib/ai/skin.ts',
  'lib/ai/preprocess.ts',
  'lib/rules/skin-guidance.ts',
  'config/skin-warning-signs.ts',
  'components/skin/SkinScreening.tsx',
  'components/HeatmapOverlay.tsx',
  'components/ImageQualityCheck.tsx',
  'components/ConfidenceBar.tsx',
  'app/[locale]/skin/page.tsx',
];
const NETWORK = [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /new\s+WebSocket/, /EventSource/, /navigator\.share/, /\baxios\b/];
const STORAGE = [/from ['"]dexie['"]/, /lib\/store\/(?!settings['"])/, /\bupdateSettings\b/, /indexedDB/, /localStorage/, /sessionStorage/, /caches\.put/];

const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('skin screening privacy (rule 9)', () => {
  it.each(SKIN_PATH)('%s makes no network call', (file) => {
    for (const re of NETWORK) expect(code(file), `${file} matches ${re}`).not.toMatch(re);
  });
  it.each(SKIN_PATH)('%s does not store the photo', (file) => {
    for (const re of STORAGE) expect(code(file), `${file} matches ${re}`).not.toMatch(re);
  });
  it('the scan really catches a fetch (self-check)', () => {
    expect('await fetch("/api/x", { body: photo })').toMatch(NETWORK[0]!);
  });
});
