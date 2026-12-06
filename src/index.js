/* =====================================================================
   SMC_ICT_BB_v9_5  —  XAUUSD & BTCUSD Signals, News, Economic Calendar
   Cloudflare Worker (cron) + Telegram.  Deployed from GitHub Actions.
   Educational tool, NOT financial advice.
   ===================================================================== */

import { cleanEnv, UA, esc, escA, fx, bdt, bdtDay, hm, hash, safe, getText, getJSON, KVB, kv, kget, kput, botName, botVer } from './util.js';
import { tg, tgApi, onUpdate, ensureWebhook, CMD_LIST } from './telegram.js';
import { dashboardMsg, dashboardPage } from './dashboard.js';
import { diagnose, diagText, autoDiagnosis, adminHealth } from './diagnosis.js';
import { checkUpdate, updateMsg, autoUpdateCheck } from './updater.js';
import { marketCondition, condLine } from './market.js';

const TF = {
  '5m':  { ms: 300000,  okx: '5m',  kraken: 5,  td: '5min',  mx: [5, 'minute']  },
  '15m': { ms: 900000,  okx: '15m', kraken: 15, td: '15min', mx: [15, 'minute'] },
};
const SYMS = {
  XAU: { name: 'XAUUSD', icon: '🥇', dec: 2 },
  BTC: { name: 'BTCUSD', icon: '₿',  dec: 1 },
};
const FEEDS = [
  { tag: '🥇 Gold',    url: 'https://news.google.com/rss/search?q=gold+price+OR+XAUUSD+OR+%22gold+futures%22+when:1d&hl=en-US&gl=US&ceid=US:en' },
  { tag: '₿ Bitcoin', url: 'https://news.google.com/rss/search?q=bitcoin+price+OR+BTC+OR+%22bitcoin+ETF%22+when:1d&hl=en-US&gl=US&ceid=US:en' },
  { tag: '🏦 Fed/USD', url: 'https://news.google.com/rss/search?q=%22Federal+Reserve%22+OR+FOMC+OR+CPI+OR+NFP+OR+%22US+dollar%22+when:1d&hl=en-US&gl=US&ceid=US:en' },
];
const HOT = /\b(fed|fomc|cpi|nfp|payroll|rate (cut|hike)|inflation|war|etf|sec|hack|ban|tariff|powell|recession)\b/i;


/* ------------------------------ candles ----------------------------- */
function dropForming(c, ms) { const now = Date.now(); while (c.length && c[c.length - 1].t + ms > now) c.pop(); return c; }

async function okxCandles(inst, tf) {
  const j = await getJSON(`https://www.okx.com/api/v5/market/candles?instId=${inst}&bar=${TF[tf].okx}&limit=300`);
  if (j.code !== '0') throw new Error('okx ' + j.msg);
  return j.data.map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] })).reverse();
}
async function krakenCandles(pair, tf) {
  const j = await getJSON(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${TF[tf].kraken}`);
  const k = Object.keys(j.result).find((x) => x !== 'last');
  return j.result[k].map((r) => ({ t: r[0] * 1000, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] }));
}
async function tdCandles(env, symbol, tf) {
  if (!env.TWELVEDATA_KEY) throw new Error('no TWELVEDATA_KEY');
  const j = await getJSON(`${(env.TWELVEDATA_URL || 'https://api.twelvedata.com').replace(/\/+$/, '')}/time_series?symbol=${encodeURIComponent(symbol)}&interval=${TF[tf].td}&outputsize=300&timezone=UTC&apikey=${env.TWELVEDATA_KEY}`);
  if (j.status === 'error' || !j.values) throw new Error('twelvedata ' + (j.message || ''));
  return j.values.map((r) => ({ t: Date.parse(r.datetime.replace(' ', 'T') + 'Z'), o: +r.open, h: +r.high, l: +r.low, c: +r.close, v: +(r.volume || 0) })).reverse();
}
async function massiveCandles(env, ticker, tf) {
  if (!env.MASSIVE_KEY) throw new Error('no MASSIVE_KEY');
  const [m, span] = TF[tf].mx, now = Date.now(), from = now - 4 * 86400000;
  const j = await getJSON(`${(env.MASSIVE_URL || 'https://api.massive.com').replace(/\/+$/, '')}/v2/aggs/ticker/${encodeURIComponent(ticker)}/range/${m}/${span}/${from}/${now}?adjusted=true&sort=desc&limit=400&apiKey=${env.MASSIVE_KEY}`);
  if (!j.results || !j.results.length) throw new Error('massive ' + (j.status || '') + ' ' + (j.error || j.message || 'no results'));
  return j.results.map((r) => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v || 0 })).reverse();
}
async function getCandles(env, key, tf) {
  const chain = key === 'BTC'
    ? [() => okxCandles('BTC-USDT', tf), () => tdCandles(env, 'BTC/USD', tf), () => massiveCandles(env, 'X:BTCUSD', tf), () => krakenCandles('XBTUSD', tf)]
    : [() => tdCandles(env, 'XAU/USD', tf), () => massiveCandles(env, 'C:XAUUSD', tf), () => okxCandles('XAUT-USDT', tf)];   // XAUT = tokenized gold (last-resort proxy)
  let last;
  for (const f of chain) {
    try { const c = dropForming(await f(), TF[tf].ms); if (c.length >= 120) return c; } catch (e) { last = e; console.log('candle source failed', key, tf, String(e)); }
  }
  throw last || new Error('no candles');
}

/* ----------------------------- indicators --------------------------- */
function emaArr(a, n) { const k = 2 / (n + 1); const out = []; let e = a[0]; for (let i = 0; i < a.length; i++) { e = i === 0 ? a[0] : a[i] * k + e * (1 - k); out.push(e); } return out; }
function rsiArr(c, n = 14) {
  const out = new Array(c.length).fill(50); if (c.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d >= 0) g += d; else l -= d; }
  g /= n; l /= n; out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
function wilder(a, n) {
  const out = new Array(a.length).fill(null); if (a.length < n) return out;
  let s = 0; for (let i = 0; i < n; i++) s += a[i];
  let v = s / n; out[n - 1] = v;
  for (let i = n; i < a.length; i++) { v = (v * (n - 1) + a[i]) / n; out[i] = v; }
  return out;
}
function trArr(c) { return c.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c)))); }
const atrArr = (c, n = 14) => wilder(trArr(c), n);
function adxArr(c, n = 14) {
  const pdm = [0], ndm = [0];
  for (let i = 1; i < c.length; i++) {
    const up = c[i].h - c[i - 1].h, dn = c[i - 1].l - c[i].l;
    pdm.push(up > dn && up > 0 ? up : 0); ndm.push(dn > up && dn > 0 ? dn : 0);
  }
  const str = wilder(trArr(c), n), sp = wilder(pdm, n), sn = wilder(ndm, n);
  const dx = [];
  for (let i = n - 1; i < c.length; i++) {
    const pdi = 100 * sp[i] / str[i], ndi = 100 * sn[i] / str[i];
    dx.push(100 * Math.abs(pdi - ndi) / ((pdi + ndi) || 1));
  }
  const a = wilder(dx, n), out = new Array(c.length).fill(null);
  for (let j = 0; j < a.length; j++) out[j + n - 1] = a[j];
  return out;
}
const maxH = (c, a, b) => Math.max(...c.slice(a, b).map((x) => x.h));
const minL = (c, a, b) => Math.min(...c.slice(a, b).map((x) => x.l));

/* ------------------------- fake-breakout diagnosis ------------------ */
function diagBreakout(c, n, dir, level, atr, rsi, hasVol, wickPct = 45) {
  let sc = 0; const why = [];
  const b = c[n], rng = b.h - b.l; if (rng <= 0) return { score: 0, why: '' };
  const wick = dir > 0 ? b.h - Math.max(b.o, b.c) : Math.min(b.o, b.c) - b.l;
  if (wick / rng * 100 >= wickPct) { sc += 25; why.push('wick'); }
  const beyond = dir > 0 ? b.c - level : level - b.c;
  if (beyond < 0.25 * atr) { sc += 20; why.push('weak-close'); }
  if (hasVol) {
    const avg = c.slice(n - 20, n).reduce((s, x) => s + x.v, 0) / 20;
    if (avg > 0 && b.v < 0.8 * avg) { sc += 20; why.push('low-vol'); }
  }
  if (rng > 2.5 * atr) { sc += 15; why.push('spike'); }
  const ext = dir > 0 ? b.c - minL(c, n - 7, n + 1) : maxH(c, n - 7, n + 1) - b.c;
  if (ext > 3.5 * atr) { sc += 10; why.push('extended'); }
  if ((dir > 0 && rsi[n] > 78) || (dir < 0 && rsi[n] < 22)) { sc += 10; why.push('rsi-extreme'); }
  return { score: Math.min(100, sc), why: why.join(' ') };
}
function trapDetect(c, n, atr, wickPct = 45, minScore = 55) {
  const b = c[n], b2 = c[n - 1], rng = b.h - b.l; if (rng <= 0) return null;
  const RH1 = maxH(c, n - 12, n), RL1 = minL(c, n - 12, n);
  const RH2 = maxH(c, n - 13, n - 1), RL2 = minL(c, n - 13, n - 1);
  let dir = 0, extreme = 0, score = 0, why = '';
  if (b.h > RH1 && b.h - RH1 >= 0.1 * atr && b.c < RH1) {
    const w = (b.h - Math.max(b.o, b.c)) / rng * 100;
    if (w >= wickPct) { dir = +1; extreme = b.h; score = Math.min(100, 55 + (w - wickPct)); why = 'pin-reject high'; }
  } else if (b.l < RL1 && RL1 - b.l >= 0.1 * atr && b.c > RL1) {
    const w = (Math.min(b.o, b.c) - b.l) / rng * 100;
    if (w >= wickPct) { dir = -1; extreme = b.l; score = Math.min(100, 55 + (w - wickPct)); why = 'pin-reject low'; }
  }
  if (!dir) {
    if (b2.c > RH2 && b.c < RH2 && b.c < b.o) { dir = +1; extreme = Math.max(b2.h, b.h); score = 70; why = 'close-back-inside high'; }
    else if (b2.c < RL2 && b.c > RL2 && b.c > b.o) { dir = -1; extreme = Math.min(b2.l, b.l); score = 70; why = 'close-back-inside low'; }
  }
  if (!dir || Math.abs(extreme - b.c) > 2.5 * atr || score < minScore) return null;
  return { dir, extreme, score: Math.round(score), why };
}

/* ------------------------------ analysis ---------------------------- */
function mkSignal(dir, type, info, R, extra = {}) {
  const s = dir === 'BUY' ? 1 : -1, e = info.price;
  return { dir, type, entry: e, sl: e - s * R, tp1: e + s * R * 0.67, tp2: e + s * R * 1.33, tp3: e + s * R * 2.33, R, ...extra };
}
function analyze(c5, c15, hasVol, o = {}) {
  const ADX_MIN = o.adxMin ?? 15, FAKE_MAX = o.fakeMax ?? 50;
  const n = c5.length - 1, m = c15.length - 1;
  const cl = c5.map((x) => x.c), cl15 = c15.map((x) => x.c);
  const e21 = emaArr(cl, 21), rsi = rsiArr(cl, 14), atrA = atrArr(c5, 14), adxA = adxArr(c5, 14);
  // v1.4: the M5 chart decides the direction (EMA20 vs EMA50 + close). M15 is shown for context only.
  const f5 = emaArr(cl, 20), s5 = emaArr(cl, 50);
  const trend = f5[n] > s5[n] && cl[n] > s5[n] ? 'UP' : f5[n] < s5[n] && cl[n] < s5[n] ? 'DOWN' : 'FLAT';
  const f15 = emaArr(cl15, 20), s15 = emaArr(cl15, 50);
  const trend15 = f15[m] > s15[m] ? 'UP' : f15[m] < s15[m] ? 'DOWN' : 'FLAT';
  const b = c5[n], atr = atrA[n], adx = adxA[n] ?? 0, ema = e21[n];
  const info = { price: b.c, t: b.t, trend, trend15, rsi: rsi[n], atr, adx, ema, note: '' };
  const out = { info, signal: null, warning: null };
  if (!atr || trend === 'FLAT') { info.note = trend === 'FLAT' ? 'M5 trend নেই (FLAT)' : 'ATR নেই'; }

  // trap (failed breakout) — always diagnosed
  const trap = atr ? trapDetect(c5, n, atr) : null;
  if (trap) out.trap = trap;

  if (atr && trend !== 'FLAT' && trend15 !== trend) info.note = `M15 (${trend15}) M5 (${trend}) এর সাথে মেলেনি — entry নেই`;
  if (atr && trend !== 'FLAT' && trend15 === trend) {   // v1.4: signals only when M5 and M15 agree
    const up = trend === 'UP';
    const mn = Math.min(...rsi.slice(n - 5, n)), mx = Math.max(...rsi.slice(n - 5, n));
    if (adx < ADX_MIN) info.note = `ADX কম (${fx(adx, 1)})`;
    else {
      // 1) pullback
      if (up && mn < 42 && rsi[n] > 47 && rsi[n] > rsi[n - 1] && b.c > b.o && b.c > ema && b.c - ema <= 2 * atr)
        out.signal = mkSignal('BUY', 'Pullback', info, 1.5 * atr);
      else if (!up && mx > 58 && rsi[n] < 53 && rsi[n] < rsi[n - 1] && b.c < b.o && b.c < ema && ema - b.c <= 2 * atr)
        out.signal = mkSignal('SELL', 'Pullback', info, 1.5 * atr);
      // 2) breakout (with fake filter)
      if (!out.signal) {
        const hi = maxH(c5, n - 12, n), lo = minL(c5, n - 12, n), rng = b.h - b.l;
        if (rng > 0 && Math.abs(b.c - b.o) / rng * 100 >= 50) {
          if (up && b.c > hi && b.c > b.o && b.c - ema <= 2.5 * atr) {
            const d = diagBreakout(c5, n, 1, hi, atr, rsi, hasVol);
            if (d.score >= FAKE_MAX) out.warning = { dir: 'BUY', ...d };
            else out.signal = mkSignal('BUY', 'Breakout', info, 1.5 * atr, { fake: d });
          } else if (!up && b.c < lo && b.c < b.o && ema - b.c <= 2.5 * atr) {
            const d = diagBreakout(c5, n, -1, lo, atr, rsi, hasVol);
            if (d.score >= FAKE_MAX) out.warning = { dir: 'SELL', ...d };
            else out.signal = mkSignal('SELL', 'Breakout', info, 1.5 * atr, { fake: d });
          }
        }
      }
    }
  }
  // 3) fake-breakout fade (counter-trend, higher risk)
  if (false && !out.signal && trap) {   // v1.4: counter-trend fade disabled (entries follow M5 + M15 only); the trap WARNING is still sent
    const price = b.c; let sd = Math.abs(trap.extreme - price) + 0.3 * atr;
    sd = Math.max(sd, atr);
    if (sd <= 3 * atr) out.signal = mkSignal(trap.dir > 0 ? 'SELL' : 'BUY', 'Fake-breakout fade', info, sd, { trap, risky: true });
  }
  if (!out.signal && !info.note) info.note = 'valid setup নেই';
  return out;
}

/* ------------------------------ messages ---------------------------- */
function sigMsg(key, sig, info) {
  const S = SYMS[key], d = S.dec, buy = sig.dir === 'BUY';
  const R = sig.R, lock = (x) => fx(sig.entry + (buy ? 1 : -1) * R * x, d);
  const bar = buy ? '🟩🟩🟩🟩🟩🟩🟩🟩' : '🟥🟥🟥🟥🟥🟥🟥🟥';
  const tick = (ok) => (ok ? '✅' : '❌');
  const m5ok = info.trend === (buy ? 'UP' : 'DOWN'), m15ok = info.trend15 === (buy ? 'UP' : 'DOWN');
  let t = `${bar}\n${buy ? '🟢' : '🔴'} <b>${buy ? 'BUY' : 'SELL'} SIGNAL</b> ${buy ? '🟢' : '🔴'}\n${bar}\n`;
  t += `${S.icon} <b>${S.name}</b>  <i>(${esc(sig.type)})</i>\n🕒 ${bdt(info.t + 300000)}\n\n`;
  t += `${tick(m5ok)} M5 ট্রেন্ড: <b>${info.trend}</b>\n${tick(m15ok)} M15 ট্রেন্ড: <b>${info.trend15 || '-'}</b>\n\n`;
  t += `📍 <b>Entry:</b> <code>${fx(sig.entry, d)}</code>\n`;
  t += `❌🔴 <b>SL:</b> <code>${fx(sig.sl, d)}</code>  (${fx(R, d)})\n`;
  t += `✅🟢 <b>TP1:</b> <code>${fx(sig.tp1, d)}</code>\n✅🟢 <b>TP2:</b> <code>${fx(sig.tp2, d)}</code>\n✅🟢 <b>TP3:</b> <code>${fx(sig.tp3, d)}</code>\n\n`;
  t += `📊 RSI ${fx(info.rsi, 0)} | ADX ${fx(info.adx, 0)} | ATR ${fx(info.atr, d)}\n`;
  t += `🧭 Trailing: SL প্রতিটি ক্লোজড M5 ক্যান্ডেলের ${buy ? 'নিচে (low)' : 'উপরে (high)'}, কমপক্ষে ১ ক্যান্ডেল পিছনে। রিটেস্ট হলে ২য় এন্ট্রি।\n`;
  t += `🔒 TP1 → SL ${lock(0.5)} | TP2 → SL ${lock(1)} | TP3 → trailing\n`;
  if (sig.fake) t += `${sig.fake.score >= 60 ? '✅' : '❌'} Fake-breakout score: ${sig.fake.score}/100${sig.fake.why ? ' [' + esc(sig.fake.why) + ']' : ''}\n`;
  if (sig.risky) t += `⚠️ <b>Counter-trend (ঝুঁকি বেশি)</b> — trap: ${esc(sig.trap.why)} (${sig.trap.score})\n`;
  t += `${bar}\n<i>শিক্ষামূলক signal, আর্থিক পরামর্শ নয়। নিজের ঝুঁকিতে trade করুন।</i>`;
  return t;
}
function warnMsg(key, w, info) {
  const S = SYMS[key];
  return `${S.icon} <b>${S.name}</b> ⚠️ <b>Fake breakout সতর্কতা</b>\n${w.dir === 'BUY' ? 'উপরের' : 'নিচের'} breakout সন্দেহজনক — score <b>${w.score}/100</b> [${esc(w.why)}]\nদাম: ${fx(info.price, S.dec)} | এই entry এড়িয়ে চলুন।`;
}
function trapMsg(key, trap, info) {
  const S = SYMS[key];
  return `${S.icon} <b>${S.name}</b> 🪤 <b>${trap.dir > 0 ? 'BULL TRAP' : 'BEAR TRAP'}</b> (${trap.score})\n${esc(trap.why)} — extreme ${fx(trap.extreme, S.dec)}, দাম ${fx(info.price, S.dec)}`;
}
function statusLine(key, info) {
  const S = SYMS[key];
  return `${S.icon} <b>${S.name}</b> ${fx(info.price, S.dec)}  | M5 ${info.trend} | RSI ${fx(info.rsi, 0)} | ADX ${fx(info.adx, 0)} | ATR ${fx(info.atr, S.dec)}`;
}

/* --------------------- Exness (MT5 feed) data layer ------------------ */
/* Exness has no public market-data API. The MT5 terminal logged in to the Exness
   account IS the Exness feed: the EA pushes its candles to POST /ingest.
   Weight: 92% Exness + 8% external (OKX / TwelveData) — see EXNESS_WEIGHT. */
const eaTok = (env) => env.EA_TOKEN || env.EA_SECRET || '';   // secret name: EA_TOKEN or EA_SECRET
const W_EX = (env) => { const w = parseFloat(env.EXNESS_WEIGHT ?? '0.92'); return isFinite(w) ? Math.min(1, Math.max(0, w)) : 0.92; };
const clip = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
const biasOf = (i) => clip(0.4 * (i.trend === 'UP' ? 1 : i.trend === 'DOWN' ? -1 : 0) + 0.3 * clip((i.rsi - 50) / 25) + 0.3 * clip((i.price - i.ema) / (2 * (i.atr || 1))));

const authFail = () => new Response('forbidden: EA_TOKEN secret is not set on the Worker', { status: 403 });
const tokFail = () => new Response('forbidden: ?t= token does not match EA_TOKEN', { status: 403 });
async function ingest(env, req, url) {
  if (!eaTok(env)) return authFail();
  if (url.searchParams.get('t') !== eaTok(env)) return tokFail();
  const txt = await req.text();
  if (txt.length > 200000) return new Response('too large', { status: 413 });
  let j; try { j = JSON.parse(txt); } catch (e) { return new Response('bad json', { status: 400 }); }
  const key = String(j.key || '').toUpperCase();
  const okArr = (a, min) => Array.isArray(a) && a.length >= min && a.every((r) => Array.isArray(r) && r.length >= 5 && r.slice(0, 5).every((x) => isFinite(x)));
  if (!SYMS[key] || !okArr(j.m5, 50) || !okArr(j.m15, 30)) return new Response('bad payload', { status: 400 });
  const rec = { rx: Date.now(), sym: String(j.sym || '').slice(0, 20), off: Math.round(+j.off || 0), bid: +j.bid, ask: +j.ask, m5: j.m5, m15: j.m15 };
  try { await kput(env, 'exness:' + key, JSON.stringify(rec), 3600); }
  catch (e) { console.log('ingest KV put failed', String(e)); return new Response('kv write failed (Free plan: 1000 writes/day?): ' + String((e && e.message) || e).slice(0, 150), { status: 500 }); }
  return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
}
async function getExness(env, key) {
  const raw = await kget(env, 'exness:' + key); if (!raw) return null;
  const r = JSON.parse(raw);
  const conv = (a) => a.map((x) => ({ t: (x[0] - r.off) * 1000, o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +(x[5] || 0) }));
  return { c5: conv(r.m5), c15: conv(r.m15), bid: r.bid, ask: r.ask, age: (Date.now() - r.rx) / 60000, sym: r.sym };
}

/* ------------------------------ signal job -------------------------- */
async function analyzeSym(env, key) {
  const wEx = W_EX(env);
  const ex = await getExness(env, key).catch(() => null);
  const exOk = !!(ex && ex.age <= 15 && ex.c5.length >= 50 && ex.c15.length >= 30);
  let ext = null;
  try {
    const [c5, c15] = await Promise.all([getCandles(env, key, '5m'), getCandles(env, key, '15m')]);
    ext = { last: c5[c5.length - 1], c5, res: analyze(c5, c15, key === 'BTC') };
  } catch (e) { console.log('external data failed', key, String(e)); }
  const exRes = exOk ? analyze(ex.c5, ex.c15, true) : null;
  if (!exRes && !ext) throw new Error('no data for ' + key);
  const res = exRes || ext.res, src = exRes ? 'exness' : 'external';
  const last = exOk ? ex.c5[ex.c5.length - 1] : ext.last;
  const bx = exRes ? biasOf(exRes.info) : null, be = ext ? biasOf(ext.res.info) : null;
  let bias, wUsed;
  if (bx !== null && be !== null) { bias = wEx * bx + (1 - wEx) * be; wUsed = wEx; }
  else if (bx !== null) { bias = bx; wUsed = 1; } else { bias = be; wUsed = 0; }
  const c5used = exOk ? ex.c5 : ext.c5;
  const cond = marketCondition(c5used, res.info);
  const diverge = exRes && ext ? Math.abs(last.c - ext.last.c) / last.c * 100 : null;
  return { src, res, last, bias, wUsed, ex: exOk ? ex : null, exAge: ex ? ex.age : null, diverge, hasExt: !!ext, stale: Date.now() - last.t > 45 * 60000, cands: exOk ? ex.c5 : null, cond };
}
const dataLine = (a) => a.src === 'exness'
  ? `📡 ডেটা: <b>Exness MT5 ${Math.round(a.wUsed * 100)}%</b>${a.wUsed < 1 ? ` + অন্যান্য ${100 - Math.round(a.wUsed * 100)}%` : ''} (Exness ফিড ${Math.round(a.exAge)} মিনিট আগের)`
  : `📡 ডেটা: শুধু বাহ্যিক সোর্স ⚠️ (Exness ফিড নেই/পুরনো — EA চালু আছে কি দেখুন)`;

async function signalJob(env, key) {
  const a = await analyzeSym(env, key);
  const { last, stale, res } = a;
  if (stale) { console.log(key, 'market closed / stale data'); return; }
  if (res.signal) {
    const sg = res.signal;
    if (a.cond && a.cond.key === 'choppy') { console.log(key, 'signal skipped: CHOPPY market'); return; }   // same rule as the EA: choppy = no entries
    const opposes = (sg.dir === 'BUY' && a.bias < -0.3) || (sg.dir === 'SELL' && a.bias > 0.3);
    if (opposes && !sg.risky) { console.log(key, 'signal vetoed by blended bias', a.bias.toFixed(2)); return; }
    const ck = `sig:${key}:${sg.dir}`;
    if (!(await kget(env, ck))) {
      await tg(env, sigMsg(key, sg, res.info) + `\n${condLine(a.cond)}\n${biasBn(a.bias)} (স্কোর ${a.bias >= 0 ? '+' : ''}${fx(a.bias, 2)})\n${dataLine(a)}`);
      await kput(env, ck, '1', 3600);                                   // 60 min cooldown per direction
    }
  } else if (res.warning) {
    const wk = `warn:${key}:${last.t}`;
    if (!(await kget(env, wk))) { await tg(env, warnMsg(key, res.warning, res.info)); await kput(env, wk, '1', 3600); }
  } else if (res.trap) {
    const wk = `trap:${key}:${last.t}`;
    if (!(await kget(env, wk))) { await tg(env, trapMsg(key, res.trap, res.info)); await kput(env, wk, '1', 3600); }
  }
}

/* ------------------------- Bengali market summary ------------------- */
const trendBn = { UP: 'ঊর্ধ্বমুখী 📈', DOWN: 'নিম্নমুখী 📉', FLAT: 'পার্শ্বমুখী ➡️' };
const rsiBn = (r) => (r >= 70 ? 'অতিক্রয় (Overbought) ⚠️' : r <= 30 ? 'অতিবিক্রয় (Oversold) ⚠️' : r >= 55 ? 'বুলিশ ঝোঁক' : r <= 45 ? 'বেয়ারিশ ঝোঁক' : 'নিরপেক্ষ');
const adxBn = (x) => (x >= 25 ? 'শক্তিশালী ট্রেন্ড' : x >= 15 ? 'মাঝারি ট্রেন্ড' : 'দুর্বল/রেঞ্জ বাজার');
const biasBn = (b) => (b >= 0.5 ? '🟢 শক্তিশালী বাই-ঝোঁক' : b >= 0.2 ? '🟢 হালকা বাই-ঝোঁক' : b <= -0.5 ? '🔴 শক্তিশালী সেল-ঝোঁক' : b <= -0.2 ? '🔴 হালকা সেল-ঝোঁক' : '⚪ নিরপেক্ষ');
function symSummary(key, a) {
  const S = SYMS[key], d = S.dec, i = a.res.info;
  const c = a.cands || null;
  let t = '';
  const px = a.ex ? (a.ex.bid + a.ex.ask) / 2 : i.price;
  t += `${S.icon} <b>${S.name}</b>  <b>${fx(px, d)}</b>`;
  if (a.ex) t += `  <i>(Bid ${fx(a.ex.bid, d)} / Ask ${fx(a.ex.ask, d)}, spread ${fx(a.ex.ask - a.ex.bid, d)})</i>`;
  t += a.stale ? '\n⏸ বাজার বন্ধ বা ডেটা পুরনো\n' : '\n';
  if (c && c.length > 40) {
    const n = c.length - 1, ch = c[n].c - c[n - 12].c, pc = ch / c[n - 12].c * 100;
    t += `• ১ ঘণ্টায়: ${ch >= 0 ? '🔺 +' : '🔻 '}${fx(ch, d)} (${pc >= 0 ? '+' : ''}${fx(pc, 2)}%)\n`;
  }
  t += `• মার্কেট কন্ডিশন: ${condLine(a.cond)}\n`;
  if (a.cond.why) t += `   <i>(${esc(a.cond.why)})</i>\n`;
  t += `• ট্রেন্ড (M5): ${trendBn[i.trend]} | M15: ${trendBn[i.trend15] || '-'}\n• ${adxBn(i.adx)} (ADX ${fx(i.adx, 0)})\n`;
  t += `• RSI ${fx(i.rsi, 0)} — ${rsiBn(i.rsi)}\n`;
  t += `• অস্থিরতা (ATR): ${fx(i.atr, d)} (${fx(i.atr / i.price * 100, 2)}%)\n`;
  if (c && c.length > 40) {
    const n = c.length - 1;
    t += `• সাপোর্ট ≈ ${fx(minL(c, n - 35, n + 1), d)} | রেসিস্ট্যান্স ≈ ${fx(maxH(c, n - 35, n + 1), d)} (৩ ঘণ্টা)\n`;
  }
  t += `• ঝোঁক: ${biasBn(a.bias)} (স্কোর ${a.bias >= 0 ? '+' : ''}${fx(a.bias, 2)})\n`;
  const r = a.res;
  t += '• সিগন্যাল: ' + (r.signal ? `${r.signal.dir === 'BUY' ? '🟢 BUY' : '🔴 SELL'} (${esc(r.signal.type)}) — ${fx(r.signal.entry, d)}`
    : r.warning ? `⚠️ Fake breakout সন্দেহ (${r.warning.score}/100) — এড়িয়ে চলুন`
    : r.trap ? `🪤 ${r.trap.dir > 0 ? 'Bull' : 'Bear'} trap (${r.trap.score})`
    : `নেই (${esc(i.note || '-')})`) + '\n';
  if (a.diverge !== null && a.diverge > 0.5) t += `• ⚠️ Exness ও বাহ্যিক দামে ${fx(a.diverge, 2)}% ব্যবধান (proxy সোর্স)\n`;
  t += dataLine(a) + '\n';
  return t;
}
async function summaryMsg(env) {
  let t = `📊 <b>মার্কেট সামারি</b> — ${bdt(Date.now())}\n\n`;
  for (const key of Object.keys(SYMS)) {
    try { const a = await analyzeSym(env, key); t += symSummary(key, a) + '\n'; }
    catch (e) { t += `${SYMS[key].icon} ${SYMS[key].name}: ডেটা পাওয়া যায়নি\n\n`; }
  }
  try {
    const cal = await getCalendar(env), now = Date.now();
    const nx = cal.filter((e) => e.t > now).slice(0, 3);
    if (nx.length) t += '📅 <b>পরবর্তী High-impact ইভেন্ট</b>\n' + nx.map((e) => `• ${esc(e.cur)} ${esc(e.title)} — <b>${hm((e.t - now) / 60000)}</b> পরে (${bdt(e.t)})`).join('\n') + '\n\n';
  } catch (e) { /* ignore */ }
  t += '<i>এটি স্বয়ংক্রিয় সারসংক্ষেপ — আর্থিক পরামর্শ নয়।</i>';
  return t;
}
async function symReport(env, key) {
  const a = await analyzeSym(env, key);
  let t = symSummary(key, a);
  if (a.res.signal) t += '\n' + sigMsg(key, a.res.signal, a.res.info);
  return t;
}

/* ------------------------------ calendar ---------------------------- */
async function getCalendar(env) {
  const j = await getJSON('https://nfs.faireconomy.media/ff_calendar_thisweek.json', 600);
  const cur = (env.CURRENCIES || 'USD').split(',').map((s) => s.trim().toUpperCase());
  const imp = (env.IMPACTS || 'High').split(',').map((s) => s.trim().toLowerCase());
  return j
    .filter((e) => cur.includes(String(e.country).toUpperCase()) && imp.includes(String(e.impact).toLowerCase()))
    .map((e) => ({ id: hash(e.title + '|' + e.date), title: e.title, cur: e.country, impact: e.impact, t: Date.parse(e.date), f: e.forecast, p: e.previous }))
    .filter((e) => !isNaN(e.t))
    .sort((a, b) => a.t - b.t);
}
const evLine = (e) => `• <b>${bdt(e.t)}</b> — ${esc(e.cur)} ${esc(e.title)}${e.f ? ` | Fcst ${esc(e.f)}` : ''}${e.p ? ` | Prev ${esc(e.p)}` : ''}`;
async function calendarAlerts(env) {
  const cal = await getCalendar(env), now = Date.now();
  for (const e of cal) {
    const mins = (e.t - now) / 60000;
    let w = null;
    if (mins > 55 && mins <= 60) w = '60'; else if (mins > 10 && mins <= 15) w = '15'; else if (mins > -3 && mins <= 2) w = '0';
    if (!w) continue;
    const k = `cal:${e.id}:${w}`;
    if (await kget(env, k)) continue;
    await kput(env, k, '1', 172800);
    const head = w === '0' ? '⏰ <b>এখনই প্রকাশ হচ্ছে</b>' : `📅 <b>${w} মিনিট পর</b> High-impact ইভেন্ট`;
    await tg(env, `${head}\n${evLine(e)}\n\n⚠️ Gold/BTC-তে হঠাৎ বড় spike সম্ভব — spread বাড়বে, fake breakout বেশি।`);
  }
}
async function digest(env) {
  const day = bdtDay(Date.now()), k = `digest:${day}`;
  if (await kget(env, k)) return;
  await kput(env, k, '1', 172800);
  const cal = await getCalendar(env);
  const today = cal.filter((e) => bdtDay(e.t) === day);
  let t = `🗓 <b>আজকের Economic Calendar</b> (${day}, BDT)\n`;
  t += today.length ? today.map(evLine).join('\n') : 'আজ কোনো High-impact ইভেন্ট নেই।';
  await tg(env, t);
}
async function calendarCmd(env) {
  const cal = await getCalendar(env), now = Date.now();
  const nxt = cal.filter((e) => e.t > now - 600000 && e.t < now + 86400000 * 2).slice(0, 10);
  await tg(env, nxt.length ? `📅 <b>পরবর্তী High-impact ইভেন্ট</b>\n${nxt.map(evLine).join('\n')}` : '📅 আগামী ২ দিনে কোনো High-impact ইভেন্ট নেই।');
}

/* ------------------------------ news -------------------------------- */
function parseRSS(xml) {
  const items = [], re = /<item>([\s\S]*?)<\/item>/g; let m;
  const pick = (b, tag) => { const r = new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`).exec(b); return r ? r[1].trim() : ''; };
  const dec = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  while ((m = re.exec(xml))) items.push({ title: dec(pick(m[1], 'title')), link: dec(pick(m[1], 'link')), t: Date.parse(pick(m[1], 'pubDate')) || 0 });
  return items;
}
async function newsJob(env, force) {
  const seed = !(await kget(env, 'news:init'));
  const fresh = [];
  for (const f of FEEDS) {
    let items = [];
    try { items = parseRSS(await getText(f.url, 300)); } catch (e) { console.log('rss fail', f.tag, String(e)); continue; }
    for (const it of items.slice(0, 6)) {
      if (!it.title || !it.link) continue;
      if (it.t && Date.now() - it.t > 12 * 3600000) continue;
      const k = 'news:' + hash(it.title);
      if (!force && await kget(env, k)) continue;
      if (!force) await kput(env, k, '1', 259200);
      fresh.push({ tag: f.tag, ...it });
    }
  }
  if (seed && !force) { await kput(env, 'news:init', '1'); return; }       // first run: only mark as seen
  if (!fresh.length) { if (force) await tg(env, '📰 নতুন news নেই।'); return; }
  fresh.sort((a, b) => b.t - a.t);
  const pickd = fresh.slice(0, force ? 8 : 5);
  const t = '📰 <b>News Update</b>\n\n' + pickd.map((x) => `${x.tag} ${HOT.test(x.title) ? '🔴' : '•'} <a href="${escA(x.link)}">${esc(x.title)}</a>`).join('\n\n');
  await tg(env, t);
}

/* ------------------------------ summary job ------------------------- */
async function pulse(env, force) {
  const k = 'pulse:' + new Date().toISOString().slice(0, 13);          // once per UTC hour (two crons overlap on weekdays)
  if (!force) { if (await kget(env, k)) return; await kput(env, k, '1', 7200); }
  await tg(env, await summaryMsg(env));
}

/* --------------------- Trend Bias (pushed by the EA) ---------------- */
async function biasIn(env, req, url) {
  if (!eaTok(env)) return authFail();
  if (url.searchParams.get('t') !== eaTok(env)) return tokFail();
  const txt = await req.text();
  if (txt.length > 20000) return new Response('too large', { status: 413 });
  let j; try { j = JSON.parse(txt); } catch (e) { return new Response('bad json', { status: 400 }); }
  if (!Array.isArray(j.rows) || !j.rows.length) return new Response('bad payload', { status: 400 });
  const rows = j.rows.slice(0, 6).map((r) => ({ n: String(r.n || '').slice(0, 16), v: Array.isArray(r.v) ? r.v.slice(0, 6).map((x) => +x) : [] }));
  // two EAs (XAU + BTC) push the same table: skip the KV write if a fresh copy exists (saves ~290 writes/day on the Free plan)
  try { const old = JSON.parse((await kget(env, 'bias')) || 'null'); if (old && Date.now() - old.rx < 240000) return new Response('{"ok":true,"skipped":"fresh"}', { headers: { 'content-type': 'application/json' } }); } catch (e) { /* ignore */ }
  try { await kput(env, 'bias', JSON.stringify({ rx: Date.now(), sym: String(j.sym || '').slice(0, 20), max: String(j.max || 'D1').slice(0, 5), chart: +j.chart, rows }), 7200); }
  catch (e) { return new Response('kv write failed: ' + String((e && e.message) || e).slice(0, 150), { status: 500 }); }
  return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
}
const biasCell = (b) => (!isFinite(b) || b < 0 ? 'n/a' : b >= 60 ? '▲' + b + '%' : b <= 40 ? '▼' + (100 - b) + '%' : '=' + Math.max(b, 100 - b) + '%');
const biasWord = (b) => (!isFinite(b) || b < 0 ? 'ডেটা নেই' : b >= 60 ? `🟢 BULLISH ${b}%` : b <= 40 ? `🔴 BEARISH ${100 - b}%` : `🟡 NEUTRAL ${Math.max(b, 100 - b)}%`);
async function biasMsg(env) {
  const raw = await kget(env, 'bias');
  if (!raw) return '🧭 <b>Trend Bias</b>\nএখনো EA থেকে ডেটা আসেনি।\nEA-তে <code>InpPushToWorker=true</code> ও <code>InpIngestUrl</code> ঠিক আছে কিনা দেখুন (৫ মিনিটের মধ্যে আসবে)।';
  const r = JSON.parse(raw), tfs = ['M5', 'M15', 'H1', 'H4', r.max];
  const pad = (s, n) => String(s).padEnd(n, ' ');
  let t = `🧭 <b>Trend Bias</b> — ${bdt(r.rx)} (${Math.round((Date.now() - r.rx) / 60000)} মিনিট আগের)\n`;
  t += `<b>${esc(r.sym)}</b> MAX TF ${esc(r.max)}: <b>${biasWord(r.chart)}</b>\n\n`;
  t += '<pre>' + pad('', 10) + tfs.map((x) => pad(x, 7)).join('') + '\n' + r.rows.map((x) => pad(esc(x.n), 10) + tfs.map((_, i) => pad(biasCell(x.v[i]), 7)).join('')).join('\n') + '</pre>';
  t += '\n<i>▲ bullish, ▼ bearish, = neutral। EMA20/50/100 + RSI + momentum স্কোর — দিকনির্দেশ, ট্রেড সিগন্যাল নয়।</i>';
  return t;
}

/* ------------------------------ commands ---------------------------- */
async function command(env, text) {
  const cmd = text.split(/[\s@]/)[0];
  if (cmd === '/xau' || cmd === '/gold') return tg(env, await symReport(env, 'XAU'));
  if (cmd === '/btc') return tg(env, await symReport(env, 'BTC'));
  if (cmd === '/calendar') return calendarCmd(env);
  if (cmd === '/news') return newsJob(env, true);
  if (cmd === '/pulse' || cmd === '/summary') return pulse(env, true);
  if (cmd === '/bias' || cmd === '/trend') return tg(env, await biasMsg(env));
  if (cmd === '/dashboard' || cmd === '/dash') return tg(env, await dashboardMsg(env, DEPS));
  if (cmd === '/diag' || cmd === '/diagnosis') return tg(env, diagText(env, await diagnose(env, DEPS, { fix: true })));
  if (cmd === '/update' || cmd === '/version') return tg(env, updateMsg(env, await checkUpdate(env)));
  if (cmd === '/status') {
    const age = async (k) => { const e = await getExness(env, k).catch(() => null); return e ? `${Math.round(e.age)} মিনিট আগে` : '✖ নেই'; };
    return tg(env, `✅ ${botName(env)} চালু (v${botVer(env)})\nTelegram ✔ | KV ${KVB(env) ? '✔' : '✖ (memory)'} | TwelveData ${env.TWELVEDATA_KEY ? '✔' : '✖'} | Massive ${env.MASSIVE_KEY ? '✔' : '✖'}\nExness ফিড: XAU ${await age('XAU')} | BTC ${await age('BTC')}\nওজন: Exness ${Math.round(W_EX(env) * 100)}% + অন্যান্য ${100 - Math.round(W_EX(env) * 100)}%`);
  }
  return tg(env, '🤖 <b>Commands</b>\n/summary — বাংলা মার্কেট সামারি (Market Condition সহ)\n/dashboard — XAU/BTC লাইভ ড্যাশবোর্ড\n/xau — XAUUSD বিশ্লেষণ\n/btc — BTCUSD বিশ্লেষণ\n/bias — Max TF Bullish/Bearish % + DXY, XAU, BTC দিক\n/calendar — পরবর্তী High-impact ইভেন্ট\n/news — সর্বশেষ news\n/diag — Auto diagnosis (webhook নিজে ঠিক করে)\n/update — GitHub ভার্সন\n/status — bot status');
}

/* --------------------------- EA config endpoint --------------------- */
async function eaConfig(env, url) {
  // v1.4: no token check here — the EA's config fetch (/ea_config.json) cannot send ?t=, and this endpoint only returns a pause flag.
  let pause = false, reason = '';
  try {
    const cal = await getCalendar(env), now = Date.now();
    const before = +(env.PAUSE_BEFORE_MIN || 10), after = +(env.PAUSE_AFTER_MIN || 10);
    const ev = cal.find((e) => now >= e.t - before * 60000 && now <= e.t + after * 60000);
    if (ev) { pause = true; reason = `${ev.cur} ${ev.title}`.replace(/"/g, "'"); }
  } catch (e) { /* calendar down -> do not pause */ }
  const body = { pause, reason, sym: url.searchParams.get('sym') || '' };
  const sy = String(body.sym).toUpperCase();
  const lot = sy.includes('XAU') ? env.EA_LOT_XAU : sy.includes('BTC') ? env.EA_LOT_BTC : env.EA_LOT;   // XAU 0.5 / BTC 1 (info only; set InpLotSize in the EA)
  if (lot && +lot > 0) body.lot = +lot;
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}


/* ------------------------------ entry ------------------------------- */
const WEEKDAY_CRON = '*/5 * * * 1-5';   // XAU: Mon-Fri only.  The other cron ('*/5 * * * *') runs BTC every day.
async function run(env, when, cron) {
  const min = when.getUTCMinutes(), hour = when.getUTCHours(), dow = when.getUTCDay();
  const weekend = dow === 0 || dow === 6;
  const xauCron = cron === WEEKDAY_CRON, btcCron = cron && !xauCron;
  const syms = !cron ? Object.keys(SYMS) : xauCron ? ['XAU'] : ['BTC'];
  const jobs = syms.map((k) => safe(() => signalJob(env, k)));
  // shared jobs (calendar / news / pulse / digest) run once per tick: on the weekday cron, or on the BTC cron at weekends
  if (!cron || xauCron || (btcCron && weekend)) {
    jobs.push(safe(() => calendarAlerts(env)));
    if (min % 15 === 0) jobs.push(safe(() => newsJob(env, false)));
    if (min < 5) jobs.push(safe(() => pulse(env)));
    if (min < 5 && hour === +(env.DIGEST_HOUR_UTC || 0)) jobs.push(safe(() => digest(env)));
  }
  // auto diagnosis (+ webhook auto-repair) every 30 min, GitHub version check hourly — once per tick, on the BTC cron (runs every day)
  if (!cron || btcCron) {
    if (min % 30 < 5) jobs.push(safe(() => autoDiagnosis(env, DEPS)));
    if (min < 5) jobs.push(safe(() => autoUpdateCheck(env)));
  }
  await Promise.all(jobs);
}
const DEPS = { SYMS, analyzeSym, getExness };
export default {
  async scheduled(event, env, ctx) { env = cleanEnv(env); ctx.waitUntil(run(env, new Date(event.scheduledTime), event.cron)); },
  async fetch(req, env, ctx) {
    env = cleanEnv(env);
    const url = new URL(req.url);
    // self-repair: any visit to the Worker URL remembers the REAL origin and (at most every 30 min) re-checks the Telegram webhook
    if (req.method === 'GET' && !url.pathname.startsWith('/tg/')) {
      ctx.waitUntil(safe(async () => {
        if (!env.TELEGRAM_BOT_TOKEN || !env.WEBHOOK_SECRET) return;
        await kput(env, 'origin:last', url.origin);
        if (await kget(env, 'wh:chk')) return;
        await kput(env, 'wh:chk', '1', 1800);
        await ensureWebhook(env, url.origin, false);
      }));
    }
    if (req.method === 'POST' && url.pathname.startsWith('/tg/')) {
      if (!env.WEBHOOK_SECRET || url.pathname !== `/tg/${env.WEBHOOK_SECRET}`) { console.log('webhook: wrong or missing WEBHOOK_SECRET'); return new Response('forbidden', { status: 403 }); }
      const u = await req.json().catch(() => ({}));
      ctx.waitUntil(safe(() => onUpdate(env, u, command)));
      return new Response('ok');
    }
    if (req.method === 'GET' && (url.pathname === '/setwebhook' || url.pathname === '/health')) return adminHealth(env, url, DEPS);
    if (req.method === 'GET' && url.pathname === '/dashboard') {
      if (!env.WEBHOOK_SECRET || url.searchParams.get('k') !== env.WEBHOOK_SECRET) return new Response('forbidden', { status: 403 });
      return dashboardPage(env, DEPS);
    }
    if (req.method === 'POST' && url.pathname === '/ingest') return ingest(env, req, url);   // MT5 EA pushes Exness candles
    if (req.method === 'POST' && url.pathname === '/bias') return biasIn(env, req, url);       // MT5 EA pushes the Trend Bias table
    if (url.searchParams.get('sym')) return eaConfig(env, url);        // used by the MT5 EA (InpWorkerUrl)
    return new Response('signals-bot ok', { status: 200 });
  },
};
export const __t = { tg, biasMsg, analyze, summaryMsg, analyzeSym, emaArr, rsiArr, atrArr, adxArr, trapDetect, diagBreakout, parseRSS, sigMsg, warnMsg, trapMsg, statusLine };
