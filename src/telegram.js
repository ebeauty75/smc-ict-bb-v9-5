/* telegram.js — sending, webhook registration, command router (receives the update) */
import { esc, safe, kget, kput } from './util.js';

export async function tg(env, text, chat) {
  const to = chat || env.TELEGRAM_CHAT_ID;
  if (!env.TELEGRAM_BOT_TOKEN || !to) { console.log('Telegram secrets missing'); return false; }
  const send = (txt, html) => fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: to, text: txt, ...(html ? { parse_mode: 'HTML' } : {}), disable_web_page_preview: true }),
  });
  let r = await send(String(text).slice(0, 4000), true);
  if (!r.ok) {
    console.log('telegram fail', r.status, await r.text());
    if (r.status === 400) {      // usually "can't parse entities" -> resend as plain text instead of staying silent
      const plain = String(text).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').slice(0, 4000);
      r = await send(plain, false);
      if (!r.ok) console.log('telegram plain fail', r.status, await r.text());
    }
  }
  return r.ok;
}
export async function tgAction(env, chat) {
  try {
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendChatAction`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, action: 'typing' }),
    });
  } catch (e) { /* cosmetic only */ }
}

export async function tgApi(env, method, body) {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false, description: 'TELEGRAM_BOT_TOKEN secret missing' };
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    return await r.json();
  } catch (e) { return { ok: false, description: String((e && e.message) || e) }; }
}

export const CMD_LIST = [
  { command: 'dashboard', description: 'ড্যাশবোর্ড — XAU/BTC লাইভ অবস্থা' },
  { command: 'summary', description: 'বাংলা মার্কেট সামারি' },
  { command: 'help', description: 'সব কমান্ডের তালিকা' },
  { command: 'xau', description: 'XAUUSD বিশ্লেষণ' },
  { command: 'btc', description: 'BTCUSD বিশ্লেষণ' },
  { command: 'bias', description: 'Max TF Bullish/Bearish % + DXY/XAU/BTC দিক' },
  { command: 'calendar', description: 'পরবর্তী High-impact ইভেন্ট' },
  { command: 'news', description: 'সর্বশেষ news' },
  { command: 'diag', description: 'Auto diagnosis — সমস্যা খুঁজে ঠিক করে' },
  { command: 'update', description: 'GitHub ভার্সন চেক' },
  { command: 'status', description: 'Bot status' },
];

/* the webhook URL this Worker must have registered at Telegram */
export const webhookUrl = (env, origin) => `${(origin || env.PUBLIC_URL || '').replace(/\/+$/, '')}/tg/${env.WEBHOOK_SECRET}`;   // real request origin wins over PUBLIC_URL (a wrong workers.dev subdomain in PUBLIC_URL was a silent-bot cause)

/* register (or repair) the webhook + command menu.  force=true always re-registers. */
export async function ensureWebhook(env, origin, force = false) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.WEBHOOK_SECRET) return { ok: false, why: 'TELEGRAM_BOT_TOKEN / WEBHOOK_SECRET secret নেই' };
  if (!origin) origin = (await kget(env, 'origin:last').catch(() => null)) || '';
  if (!env.PUBLIC_URL && !origin) return { ok: false, why: 'PUBLIC_URL var নেই (Worker URL একবার ব্রাউজারে খুলুন)' };
  const want = webhookUrl(env, origin);
  const wi = await tgApi(env, 'getWebhookInfo');
  const cur = wi.ok && wi.result ? wi.result : {};
  const right = cur.url === want;
  if (right && !force) return { ok: true, changed: false, want, info: cur };
  const a = await tgApi(env, 'setWebhook', { url: want, allowed_updates: ['message', 'edited_message'], drop_pending_updates: false });
  const b = await tgApi(env, 'setMyCommands', { commands: CMD_LIST });
  return { ok: !!a.ok, changed: true, want, was: cur.url || '(none)', setWebhook: a.ok ? 'ok' : a.description, setMyCommands: b.ok ? 'ok' : b.description };
}

/* incoming Telegram update -> command(env, text) ; never silent */
export async function onUpdate(env, u, command) {
  const m = u.message || u.edited_message;
  if (!m || !m.text || !m.chat) return;
  const chat = String(m.chat.id), text = m.text.trim();
  const allowed = String(env.TELEGRAM_CHAT_ID || '').trim();
  if (!allowed || chat !== allowed) {
    if (text.startsWith('/')) await tg(env, `⛔ এই chat অনুমোদিত নয়।\nআপনার chat id: <code>${esc(chat)}</code>\nএটাই <b>TELEGRAM_CHAT_ID</b> secret-এ দিয়ে আবার deploy করুন।`, chat);
    return;
  }
  if (!text.startsWith('/') && m.chat.type !== 'private') return;     // in groups react to commands only
  try {
    await tgAction(env, chat);
    await command(env, text.toLowerCase());
  } catch (e) {
    console.log('command error', text, e && e.stack || String(e));
    await tg(env, `⚠️ <code>${esc(text.split(/\s/)[0])}</code> চালাতে সমস্যা হয়েছে:\n${esc(String((e && e.message) || e).slice(0, 300))}\n\nকিছুক্ষণ পরে আবার চেষ্টা করুন, অথবা /diag দিন।`, chat);
  }
}
