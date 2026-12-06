/* market.js — market condition classifier: Bullish / Bearish / Choppy / Sideways / Range-bound
   Same Choppy rule as the MT5 EA (flat Bollinger mid band AND (squeeze OR whipsaw)). */
import { fx } from './util.js';

const sma = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);

export const COND = {
  bullish: { key: 'bullish', en: 'BULLISH', bn: 'বুলিশ (ঊর্ধ্বমুখী)', icon: '🟢' },
  bearish: { key: 'bearish', en: 'BEARISH', bn: 'বেয়ারিশ (নিম্নমুখী)', icon: '🔴' },
  choppy: { key: 'choppy', en: 'CHOPPY', bn: 'চপি (এন্ট্রি বন্ধ)', icon: '🌀' },
  sideways: { key: 'sideways', en: 'SIDEWAYS', bn: 'সাইডওয়েজ (দিক নেই)', icon: '➡️' },
  range: { key: 'range', en: 'RANGE-BOUND', bn: 'রেঞ্জ-বাউন্ড (সাপোর্ট–রেসিস্ট্যান্সের মধ্যে)', icon: '📦' },
};

export function marketCondition(c5, info) {
  const n = c5.length - 1;
  if (n < 70) return { ...COND.sideways, why: 'ডেটা কম', cross: 0, widthRatio: 0 };
  const cl = c5.map((x) => x.c);
  // Bollinger(20,2) width + mid band
  const widths = [], mids = [];
  for (let i = 19; i <= n; i++) {
    const w = cl.slice(i - 19, i + 1), m = sma(w);
    const sd = Math.sqrt(sma(w.map((x) => (x - m) ** 2)));
    mids.push(m); widths.push(4 * sd);
  }
  const wN = widths[widths.length - 1], avgW = sma(widths.slice(-48));
  const mN = mids[mids.length - 1], m5 = mids[mids.length - 6];
  const widthRatio = avgW > 0 ? wN / avgW : 1;
  const flat = wN > 0 ? Math.abs(mN - m5) < wN * 0.05 : true;
  const squeeze = widthRatio < 0.75;
  let cross = 0;
  for (let i = n - 19; i <= n; i++) {
    const j = mids.length - 1 - (n - i);
    if (j < 1) continue;
    if ((cl[i] - mids[j]) * (cl[i - 1] - mids[j - 1]) < 0) cross++;
  }
  const chop = flat && (squeeze || cross >= 6);
  // dealing range (last 48 bars = 4h)
  const hi = Math.max(...c5.slice(n - 47, n + 1).map((x) => x.h));
  const lo = Math.min(...c5.slice(n - 47, n + 1).map((x) => x.l));
  const atr = info.atr || 1, rngAtr = (hi - lo) / atr;
  const extra = { cross, widthRatio, support: lo, resistance: hi, rngAtr };
  const adx = info.adx ?? 0;
  if (chop) return { ...COND.choppy, why: `Bollinger ${flat ? 'flat' : ''}${squeeze ? ' + squeeze' : ''}${cross >= 6 ? ` + whipsaw(${cross})` : ''}`.trim(), ...extra };
  if (info.trend === 'UP' && adx >= 18 && info.trend15 !== 'DOWN') return { ...COND.bullish, why: `EMA20>EMA50, ADX ${fx(adx, 0)}`, ...extra };
  if (info.trend === 'DOWN' && adx >= 18 && info.trend15 !== 'UP') return { ...COND.bearish, why: `EMA20<EMA50, ADX ${fx(adx, 0)}`, ...extra };
  if (adx < 20 && rngAtr <= 8) return { ...COND.range, why: `৪ ঘণ্টার রেঞ্জ ${fx(rngAtr, 1)}×ATR, ADX ${fx(adx, 0)}`, ...extra };
  return { ...COND.sideways, why: `ADX ${fx(adx, 0)}, M5 ${info.trend}/M15 ${info.trend15}`, ...extra };
}

export const condLine = (c) => `${c.icon} <b>${c.en}</b> — ${c.bn}`;
