import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'public/sw.js',
    // n8n Code node scripts: they run inside n8n (top-level await/return, require('crypto')), tested in telegram.test.ts.
    'n8n/code/**',
    'public/tesseract/**',
    'public/ort/**',
    'data/**',
    'playwright-report/**',
    'test-results/**',
  ]),
]);
