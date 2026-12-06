# SMC_ICT_BB_v9_5  (Cloudflare Worker + GitHub + Telegram)

XAUUSD ও BTCUSD-এর জন্য নিজে নিজে Telegram-এ পাঠায়:
- **Trading signal** (Pullback / Breakout / Fake-breakout fade) — Entry, SL, TP1-TP3, SL-lock ladder
- **Fake breakout সতর্কতা** + Bull/Bear trap
- **News** (Gold, Bitcoin, Fed/USD) — শিরোনাম + লিংক
- **Economic Calendar** — আজকের digest (06:00 BDT), ইভেন্টের ৬০ ও ১৫ মিনিট আগে ও প্রকাশের সময় alert
- **Market Pulse** — প্রতি ঘণ্টায় দাম, trend, RSI, ATR, পরবর্তী ইভেন্ট
- **MT5 EA-র জন্য endpoint** — বড় news-এর আগে-পরে EA `pause`

## Commands (আপনার chat থেকে)
`/xau` `/btc` `/bias` `/calendar` `/news` `/pulse` `/status`

## Setup (একবারই)
1. **Telegram:** @BotFather → `/newbot` → token নিন। বটকে একটা message দিন, তারপর chat id বের করুন (`https://api.telegram.org/bot<TOKEN>/getUpdates`)।
2. **GitHub:** নতুন private repo বানিয়ে এই ফোল্ডারের সব ফাইল push করুন।
3. **Cloudflare:** API Token বানান (template: *Edit Cloudflare Workers*), Account ID কপি করুন।
4. **KV:** `npx wrangler kv namespace create STATE` → যে `id` আসবে `wrangler.toml`-এ `PASTE_KV_NAMESPACE_ID_HERE`-এর জায়গায় বসান।
5. **GitHub → Settings → Secrets → Actions:** যোগ করুন
   `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `WEBHOOK_SECRET`, **`EA_TOKEN`** (দুটোই যেকোনো লম্বা র‍্যান্ডম অক্ষর; EA_TOKEN ছাড়া MT5 ডেটা 403 পায়)।
6. `main`-এ push করলেই GitHub Actions deploy করবে (Actions ট্যাবে দেখুন)।
7. **Commands চালু করতে (একবার):**
   `curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://xau-btc-signals-bot.<আপনার-subdomain>.workers.dev/tg/<WEBHOOK_SECRET>"`
8. **XAU-র ভালো ডেটার জন্য (ঐচ্ছিক):** twelvedata.com থেকে free key নিয়ে `npx wrangler secret put TWELVEDATA_KEY`।
   না দিলে XAUT-USDT (tokenized gold) proxy ব্যবহার হবে — দাম spot XAUUSD থেকে সামান্য আলাদা হতে পারে।

## MT5 EA-র সঙ্গে জোড়া (ঐচ্ছিক)
- `InpUseWorkerConfig = true`, `InpWorkerUrl = https://xau-btc-signals-bot.<subdomain>.workers.dev/`
- নিরাপত্তার জন্য `npx wrangler secret put EA_TOKEN` দিন, তারপর `InpWorkerUrl = https://…workers.dev/?t=<EA_TOKEN>`
- `InpGithubUrl = https://raw.githubusercontent.com/<user>/<repo>/main/version.txt`
- Tools → Options → Expert Advisors → Allow WebRequest-এ দুটো URL যোগ করুন।

## Exness ডেটা (৯২%) — কীভাবে
Exness-এর কোনো public market-data API নেই; Personal Area-র "Trading signals" (Trading Central) লগইন-সুরক্ষিত — স্ক্র্যাপ করা হয় না।
Exness-এর আসল ফিড হলো আপনার MT5 টার্মিনাল। EA প্রতি ৫ মিনিটে (নতুন M5 bar-এ) Exness-এর candle `POST /ingest`-এ পাঠায়; বট সেটাকে ৯২% ওজন দেয়, বাকি ৮% OKX/TwelveData।
1. `npx wrangler secret put EA_TOKEN` (ingest-এর জন্য বাধ্যতামূলক)
2. EA (v9.4): `InpPushToWorker=true`, `InpIngestUrl=https://xau-btc-signals-bot.<subdomain>.workers.dev/ingest?t=<EA_TOKEN>`
3. Tools → Options → Expert Advisors → Allow WebRequest-এ Worker URL যোগ করুন
4. Telegram-এ `/status` দিলে Exness ফিড কত মিনিট আগের দেখাবে; `/summary` দিলে বাংলা মার্কেট সামারি।
ওজন বদলাতে `wrangler.toml`-এ `EXNESS_WEIGHT`। Exness ফিড ১৫ মিনিটের বেশি পুরনো হলে বট সতর্ক করে বাহ্যিক ডেটায় ফিরে যায়।
(KV Free plan-এ দিনে ১০০০ write সীমা: ২টি symbol × প্রতি ৫ মিনিট ≈ ৫৭৬ write — অন্য কাজসহ সীমার কাছাকাছি।)

## Telegram কমান্ড জবাব না দিলে (v1.2)
1. ব্রাউজারে খুলুন: `https://xau-btc-signals-bot.<subdomain>.workers.dev/health?k=<WEBHOOK_SECRET>`
   — কোন secret সেট আছে (true/false) এবং Telegram webhook ঠিক আছে কিনা দেখায়; `problem` লাইনে কারণ লেখা থাকে।
2. `webhook.registered=false` বা `pointsToThisWorker=false` হলে খুলুন:
   `https://xau-btc-signals-bot.<subdomain>.workers.dev/setwebhook?k=<WEBHOOK_SECRET>`
   — এটি webhook নিজে নিবন্ধন করে এবং Telegram-এর `/` মেনুতে কমান্ডগুলো বসায় (আগের curl ধাপ আর লাগে না)।
3. বট এখন চুপ থাকে না: অনুমোদিত নয় এমন chat থেকে `/` কমান্ড দিলে সে নিজের chat id জানায় (এটাই `TELEGRAM_CHAT_ID` হবে);
   ডেটা না পেলে বা কোনো error হলে কারণসহ জবাব দেয়; Telegram HTML parse error হলে plain text-এ আবার পাঠায়।
4. গ্রুপে ব্যবহার করলে `TELEGRAM_CHAT_ID` গ্রুপের id (ঋণাত্মক সংখ্যা) হতে হবে।

## MT5 থেকে ডেটা না এলে (চেকলিস্ট)
1. ব্রাউজারে `/health?k=<WEBHOOK_SECRET>` খুলুন → `secrets.EA_TOKEN` অবশ্যই `true`, আর `exnessFeed` XAU/BTC কত মিনিট আগের দেখাবে।
2. MT5: Tools → Options → Expert Advisors → **Allow WebRequest for listed URL** টিক দিন ও `https://xau-btc-signals-bot.<subdomain>.workers.dev` যোগ করুন (শুধু origin, `/ingest` ছাড়া)।
3. দুই EA-তেই `InpPushToWorker=true` ও `InpIngestUrl=https://…workers.dev/ingest?t=<EA_TOKEN>`; AutoTrading ও চার্টের কোণে হাসিমুখ চালু।
4. MT5 → Toolbox → Experts ট্যাবে `DATA PUSH` লাইন দেখুন — কারণ সরাসরি লেখা থাকে (4060 = URL allow করা নেই, 403 = token মেলেনি)।

## Trend Bias (`/bias`)
EA (v9.5) প্রতি `InpPushEveryMin` মিনিটে Max TF + M5/M15/H1/H4-এর Bullish/Bearish % এবং DXY/XAU/BTC-র দিক Worker-এ পাঠায় (`InpPushToWorker=true` লাগবে);
`/bias` কমান্ড সর্বশেষ টেবিল দেখায়। EA নিজেও চাইলে (`InpTgBias`) নির্দিষ্ট সময় পরপর ও Max-TF দিক বদলালে Telegram-এ পাঠায়।

## Test
`npm test` — offline smoke test (নেটওয়ার্ক লাগে না)।

## সীমাবদ্ধতা (সৎভাবে)
- Signal হলো নিয়মভিত্তিক সূচকের হিসাব (EMA/RSI/ADX/ATR) — **লাভের নিশ্চয়তা নেই**। আর্থিক পরামর্শ নয়।
- Calendar: `nfs.faireconomy.media` (ForexFactory-ভিত্তিক, অনানুষ্ঠানিক feed) — বন্ধ বা বদলে যেতে পারে। Actual মান নেই, শুধু Forecast/Previous।
- News: Google News RSS — শুধু শিরোনাম ও লিংক পাঠানো হয়।
- OKX/Kraken/TwelveData-র rate limit বা IP block হলে ডেটা আসবে না; Journal-এ (`npx wrangler tail`) দেখুন।
- Cloudflare Free plan-এ CPU সময় কম (10ms)। "Exceeded CPU" error এলে Workers Paid ($5/মাস) লাগতে পারে।
- Cron প্রতি ৫ মিনিটে চলে, তাই signal সর্বোচ্চ ~৫ মিনিট দেরিতে আসতে পারে।
- Token/key কখনো repo-তে বা স্ক্রিনশটে দেবেন না।


## v1.4 সেটআপ (SMC_ICT_BB_v9_5)
- **Bot name:** SMC_ICT_BB_v9_5 (`BOT_NAME`) | **Timeframe:** M5 | **Interval:** ৫ মিনিট
- **KV binding:** `SMC_ICT_BB_v9_5_KV` (id `120e3eba295043fc81e94dc6c2490014`) — `wrangler.toml`-এ বসানো আছে।
- **Cron (UTC):** `*/5 * * * 1-5` → XAUUSD (সোম–শুক্র) | `*/5 * * * *` → BTCUSD (প্রতিদিন)
- **Lot:** XAUUSDc = 0.5, BTCUSDc = 1 → আসল lot EA-র `InpLotSize`-এ (দুই EA v9.5-এ বসানো ফাইল দেওয়া আছে)।
- **ডেটা সোর্স (ক্রম):** Exness (MT5, ৯২%) → XAU: Twelve Data → Massive (`C:XAUUSD`) → XAUT; BTC: OKX → Twelve Data → Massive (`X:BTCUSD`) → Kraken
- **API key (secret):** `npx wrangler secret put TWELVEDATA_KEY` ও `npx wrangler secret put MASSIVE_KEY` (বা Cloudflare Dashboard → Worker → Settings → Variables and Secrets)।
  - Twelve Data: https://twelvedata.com | Massive: https://massive.com (API: https://api.massive.com)

## Links
- Worker: https://smc-ict-bb-v9-5.monir75.workers.dev/
- EA data push: https://smc-ict-bb-v9-5.monir75.workers.dev/ingest?t=<EA_TOKEN>   (EA_TOKEN = Cloudflare secret; never commit it)
- Version file: https://raw.githubusercontent.com/ebeauty75/smc-ict-bb-v9-5/main/version.txt

## v9.5 ফাইল কাঠামো
| ফাইল | কাজ |
|---|---|
| `src/index.js` | রাউটার, সিগন্যাল বিশ্লেষণ (M5 + M15), news, calendar, cron |
| `src/telegram.js` | Telegram পাঠানো, webhook নিবন্ধন/মেরামত, কমান্ড গ্রহণ |
| `src/dashboard.js` | `/dashboard` (Telegram) + `GET /dashboard?k=<WEBHOOK_SECRET>` (HTML) |
| `src/diagnosis.js` | Auto diagnosis — প্রতি ৩০ মিনিটে চেক, webhook নিজে ঠিক করে, সমস্যা বদলালে Telegram alert |
| `src/updater.js` | Auto update check — GitHub `version.txt` দেখে নতুন ভার্সনের খবর দেয় (প্রতি ঘণ্টা) |
| `src/util.js` | সাধারণ helper + KV (`XauBTC_Analytics_KV`) |

## Telegram কমান্ড জবাব না দিলে (এক ধাপে)
1. Cloudflare → Worker `smc-ict-bb-v9-5` → Settings → Variables and Secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `WEBHOOK_SECRET`, `EA_TOKEN` আছে কিনা দেখুন।
2. ব্রাউজারে খুলুন: `https://smc-ict-bb-v9-5.monir75.workers.dev/setwebhook?k=<WEBHOOK_SECRET>` — webhook এই Worker-এ নিবন্ধিত হবে।
3. Telegram-এ `/diag` পাঠান। তারপর থেকে প্রতি ৩০ মিনিটে বট নিজেই webhook পরীক্ষা করে ঠিক করবে।

## কমান্ড
`/dashboard` `/diag` `/update` `/status` `/summary` `/xau` `/btc` `/bias` `/calendar` `/news`

## v9.5.1 — আপডেট (এই ভার্সনে কী ঠিক হয়েছে)
- **Market Condition** যোগ: `BULLISH / BEARISH / CHOPPY / SIDEWAYS / RANGE-BOUND` — `/summary`, `/dashboard`, `/xau`, `/btc`, ঘণ্টাভিত্তিক সামারি ও signal মেসেজে। CHOPPY হলে signal পাঠানো হয় না (EA-র মতোই)।
- **MT5 ড্যাশবোর্ডে** নতুন `MARKET COND` সারি (দুই EA-তেই)।
- **Webhook নিজে ঠিক হয়**: Worker URL ব্রাউজারে খুললেই আসল origin মনে রাখে ও ৩০ মিনিটে একবার webhook যাচাই/মেরামত করে (`PUBLIC_URL` ভুল হলেও কাজ করে)।
- Secret-এর শেষে ভুল করে space/newline থাকলে এখন নিজে trim হয়।
- `/help` ও `/start` যোগ; ঘণ্টার সামারি দু'বার যাওয়া বন্ধ।
- TwelveData / Massive API base URL এখন `wrangler.toml`-এ (`TWELVEDATA_URL`, `MASSIVE_URL`); key থাকবে Secret-এ (`TWELVEDATA_KEY`, `MASSIVE_KEY`)।
- `wrangler.toml`-এর অবৈধ `[observability.issues]` সরানো হয়েছে।

## GitHub-এ ফাইল না থাকলে
Repo-র রুটে ঠিক এই কাঠামো থাকতে হবে (`src/` ফোল্ডারসহ):
`src/index.js src/telegram.js src/dashboard.js src/diagnosis.js src/updater.js src/util.js src/market.js`, `wrangler.toml`, `package.json`, `version.txt`, `.github/workflows/deploy.yml`।
শুধু ফাইল আপলোড করলে `src/` ফোল্ডার বাদ পড়তে পারে — ZIP আনজিপ করে **ফোল্ডারসহ** সব push করুন।
