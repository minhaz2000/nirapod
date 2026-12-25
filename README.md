# Nirapod — নিরাপদ

**Your Health, Our Priority · আপনার স্বাস্থ্য, আমাদের অগ্রাধিকার**

Nirapod is a free, bilingual (Bangla + English), mobile-first web app (PWA) for people in Bangladesh.
One camera screen, four protections:

| Module | What it does | Status |
|---|---|---|
| **Emergency Support** | Tap-to-select danger signs (chest pain, FAST stroke signs, breathing, unconsciousness, bleeding, low blood sugar) → full-screen alert with one-tap 999, share location, nearby hospitals | ✅ built |
| **Medicine Safety** | Scan a medicine pack (on-device OCR) → what it is, expiry, suspicious signs, cheaper same-generic brands. Explain a printed lab report and a prescription together: double doses, interactions, allergy / pregnancy flags, plain-language explanation. **Prescription reading (printed and handwritten) is Beta** — it may not read every prescription; every line must be checked and edited | ✅ built (prescription reading: Beta) |
| **Diabetes Companion** | Plate photo → on-device food recognition (16 Bangladeshi foods) → one-tap portion check → green / amber / red signal, personalised from 2-hour glucose readings. Full care: meal / walk / medicine / check-up reminders, glucose charts, printable doctor report, family mode, weekly summary | ✅ built (7-week trial, then a Premium stub; sugar entry and low-sugar help always free) |
| **Private Skin Screening** | Skin photo → scabies likelihood with confidence and heatmap, on the phone only → home care / see a doctor soon / go to hospital now | ✅ built (research-prototype model, see About → Data credits) |
| **Family Plan** | Pair a child's phone with the parent's (QR / link / 6-digit code, parent approves), daily “I'm fine today” check-in, emergency alerts to family when the parent taps 999 or saves a low sugar reading (with location if the parent turns it on). End-to-end encrypted relay | ✅ steps 1–2 built: pairing, check-in, emergency alerts, voice reminders (child records ≤ 20 s, parent's phone plays it daily), pills-in-hand refill alerts on both phones (“Order” is only “Coming soon”), monthly summary (numbers only). Premium is a stub — demo mode unlocks it; emergency alerts are free. ✅ step 3: opt-in Telegram alert via n8n (free; plain text, off by default). ✅ step 4: remote setup (the child proposes a reminder time for a saved medicine or simple mode on/off; the parent accepts on their own phone; dose text never edited), simple mode (large text and buttons, read-aloud only where the phone has a voice for the language), plate sharing (food names + signal colour, optional photo ≤ 640 px JPEG; the child reacts with 1 of 4 emoji + a preset message). ⏳ after-visit summary. 🗓️ SMS alerts planned (“Coming soon” in the app) |

Built for the International AI Builders Congress 2026 (Idea to Unicorn track, HealthSphere AI). Project guide and
rules: [`CLAUDE.md`](CLAUDE.md). Model training on Kaggle: [`KAGGLE.md`](KAGGLE.md), [`notebooks/`](notebooks/).

> Nirapod gives guidance only. It does not diagnose and does not replace a doctor. In an emergency, call **999**.

---

## Run locally

Requirements: **Node.js 22** and npm.

```bash
npm install                  # also copies OCR + ONNX Runtime files into public/tesseract and public/ort
npm run build:data           # downloads the medicine data and builds data/build/medicines.sqlite
cp .env.example .env.local   # optional: AI keys (see below)
npm run dev                  # http://localhost:3000 → /bn
```

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server (the service worker only runs in production) |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests (`tests/unit`) |
| `npm run test:e2e` | Playwright flows on a phone-sized screen (`tests/e2e`; run `npm run build:data` and `npm run build` first) |
| `npm run fetch:data` | Download the medicine data (pinned GitHub commit) into `data/raw/medicines/` |
| `npm run build:data` | Build `data/build/medicines.sqlite` (fetches the raw files if missing) |

**Demo mode** (Settings → Demo mode) adds sample medicine packs, a sample lab report, a sample prescription and, in
the Diabetes Companion, a demo profile with two weeks of sample glucose, meal and medicine data, so every flow can be
shown on stage without real data or an API key. Demo plate photos go in `public/samples/plate-1.jpg` and
`plate-2.jpg`; their buttons appear only when the files exist.

## Medicine pack scan: how it reads a pack

1. **On the phone (always available, offline):** the photo is straightened and contrast-boosted, then read with
   tesseract.js (English + Bangla, files self-hosted under `public/tesseract/`). If the first pass misses the expiry
   date or the name (shadows, a dim or tilted photo, a small internet image), the phone reads it once more on a
   binarized copy (local threshold, whole-row layout) and combines both passes.
2. **Brand:** every printed line, largest first, is matched against the medicine database (exact names first, then
   small OCR slips) and cross-checked with the printed generic, strength, form and maker.
3. **Dates:** labelled dates only (`EXP 04/2028`, `Exp: APR 2028`, `Exp. Date 04-28`, `MFG. DATE  EXP. DATE` header
   rows, Bangla labels). MFG is never taken as EXP.
4. **AI reading (optional, after consent):** with an LLM key, the user may let the AI read the photo. It gets at most
   28 s in total (each model 15 s, then the next of `GEMINI_FALLBACK_MODELS`); if it is busy or slow, the app says so
   and reads the pack on the phone instead.
5. A blurred or too-small photo that cannot be read gets a clear message asking for a closer, sharper photo of the
   name and expiry date.

Test fixtures for this path are in `tests/fixtures/packs/` (`scripts/generate-pack-fixtures.ts` draws the
photo-like Napa / Seclo / Comet ones; no real pack artwork is copied).

**Prescription reading (printed and handwritten) is Beta.** It may not read every prescription; every line is shown
for the user to check and edit before it is used (rule 7).

## Environment variables

All are **optional** and **server-only** (never prefixed with `NEXT_PUBLIC_`). Without them everything still
works: medicine names are typed with autocomplete from the local medicine database (brand and generic, Latin or
Bangla script), a printed prescription can be read on the phone and matched to the closest medicine names
("Metfrmin" → Metformin), and explanations use the built-in template. Every suggestion is confirmed by the user.

| Variable | Used by | Purpose |
|---|---|---|
| `LLM_PROVIDER` | `/api/handwriting`, `/api/explain` | `anthropic` or `gemini`: which provider to use when both are set up |
| `ANTHROPIC_API_KEY` | same | Anthropic API key |
| `ANTHROPIC_MODEL` | same | Anthropic model id (no model name is hard-coded) |
| `GEMINI_API_KEY` | same | Google Gemini API key (Google AI Studio) |
| `GEMINI_MODEL` | same | Gemini model id, e.g. a current Flash model from AI Studio (no model name is hard-coded) |
| `GEMINI_FALLBACK_MODELS` | same + assistant | Optional, comma-separated Gemini model ids. When the main model answers 503 (overloaded) or 429 (rate limit), the next one is tried in order (at most 3); if all fail, the template answer is used |

**Which provider is used** (`lib/server/llm-select.ts`): a provider counts only when both its key and its model
are set. `LLM_PROVIDER` picks one of the configured providers; if it names one that is not configured, or is not
set, the configured one is used (Anthropic first if both are). The About page and the medicine page show the
provider's name (never the key or model). Both providers get exactly the same input and the same checks:
the prescription header is cropped and text is redacted before sending, the user agrees in a consent note before a
photo is sent, every line read is confirmed by the user (rule 7), and `/api/explain` output that adds any medicine,
number, dose advice or diagnosis is replaced by the template (rule 8).

**Medicine packs** (`/api/pack/read`, then `/api/medicines/identify`): after a consent note, the pack photo is read
by the same provider (JSON only: brand, generic, strength, form, manufacturer, expiry and manufacturing dates, batch,
DAR number and the exact text seen). Without a key or internet, the pack is read on the phone with tesseract.js.
Either way the answer is verified against the medicine database (`lib/medicine/identify.ts`): brand first (two-word
brands such as "No Pain" are also matched without spaces), then generic and salt, strength, dosage form and
manufacturer; a candidate that contradicts the pack loses. Strong match → the medicine; weak → the user chooses from
the top 3 or types the name; none → "not in our medicine list", with the expiry check still shown. Dates are taken
only next to an EXP / MFG label; thresholds are in `config/expiry.ts` and `config/pack-identify.ts`.

**Checking the AI setup:** open `/api/llm/health` on the deployed site. It makes one tiny real call to the
configured provider and returns `ok: true`, or the exact error (`missing_key`, `missing_model`, `invalid_key`,
`invalid_model`, `quota`, `permission`, `network`, `timeout`) with advice, the model IDs the key can use (`models`,
from Gemini `models.list`) and suggested ones (`suggested`). It never returns the key; results are cached for 30 s.
Set `HEALTH_TOKEN` to require `?token=…`. Gemini keys may start with `AIza` or `AQ.`; both are sent in the
`x-goog-api-key` header. Every AI failure is logged on the server as `[llm] <operation> via <provider> failed: <kind>`
(see the Vercel function logs) and the user is told "AI reading unavailable right now — read on the phone instead".

**Nirapod Assistant** (`/assistant`, `POST /api/assistant`): a chat in Bangla and English. Each question goes
through, in order: deterministic safety rules (danger signs or low sugar → the Emergency 999 card first; dose, start /
stop / change, diagnosis and "is it fake?" questions refused), a plan by the language model (intent and medicine names
only — it never answers), our tools (medicine database search, exact-match alternatives, duplicate generics, expiry
check, report explanation from `lib/explain`), Google Search grounding for general information (Gemini only, always
with source links; the database wins), and a composed answer that is validated (no dose advice, no diagnosis, no
"fake/genuine", no medicine names outside the results) or replaced by a deterministic answer. Photos (pack,
prescription, lab report — never skin) use the same pipelines and consent note as the scan screens; prescription
lines must be confirmed; reports are read on the phone. Chat history is in IndexedDB on the phone with a Clear button.
Without a key it answers from the database only and links to the scan screens. E2E tests for the AI paths run a second
app server against a local mock of the Gemini API (`tests/e2e/mock-gemini.mjs`, `LLM_TEST_GEMINI_BASE_URL`).

**Privacy note on Gemini:** on Google's free (unpaid) tier, Google may use submitted content to improve its
products and human reviewers may read it. For real patient data, use a paid (billing-enabled) Gemini project, or
Anthropic, under terms that do not use API data for training.

## Nirapod MCP server

A read-only Model Context Protocol server exposes the verified reference data (medicine search, exact-match
alternatives, duplicate generics, FoodNetBD carbohydrates, expiry check, and the safety rules) to any AI assistant:
`npm run --silent mcp` (stdio) or `POST /api/mcp` (stateless Streamable HTTP on the deployed app). No user data.
Two more read-only servers: **Nirapod Emergency MCP** (`npm run --silent mcp:emergency`, `/api/mcp/emergency`) and
**Nirapod Lab Report MCP** (`npm run --silent mcp:lab`, `/api/mcp/lab`). See [mcp/README.md](mcp/README.md).

## Family Plan relay (optional)

Without these variables the Family Plan page says “Family sharing is not connected yet” and everything else works
(demo mode still shows the full flow with two simulated phones in one browser). All are server-only.

| Variable | Purpose |
|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis (names set by Vercel's Upstash integration). `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` also work |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Web Push keys (`npx web-push generate-vapid-keys`) |
| `VAPID_SUBJECT` | Contact for push services, e.g. `mailto:you@example.com` |

How it works (`lib/family/`, `app/api/family/[action]`): the parent's phone creates a random 256-bit AES-GCM family
key (WebCrypto) and a family id. The join link is `…/family/join#k=<key>&f=<familyId>`; the key is in the URL fragment,
which browsers never send to a server. The 6-digit code is only a meeting point on the relay (a
hash of it): each phone makes a fresh ECDH P-256 key pair, the relay passes the public keys, and the invite travels
sealed with the HKDF key of the shared secret. Both phones show a 4-digit number made from both public keys (it
matches only without a man in the middle). The code works once, for 10 minutes; 5 wrong codes lock that phone for 10
minutes (and a cap across all phones stops spread-out guessing). The parent approves each phone on their own phone (at most 5
phones per family); removing a phone rotates the family key and re-shares it with the remaining phones (ECDH P-256
per phone). Every item has a fresh 96-bit IV and associated data `familyId|type|version`. The relay stores only the
family id, SHA-256 hashes of device tokens, push subscriptions and ciphertext items (7-day TTL, deleted as soon as
every recipient has them); no names, no plain health data, no IP logs; requests are rate-limited per device. Push
messages say only “new item” (or “urgent”); the phone fetches and decrypts. On iPhone, notifications need the app
added to the Home Screen (iOS 16.4+); while the app is open it also checks every 10 s. “Leave family” and
“Delete all my data” delete this phone's relay records. Timing defaults are in `config/family.ts`.

Step 2 items, all sealed with the family key like the rest:

- **Voice reminders** (`voice`, audio limit 600 KB): a child records up to 20 s (MediaRecorder: webm/opus, or
  mp4/aac on iPhone), picks a daily time and a label (medicine, sugar test, meal, walk, general) and sends it to the
  parent's phone only. The parent's phone keeps the clip in IndexedDB (`voices` table) and plays it at that time while
  Nirapod is open; if playback fails it plays the normal reminder sound, and a banner offers “Play”. The parent can
  play, switch off or delete each one; the child can remove it (`voice-del`).
- **Refill alerts** (`refill`): in My medicines the parent enters the pills in hand and pills per dose; every dose
  marked taken lowers the count (un-marking gives it back). When the pills last `REFILL_WARNING_DAYS` (default 5,
  `config/refill.ts`) or fewer, the parent's phone warns and the family's phones get “Amma's Comet 500 mg: about
  5 days left” — medicine name, strength and days only. “Order” shows “Coming soon”: no ordering, no payment.
- **Monthly summary** (`summary`): built on the parent's phone from its own data for this month so far — days with a
  check-in, average glucose (stored in mmol/L, shown in each phone's unit), number of readings below 3.9 mmol/L and
  doses marked taken — and shared on request. Numbers only; the only advice is “Show this to your doctor”.

Step 4 items (Premium; demo mode unlocks them), sealed the same way:

- **Remote setup** (`meds`, `proposal`, `proposal-result`): the parent's phone shares the list of its active saved
  medicines (name, strength, dose text as written, reminder times) whenever it changes. A child proposes either
  *moving one existing reminder time* of one of those medicines (or the first time for a medicine that has none), or
  simple mode on/off. A proposal carries no dose text — any extra field is dropped on arrival
  (`lib/family/remote.ts`). The parent's phone lists each proposal with **Accept / Decline**; only Accept changes
  anything, and it re-reads the medicine from the parent's own database and updates **only its reminder times**
  (`reminderChange`): no dose is added or removed, brand / strength / dose text are never edited. If the medicine
  changed meanwhile, nothing is applied and the child sees “not applied”.
- **Simple mode** (Settings, or an accepted proposal): the whole app is drawn at 125 % (text, buttons, tap targets).
  A “Read aloud” button (speechSynthesis) appears on banners, proposals and shared plates **only if the phone has a
  voice for the app's language** — for Bangla a `bn-*` voice; an English voice never reads Bangla (`lib/a11y/speech.ts`).
- **Plate sharing** (`plate`, media limit; `reaction`): after a plate scan on the parent's own phone, “Share with
  family” sends the food names, the signal colour and the time; the photo only if the parent ticks “Include the
  photo”, redrawn at most 640 px and re-encoded as JPEG ≤ 300 KB (`PLATE_PHOTO_MAX_*` in `config/family.ts`; redrawing
  also drops EXIF / location). Food photos only: there is no share button on the skin page, and skin code never imports
  the family code (both tested). A child reacts with one of 4 emoji (👏 ❤️ 💪 🙂) and one of 4 preset kind messages —
  no free text, no food or medicine advice.

## Telegram alert (optional, opt-in): direct mode or n8n

A separate switch, “Also alert on Telegram”, off by default. When the user taps Call 999 or saves a sugar reading
below 3.9 mmol/L, up to 3 family members also get a Telegram message. **It is not end-to-end encrypted by Nirapod:** it
passes through n8n and Telegram as plain text, and the app says so next to the switch. The message carries only
`event` (`low_sugar` | `emergency_999`), `displayName` (typed by the user, redacted with `lib/privacy/redact.ts`),
`chatIds` (≤ 3), `time`, `locationUrl` (only if the user turned location on) and `locale` — never a glucose value, a
medicine or a diagnosis. It is free (rule 11).

**Direct mode (recommended, no n8n needed).** When `TELEGRAM_BOT_TOKEN` is set, the server sends alerts itself with
the Telegram Bot API `sendMessage`, and Telegram posts `/start <code>` and `/stop` to
`POST /api/family/telegram/webhook`. Every webhook call must carry `X-Telegram-Bot-Api-Secret-Token` equal to
`TELEGRAM_WEBHOOK_SECRET` (set once with `setWebhook`'s `secret_token`); otherwise it is refused with 401. Same fields,
redaction, one-time 10-minute link codes and rate limits as the n8n mode. Direct mode wins when both are configured.

| Variable | Purpose |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Bot token from @BotFather (server only) |
| `TELEGRAM_WEBHOOK_SECRET` | 16–256 characters of `A–Z a–z 0–9 _ -`; the same value goes into `setWebhook?secret_token=` |
| `TELEGRAM_BOT_USERNAME` | Optional in direct mode (asked from Telegram's `getMe` when missing) |

Register the webhook once (open in a browser; placeholders, never commit real values):
`https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<your-domain>/api/family/telegram/webhook&secret_token=<TELEGRAM_WEBHOOK_SECRET>`

**n8n mode.**

| Variable | Purpose |
|---|---|
| `N8N_WEBHOOK_URL` | Production URL of the “Nirapod — Telegram alert” n8n workflow |
| `N8N_WEBHOOK_SECRET` | Shared secret for HMAC-SHA256 signatures, both directions |
| `TELEGRAM_BOT_USERNAME` | The bot's username without `@` (for `https://t.me/<bot>?start=<code>`) |

It also needs the Family Plan's Upstash Redis (link codes and rate limits). Without these the app shows
“Telegram alert not connected” and the routes answer 503.

- **Linking:** the phone asks `POST /api/family/telegram/code` for a random one-time code (stored only as a SHA-256
  hash, with the name to greet, for 10 minutes) and shows `https://t.me/<bot>?start=<code>` as a link and QR. The n8n
  link workflow receives `/start <code>` and calls `POST /api/family/telegram/link` (signed) with
  `{ code, chatId, firstName }`; the route keeps the chat id under the code (one use, ≤ 10 minutes). The phone polls
  `POST /api/family/telegram/check`, stores the chat id in IndexedDB, and the server deletes the entry. The bot
  replies “আপনি এখন <displayName>-এর Nirapod সতর্কবার্তা পাবেন।” Remove = delete from the phone; `/stop` tells the
  person to block the bot (Telegram then delivers nothing). Telegram only messages people who pressed Start.
- **Alert:** `POST /api/family/alert` (zod-validated, strict — any other field is refused) is forwarded to
  `N8N_WEBHOOK_URL` with `X-Nirapod-Timestamp` and `X-Nirapod-Signature` = HMAC-SHA256(`timestamp + "." + raw body`).
  n8n rejects requests older than 5 minutes; so does Nirapod for requests from n8n. Rate limits: 3 per phone per hour,
  1 per event per 10 minutes. Nothing is stored.
- **n8n setup (in Bangla, for beginners):** [`n8n/README.md`](n8n/README.md). The workflows are
  `n8n/telegram-alert.workflow.json` and `n8n/telegram-link.workflow.json`, built from the tested Code node scripts in
  `n8n/code/` by `python scripts/build-n8n-workflows.py`. They contain no secrets.

## Roadmap

- **SMS alerts** — planned. The app shows a disabled “SMS alert — শিগগিরই আসছে / Coming soon” option; there is no SMS
  code or SMS environment variable yet.
- Family Plan: after-visit summary (what changed after a new prescription) — still a preview.

## Deploying (Vercel)

- `vercel.json` sets the build command to `npm run build:data && npm run build`, so the medicine database is
  built on every deploy (Vercel builds have internet access; the raw files come from a pinned GitHub commit).
- `next.config.ts` ships `data/build/*.sqlite` with every API route (better-sqlite3, Node runtime).
- Models in `public/models/` are static files served by Vercel's CDN, not by functions. Weights are requested as
  `food_seg.onnx?v=<version>` and cached for a year (`immutable`); the `.json` metadata is always revalidated, so
  bumping `version` in the json rolls out a new model at once. The app shows the model size, downloads it on tap with
  a progress bar, and keeps it for offline use.
- Node version: `22.x` (`package.json` → `engines`).

## Datasets, models and licences

| What | Source | Licence | In this repo? |
|---|---|---|---|
| Medicine database (brands, generics, prices, pregnancy categories) | [WSAyan/medicinedb](https://github.com/WSAyan/medicinedb), commit `a3863e9` (last updated 2021-09; prices are approximate and old) | MIT © 2021 Wahid Sadique Ayan | No — fetched at build time (`data/raw/` is git-ignored) |
| Food images for `food_seg` | PUST Cafeteria Food Image Dataset, Mendeley Data v2, DOI [10.17632/fn6yhzjz83.2](https://doi.org/10.17632/fn6yhzjz83.2) | **To confirm** on the Mendeley page | No — trained on Kaggle |
| Food nutrition | FoodNetBD (bilingual, disease-annotated nutrition table, 600 foods); mapping of the 16 model classes in `config/food-class-map.csv` | CC BY 4.0 (attribution shown in the app) | Yes — `data/raw/nutrition/FoodNetBD.csv` → `data/build/nutrition.sqlite` |
| Food segmentation model `public/models/food_seg.onnx` | Ultralytics YOLO11n-seg fine-tuned in [`notebooks/food_seg.ipynb`](notebooks/food_seg.ipynb): mask mAP50 0.867, mAP50-95 0.764 on 108 test images, 16 classes | **AGPL-3.0** (Ultralytics code and weights); a closed-source product needs an Ultralytics Enterprise licence | Yes (11.7 MB) |
| OCR language data (eng, ben) | `@tesseract.js-data`, tessdata 4.0.0_best_int | Apache-2.0 | No — copied from `node_modules` |
| ONNX Runtime Web | `onnxruntime-web` | MIT | No — copied from `node_modules` |
| Bangla font | Hind Siliguri (`@fontsource/hind-siliguri`) | SIL OFL 1.1 | No — npm |

Details, citations and notes on each dataset: [`notebooks/README.md`](notebooks/README.md).
Sample images in `public/samples/` are generated by scripts in `scripts/`; all names on them are fictional.

## Safety rules (from CLAUDE.md)

Every rule has tests in `tests/`.

1. **Guide, never diagnose** — copy says "possible" / "may"; tests reject "you have X" in all messages and AI text.
2. **Never call a medicine fake or genuine** — only "N suspicious signs found: …" or "No suspicious signs found".
3. **Never advise stopping, starting or changing a medicine or insulin dose** — "Ask your doctor or pharmacist; do not stop on your own."
4. **The doctor's written diagnosis overrides any AI guess** — shown first, as written.
5. **Uncertainty is shown** — every model output has a confidence; below the model's `min_confidence`: "Not sure — please see a doctor".
6. **Low blood sugar first** — glucose below 3.9 mmol/L (70 mg/dL) shows emergency guidance, never "eat less".
7. **Handwriting must be confirmed** — every line read from a handwritten prescription is confirmed or edited before use.
8. **The LLM only rephrases verified facts** — `/api/explain` gets structured results only; any medicine name or number not in the input, dose advice or diagnosis → template explanation.
9. **Privacy** — skin photos never leave the phone; prescription photos have their header cropped off; text is redacted (`lib/privacy/redact.ts`) before every server call; nothing is stored on the server, except for the Family Plan: Family Plan is opt-in. Shared items are encrypted on the phone with a family key that the server never sees. The server holds only ciphertext, deleted after 7 days or once every paired device has received it. Skin photos are never shared. Telegram alerts (opt-in, separate switch) are the only plain-text exception and contain only the fields listed in the alert section. Personal data stays in IndexedDB and "Delete all my data" wipes it (and this phone's Family Plan records on the relay).
10. **Cheaper alternatives** match generic, strength and dosage form exactly, with "Confirm with your pharmacist".
11. **Emergency is free and one tap away on every screen.**
12. **Clinical thresholds live in `config/`**, each marked "needs clinician review" (or pharmacist / nutritionist review):
    `glucose.ts`, `glucose-targets.ts`, `meal-signal.ts`, `checkups.ts`, `report-ranges.ts`, `interactions.ts`,
    `allergy-groups.ts`, `medicine-test-links.ts`, `medicine-checks.ts`, `danger-signs.ts`, `portion.ts`,
    `food-class-map.csv`, `skin-warning-signs.ts`, `family.ts`, `refill.ts`.

## Project layout

```
app/[locale]/   pages (bn default, en)        app/api/      route handlers (Node runtime)
components/     UI                            config/       thresholds and curated lists (reviewed by clinicians)
lib/ai          on-device models               lib/ocr       tesseract.js + parsers (expiry, batch, price, reports)
lib/rules       deterministic safety rules     lib/explain   template, input check, AI output validator
lib/privacy     redaction                      lib/store     IndexedDB (dexie)
lib/family      Family Plan: crypto, relay, client
lib/telegram    Telegram alert: HMAC signing, link codes, alert schema   n8n/   n8n workflows + Bangla setup guide
messages/       bn.json, en.json              notebooks/    Kaggle training notebooks
scripts/        data build, sample images      tests/        Vitest + Playwright
```


---

## Copyright & Licensing

**© 2026 Md. Minhazur Rahman Mim. All Rights Reserved.**

Nirapod is an original project developed for the International AI Builders Congress 2026.

The original source code, application architecture, UI/UX design, project-specific implementations, documentation, and other original materials developed for Nirapod are protected by copyright.

No permission is granted to copy, reproduce, redistribute, modify, or commercially use these original materials without prior written permission from the copyright owner.

**Public Repository Notice:** This repository is publicly available for viewing, evaluation, and demonstration purposes only. Public availability does not grant permission to reuse or redistribute the original project materials.

**Third-Party Materials:** Third-party libraries, datasets, fonts, models, and other external resources remain subject to their respective licenses and copyrights. Their original license terms take precedence. Please refer to the *Datasets, Models and Licences* section above for details.

For permission, collaboration, or licensing inquiries, please contact the project owner.

**Project:** Nirapod — নিরাপদ  
**Tagline:** Your Health, Our Priority.
