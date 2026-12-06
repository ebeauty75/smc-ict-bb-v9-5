/* dashboard.js — live dashboard: Telegram text (/dashboard) and an HTML page (GET /dashboard?k=<WEBHOOK_SECRET>) */
import { esc, fx, bdt, KVB, botName, botVer } from './util.js';
import { condLine } from './market.js';

const lotOf = (env, k) => (k === 'XAU' ? env.EA_LOT_XAU : env.EA_LOT_BTC) || '-';
const tick = (b) => (b ? '✅' : '❌');

export async function dashData(env, deps) {
  const rows = [];
  for (const k of Object.keys(deps.SYMS)) {
    const S = deps.SYMS[k];
    try {
      const a = await deps.analyzeSym(env, k), i = a.res.info;
      const dir = i.trend === 'UP' ? 'BUY' : i.trend === 'DOWN' ? 'SELL' : null;
      const agree = !!dir && i.trend15 === i.trend;
      rows.push({ k, S, ok: true, price: i.price, trend: i.trend, trend15: i.trend15, rsi: i.rsi, adx: i.adx, atr: i.atr, src: a.src, exAge: a.exAge, stale: a.stale, signal: a.res.signal ? a.res.signal.dir : null, cond: a.cond, agree, dir, lot: lotOf(env, k), bias: a.bias });
    } catch (e) { rows.push({ k, S, ok: false, err: String((e && e.message) || e).slice(0, 80) }); }
  }
  return rows;
}

export async function dashboardMsg(env, deps) {
  const rows = await dashData(env, deps);
  let t = `📊 <b>DASHBOARD — ${esc(botName(env))}</b> v${esc(botVer(env))}\n🕒 ${bdt(Date.now())} | M5 + M15\n━━━━━━━━━━━━\n`;
  for (const r of rows) {
    if (!r.ok) { t += `${r.S.icon} <b>${r.S.name}</b> ❌ ডেটা নেই (${esc(r.err)})\n\n`; continue; }
    const up = r.trend === 'UP', dn = r.trend === 'DOWN';
    t += `${r.S.icon} <b>${r.S.name}</b>  <code>${fx(r.price, r.S.dec)}</code>  ${up ? '🟢' : dn ? '🔴' : '⚪'}\n`;
    t += `${tick(up || dn)} M5: <b>${r.trend}</b>   ${tick(r.agree)} M15: <b>${r.trend15}</b>\n`;
    t += `🌡 মার্কেট: ${condLine(r.cond)}\n`;
    t += `📈 RSI ${fx(r.rsi, 0)} | ADX ${fx(r.adx, 0)} | ATR ${fx(r.atr, r.S.dec)}\n`;
    t += `${r.signal ? (r.signal === 'BUY' ? '🟢 সিগন্যাল: BUY ✅' : '🔴 সিগন্যাল: SELL ✅') : r.agree ? `🟡 M5+M15 মিলেছে (${r.dir}) — এন্ট্রি-ক্যান্ডেলের অপেক্ষা` : '⚪ এন্ট্রি নেই (M5/M15 মেলেনি)'}\n`;
    t += `📡 ${r.src === 'exness' ? `Exness MT5 ✅ (${Math.round(r.exAge)}মি)` : 'বাহ্যিক সোর্স ⚠️'} | Lot ${esc(r.lot)}${r.stale ? ' | 💤 বাজার বন্ধ' : ''}\n\n`;
  }
  t += `⚙️ KV ${KVB(env) ? '✅' : '❌'} | Cron: XAU */5 Mon-Fri, BTC */5 daily | TF 5m\n`;
  t += `🔌 TwelveData ${env.TWELVEDATA_KEY ? '✅' : '❌'} (${esc(env.TWELVEDATA_URL || 'api.twelvedata.com')}) | Massive ${env.MASSIVE_KEY ? '✅' : '❌'} (${esc(env.MASSIVE_URL || 'api.massive.com')})\n/diag — সমস্যা খুঁজুন | /update — ভার্সন`;
  return t;
}

export async function dashboardPage(env, deps) {
  const rows = await dashData(env, deps);
  const card = (r) => r.ok
    ? `<div class="c"><h2>${r.S.icon} ${r.S.name} <span class="${r.trend === 'UP' ? 'g' : r.trend === 'DOWN' ? 'r' : ''}">${fx(r.price, r.S.dec)}</span></h2>
<p>${tick(r.trend !== 'FLAT')} M5 <b>${r.trend}</b> &nbsp; ${tick(r.agree)} M15 <b>${r.trend15}</b></p>
<p>Market: <b>${r.cond.icon} ${r.cond.en}</b></p>
<p>RSI ${fx(r.rsi, 0)} · ADX ${fx(r.adx, 0)} · ATR ${fx(r.atr, r.S.dec)}</p>
<p>${r.signal ? `<b class="${r.signal === 'BUY' ? 'g' : 'r'}">${r.signal} ✅</b>` : r.agree ? `M5+M15 agree (${r.dir})` : 'no entry'} · lot ${esc(r.lot)} · ${r.src}</p></div>`
    : `<div class="c"><h2>${r.S.icon} ${r.S.name}</h2><p class="r">❌ ${esc(r.err)}</p></div>`;
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="60">
<title>${esc(botName(env))} dashboard</title><style>body{font:16px system-ui;background:#0b1020;color:#e6e9f2;margin:0;padding:16px}h1{font-size:18px}.c{background:#141b33;border-radius:12px;padding:12px 16px;margin:12px 0}h2{margin:0 0 6px;font-size:18px}p{margin:4px 0}.g{color:#3ddc84}.r{color:#ff5c5c}small{color:#8b93ad}</style>
<h1>📊 ${esc(botName(env))} v${esc(botVer(env))}</h1>${rows.map(card).join('')}<small>${bdt(Date.now())} · refresh 60s · KV ${KVB(env) ? 'ok' : 'none'}</small>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
