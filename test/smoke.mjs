// Offline smoke test: node test/smoke.mjs  (no network, mocked fetch)
import worker, { __t } from '../src/index.js';

function walk(n, start, drift, vol, tf, seed = 1) {
  let s = seed; const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const out = []; let p = start; const t0 = Date.now() - n * tf - (Date.now() % tf);
  for (let i = 0; i < n; i++) {
    const o = p, c = o + drift + (rnd() - 0.5) * vol, h = Math.max(o, c) + rnd() * vol * 0.4, l = Math.min(o, c) - rnd() * vol * 0.4;
    out.push({ t: t0 + i * tf, o, h, l, c, v: 100 + rnd() * 50 }); p = c;
  }
  return out;
}
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

// indicators
const c5 = walk(250, 3600, 0.05, 3, 300000), c15 = walk(120, 3600, 0.15, 6, 900000, 7);
const r = __t.analyze(c5, c15, true);
ok(r.info.price > 0 && isFinite(r.info.atr) && isFinite(r.info.rsi), 'analyze returns finite metrics ' + JSON.stringify({ trend: r.info.trend, rsi: +r.info.rsi.toFixed(1), atr: +r.info.atr.toFixed(2), adx: +r.info.adx.toFixed(1), note: r.info.note }));
ok(__t.rsiArr(c5.map(x => x.c)).every(x => x >= 0 && x <= 100), 'RSI within 0..100');

// force a pullback BUY: strong uptrend then dip then recovery candle
let up5 = walk(250, 3600, 0.2, 1.5, 300000, 3), up15 = walk(120, 3500, 0.8, 3, 900000, 5);
for (let i = 0; i < 6; i++) { const x = up5[up5.length - 7 + i]; x.c = x.o - 1.2; x.l = x.c - 0.3; x.h = x.o + 0.2; if (i) { x.o = up5[up5.length - 7 + i - 1].c; } }
const last = up5[up5.length - 1], prev = up5[up5.length - 2];
last.o = prev.c; last.c = last.o + 1.8; last.h = last.c + 0.1; last.l = last.o - 0.1;
const r2 = __t.analyze(up5, up15, true, { adxMin: 0 });
console.log('forced scenario ->', r2.info.trend, r2.signal ? r2.signal.dir + ' ' + r2.signal.type : 'no signal', r2.info.note);
if (r2.signal) { const m = __t.sigMsg('XAU', r2.signal, r2.info); ok(m.includes('TP1') && m.includes('SL'), 'signal message built'); console.log(m.replace(/<[^>]+>/g, '')); }

// trap detection: build range then pin-bar above it
const rng = walk(60, 3600, 0, 1, 300000, 9); const tail = rng[rng.length - 1]; const hiR = Math.max(...rng.slice(-13, -1).map(x => x.h));
tail.o = hiR - 0.2; tail.h = hiR + 1.5; tail.c = hiR - 0.4; tail.l = hiR - 0.5;
const tr = __t.trapDetect(rng, rng.length - 1, 1.0);
ok(tr && tr.dir === 1, 'trap (pin-reject high) detected: ' + JSON.stringify(tr));

// RSS parse
const rss = `<rss><channel><item><title><![CDATA[Gold &amp; Fed: rate cut hopes]]></title><link>https://x.test/a?b=1&amp;c=2</link><pubDate>Thu, 03 Dec 2026 07:00:00 GMT</pubDate></item></channel></rss>`;
const it = __t.parseRSS(rss); ok(it.length === 1 && it[0].title.startsWith('Gold & Fed') && it[0].link.includes('&c=2'), 'RSS parsed');

// full scheduled run with mocked fetch
const sent = []; let lastTo = null;
const EVT = new Date(Date.now() + 12 * 60000).toISOString();
const okxRows = (arr) => ({ code: '0', data: arr.slice().reverse().map(x => [String(x.t), x.o, x.h, x.l, x.c, x.v, 0, 0, '1']) });
globalThis.fetch = async (url, init) => {
  url = String(url);
  const J = (o) => new Response(JSON.stringify(o), { status: 200 });
  if (url.includes('api.telegram.org')) {
    if (url.includes('sendChatAction')) return J({ ok: true });
    if (url.includes('/getMe')) return J({ ok: true, result: { username: 'XauBTC_Analytics_bot' } });
    if (url.includes('/getWebhookInfo')) return J({ ok: true, result: { url: globalThis.__hook || '', pending_update_count: 0 } });
    if (url.includes('/setWebhook')) { globalThis.__hook = JSON.parse(init.body).url; return J({ ok: true }); }
    if (url.includes('/setMyCommands')) return J({ ok: true });
    const b = JSON.parse(init.body);
    if (b.parse_mode === 'HTML' && b.text.includes('BADHTML')) return new Response(JSON.stringify({ ok: false, description: "can't parse entities" }), { status: 400 });
    sent.push(b.text); lastTo = b.chat_id; return J({ ok: true });
  }
  if (globalThis.__failData && (url.includes('okx.com') || url.includes('kraken') || url.includes('twelvedata'))) throw new Error('blocked');
  if (url.includes('okx.com')) return J(okxRows(url.includes('bar=15m') ? c15 : c5));
  if (url.includes('faireconomy')) { const t = EVT; return J([{ title: 'CPI m/m', country: 'USD', date: t, impact: 'High', forecast: '0.3%', previous: '0.2%' }, { title: 'Minor', country: 'EUR', date: t, impact: 'Low' }]); }
  if (url.includes('raw.githubusercontent.com')) return new Response('9.5\n', { status: 200 });
  if (url.includes('news.google.com')) return new Response(rss.replace('Thu, 03 Dec 2026 07:00:00 GMT', new Date().toUTCString()), { status: 200 });
  throw new Error('unexpected ' + url);
};
const env = { PUBLIC_URL: 'https://x.test', EA_TOKEN: 'tok', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1', WEBHOOK_SECRET: 's', DIGEST_HOUR_UTC: new Date().getUTCHours() };

// Exness feed ingest (as the EA would POST it; server time = UTC, off=0)
const row = (x) => [Math.floor(x.t / 1000), x.o, x.h, x.l, x.c, x.v];
const payload = { key: 'XAU', sym: 'XAUUSDm', off: 0, bid: c5[c5.length - 1].c, ask: c5[c5.length - 1].c + 0.2, m5: c5.slice(-150).map(row), m15: c15.slice(-100).map(row) };
const post = (u, b) => worker.fetch(new Request(u, { method: 'POST', body: JSON.stringify(b) }), env, { waitUntil() {} });
ok((await post('https://x.test/ingest?t=bad', payload)).status === 403, 'ingest rejects wrong token');
ok((await post('https://x.test/ingest?t=tok', { key: 'XAU', m5: [], m15: [] })).status === 400, 'ingest rejects bad payload');
ok((await post('https://x.test/ingest?t=tok', payload)).status === 200, 'ingest accepts Exness candles');
const pending = []; const ctx = { waitUntil: (p) => pending.push(p) };
const at = new Date(); at.setUTCMinutes(0, 0, 0);
await worker.scheduled({ scheduledTime: at.getTime() }, env, ctx); await Promise.all(pending);
ok(sent.some(s => s.includes('মার্কেট সামারি')), 'hourly Bengali summary sent');
ok(sent.some(s => s.includes('Exness MT5 92%')), 'summary states Exness 92% weight');
ok(sent.some(s => s.includes('Economic Calendar')), 'daily digest sent');
ok(sent.some(s => s.includes('15 মিনিট পর')), 'calendar 15-min alert sent');
console.log(sent.find(x => x.includes('মার্কেট সামারি')).replace(/<[^>]+>/g, ''));
const n1 = sent.length; await worker.scheduled({ scheduledTime: at.getTime() }, env, ctx); await Promise.all(pending);
ok(!sent.slice(n1).some(s => s.includes('15 মিনিট পর')), 'calendar alert de-duplicated');

// EA config endpoint: pause only inside the news window
const ea = await worker.fetch(new Request('https://x.test/?sym=XAU&v=9.40&t=tok'), env, ctx);
ok((await ea.json()).pause === false, 'EA endpoint: no pause 12 min before (window is 10)');

// webhook command
sent.length = 0;
await worker.fetch(new Request('https://x.test/tg/s', { method: 'POST', body: JSON.stringify({ message: { chat: { id: 1 }, text: '/xau' } }) }), env, ctx); await Promise.all(pending);
ok(sent.length === 1 && sent[0].includes('XAUUSD') && sent[0].includes('Exness'), '/xau command answered from Exness feed');
console.log(sent[0] && sent[0].replace(/<[^>]+>/g, ''));

// ---- command robustness (v1.2) ----
const hook = (chatId, text, e = env) => worker.fetch(new Request('https://x.test/tg/s', { method: 'POST', body: JSON.stringify({ message: { chat: { id: chatId, type: 'private' }, text } }) }), e, ctx).then(() => Promise.all(pending));
sent.length = 0; await hook(999, '/xau');
ok(sent.length === 1 && sent[0].includes('999') && lastTo === '999', 'unknown chat gets a reply with its chat id (not silent)');
sent.length = 0; globalThis.__failData = true; await hook(1, '/btc'); globalThis.__failData = false;
ok(sent.length === 1 && sent[0].includes('⚠️') && sent[0].includes('/btc'), 'failed command replies with the error (not silent): ' + (sent[0] || '').replace(/<[^>]+>/g, '').slice(0, 80));
sent.length = 0; await hook(1, '/start'); ok(sent.length === 1 && sent[0].includes('/bias'), 'unknown text/start shows command list incl. /bias');
sent.length = 0; await hook(1, '/XAU@MyBot'); ok(sent.length === 1 && sent[0].includes('XAUUSD'), '/XAU@MyBot (group style, upper case) works');
sent.length = 0; await worker.fetch(new Request('https://x.test/tg/s', { method: 'POST', body: JSON.stringify({ edited_message: { chat: { id: 1, type: 'private' }, text: '/status' } }) }), env, ctx); await Promise.all(pending);
ok(sent.length === 1 && sent[0].includes('চালু'), 'edited_message command answered');
ok((await worker.fetch(new Request('https://x.test/tg/wrong', { method: 'POST', body: '{}' }), env, ctx)).status === 403, 'wrong webhook secret -> 403 (visible in Telegram getWebhookInfo)');
sent.length = 0; await __t.tg(env, 'hello <b>BADHTML', undefined); ok(sent.length === 1 && sent[0].includes('BADHTML') && !sent[0].includes('<b>'), 'HTML parse failure falls back to plain text');

// ---- Trend Bias: EA pushes, /bias answers ----
sent.length = 0; await hook(1, '/bias'); ok(sent.length === 1 && sent[0].includes('এখনো EA থেকে ডেটা আসেনি'), '/bias before any push explains what to check');
const bp = { sym: 'XAUUSD', max: 'D1', chart: 72, rows: [{ n: 'DXY(syn)', v: [35, 40, 30, 25, 20] }, { n: 'XAUUSD', v: [65, 70, 55, 80, 72] }, { n: 'BTCUSD', v: [-1, 50, 45, 61, 38] }] };
ok((await post('https://x.test/bias?t=bad', bp)).status === 403, 'bias push rejects wrong token');
ok((await post('https://x.test/bias?t=tok', bp)).status === 200, 'bias push accepted');
sent.length = 0; await hook(1, '/bias');
ok(sent.length === 1 && sent[0].includes('BULLISH 72%') && sent[0].includes('▼80%') && sent[0].includes('n/a') && sent[0].includes('D1'), '/bias renders table with M5 + MAX TF');
console.log(sent[0].replace(/<[^>]+>/g, ''));

// ---- diagnostics ----
const hz = await (await worker.fetch(new Request('https://x.test/health?k=s'), env, ctx)).json();
ok(hz.secrets.TELEGRAM_BOT_TOKEN === true && hz.version === '9.5', '/health?k= shows secret presence (booleans only)');
ok((await (await worker.fetch(new Request('https://x.test/health'), env, ctx)).text()) === 'signals-bot ok', '/health without key reveals nothing');

// ---- v9.5: dashboard / diag / update commands + webhook auto-repair ----
sent.length = 0; await hook(1, '/dashboard'); ok(sent.length === 1 && sent[0].includes('DASHBOARD') && sent[0].includes('XAUUSD') && sent[0].includes('BTCUSD'), '/dashboard answers');
sent.length = 0; await hook(1, '/diag'); ok(sent.length === 1 && sent[0].includes('Auto diagnosis'), '/diag answers');
ok(globalThis.__hook && globalThis.__hook.endsWith('/tg/s'), '/diag auto-registered the Telegram webhook');
sent.length = 0; await hook(1, '/update'); ok(sent.length === 1 && sent[0].includes('v9.5'), '/update compares GitHub version');
const dp = await worker.fetch(new Request('https://x.test/dashboard?k=s'), env, ctx);
ok(dp.status === 200 && (await dp.text()).includes('<h1>'), 'GET /dashboard?k= HTML page');
ok((await worker.fetch(new Request('https://x.test/dashboard?k=bad'), env, ctx)).status === 403, '/dashboard without key -> 403');
// ---- v9.5.1: market condition + summary + dashboard + webhook self-repair ----
sent.length = 0; await hook(1, '/summary');
ok(sent.length === 1 && /BULLISH|BEARISH|CHOPPY|SIDEWAYS|RANGE-BOUND/.test(sent[0]) && sent[0].includes('মার্কেট কন্ডিশন'), '/summary shows Market Condition (Bullish/Bearish/Choppy/Sideways/Range-bound)');
sent.length = 0; await hook(1, '/dashboard');
ok(/BULLISH|BEARISH|CHOPPY|SIDEWAYS|RANGE-BOUND/.test(sent[0] || ''), '/dashboard shows Market Condition');
sent.length = 0; await hook(1, '/help'); ok(sent.length === 1 && sent[0].includes('/dashboard') && sent[0].includes('/diag'), '/help lists all commands');
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
