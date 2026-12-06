/* diagnosis.js — auto diagnosis (+ auto-repair of the Telegram webhook) */
import { esc, KVB, kget, kput, hash, botName, botVer } from './util.js';
import { tg, tgApi, ensureWebhook, webhookUrl } from './telegram.js';
import { checkUpdate } from './updater.js';

const ok = (name, detail = '') => ({ ok: true, name, detail });
const bad = (name, detail, fix) => ({ ok: false, name, detail, fix });

export async function diagnose(env, deps, { fix = false, origin = '' } = {}) {
  const c = [];
  if (!origin) origin = (await kget(env, 'origin:last').catch(() => null)) || '';
  // 1. secrets
  const sec = { TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID: env.TELEGRAM_CHAT_ID, WEBHOOK_SECRET: env.WEBHOOK_SECRET, EA_TOKEN: env.EA_TOKEN || env.EA_SECRET };
  for (const [k, v] of Object.entries(sec)) c.push(v ? ok(k + ' secret') : bad(k + ' secret', 'নেই', `Cloudflare → Worker → Settings → Variables and Secrets → ${k} যোগ করুন (বা GitHub Secret + আবার deploy)`));
  c.push(env.TWELVEDATA_KEY ? ok('TWELVEDATA_KEY') : { ok: true, name: 'TWELVEDATA_KEY', detail: 'নেই (ঐচ্ছিক)', warn: true });
  c.push(env.MASSIVE_KEY ? ok('MASSIVE_KEY') : { ok: true, name: 'MASSIVE_KEY', detail: 'নেই (ঐচ্ছিক)', warn: true });
  // 2. KV
  if (!KVB(env)) c.push(bad('KV binding', 'XauBTC_Analytics_KV bind হয়নি (memory ব্যবহার হচ্ছে)', 'wrangler.toml-এ [[kv_namespaces]] binding="XauBTC_Analytics_KV", id="120e3eba295043fc81e94dc6c2490014" দিয়ে আবার deploy করুন'));
  else {
    try { await kput(env, 'diag:probe', String(Date.now()), 120); const v = await kget(env, 'diag:probe'); c.push(v ? ok('KV read/write') : bad('KV read/write', 'লিখে পড়া যায়নি')); }
    catch (e) { c.push(bad('KV read/write', String((e && e.message) || e).slice(0, 100), 'KV লিমিট/binding দেখুন')); }
  }
  // 3. Telegram + webhook
  if (env.TELEGRAM_BOT_TOKEN) {
    const me = await tgApi(env, 'getMe');
    c.push(me.ok ? ok('Telegram bot', '@' + ((me.result && me.result.username) || 'bot')) : bad('Telegram bot', me.description || 'getMe failed', 'TELEGRAM_BOT_TOKEN ভুল — BotFather থেকে নতুন টোকেন নিয়ে secret আপডেট করুন'));
    if (env.WEBHOOK_SECRET && me.ok) {
      const want = webhookUrl(env, origin);
      let wi = await tgApi(env, 'getWebhookInfo'); let cur = (wi.result || {});
      if (cur.url !== want) {
        if (fix) {
          const r = await ensureWebhook(env, origin, true);
          c.push(r.ok ? { ok: true, name: 'Webhook', detail: '🔧 নিজে ঠিক করা হয়েছে → ' + want.replace(env.WEBHOOK_SECRET, '***'), fixed: true } : bad('Webhook', 'ঠিক করা যায়নি: ' + (r.setWebhook || r.why)));
        } else c.push(bad('Webhook', 'অন্য URL-এ আছে বা নেই → ' + (cur.url ? cur.url.replace(env.WEBHOOK_SECRET, '***') : '(none)'), '/diag বা /setwebhook?k=... দিন — নিজে ঠিক করবে'));
      } else if (cur.last_error_message) c.push(bad('Webhook', 'Telegram শেষ error: ' + cur.last_error_message, 'WEBHOOK_SECRET আর URL মিলছে কিনা দেখুন'));
      else c.push(ok('Webhook', 'এই Worker-এ নিবন্ধিত'));
    }
  }
  // 4. Exness (EA) feed
  const wd = new Date().getUTCDay();
  for (const k of Object.keys(deps.SYMS)) {
    const e = await deps.getExness(env, k).catch(() => null);
    const closed = k === 'XAU' && (wd === 6 || (wd === 0 && new Date().getUTCHours() < 22));
    if (!e) c.push(closed ? ok(`EA ফিড ${k}`, 'বাজার বন্ধ') : bad(`EA ফিড ${k}`, 'ডেটা আসেনি', 'MT5: InpIngestUrl, Allow WebRequest, EA চালু কিনা দেখুন'));
    else if (e.age > 15 && !closed) c.push(bad(`EA ফিড ${k}`, `${Math.round(e.age)} মিনিট আগের`, 'EA/MT5 বন্ধ বা WebRequest ব্লক'));
    else c.push(ok(`EA ফিড ${k}`, `${Math.round(e.age)} মিনিট আগে`));
  }
  // 5. GitHub version
  const u = await checkUpdate(env);
  c.push(!u.ok ? { ok: true, name: 'GitHub version', detail: '⚠️ ' + u.error, warn: true } : u.same ? ok('GitHub version', 'v' + u.github) : { ok: true, name: 'GitHub version', detail: `🆕 v${u.github} (চলমান v${u.running})`, warn: true });
  return { checks: c, problems: c.filter((x) => !x.ok) };
}

export function diagText(env, r) {
  let t = `🩺 <b>Auto diagnosis — ${esc(botName(env))}</b> (v${esc(botVer(env))})\n━━━━━━━━━━━━\n`;
  for (const x of r.checks) t += `${x.ok ? (x.warn ? '🟡' : '✅') : '❌'} ${esc(x.name)}${x.detail ? ' — ' + esc(x.detail) : ''}\n`;
  if (r.problems.length) {
    t += `\n🔧 <b>সমাধান</b>\n`;
    for (const x of r.problems) if (x.fix) t += `• ${esc(x.name)}: ${esc(x.fix)}\n`;
  } else t += `\n🟢 <b>সব ঠিক আছে</b>`;
  return t;
}

/* every 30 min from the cron: repair the webhook automatically, alert only when the problem set CHANGES */
export async function autoDiagnosis(env, deps) {
  const r = await diagnose(env, deps, { fix: true });
  const sig = hash(r.problems.map((p) => p.name + p.detail).join('|'));
  const prev = await kget(env, 'diag:sig');
  if (sig !== prev) {
    await kput(env, 'diag:sig', sig, 6 * 3600);
    if (r.problems.length || r.checks.some((x) => x.fixed)) await tg(env, diagText(env, r));
  }
  return r;
}

/* GET /health?k=<WEBHOOK_SECRET>  and  GET /setwebhook?k=<WEBHOOK_SECRET> */
export async function adminHealth(env, url, deps) {
  const isH = url.pathname === '/health';
  if (!env.WEBHOOK_SECRET || url.searchParams.get('k') !== env.WEBHOOK_SECRET) return new Response(isH ? 'signals-bot ok' : 'forbidden', { status: isH ? 200 : 403 });
  const r = await diagnose(env, deps, { fix: url.pathname === '/setwebhook', origin: url.origin });
  const out = {
    name: botName(env), version: botVer(env),
    secrets: { TELEGRAM_BOT_TOKEN: !!env.TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID: !!env.TELEGRAM_CHAT_ID, WEBHOOK_SECRET: true, EA_TOKEN: !!(env.EA_TOKEN || env.EA_SECRET), TWELVEDATA_KEY: !!env.TWELVEDATA_KEY, MASSIVE_KEY: !!env.MASSIVE_KEY },
    kv: !!KVB(env),
    checks: r.checks.map((x) => `${x.ok ? (x.warn ? 'WARN' : 'OK') : 'FAIL'} ${x.name}${x.detail ? ' - ' + x.detail : ''}`),
    problems: r.problems.map((x) => `${x.name}: ${x.detail}${x.fix ? ' => ' + x.fix : ''}`),
  };
  if (r.problems.length) out.problem = out.problems[0];
  return new Response(JSON.stringify(out, null, 2), { headers: { 'content-type': 'application/json' } });
}
