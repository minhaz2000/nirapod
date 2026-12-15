# Nirapod টেলিগ্রাম সতর্কবার্তা — n8n দিয়ে চালু করার সহজ নির্দেশিকা

এই ফোল্ডারে দুটি n8n workflow আছে:

| ফাইল | কাজ |
|---|---|
| `telegram-alert.workflow.json` | Nirapod থেকে সতর্কবার্তা (৯৯৯ চাপা বা কম সুগার) এলে স্বাক্ষর (HMAC) যাচাই করে, ৫ মিনিটের বেশি পুরনো হলে বাতিল করে, তারপর প্রতিটি টেলিগ্রাম চ্যাটে বাংলা/ইংরেজিতে বার্তা পাঠায়। |
| `telegram-link.workflow.json` | কেউ বটে `/start <কোড>` পাঠালে স্বাক্ষর করে Nirapod-কে জানায়, তারপর উত্তর দেয়: “আপনি এখন <নাম>-এর Nirapod সতর্কবার্তা পাবেন।” `/stop` পাঠালে কীভাবে পুরোপুরি বন্ধ করতে হয় তা জানায়। |

`code/` ফোল্ডারে Code node-এর স্ক্রিপ্টগুলো আলাদা করে রাখা আছে (টেস্টে এগুলোই চালানো হয়)। স্ক্রিপ্ট বদলালে চালান:
`python scripts/build-n8n-workflows.py` — তাহলে দুটি JSON আবার তৈরি হবে।

> ⚠️ গুরুত্বপূর্ণ: টেলিগ্রাম সতর্কবার্তা Nirapod এন্ড-টু-এন্ড এনক্রিপ্ট করে না। এটি সাধারণ লেখা হিসেবে n8n ও টেলিগ্রামের
> মধ্য দিয়ে যায়। তাই বার্তায় শুধু থাকে: কী হয়েছে (৯৯৯ বা কম সুগার), ব্যবহারকারীর লেখা নাম, সময়, আর (ব্যবহারকারী চালু
> করলে) ম্যাপ লিংক। কখনো সুগারের মান, ওষুধ বা রোগের নাম নয়। Nirapod-এর সার্ভার এগুলো জমা রাখে না।

> 🔒 কোনো গোপন কী (secret, token) কখনো এই রিপোজিটরিতে commit করবেন না। JSON-এ শুধু
> `REPLACE_WITH_N8N_WEBHOOK_SECRET` আর `https://YOUR-NIRAPOD-APP.vercel.app` লেখা আছে — এগুলো n8n-এর ভেতরে বদলাবেন।

---

## ধাপ ১ — @BotFather দিয়ে টেলিগ্রাম বট বানান

1. টেলিগ্রামে **@BotFather** খুঁজে খুলুন, `/newbot` পাঠান।
2. বটের একটি নাম দিন (যেমন `Nirapod Alerts`), তারপর একটি username দিন যা `bot` দিয়ে শেষ হয় (যেমন `nirapod_alert_bot`)।
3. BotFather একটি **token** দেবে (দেখতে `123456789:AA...`)। এটি গোপন রাখুন — কাউকে দেবেন না, কোথাও commit করবেন না।
4. username-টি মনে রাখুন (`@` ছাড়া), এটি হবে `TELEGRAM_BOT_USERNAME`।

## ধাপ ২ — n8n Cloud অ্যাকাউন্ট

1. <https://n8n.io> এ গিয়ে n8n Cloud-এ একটি অ্যাকাউন্ট খুলুন (নিজের সার্ভারে n8n চালালেও একই নিয়ম)।
2. একটি workspace খুলুন। ঠিকানাটি দেখতে হবে এমন: `https://<আপনার-নাম>.app.n8n.cloud`।

## ধাপ ৩ — টেলিগ্রাম credential যোগ করুন

1. n8n-এ বাম দিকে **Credentials → Add credential → Telegram API**।
2. **Access Token**-এ BotFather-এর token বসান। নাম দিন `Nirapod Telegram bot`। Save করুন।

## ধাপ ৪ — একটি গোপন কী (secret) বানান

এটি Nirapod আর n8n-এর মধ্যে স্বাক্ষরের জন্য। কম্পিউটারের টার্মিনালে চালান:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

যে লম্বা লেখাটি আসবে সেটিই আপনার secret। এটি দুই জায়গায় বসবে: Vercel-এ `N8N_WEBHOOK_SECRET` আর n8n-এর দুটি Code node-এ।

## ধাপ ৫ — workflow দুটি import করুন

1. n8n-এ **Workflows → Add workflow → ⋯ (উপরে ডানে) → Import from file**।
2. `telegram-alert.workflow.json` বেছে নিন। তারপর আবার একইভাবে `telegram-link.workflow.json`।
3. প্রতিটি workflow-এ:
   - **Code node** (“Verify and build messages” / “Parse command”) খুলুন। প্রথম দিকের লাইনে
     `const SECRET = 'REPLACE_WITH_N8N_WEBHOOK_SECRET';` — এখানে উদ্ধৃতিচিহ্নের ভেতরে ধাপ ৪-এর secret বসান।
   - **Telegram node**-গুলো (“Send to Telegram”, “Reply”, “Telegram Trigger”) খুলে credential হিসেবে
     `Nirapod Telegram bot` বেছে নিন।
4. শুধু link workflow-এ: **“Link in Nirapod”** (HTTP Request) node খুলে URL-এর
   `https://YOUR-NIRAPOD-APP.vercel.app` অংশটি আপনার আসল Vercel ঠিকানা দিয়ে বদলান
   (শেষে `/api/family/telegram/link` থাকবে)।
5. দুটি workflow-ই Save করুন।

## ধাপ ৬ — Activate করুন এবং webhook ঠিকানা নিন

1. প্রতিটি workflow-এর উপরে ডানে **Inactive → Active** করুন।
2. alert workflow-এর **Webhook** node খুলে **Production URL** কপি করুন। দেখতে এমন:
   `https://<আপনার-নাম>.app.n8n.cloud/webhook/nirapod-alert`। এটিই `N8N_WEBHOOK_URL`।
   (Test URL নয় — Production URL।)

## ধাপ ৭ — Vercel-এ env var যোগ করুন

Vercel → আপনার প্রজেক্ট → **Settings → Environment Variables**:

| নাম | মান |
|---|---|
| `N8N_WEBHOOK_URL` | ধাপ ৬-এর Production URL |
| `N8N_WEBHOOK_SECRET` | ধাপ ৪-এর secret (n8n-এর Code node-এ যা বসিয়েছেন, হুবহু একই) |
| `TELEGRAM_BOT_USERNAME` | বটের username, `@` ছাড়া (যেমন `nirapod_alert_bot`) |

এর সঙ্গে Family Plan-এর Upstash Redis (`KV_REST_API_URL` / `KV_REST_API_TOKEN`) লাগবে — এক-বারের লিংক কোড আর
রেট-লিমিট সেখানেই থাকে। যোগ করার পর **Redeploy** করুন। এগুলো না থাকলে অ্যাপ লিখবে “টেলিগ্রাম সতর্কবার্তা যুক্ত হয়নি”,
অ্যাপের বাকি সব আগের মতো চলবে।

## ধাপ ৮ — চালিয়ে দেখুন

1. বাবা-মায়ের ফোনে Nirapod → **পরিবার প্ল্যান → টেলিগ্রাম সতর্কবার্তা** → “টেলিগ্রামেও সতর্ক করুন” চালু করুন, নাম লিখে
   সংরক্ষণ করুন, তারপর “টেলিগ্রামে পরিবারের একজনকে যুক্ত করুন”।
2. যে লিংক/QR আসবে সেটি সন্তানের ফোনে খুলে টেলিগ্রামে **Start** চাপুন। বট উত্তর দেবে:
   “আপনি এখন <নাম>-এর Nirapod সতর্কবার্তা পাবেন।” বাবা-মায়ের ফোনে নামটি তালিকায় চলে আসবে।
3. সর্বোচ্চ ৩ জন যুক্ত করা যায়।

### মনে রাখবেন

- **টেলিগ্রাম শুধু তাঁদেরই বার্তা পাঠাতে দেয় যাঁরা বটে Start চেপেছেন।** Start না চাপলে কোনো বার্তা যাবে না।
- লিংক কোড একবারই কাজ করে, ১০ মিনিট পর্যন্ত। সার্ভার chat id শুধু ফোন সেটি নিয়ে নেওয়া পর্যন্ত (সর্বোচ্চ ১০ মিনিট) রাখে,
  তারপর মুছে ফেলে। chat id থাকে শুধু বাবা-মায়ের ফোনে (IndexedDB)।
- কাউকে সরাতে: বাবা-মায়ের ফোনে “সরান” চাপুন। সন্তান নিজে বন্ধ করতে চাইলে বটটি **Block** করুন — তখন টেলিগ্রাম আর কোনো
  বার্তা পৌঁছাবে না। `/stop` পাঠালে বট এটিই জানাবে।
- সীমা: একটি ফোন থেকে ঘণ্টায় সর্বোচ্চ ৩টি সতর্কবার্তা, আর একই ঘটনার (৯৯৯ বা কম সুগার) জন্য ১০ মিনিটে ১টি।
- স্বাক্ষর ৫ মিনিটের বেশি পুরনো হলে দুই দিকেই বাতিল হয় (কেউ পুরনো অনুরোধ আবার পাঠাতে পারবে না)।
- এসএমএস সতর্কবার্তা এখনো চালু হয়নি (“শিগগিরই আসছে”) — এর কোনো কোড বা env var নেই।

### সমস্যা হলে

| লক্ষণ | কী দেখবেন |
|---|---|
| অ্যাপে “টেলিগ্রাম সতর্কবার্তা যুক্ত হয়নি” | তিনটি env var আর Redis দেওয়া হয়েছে কি না, Redeploy হয়েছে কি না |
| বট উত্তর দেয় “এই লিংকটি আর কাজ করছে না” | ১০ মিনিট পার হয়েছে বা লিংক আগেই ব্যবহার হয়েছে; HTTP node-এর URL ঠিক আছে কি না; দুই জায়গায় secret হুবহু এক কি না |
| alert workflow-এর execution-এ `bad_signature` | Vercel আর n8n-এর secret আলাদা |
| `stale` | সার্ভারের ঘড়ি ৫ মিনিটের বেশি পিছিয়ে/এগিয়ে, বা পুরনো অনুরোধ |
| `secret_not_set` | Code node-এ `REPLACE_WITH_N8N_WEBHOOK_SECRET` বদলানো হয়নি |
