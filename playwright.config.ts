import { defineConfig, devices } from '@playwright/test';
import * as webpush from 'web-push';

const PORT = Number(process.env.PORT ?? 3100);
/** Second app server with Gemini "configured" against a local mock (tests/e2e/mock-gemini.mjs). */
const AI_PORT = Number(process.env.AI_PORT ?? 3101);
const MOCK_PORT = 3199;
/** Third app server with the Family Plan relay "connected" to an in-memory store (no Redis; never on Vercel). */
const FAMILY_PORT = Number(process.env.FAMILY_PORT ?? 3102);
/** Throwaway VAPID keys for the test server only (generated per run; nothing is sent to a push service). */
const TEST_VAPID = webpush.generateVAPIDKeys();
/** Stand-in for the n8n Telegram webhook (tests/e2e/mock-n8n.mjs); the secret is a throwaway test value. */
const MOCK_N8N_PORT = 3198;
const TEST_N8N_SECRET = 'e2e-only-secret-not-used-anywhere-else';
/** Fourth app server: Telegram DIRECT mode against a local Bot API mock (tests/e2e/mock-telegram.mjs). Throwaway values. */
const DIRECT_PORT = Number(process.env.DIRECT_PORT ?? 3103);
const MOCK_TELEGRAM_PORT = 3197;
const TEST_TG_TOKEN = '123456:e2e-only-token-not-a-real-bot-xx';
const TEST_TG_WEBHOOK_SECRET = 'e2e-only-webhook-secret-not-real';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
  },
  projects: [
    { name: 'mobile-chrome', use: { ...devices['Pixel 5'] }, testIgnore: /\.(ai|family|direct)\.spec\.ts$/ },
    {
      name: 'family-relay',
      use: {
        ...devices['Pixel 5'],
        baseURL: `http://localhost:${FAMILY_PORT}`,
        // A fake microphone (a test tone) for recording voice reminders; no real device is used.
        // Autoplay allowed as on an installed Android app (home screen); the app's own one-time sound switch still applies.
        launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
      },
      testMatch: /\.family\.spec\.ts$/,
    },
    { name: 'telegram-direct', use: { ...devices['Pixel 5'], baseURL: `http://localhost:${DIRECT_PORT}` }, testMatch: /\.direct\.spec\.ts$/ },
    { name: 'ai-mocked', use: { ...devices['Pixel 5'], baseURL: `http://localhost:${AI_PORT}` }, testMatch: /\.ai\.spec\.ts$/ },
  ],
  webServer: [
    {
      command: `npx next start -p ${PORT}`,
      url: `http://localhost:${PORT}/bn`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'node tests/e2e/mock-gemini.mjs',
      url: `http://localhost:${MOCK_PORT}/health`,
      env: { MOCK_GEMINI_PORT: String(MOCK_PORT) },
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: `npx next start -p ${AI_PORT}`,
      url: `http://localhost:${AI_PORT}/bn`,
      env: {
        LLM_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'test-key',
        GEMINI_MODEL: 'mock-flash',
        LLM_TEST_GEMINI_BASE_URL: `http://localhost:${MOCK_PORT}/v1beta`,
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'node tests/e2e/mock-n8n.mjs',
      url: `http://localhost:${MOCK_N8N_PORT}/health`,
      env: { MOCK_N8N_PORT: String(MOCK_N8N_PORT), MOCK_N8N_SECRET: TEST_N8N_SECRET },
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: `npx next start -p ${FAMILY_PORT}`,
      url: `http://localhost:${FAMILY_PORT}/bn`,
      env: {
        FAMILY_RELAY_MEMORY_FOR_TESTS: '1',
        VAPID_PUBLIC_KEY: TEST_VAPID.publicKey,
        VAPID_PRIVATE_KEY: TEST_VAPID.privateKey,
        VAPID_SUBJECT: 'mailto:test@example.invalid',
        N8N_WEBHOOK_URL: `http://localhost:${MOCK_N8N_PORT}/webhook/nirapod-alert`,
        N8N_WEBHOOK_SECRET: TEST_N8N_SECRET,
        TELEGRAM_BOT_USERNAME: 'nirapod_test_bot',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'node tests/e2e/mock-telegram.mjs',
      url: `http://localhost:${MOCK_TELEGRAM_PORT}/health`,
      env: { MOCK_TELEGRAM_PORT: String(MOCK_TELEGRAM_PORT), MOCK_TELEGRAM_TOKEN: TEST_TG_TOKEN },
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: `npx next start -p ${DIRECT_PORT}`,
      url: `http://localhost:${DIRECT_PORT}/bn`,
      env: {
        FAMILY_RELAY_MEMORY_FOR_TESTS: '1',
        VAPID_PUBLIC_KEY: TEST_VAPID.publicKey,
        VAPID_PRIVATE_KEY: TEST_VAPID.privateKey,
        VAPID_SUBJECT: 'mailto:test@example.invalid',
        TELEGRAM_BOT_TOKEN: TEST_TG_TOKEN,
        TELEGRAM_WEBHOOK_SECRET: TEST_TG_WEBHOOK_SECRET,
        TELEGRAM_TEST_API_BASE: `http://localhost:${MOCK_TELEGRAM_PORT}`,
        // No TELEGRAM_BOT_USERNAME: the server asks the (mock) Bot API getMe.
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
