/* shared helpers (used by every module) */
export const UA = 'Mozilla/5.0 (compatible; SMC_ICT_BB_v9_5/9.5)';
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escA = (s) => esc(s).replace(/"/g, '&quot;');
export const fx = (x, d) => Number(x).toFixed(d);
export const bdt = (ms) =>
  new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' BDT';
export const bdtDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
export const hm = (min) => { const m = Math.round(min); return m >= 60 ? `${Math.floor(m / 60)}ঘ ${m % 60}মি` : `${m}মি`; };
export const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
export const safe = async (fn) => { try { return await fn(); } catch (e) { console.log('job error:', e && e.stack || String(e)); } };

export async function getText(url, ttl = 0) {
  const init = { headers: { 'User-Agent': UA, Accept: '*/*' } };
  if (ttl) init.cf = { cacheTtl: ttl, cacheEverything: true };
  const r = await fetch(url, init);
  if (!r.ok) throw new Error(`${url.slice(0, 60)} -> ${r.status}`);
  return r.text();
}
export const getJSON = async (url, ttl = 0) => JSON.parse(await getText(url, ttl));

/* ---- state (KV).  Binding name: XauBTC_Analytics_KV (older names kept as fallback) ---- */
const mem = new Map();
export const KVB = (env) => env.XauBTC_Analytics_KV || env.SMC_ICT_BB_v9_5_KV || env.STATE;
export const kv = (env) => KVB(env) || {
  get: async (k) => (mem.has(k) ? mem.get(k) : null),
  put: async (k, v) => { mem.set(k, v); },
};
export const kget = (env, k) => kv(env).get(k);
export const kput = (env, k, v, ttl) => kv(env).put(k, String(v), ttl ? { expirationTtl: Math.max(60, ttl) } : undefined);
export const botName = (env) => env.BOT_NAME || 'smc-ict-bb-v9-5';
export const botVer = (env) => env.BOT_VERSION || '9.5';

/* trim secrets/vars (a pasted secret with a trailing space/newline silently breaks Telegram) */
export function cleanEnv(env) {
  const o = Object.create(null);
  for (const k of Object.keys(env)) o[k] = typeof env[k] === 'string' ? env[k].trim() : env[k];
  return o;
}
