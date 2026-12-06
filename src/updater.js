/* updater.js — auto update check.  The Worker cannot rewrite itself: GitHub Actions deploys every push to `main`.
   This module reads version.txt from GitHub and tells you (Telegram) when the repo has a newer version than the running Worker. */
import { esc, kget, kput, botName, botVer, getText } from './util.js';
import { tg } from './telegram.js';

export const versionUrl = (env) => env.GITHUB_VERSION_URL || 'https://raw.githubusercontent.com/ebeauty75/smc-ict-bb-v9-5/main/version.txt';

export async function checkUpdate(env) {
  const run = botVer(env);
  try {
    const txt = (await getText(versionUrl(env) + '?cb=' + Date.now())).trim().split(/\s+/)[0];
    return { ok: true, running: run, github: txt, same: txt === run };
  } catch (e) {
    return { ok: false, running: run, error: String((e && e.message) || e).slice(0, 120) };
  }
}
export function updateMsg(env, r) {
  const url = versionUrl(env);
  if (!r.ok) return `❌ <b>${esc(botName(env))}</b> — GitHub ভার্সন পড়া যায়নি\n${esc(r.error)}\n\n🔧 repo Public কিনা, <code>version.txt</code> রুটে আছে কিনা দেখুন:\n${esc(url)}`;
  if (r.same) return `✅ <b>${esc(botName(env))}</b> আপডেটেড\nচলমান: <b>v${esc(r.running)}</b> | GitHub: <b>v${esc(r.github)}</b>`;
  return `🆕 <b>${esc(botName(env))}</b> — নতুন ভার্সন পাওয়া গেছে\nচলমান: <b>v${esc(r.running)}</b> → GitHub: <b>v${esc(r.github)}</b>\n\n🔄 GitHub Actions (Actions ট্যাব) deploy শেষ করলে নিজে আপডেট হবে।\nMT5 EA আপডেট করতে নতুন .mq5 compile করে চার্টে আবার লাগান।`;
}
/* hourly: notify ONCE per new version */
export async function autoUpdateCheck(env) {
  const r = await checkUpdate(env);
  if (!r.ok || r.same) return r;
  const key = 'upd:' + r.github;
  if (!(await kget(env, key))) { await tg(env, updateMsg(env, r)); await kput(env, key, '1', 7 * 86400); }
  return r;
}
