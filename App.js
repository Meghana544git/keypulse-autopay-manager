// KeyPulse & AutoPay Manager — single-file Expo Snack app (SDK 58)
// No demo data. Everything you add is saved on this phone (AsyncStorage).
// Packages Snack will ask you to add: expo-blur, expo-linear-gradient, expo-notifications,
// expo-document-picker, expo-file-system, expo-clipboard, @react-native-async-storage/async-storage

import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet, Modal, TextInput, Platform, StatusBar,
  KeyboardAvoidingView, Animated, Alert, Share, AppState, useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';import * as Clipboard from 'expo-clipboard';

/* ═══════════════════════════ 1. PURE LOGIC (no UI) ═══════════════════════════ */
// <<PURE>>
const DAY = 86400000;
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const daysUntil = (d) => Math.round((startOfDay(d) - startOfDay(new Date())) / DAY);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const at9am = (d) => { const x = new Date(d); x.setHours(9, 0, 0, 0); return x; };
const pad2 = (n) => String(n).padStart(2, '0');
const fmtDate = (d) => { const x = new Date(d); return `${pad2(x.getDate())}/${pad2(x.getMonth() + 1)}/${x.getFullYear()}`; };
const fmtShort = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// Indian digit grouping: 1,23,456
const fmt = (n) => {
  const s = String(Math.round(n));
  if (s.length <= 3) return s;
  return `${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${s.slice(-3)}`;
};
const inr = (n) => `₹${fmt(n)}`;
const num = (s) => {
  if (s == null) return NaN;
  const t = String(s).replace(/[^0-9.]/g, '');
  return t && /\d/.test(t) ? Number(t) : NaN;
};

const CYCLES = ['Weekly', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly'];
const CYCLE_PM = { Weekly: 52 / 12, Monthly: 1, Quarterly: 1 / 3, 'Half-yearly': 1 / 6, Yearly: 1 / 12 };
const monthlyEq = (b) => b.amount * (CYCLE_PM[b.cycle] || 1);

function addCycle(d, cycle) {
  const x = new Date(d);
  const day = x.getDate();
  if (cycle === 'Weekly') {
    x.setDate(day + 7);
  } else {
    const months = cycle === 'Quarterly' ? 3 : cycle === 'Half-yearly' ? 6 : cycle === 'Yearly' ? 12 : 1;
    x.setDate(1);
    x.setMonth(x.getMonth() + months);
    const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
    x.setDate(Math.min(day, last));
  }
  return x;
}

/* ---- date + csv helpers ---- */
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function mkDate(d, m, y) {
  if (y < 100) y += 2000;
  const dt = new Date(y, m, d);
  return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d ? dt : null;
}
const DATE_RES = [
  { re: /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/, f: (m) => mkDate(+m[3], +m[2] - 1, +m[1]) },
  { re: /\b(\d{1,2})[-/. ]([A-Za-z]{3})[a-z]*[-/. ,]*(\d{2,4})\b/, f: (m) => { const mo = MONTHS[m[2].toLowerCase()]; return mo === undefined ? null : mkDate(+m[1], mo, +m[3]); } },
  { re: /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/, f: (m) => mkDate(+m[1], +m[2] - 1, +m[3]) },
];
function findDate(s) {
  for (const { re, f } of DATE_RES) {
    const m = String(s).match(re);
    if (m) { const d = f(m); if (d) return { date: d, text: m[0] }; }
  }
  return null;
}
function splitDelim(line, d) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (ch === d && !q) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/* ---- statement parser ---- */
const M = [
  ['netflix', 'Netflix', 'video', 1],
  ['spotify', 'Spotify', 'music', 1],
  ['youtube\\s*(?:premium|music)|youtubepremium|google\\s*youtube', 'YouTube Premium', 'music', 1],
  ['prime\\s*video|amazon\\s*prime|amzn\\s*prime|primevideo', 'Amazon Prime', 'video', 1],
  ['hotstar|disney|jiocinema|jio\\s*cinema', 'JioHotstar', 'video', 1],
  ['zee\\s*5|zee5', 'ZEE5', 'video', 1],
  ['sony\\s*liv|sonyliv', 'SonyLIV', 'video', 1],
  ['amazon\\s*music', 'Amazon Music', 'music', 1],
  ['apple\\s*music', 'Apple Music', 'music', 1],
  ['gaana', 'Gaana', 'music', 1],
  ['wynk', 'Wynk Music', 'music', 1],
  ['saavn', 'JioSaavn', 'music', 1],
  ['swiggy\\s*one|swiggyone', 'Swiggy One', 'food', 1],
  ['zomato\\s*gold|zomatogold', 'Zomato Gold', 'food', 1],
  ['swiggy', 'Swiggy', 'orders', 0],
  ['zomato', 'Zomato', 'orders', 0],
  ['google\\s*one|googleone|google\\s*storage', 'Google One', 'cloud', 1],
  ['icloud|apple\\.com\\/bill|apple\\s*services|itunes', 'Apple iCloud', 'cloud', 1],
  ['dropbox', 'Dropbox', 'cloud', 1],
  ['microsoft|office\\s*365|m365', 'Microsoft 365', 'cloud', 1],
  ['chatgpt|openai', 'ChatGPT / OpenAI', 'ai', 1],
  ['anthropic|claude\\.ai', 'Claude', 'ai', 1],
  ['perplexity', 'Perplexity', 'ai', 1],
  ['midjourney', 'Midjourney', 'ai', 1],
  ['github', 'GitHub', 'dev', 1],
  ['railway', 'Railway', 'hosting', 1],
  ['vercel', 'Vercel', 'hosting', 1],
  ['digitalocean', 'DigitalOcean', 'hosting', 1],
  ['hostinger', 'Hostinger', 'hosting', 1],
  ['godaddy', 'GoDaddy', 'hosting', 1],
  ['amazon\\s*web|\\baws\\b', 'AWS', 'hosting', 1],
  ['adobe', 'Adobe', 'design', 1],
  ['canva', 'Canva', 'design', 1],
  ['figma', 'Figma', 'design', 1],
  ['notion', 'Notion', 'productivity', 1],
  ['linkedin', 'LinkedIn Premium', 'career', 1],
  ['duolingo', 'Duolingo', 'learning', 1],
  ['coursera|udemy|unacademy', 'Online Course', 'learning', 1],
  ['cult\\.?fit|cultfit', 'Cult.fit', 'fitness', 1],
  ['audible', 'Audible', 'books', 1],
  ['amazon|amzn', 'Amazon', 'orders', 0],
  ['flipkart', 'Flipkart', 'orders', 0],
  ['\\buber\\b|\\bola\\b|rapido', 'Cab rides', 'orders', 0],
];
const MERCHANTS = M.map(([re, name, cat, sub]) => ({ re: new RegExp(re, 'i'), name, cat, sub: !!sub }));
const DUP_LABELS = { music: 'Music streaming', video: 'Video streaming', cloud: 'Cloud storage', ai: 'AI assistants', food: 'Food-delivery memberships' };
const CAT_ICON = { video: 'film', music: 'musical-notes', food: 'fast-food', cloud: 'cloud', ai: 'sparkles', hosting: 'server', dev: 'logo-github', design: 'color-palette', fitness: 'barbell', learning: 'school', career: 'briefcase', books: 'book', productivity: 'document-text' };

const GATEWAY = /razorpay|payu|cashfree|billdesk|ccavenue|stripe|paypal|instamojo|pinelabs|juspay|payment\s*gateway|pg\s*payment/i;
const IGNORE = /\b(sip|mutual\s*fund|zerodha|groww|emi|loan|insurance|lic|rent|salary|interest|atm|cash\s*(?:wdl|withdrawal)|tax|ppf|nps)\b/i;
const NOISE = new Set(['upi', 'dr', 'cr', 'imps', 'neft', 'rtgs', 'pos', 'ecom', 'ach', 'nach', 'autopay', 'mandate', 'debit', 'credit', 'payment', 'paid', 'to', 'from', 'txn', 'transaction', 'ref', 'no', 'by', 'transfer', 'tfr', 'trf', 'via', 'com', 'in', 'pvt', 'ltd', 'limited', 'private', 'india', 'online', 'the', 'of', 'for', 'bank', 'axis', 'hdfc', 'icici', 'sbi', 'kotak', 'yes', 'idfc', 'indusind', 'paytm', 'phonepe', 'gpay', 'googlepay', 'okaxis', 'okicici', 'okhdfcbank', 'oksbi', 'ybl', 'ibl', 'axl', 'paytmbank', 'ptsbi', 'ptyes', 'apl', 'si', 'recurring', 'mob', 'mobile', 'banking', 'inb', 'ib', 'bil', 'bill', 'purchase', 'utr', 'rrn', 'chq', 'cheque', 'clg', 'ac', 'upiautopay']);

const AMT_RE = /(?:₹|rs\.?|inr)\s*-?\s*[\d,]+(?:\.\d{1,2})?|-?\b\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?\b|-?\b\d+\.\d{1,2}\b/gi;
const BAL_RE = /(?:avl\.?|available|closing|running|ledger|opening)?\s*bal(?:ance|\.)?[:\s.\-]*(?:(?:₹|rs\.?|inr)\s*)?-?[\d,]+(?:\.\d{1,2})?\s*(?:cr|dr)?/gi;
const DR_RE = /(?:^|[^a-z])(dr|debit(?:ed)?|withdrawal|wdl|purchase|sent|paid|autopay|mandate|nach|ach)(?![a-z])/i;
const CR_RE = /(?:^|[^a-z])(cr|credit(?:ed)?|received|deposit|refund|reversal|salary|interest|cashback)(?![a-z])/i;

function dirOf(t) {
  const di = t.search(DR_RE);
  const ci = t.search(CR_RE);
  if (di >= 0 && (ci < 0 || di < ci)) return 'debit';
  if (ci >= 0) return 'credit';
  return 'debit'; // no hint either way: treat as a debit
}
const titleCase = (s) => s.toLowerCase().replace(/(^|\s)([a-z])/g, (m, a, b) => a + b.toUpperCase());

function cleanTokens(text) {
  return text
    .replace(/[\w.\-]+@[\w]+/g, (m) => m.split('@')[0]) // VPA handle -> only the part before @
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .filter((t) => {
      if (t.length < 2 || NOISE.has(t.toLowerCase())) return false;
      const digits = (t.match(/\d/g) || []).length;
      if (digits >= 5 || /^\d+$/.test(t)) return false; // ref ids, account numbers
      if (t.length >= 5 && digits / t.length > 0.4) return false; // IFSC / UTR style codes
      return true;
    });
}

function identify(desc) {
  if (IGNORE.test(desc)) return { ignore: true };
  for (const m of MERCHANTS) if (m.re.test(desc)) return { name: m.name, cat: m.cat, sub: m.sub, known: true, gateway: false };
  const toks = cleanTokens(desc);
  const gateway = GATEWAY.test(desc);
  const name = toks.length ? titleCase(toks.slice(0, 3).join(' ')) : (gateway ? 'Payment Gateway' : 'Unknown Merchant');
  return { name, cat: 'other', sub: true, known: false, gateway };
}

function mapHeader(cells) {
  const c = cells.map((x) => x.toLowerCase());
  const find = (re) => c.findIndex((x) => re.test(x));
  const m = {
    date: find(/date/),
    desc: find(/narration|description|particulars|details|remarks/),
    debit: find(/debit|withdrawal|\bdr\b/),
    credit: find(/credit|deposit|\bcr\b/),
    amount: find(/^(txn |transaction )?amount/),
    type: find(/^(txn |transaction )?type|dr\/cr|cr\/dr/),
  };
  if (m.debit >= 0 && m.debit === m.credit) { m.type = m.debit; m.debit = -1; m.credit = -1; }
  return m.desc >= 0 ? m : null;
}

function parseFreeLine(raw) {
  let s = raw.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  let date = null;
  const dt = findDate(s);
  if (dt) { date = dt.date; s = s.replace(dt.text, ' '); }
  s = s.replace(BAL_RE, ' ');
  const found = s.match(AMT_RE);
  let amount = NaN; let matched = '';
  if (found && found.length) { matched = found[0]; amount = num(matched); }
  else {
    const m = s.match(/(?:^|\s)(\d{2,6})(?=\s|$)/);
    if (m) { matched = m[1]; amount = Number(m[1]); }
  }
  if (!(amount > 0)) return null;
  const neg = /^\s*-/.test(matched);
  s = s.replace(matched, ' ');
  const dir = dirOf(s, neg);
  s = s.replace(AMT_RE, ' '); // drop any other amounts (balances)
  return { date, amount, dir, desc: s };
}

function cycleFromTxs(txs) {
  if (!txs.every((t) => t.date)) return null;
  const ds = txs.map((t) => t.date).sort((a, b) => a - b);
  if (ds.length < 2) return null;
  const gaps = [];
  for (let i = 1; i < ds.length; i++) gaps.push((ds[i] - ds[i - 1]) / DAY);
  gaps.sort((a, b) => a - b);
  const med = gaps[Math.floor(gaps.length / 2)];
  if (med >= 5 && med <= 9) return 'Weekly';
  if (med >= 24 && med <= 38) return 'Monthly';
  if (med >= 80 && med <= 100) return 'Quarterly';
  if (med >= 170 && med <= 195) return 'Half-yearly';
  if (med >= 350 && med <= 380) return 'Yearly';
  return null;
}

function analyzeStatement(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, 20000);
  const stats = { lines: 0, debits: 0 };
  const txs = [];

  // 1) look for a CSV header row (Date + Narration/Description ...)
  let map = null; let delim = ','; let headerIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 40) && !map; i++) {
    const l = lines[i];
    if (!/date/i.test(l) || !/narration|description|particulars|details|remarks/i.test(l)) continue;
    for (const d of [',', ';', '\t', '|']) {
      const cells = splitDelim(l, d);
      if (cells.length >= 3) { const mm = mapHeader(cells); if (mm) { map = mm; delim = d; headerIdx = i; break; } }
    }
  }

  lines.forEach((line, idx) => {
    if (!line.trim()) return;
    stats.lines++;
    if (idx <= headerIdx) return;
    let tx = null;
    if (map) {
      const cells = splitDelim(line, delim);
      if (cells.length >= 3 && cells[map.desc] !== undefined) {
        const desc = cells[map.desc] || '';
        const date = map.date >= 0 ? (findDate(cells[map.date] || '') || {}).date || null : null;
        let amount = NaN; let dir = 'debit';
        if (map.debit >= 0 && num(cells[map.debit]) > 0) { amount = num(cells[map.debit]); dir = 'debit'; }
        else if (map.credit >= 0 && num(cells[map.credit]) > 0) { amount = num(cells[map.credit]); dir = 'credit'; }
        else if (map.amount >= 0) {
          const raw = cells[map.amount] || '';
          amount = num(raw);
          dir = dirOf(`${map.type >= 0 ? cells[map.type] || '' : ''} ${raw} ${desc}`, /^\s*-|\(/.test(raw));
        }
        if (amount > 0) tx = { date, amount, dir, desc };
      }
    } else {
      tx = parseFreeLine(line);
    }
    if (tx && tx.dir === 'debit') txs.push({ ...tx, idx });
  });

  // 2) group debits by merchant
  const groups = new Map();
  txs.forEach((t) => {
    const info = identify(t.desc);
    if (info.ignore) return;
    stats.debits++;
    const key = info.name.toLowerCase();
    if (!groups.has(key)) groups.set(key, { ...info, key, txs: [] });
    groups.get(key).txs.push({ amount: t.amount, date: t.date, idx: t.idx });
  });

  // 3) recurring detection
  const subs = []; const unknown = [];
  groups.forEach((g) => {
    const sorted = g.txs.every((t) => t.date) ? [...g.txs].sort((a, b) => a.date - b.date) : [...g.txs].sort((a, b) => a.idx - b.idx);
    if (g.gateway && !g.known) unknown.push({ key: g.key, name: g.name, count: sorted.length, total: sorted.reduce((s, t) => s + t.amount, 0) });
    if (sorted.length < 2) return;
    const amts = sorted.map((t) => t.amount);
    const max = Math.max(...amts); const min = Math.min(...amts);
    const identical = max === min;
    const consistent = (max - min) / max <= 0.3; // allows price hikes
    const cyc = cycleFromTxs(sorted);
    let ok;
    if (g.known && g.sub) ok = true;
    else if (g.known) ok = identical;
    else ok = consistent && (sorted.every((t) => t.date) ? !!cyc : true);
    if (!ok) return;

    const cycle = cyc || 'Monthly';
    const last = sorted[sorted.length - 1]; const prev = sorted[sorted.length - 2];
    let next;
    if (last.date) {
      next = addCycle(last.date, cycle);
      for (let i = 0; i < 500 && startOfDay(next) < startOfDay(new Date()); i++) next = addCycle(next, cycle);
    } else next = addDays(new Date(), 7);
    subs.push({
      key: g.key, name: g.name, cat: g.cat, known: g.known, gateway: g.gateway, count: sorted.length,
      latest: last.amount, prev: prev.amount, cycle, monthly: last.amount * CYCLE_PM[cycle],
      next: at9am(next).toISOString(),
      hike: last.amount > prev.amount + 0.49 ? { from: prev.amount, to: last.amount } : null,
    });
  });
  subs.sort((a, b) => b.monthly - a.monthly);

  // 4) findings
  const findings = [];
  subs.filter((s) => s.hike).forEach((s) => findings.push({
    id: 'hike:' + s.key, group: 'Price hikes', status: 'warning', icon: 'trending-up',
    title: `${s.name} price went up`,
    sub: `${inr(s.hike.from)} → ${inr(s.hike.to)} (+${Math.round(((s.hike.to - s.hike.from) / s.hike.from) * 100)}%)`,
  }));
  const byCat = {};
  subs.filter((s) => s.known && DUP_LABELS[s.cat]).forEach((s) => { (byCat[s.cat] = byCat[s.cat] || []).push(s); });
  Object.keys(byCat).forEach((cat) => {
    if (byCat[cat].length < 2) return;
    findings.push({
      id: 'dup:' + cat, group: 'Duplicate apps', status: 'warning', icon: 'copy',
      title: `${DUP_LABELS[cat]}: ${byCat[cat].map((s) => s.name).join(' + ')}`,
      sub: `Together ${inr(byCat[cat].reduce((s, x) => s + x.monthly, 0))}/month. Do you need both?`,
    });
  });
  unknown.forEach((u) => findings.push({
    id: 'unk:' + u.key, group: 'Unrecognized debits', status: 'critical', icon: 'help-circle',
    title: `${u.name}`,
    sub: `${u.count} debit${u.count > 1 ? 's' : ''} · ${inr(u.total)} total. Check you know this charge.`,
  }));

  const totalMonthly = subs.reduce((s, x) => s + x.monthly, 0);
  return { stats, subs, findings, totalMonthly, totalYearly: totalMonthly * 12 };
}

/* ---- usage log import (CSV / JSON) ---- */
function parseUsageLog(text) {
  const t = String(text).replace(/^\uFEFF/, '').trim();
  if (!t) throw new Error('The file is empty');
  if (t[0] === '{' || t[0] === '[') {
    const j = JSON.parse(t);
    if (Array.isArray(j)) {
      let sum = 0;
      j.forEach((e) => {
        if (typeof e === 'number') sum += e;
        else if (e && typeof e === 'object') {
          const v = [e.tokens, e.total_tokens, e.count, e.requests, e.used, e.n].map(Number).find(Number.isFinite);
          sum += v !== undefined ? v : 1;
        } else sum += 1;
      });
      return { mode: 'add', add: sum, rows: j.length };
    }
    const used = Number(j.used);
    if (!Number.isFinite(used)) throw new Error('JSON needs a numeric "used" (or be a list of entries)');
    const limit = Number(j.limit);
    return { mode: 'set', used, limit: limit > 0 ? limit : undefined, rows: 1 };
  }
  const lines = t.split(/\r?\n/).filter((l) => l.trim());
  const d = [',', ';', '\t'].find((x) => lines[0].includes(x)) || ',';
  const head = splitDelim(lines[0], d).map((c) => c.toLowerCase());
  const col = head.findIndex((c) => /^(tokens|total_tokens|count|requests|used|n)$/.test(c));
  if (col >= 0) {
    let sum = 0;
    lines.slice(1).forEach((l) => { const v = Number(splitDelim(l, d)[col]); sum += Number.isFinite(v) ? v : 0; });
    return { mode: 'add', add: sum, rows: lines.length - 1 };
  }
  const hasHeader = !/\d/.test(lines[0]);
  const rows = lines.length - (hasHeader ? 1 : 0);
  return { mode: 'add', add: rows, rows }; // every row counts as one request
}
// <</PURE>>

/* ═══════════════════════════ 2. DESIGN TOKENS ═══════════════════════════ */
const C = {
  bgTop: '#070B19', bgBottom: '#0F172A', cyan: '#06B6D4', violet: '#8B5CF6', emerald: '#10B981',
  amber: '#F59E0B', rose: '#F43F5E', text: '#F8FAFC', muted: '#94A3B8',
  glass: 'rgba(255,255,255,0.08)', glassStrong: 'rgba(255,255,255,0.12)', border: 'rgba(255,255,255,0.18)',
};
const STATUS = {
  safe: { color: C.emerald, label: 'Healthy' },
  warning: { color: C.amber, label: 'Warning' },
  critical: { color: C.rose, label: 'Critical' },
  paused: { color: C.muted, label: 'Paused' },
};
const NUM = { fontVariant: ['tabular-nums'] };
const TOP_PAD = (StatusBar.currentHeight || 28) + 8;
const MONO = Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' });
const STORAGE_KEY = 'keypulse:v2';

const pctOf = (k) => (k.limit > 0 ? Math.min(100, Math.floor((k.used / k.limit) * 100)) : 0);
const keyStatus = (p) => (p >= 90 ? 'critical' : p >= 70 ? 'warning' : 'safe');
const billStatus = (b) => {
  if (b.paused) return 'paused';
  const d = daysUntil(b.nextDate);
  return d <= 0 ? 'critical' : d <= 3 ? 'warning' : 'safe';
};
const billBadge = (b) => {
  if (b.paused) return 'Paused';
  const d = daysUntil(b.nextDate);
  if (d < 0) return `Overdue ${Math.abs(d)}d`;
  if (d === 0) return 'AutoPay Today';
  if (d === 1) return 'Due tomorrow';
  return d <= 3 ? `Due in ${d} days` : `In ${d} days`;
};
const dayLabel = (d) => (d <= 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d} days`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ═══════════════════════════ 3. NOTIFICATIONS ═══════════════════════════ */
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function setupNotifications() {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('keypulse', {
        name: 'KeyPulse reminders', importance: Notifications.AndroidImportance.HIGH, lightColor: C.cyan,
      });
    }
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') await Notifications.requestPermissionsAsync();
  } catch (e) { console.warn('Notification setup failed', e); }
}

async function notifyNow(title, body) {
  try {
    await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: { channelId: 'keypulse' } });
  } catch (e) {
    try { await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null }); } catch (e2) { console.warn(e2); }
  }
}

async function scheduleAt(date, title, body) {
  if (date <= new Date()) return;
  const T = Notifications.SchedulableTriggerInputTypes || {};
  const trigger = T.DATE ? { type: T.DATE, date, channelId: 'keypulse' } : { date, channelId: 'keypulse' };
  await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger });
}

// Wipe and rebuild all bill reminders: 2 days before + 9 AM on the day.
async function rescheduleBills(bills) {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
    for (const b of bills) {
      if (b.paused) continue;
      const due = at9am(b.nextDate);
      await scheduleAt(addDays(due, -2), `${b.name} debits in 2 days`, `${inr(b.amount)} AutoPay on ${fmtDate(due)}. Keep your balance ready.`);
      await scheduleAt(due, `${b.name} AutoPay today`, `${inr(b.amount)} is due today.`);
    }
  } catch (e) { console.warn('Could not schedule reminders', e); }
}

/* ═══════════════════════════ 4. FILES + POLLING ═══════════════════════════ */
async function readFileText(asset) {
  try { if (asset.file && typeof asset.file.text === 'function') return await asset.file.text(); } catch (e) {}
  try { if (FileSystem.File) return await new FileSystem.File(asset.uri).text(); } catch (e) {}
  try { if (FileSystem.readAsStringAsync) return await FileSystem.readAsStringAsync(asset.uri); } catch (e) {}
  const r = await fetch(asset.uri);
  return await r.text();
}

async function pickTextFile() {
  const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets || !res.assets.length) return null;
  const a = res.assets[0];
  return { name: a.name || 'file', text: await readFileText(a) };
}

async function fetchUsage(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const used = Number(j.used);
    if (!Number.isFinite(used)) throw new Error('JSON needs a numeric "used"');
    const limit = Number(j.limit);
    return { used, limit: Number.isFinite(limit) && limit > 0 ? limit : undefined };
  } finally { clearTimeout(timer); }
}

const PY_SNIPPET = `from http.server import *; import json, threading; used, limit = 0, 1500   # your quota
def log_request(n=1): globals()['used'] += n                                # call after every API request
threading.Thread(target=lambda: HTTPServer(('', 3000), type('H', (BaseHTTPRequestHandler,), {'do_GET': lambda s: (s.send_response(200), s.end_headers(), s.wfile.write(json.dumps({'used': used, 'limit': limit}).encode()))})).serve_forever(), daemon=True).start()`;
const JS_SNIPPET = `let used = 0, limit = 1500;                    // your quota
const logRequest = (n = 1) => (used += n);    // call after every API request
require('http').createServer((q, r) => r.end(JSON.stringify({ used, limit }))).listen(3000);`;

/* ═══════════════════════════ 5. GLASS BUILDING BLOCKS ═══════════════════════════ */
function Orb({ color, size, style }) {
  return (
    <View pointerEvents="none" style={[{ position: 'absolute', width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}>
      {[1, 0.8, 0.6, 0.4, 0.22].map((r, i) => (
        <View key={i} style={{ position: 'absolute', width: size * r, height: size * r, borderRadius: size, backgroundColor: color, opacity: 0.055 }} />
      ))}
    </View>
  );
}

function Glass({ children, style, glow, intensity = 30, radius = 22, padding = 16, tint }) {
  return (
    <View style={[{
      borderRadius: radius, backgroundColor: 'rgba(7,11,25,0.35)', shadowColor: glow || '#000',
      shadowOpacity: glow ? 0.5 : 0.3, shadowRadius: glow ? 18 : 14, shadowOffset: { width: 0, height: 8 }, elevation: glow ? 10 : 6,
    }, style]}>
      <View style={{ borderRadius: radius, overflow: 'hidden', borderWidth: 1, borderColor: C.border }}>
        <BlurView intensity={intensity} tint="dark" experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: tint || C.glass }]} />
        {glow ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: 1, borderColor: glow + '55' }]} /> : null}
        <View style={{ padding }}>{children}</View>
      </View>
    </View>
  );
}

function GlowDot({ color, size = 9 }) {
  return <View style={{ width: size, height: size, borderRadius: size, backgroundColor: color, shadowColor: color, shadowOpacity: 1, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 6 }} />;
}

function PulseDot({ color = C.emerald, size = 9 }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(a, { toValue: 1, duration: 1400, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [a]);
  return (
    <View style={{ width: size * 2.6, height: size * 2.6, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: size, height: size, borderRadius: size, backgroundColor: color, opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }), transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] }) }] }} />
      <GlowDot color={color} size={size} />
    </View>
  );
}

function Ago({ ts, style }) {
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(i); }, []);
  if (!ts) return <Text style={style}>never</Text>;
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  const t = s < 60 ? `${s} sec ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
  return <Text style={style}>{t}</Text>;
}

function Badge({ label, color }) {
  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: color + '26', borderWidth: 1, borderColor: color + '66', alignSelf: 'flex-start' }}>
      <Text style={{ color, fontSize: 11, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

function Pill({ label, icon, onPress, color = C.text, flex, small, disabled }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      android_ripple={{ color: 'rgba(255,255,255,0.15)' }}
      style={({ pressed }) => ({
        flex, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
        paddingVertical: small ? 7 : 10, paddingHorizontal: small ? 12 : 16, borderRadius: 999, overflow: 'hidden', opacity: disabled ? 0.45 : 1,
        backgroundColor: pressed ? C.glassStrong : C.glass, borderWidth: 1, borderColor: color === C.text ? C.border : color + '77',
      })}
    >
      {icon ? <Ionicons name={icon} size={small ? 13 : 15} color={color} /> : null}
      <Text style={{ color, fontWeight: '700', fontSize: small ? 12 : 13 }}>{label}</Text>
    </Pressable>
  );
}

function ProgressBar({ pct, color }) {
  return (
    <View style={{ height: 10, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.10)' }}>
      <View style={{ width: `${Math.max(pct, 2)}%`, height: 10, borderRadius: 999, backgroundColor: color + 'CC', shadowColor: color, shadowOpacity: 0.9, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 4 }} />
    </View>
  );
}

function SectionTitle({ children, right }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 22, marginBottom: 10 }}>
      <Text style={{ color: C.text, fontSize: 18, fontWeight: '700' }}>{children}</Text>
      {right}
    </View>
  );
}

function EmptyState({ icon, title, text, actions }) {
  return (
    <Glass glow={C.violet} padding={22} style={{ marginTop: 14 }}>
      <View style={{ alignItems: 'center' }}>
        <View style={{ width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: C.glassStrong, borderWidth: 1, borderColor: C.border }}>
          <Ionicons name={icon} size={26} color={C.cyan} />
        </View>
        <Text style={{ color: C.text, fontSize: 18, fontWeight: '800', marginTop: 14, textAlign: 'center' }}>{title}</Text>
        <Text style={{ color: C.muted, fontSize: 13.5, marginTop: 6, textAlign: 'center', lineHeight: 20 }}>{text}</Text>
        <View style={{ gap: 10, marginTop: 18, alignSelf: 'stretch' }}>
          {actions.map((a) => <Pill key={a.label} icon={a.icon} label={a.label} color={a.color || C.cyan} onPress={a.onPress} />)}
        </View>
      </View>
    </Glass>
  );
}

function Chips({ options, value, onChange }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
      {options.map((o) => {
        const on = o === value;
        return (
          <Pressable key={o} onPress={() => onChange(o)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: on ? C.cyan + '2E' : C.glass, borderWidth: 1, borderColor: on ? C.cyan : C.border }}>
            <Text style={{ color: on ? C.cyan : C.text, fontSize: 12.5, fontWeight: '700' }}>{o}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Field({ label, hint, style, ...props }) {
  return (
    <View style={{ marginTop: 12 }}>
      <Text style={{ color: C.muted, fontSize: 12.5, marginBottom: 6 }}>{label}</Text>
      <TextInput
        placeholderTextColor="#64748B"
        autoCapitalize="none"
        autoCorrect={false}
        {...props}
        style={[{ color: C.text, fontSize: 15, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: C.border }, props.multiline && { minHeight: 110, textAlignVertical: 'top' }, style]}
      />
      {hint ? <Text style={{ color: C.muted, fontSize: 11.5, marginTop: 5, lineHeight: 16 }}>{hint}</Text> : null}
    </View>
  );
}

function ModalShell({ visible, onClose, title, children, glow = C.cyan }) {
  const { height } = useWindowDimensions();
  return (
    <Modal transparent animationType="fade" visible={visible} onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, backgroundColor: 'rgba(7,11,25,0.8)', justifyContent: 'center', padding: 14 }}>
        <Glass glow={glow} intensity={60} tint="rgba(15,23,42,0.6)" padding={0}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 18, paddingTop: 16, paddingBottom: 6 }}>
            <Text style={{ color: C.text, fontSize: 19, fontWeight: '800', flex: 1 }}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={12}><Ionicons name="close" size={24} color={C.muted} /></Pressable>
          </View>
          <ScrollView style={{ maxHeight: height * 0.74 }} contentContainerStyle={{ padding: 18, paddingTop: 6 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {children}
          </ScrollView>
        </Glass>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Toast({ msg }) {
  if (!msg) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: TOP_PAD + 82, left: 24, right: 24, zIndex: 50 }}>
      <Glass radius={999} padding={12} glow={C.cyan} intensity={50}>
        <Text style={{ color: C.text, fontSize: 13, fontWeight: '600', textAlign: 'center' }}>{msg}</Text>
      </Glass>
    </View>
  );
}

/* ═══════════════════════════ 6. TOP BAR + DOCK ═══════════════════════════ */
function TopBar({ alertCount, onBell }) {
  return (
    <View style={{ position: 'absolute', top: TOP_PAD, left: 16, right: 16, zIndex: 20 }}>
      <Glass radius={24} padding={0} intensity={40}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 }}>
          <View>
            <Text style={{ color: C.text, fontSize: 20, fontWeight: '800', letterSpacing: 0.3 }}>KeyPulse</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}>
              <GlowDot color={C.emerald} size={7} />
              <Text style={{ color: C.muted, fontSize: 11.5 }}>Offline Local</Text>
            </View>
          </View>
          <Pressable onPress={onBell} hitSlop={10} style={{ padding: 6 }}>
            <Ionicons name="notifications-outline" size={24} color={C.text} />
            {alertCount > 0 && (
              <View style={{ position: 'absolute', top: 0, right: 0, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: C.rose, alignItems: 'center', justifyContent: 'center', shadowColor: C.rose, shadowOpacity: 1, shadowRadius: 6, elevation: 6 }}>
                <Text style={[{ color: '#fff', fontSize: 10.5, fontWeight: '800' }, NUM]}>{alertCount}</Text>
              </View>
            )}
          </Pressable>
        </View>
      </Glass>
    </View>
  );
}

const TABS = [
  { id: 'home', label: 'Dashboard', icon: 'grid-outline', iconOn: 'grid' },
  { id: 'keys', label: 'API Keys', icon: 'key-outline', iconOn: 'key' },
  { id: 'pay', label: 'AutoPay', icon: 'card-outline', iconOn: 'card' },
  { id: 'alerts', label: 'Alerts', icon: 'notifications-outline', iconOn: 'notifications' },
];

function Dock({ tab, onChange }) {
  return (
    <View style={{ position: 'absolute', left: 16, right: 16, bottom: 16, zIndex: 30 }}>
      <Glass radius={999} padding={0} intensity={45} glow={C.cyan}>
        <View style={{ flexDirection: 'row', padding: 8 }}>
          {TABS.map((t) => {
            const on = tab === t.id;
            return (
              <Pressable key={t.id} onPress={() => onChange(t.id)} style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 999, backgroundColor: on ? 'rgba(6,182,212,0.18)' : 'transparent', borderWidth: on ? 1 : 0, borderColor: C.cyan + '66' }}>
                <Ionicons name={on ? t.iconOn : t.icon} size={21} color={on ? C.cyan : C.muted} />
                <Text style={{ color: on ? C.cyan : C.muted, fontSize: 10.5, fontWeight: '700', marginTop: 2 }}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </Glass>
    </View>
  );
}

/* ═══════════════════════════ 7. SCREENS ═══════════════════════════ */
function Dashboard({ keys, bills, timeline, liveCount, lastSync, syncing, onSync, goScan, goAddKey }) {
  if (!keys.length && !bills.length) {
    return (
      <EmptyState
        icon="pulse"
        title="Welcome to KeyPulse"
        text="Nothing is tracked yet. Scan a bank or UPI statement to find your subscriptions, or add an API key to watch its quota."
        actions={[
          { label: 'Scan UPI / Bank Statement', icon: 'scan', onPress: goScan },
          { label: '+ Add API Key', icon: 'key', onPress: goAddKey, color: C.violet },
        ]}
      />
    );
  }
  const active = bills.filter((b) => !b.paused);
  const endOfMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0, 23, 59, 59);
  const dueNow = active.filter((b) => new Date(b.nextDate) <= endOfMonth);
  const dueTotal = dueNow.reduce((s, b) => s + b.amount, 0);
  const monthly = active.reduce((s, b) => s + monthlyEq(b), 0);
  const statuses = keys.map((k) => keyStatus(pctOf(k)));
  const count = (s) => statuses.filter((x) => x === s).length;

  return (
    <>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Glass style={{ flex: 1 }} glow={C.cyan} padding={14}>
          <Text style={{ color: C.muted, fontSize: 12.5 }}>₹ Due This Month</Text>
          <Text style={[{ color: C.text, fontSize: 28, fontWeight: '800', marginTop: 8, textShadowColor: C.cyan, textShadowRadius: 14 }, NUM]}>{inr(dueTotal)}</Text>
          <Text style={[{ color: C.muted, fontSize: 12, marginTop: 6 }, NUM]}>{dueNow.length} pending · {inr(monthly)}/mo total</Text>
        </Glass>
        <Glass style={{ flex: 1 }} glow={C.violet} padding={14}>
          <Text style={{ color: C.muted, fontSize: 12.5 }}>API Keys Health</Text>
          {keys.length ? (
            <>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
                {statuses.map((s, i) => <GlowDot key={i} color={STATUS[s].color} size={14} />)}
              </View>
              <View style={{ marginTop: 12, gap: 3 }}>
                <Text style={[{ color: C.emerald, fontSize: 12 }, NUM]}>{count('safe')} healthy</Text>
                <Text style={[{ color: C.amber, fontSize: 12 }, NUM]}>{count('warning')} warning</Text>
                <Text style={[{ color: C.rose, fontSize: 12 }, NUM]}>{count('critical')} critical</Text>
              </View>
            </>
          ) : (
            <Pressable onPress={goAddKey}><Text style={{ color: C.cyan, fontSize: 13, marginTop: 14, fontWeight: '700' }}>+ Add your first key</Text></Pressable>
          )}
        </Glass>
      </View>

      <Glass style={{ marginTop: 12 }} padding={14} glow={liveCount ? C.emerald : undefined}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {liveCount ? <PulseDot /> : <GlowDot color={C.muted} />}
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.text, fontWeight: '700', fontSize: 14 }}>Live Sync</Text>
            {liveCount ? (
              <Text style={{ color: C.muted, fontSize: 12.5, marginTop: 2 }}>
                <Text style={NUM}>{liveCount}</Text> key{liveCount > 1 ? 's' : ''} polling every 60s · synced <Ago ts={lastSync} style={{ color: C.emerald, fontWeight: '700' }} />
              </Text>
            ) : (
              <Text style={{ color: C.muted, fontSize: 12.5, marginTop: 2 }}>No live endpoints. Add a Polling URL to a key to turn this on.</Text>
            )}
          </View>
          {liveCount ? <Pill small icon="sync" label={syncing ? 'Syncing' : 'Sync now'} onPress={onSync} color={C.emerald} /> : null}
        </View>
      </Glass>

      <SectionTitle right={<Text style={{ color: C.muted, fontSize: 12.5 }}>Next 7 days</Text>}>Upcoming Reminders</SectionTitle>
      {timeline.length === 0 ? (
        <Glass><Text style={{ color: C.muted }}>Nothing due in the next 7 days. You're all clear.</Text></Glass>
      ) : (
        <Glass>
          {timeline.map((e, i) => {
            const st = STATUS[e.status];
            return (
              <View key={e.id} style={{ flexDirection: 'row', gap: 14 }}>
                <View style={{ alignItems: 'center', width: 24 }}>
                  <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: st.color + '26', borderWidth: 1, borderColor: st.color + '88' }}>
                    <Ionicons name={e.icon} size={13} color={st.color} />
                  </View>
                  {i < timeline.length - 1 && <View style={{ flex: 1, width: 1.5, backgroundColor: 'rgba(255,255,255,0.14)', marginVertical: 2 }} />}
                </View>
                <View style={{ flex: 1, paddingBottom: i < timeline.length - 1 ? 18 : 0 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ color: C.text, fontWeight: '700', fontSize: 15, flex: 1 }}>{e.title}</Text>
                    <Text style={{ color: st.color, fontSize: 12, fontWeight: '700' }}>{dayLabel(e.days)}</Text>
                  </View>
                  <Text style={[{ color: C.muted, fontSize: 12.5, marginTop: 2 }, NUM]}>{e.sub}</Text>
                </View>
              </View>
            );
          })}
        </Glass>
      )}
    </>
  );
}

function KeysScreen({ keys, onAdd, onSnippet, onLog, onReset, onImport, onHistory, onDelete, onSync, syncing }) {
  return (
    <>
      <Glass padding={12} radius={18} style={{ marginBottom: 4 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Ionicons name="information-circle" size={18} color={C.cyan} style={{ marginTop: 1 }} />
          <Text style={{ color: C.muted, fontSize: 12, lineHeight: 17, flex: 1 }}>
            Android blocks apps from silently watching other apps' traffic. So live tracking works 3 ways: (a) auto-poll a webhook/JSON endpoint every 60 seconds, (b) import a usage log CSV/JSON, or (c) log usage manually in one tap. Only the last 4 characters of a key are ever stored.
          </Text>
        </View>
      </Glass>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
        <Pill flex={1} icon="add" label="+ Add API Key" onPress={onAdd} color={C.cyan} />
        <Pill flex={1} icon="code-slash" label="Logger Snippet" onPress={onSnippet} color={C.violet} />
      </View>

      {keys.length === 0 ? (
        <EmptyState
          icon="key"
          title="No API keys yet"
          text="Add a key's label, last 4 characters and quota. Then log usage, import a log, or point KeyPulse at a JSON endpoint."
          actions={[{ label: '+ Add API Key', icon: 'add-circle', onPress: onAdd }]}
        />
      ) : (
        keys.map((k) => {
          const pct = pctOf(k);
          const hit = k.limit > 0 && k.used >= k.limit;
          const st = STATUS[hit ? 'critical' : keyStatus(pct)];
          return (
            <Glass key={k.id} style={{ marginTop: 14 }} glow={st.color}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ color: C.text, fontSize: 17, fontWeight: '700' }}>{k.label}</Text>
                  <Text style={[{ color: C.muted, fontSize: 13, marginTop: 3, letterSpacing: 1 }, NUM]}>••••••••...{k.suffix}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 8 }}>
                  <Badge label={k.provider} color={C.cyan} />
                  <Pressable onPress={() => onDelete(k)} hitSlop={10}><Ionicons name="trash-outline" size={17} color={C.muted} /></Pressable>
                </View>
              </View>

              {k.project ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 }}>
                  <Ionicons name="folder-open-outline" size={14} color={C.violet} />
                  <Text style={{ color: C.violet, fontSize: 12.5, fontWeight: '600' }}>{k.project}</Text>
                </View>
              ) : null}

              {k.pollUrl ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8 }}>
                  {k.syncError ? <GlowDot color={C.rose} size={8} /> : <PulseDot size={7} />}
                  {k.syncError ? (
                    <Text style={{ color: C.rose, fontSize: 12, flex: 1 }}>Sync failed: {k.syncError}</Text>
                  ) : (
                    <Text style={{ color: C.muted, fontSize: 12 }}>Live · last synced <Ago ts={k.lastSync} style={{ color: C.emerald, fontWeight: '700' }} /></Text>
                  )}
                </View>
              ) : null}

              <View style={{ marginTop: 14 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
                  <Text style={[{ color: C.text, fontSize: 13 }, NUM]}>{fmt(k.used)} / {fmt(k.limit)} <Text style={{ color: C.muted }}>{k.unit}</Text></Text>
                  <Text style={[{ color: st.color, fontWeight: '800', fontSize: 14 }, NUM]}>{hit ? 'Limit reached' : `${pct}%`}</Text>
                </View>
                <ProgressBar pct={pct} color={st.color} />
                <Text style={{ color: C.muted, fontSize: 12, marginTop: 8 }}>Resets {dayLabel(daysUntil(k.resetDate)).toLowerCase()} · {k.cycle}</Text>
              </View>

              <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                <Pill flex={1} icon="add" label="+ Log Usage" onPress={() => onLog(k)} color={C.cyan} />
                <Pill flex={1} icon="refresh" label="Reset" onPress={() => onReset(k)} />
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <Pill flex={1} small icon="document-attach-outline" label="Import Log" onPress={() => onImport(k)} />
                <Pill flex={1} small icon="time-outline" label={`History (${(k.history || []).length})`} onPress={() => onHistory(k)} />
                {k.pollUrl ? <Pill small icon="sync" label={syncing ? '...' : 'Sync'} onPress={onSync} color={C.emerald} /> : null}
              </View>
            </Glass>
          );
        })
      )}
    </>
  );
}

function BillsScreen({ bills, onScan, onAdd, onPaid, onPause, onEdit, onDelete }) {
  const sorted = [...bills].sort((a, b) => new Date(a.nextDate) - new Date(b.nextDate));
  return (
    <>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Pill flex={1} icon="scan" label="Scan Statement" onPress={onScan} color={C.cyan} />
        <Pill flex={1} icon="add" label="+ Add Bill" onPress={onAdd} />
      </View>
      {sorted.length === 0 ? (
        <EmptyState
          icon="card"
          title="No AutoPays tracked"
          text="Scan a bank or UPI statement (CSV/TXT file or pasted lines) and KeyPulse finds repeating debits for you. Everything is read on this phone only."
          actions={[
            { label: 'Scan UPI / Bank Statement', icon: 'scan', onPress: onScan },
            { label: '+ Add Bill Manually', icon: 'add-circle', onPress: onAdd, color: C.violet },
          ]}
        />
      ) : (
        sorted.map((b) => {
          const st = STATUS[billStatus(b)];
          return (
            <Glass key={b.id} style={{ marginTop: 14, opacity: b.paused ? 0.7 : 1 }} glow={b.paused ? undefined : st.color}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: C.glassStrong, borderWidth: 1, borderColor: C.border }}>
                  <Ionicons name={b.icon || 'card'} size={22} color={C.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: C.text, fontSize: 17, fontWeight: '700' }}>{b.name}</Text>
                  <Text style={{ color: C.muted, fontSize: 12.5, marginTop: 2 }}>{b.cycle} · Next debit <Text style={NUM}>{fmtShort(b.nextDate)}</Text></Text>
                </View>
                <Text style={[{ color: C.text, fontSize: 19, fontWeight: '800' }, NUM]}>{inr(b.amount)}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
                <Badge label={billBadge(b)} color={st.color} />
                <View style={{ flexDirection: 'row', gap: 16 }}>
                  <Pressable onPress={() => onEdit(b)} hitSlop={10}><Ionicons name="create-outline" size={19} color={C.muted} /></Pressable>
                  <Pressable onPress={() => onDelete(b)} hitSlop={10}><Ionicons name="trash-outline" size={19} color={C.muted} /></Pressable>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                <Pill flex={1} icon="checkmark-circle-outline" label="Mark Paid" onPress={() => onPaid(b)} color={C.emerald} />
                <Pill flex={1} icon={b.paused ? 'play' : 'pause'} label={b.paused ? 'Resume' : 'Pause'} onPress={() => onPause(b)} />
              </View>
            </Glass>
          );
        })
      )}
    </>
  );
}

function AlertsScreen({ alerts, onDismiss, onTest }) {
  const groups = [];
  alerts.forEach((a) => { let g = groups.find((x) => x.name === a.group); if (!g) { g = { name: a.group, items: [] }; groups.push(g); } g.items.push(a); });
  return (
    <>
      {alerts.length === 0 ? (
        <EmptyState icon="shield-checkmark" title="All clear" text="No quota warnings, upcoming deadlines, price hikes or unrecognized debits right now. They show up here automatically." actions={[]} />
      ) : (
        groups.map((g) => (
          <View key={g.name}>
            <SectionTitle>{g.name}</SectionTitle>
            {g.items.map((a) => {
              const st = STATUS[a.status];
              return (
                <Glass key={a.id} style={{ marginBottom: 12 }} glow={st.color} padding={14}>
                  <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                    <Ionicons name={a.icon} size={22} color={st.color} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: C.text, fontWeight: '700', fontSize: 15 }}>{a.title}</Text>
                      <Text style={[{ color: C.muted, fontSize: 12.5, marginTop: 2, lineHeight: 18 }, NUM]}>{a.sub}</Text>
                    </View>
                    {a.dismissable ? <Pressable onPress={() => onDismiss(a.id)} hitSlop={10}><Ionicons name="close-circle-outline" size={22} color={C.muted} /></Pressable> : null}
                  </View>
                </Glass>
              );
            })}
          </View>
        ))
      )}
      <View style={{ marginTop: 14 }}>
        <Pill icon="paper-plane-outline" label="Send a test reminder (3 sec)" onPress={onTest} color={C.cyan} />
      </View>
    </>
  );
}

/* ═══════════════════════════ 8. MODALS ═══════════════════════════ */
const PROVIDERS = ['Gemini', 'OpenAI', 'Groq', 'Railway', 'Claude', 'Other'];
const KEY_CYCLES = { Daily: 1, Weekly: 7, Monthly: 30 };

function KeyModal({ visible, onClose, onSave }) {
  const [f, setF] = useState({ label: '', suffix: '', provider: 'Gemini', project: '', used: '', limit: '', unit: 'requests', cycle: 'Daily', pollUrl: '' });
  const [err, setErr] = useState('');
  useEffect(() => { if (visible) { setF({ label: '', suffix: '', provider: 'Gemini', project: '', used: '', limit: '', unit: 'requests', cycle: 'Daily', pollUrl: '' }); setErr(''); } }, [visible]);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));
  const save = () => {
    const limit = num(f.limit);
    if (!f.label.trim()) return setErr('Give the key a label.');
    if (!f.suffix.trim()) return setErr('Enter the last 4 characters of the key.');
    if (!(limit > 0)) return setErr('Enter the quota limit as a number.');
    if (f.pollUrl.trim() && !/^https?:\/\//i.test(f.pollUrl.trim())) return setErr('Polling URL must start with http:// or https://');
    const used = Number.isFinite(num(f.used)) ? num(f.used) : 0;
    const cycleDays = KEY_CYCLES[f.cycle];
    onSave({
      id: uid(), label: f.label.trim(), suffix: f.suffix.trim().slice(-4), provider: f.provider, project: f.project.trim(),
      used, limit, unit: f.unit.trim() || 'requests', cycle: f.cycle, cycleDays,
      resetDate: at9am(addDays(new Date(), cycleDays)).toISOString(), pollUrl: f.pollUrl.trim(),
      lastSync: null, syncError: null, n70: false, n100: false,
      history: [{ t: Date.now(), used, src: 'created' }],
    });
  };
  return (
    <ModalShell visible={visible} onClose={onClose} title="Add API Key">
      <Field label="Key label" placeholder="e.g. Gemini Free Tier" value={f.label} onChangeText={set('label')} autoCapitalize="sentences" />
      <Field label="Last 4 characters only" placeholder="a4f9" value={f.suffix} onChangeText={set('suffix')} hint="Never paste your full secret key. Only the last 4 characters are kept." />
      <Text style={{ color: C.muted, fontSize: 12.5, marginTop: 12 }}>Provider</Text>
      <Chips options={PROVIDERS} value={f.provider} onChange={set('provider')} />
      <Field label="Linked project (optional)" placeholder="e.g. Resume Bot" value={f.project} onChangeText={set('project')} autoCapitalize="sentences" />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="Used so far" placeholder="0" keyboardType="numeric" value={f.used} onChangeText={set('used')} style={NUM} /></View>
        <View style={{ flex: 1 }}><Field label="Quota limit" placeholder="1500" keyboardType="numeric" value={f.limit} onChangeText={set('limit')} style={NUM} /></View>
      </View>
      <Field label="Unit" placeholder="requests / tokens / hours" value={f.unit} onChangeText={set('unit')} />
      <Text style={{ color: C.muted, fontSize: 12.5, marginTop: 12 }}>Reset cycle</Text>
      <Chips options={Object.keys(KEY_CYCLES)} value={f.cycle} onChange={set('cycle')} />
      <Field label="Live Polling JSON URL (optional)" placeholder="https://your-server.com/usage" keyboardType="url" value={f.pollUrl} onChangeText={set('pollUrl')} hint={'Must return {"used": 123, "limit": 1500}. Checked every 60 seconds. Never put a secret key in this URL.'} />
      {err ? <Text style={{ color: C.rose, marginTop: 12, fontSize: 13 }}>{err}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
        <Pill flex={1} label="Cancel" onPress={onClose} />
        <Pill flex={1} label="Save Key" onPress={save} color={C.cyan} />
      </View>
    </ModalShell>
  );
}

function BillModal({ visible, initial, onClose, onSave }) {
  const blank = () => ({ name: '', amount: '', cycle: 'Monthly', date: fmtDate(addDays(new Date(), 1)) });
  const [f, setF] = useState(blank());
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!visible) return;
    setErr('');
    setF(initial ? { name: initial.name, amount: String(initial.amount), cycle: initial.cycle, date: fmtDate(initial.nextDate) } : blank());
  }, [visible, initial]);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));
  const save = () => {
    const amount = num(f.amount);
    const d = findDate(f.date);
    if (!f.name.trim()) return setErr('Enter a bill name.');
    if (!(amount > 0)) return setErr('Enter the amount in ₹.');
    if (!d) return setErr('Use the date format DD/MM/YYYY.');
    onSave({ ...(initial || { id: uid(), paused: false, icon: 'card' }), name: f.name.trim(), amount, cycle: f.cycle, nextDate: at9am(d.date).toISOString() });
  };
  return (
    <ModalShell visible={visible} onClose={onClose} title={initial ? 'Edit Bill' : 'Add Bill'}>
      <Field label="Bill name" placeholder="e.g. Netflix" value={f.name} onChangeText={set('name')} autoCapitalize="words" />
      <Field label="Amount (₹)" placeholder="649" keyboardType="numeric" value={f.amount} onChangeText={set('amount')} style={NUM} />
      <Text style={{ color: C.muted, fontSize: 12.5, marginTop: 12 }}>Billing cycle</Text>
      <Chips options={CYCLES} value={f.cycle} onChange={set('cycle')} />
      <Field label="Next debit date (DD/MM/YYYY)" placeholder="25/12/2026" value={f.date} onChangeText={set('date')} style={NUM} />
      {err ? <Text style={{ color: C.rose, marginTop: 12, fontSize: 13 }}>{err}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
        <Pill flex={1} label="Cancel" onPress={onClose} />
        <Pill flex={1} label="Save Bill" onPress={save} color={C.cyan} />
      </View>
    </ModalShell>
  );
}

function LogModal({ target, onClose, onSave }) {
  const [v, setV] = useState('');
  useEffect(() => { setV(''); }, [target]);
  const n = num(v);
  return (
    <ModalShell visible={!!target} onClose={onClose} title="Log usage">
      <Text style={{ color: C.muted, fontSize: 13 }}>{target ? `${target.label} · ${target.unit}` : ''}</Text>
      <Field label="How much did you just use?" placeholder="e.g. 25" keyboardType="numeric" autoFocus value={v} onChangeText={setV} style={NUM} />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
        <Pill flex={1} label="Cancel" onPress={onClose} />
        <Pill flex={1} label="Add usage" color={n > 0 ? C.cyan : C.muted} disabled={!(n > 0)} onPress={() => onSave(target, n)} />
      </View>
    </ModalShell>
  );
}

function HistoryModal({ target, onClose }) {
  const h = target ? target.history || [] : [];
  const label = { poll: 'Live poll', manual: 'Manual log', import: 'Log import', reset: 'Reset', 'auto-reset': 'Auto reset', created: 'Created' };
  return (
    <ModalShell visible={!!target} onClose={onClose} title="Usage history">
      <Text style={{ color: C.muted, fontSize: 13, marginBottom: 8 }}>{target ? target.label : ''} · last {Math.min(h.length, 100)} entries</Text>
      {h.length === 0 ? <Text style={{ color: C.muted }}>No entries yet.</Text> : h.map((e, i) => (
        <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: 'rgba(255,255,255,0.08)' }}>
          <View>
            <Text style={{ color: C.text, fontSize: 13.5, fontWeight: '600' }}>{label[e.src] || e.src}</Text>
            <Text style={[{ color: C.muted, fontSize: 12 }, NUM]}>{new Date(e.t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</Text>
          </View>
          <Text style={[{ color: C.text, fontSize: 14, fontWeight: '700' }, NUM]}>{fmt(e.used)} {target.unit}</Text>
        </View>
      ))}
    </ModalShell>
  );
}

function SnippetModal({ visible, onClose, onCopy }) {
  const [lang, setLang] = useState('Python');
  const code = lang === 'Python' ? PY_SNIPPET : JS_SNIPPET;
  return (
    <ModalShell visible={visible} onClose={onClose} title="3-Line Logger Snippet" glow={C.violet}>
      <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19 }}>
        Drop this into your own project. Call the logger after every API request, and it serves {'{"used", "limit"}'} on port 3000. Then paste its URL into a key's Live Polling field.
      </Text>
      <Chips options={['Python', 'JavaScript']} value={lang} onChange={setLang} />
      <View style={{ marginTop: 12, padding: 12, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.35)', borderWidth: 1, borderColor: C.border }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Text selectable style={{ color: '#A5F3FC', fontFamily: MONO, fontSize: 11.5, lineHeight: 17 }}>{code}</Text>
        </ScrollView>
      </View>
      <Text style={{ color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 12 }}>
        Your phone can't reach "localhost". Use your laptop's Wi-Fi address (http://192.168.x.x:3000) on the same network, or an https tunnel like ngrok.
      </Text>
      <View style={{ marginTop: 16 }}><Pill icon="copy-outline" label={`Copy ${lang} snippet`} onPress={() => onCopy(code)} color={C.violet} /></View>
    </ModalShell>
  );
}

function ScanModal({ visible, onClose, onScanned, onAdd }) {
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [res, setRes] = useState(null);
  const [sel, setSel] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (visible) { setText(''); setFile(null); setRes(null); setSel({}); setErr(''); setBusy(false); } }, [visible]);

  const run = (content) => {
    try {
      const r = analyzeStatement(content);
      setRes(r);
      const s = {}; r.subs.forEach((x) => { s[x.key] = x.known; });
      setSel(s);
      onScanned(r.findings);
      setErr(r.stats.debits === 0 ? 'No debit transactions found. Check the file or the pasted lines.' : '');
    } catch (e) { setErr('Could not read that statement: ' + (e.message || e)); }
  };
  const pick = async () => {
    setBusy(true); setErr('');
    try {
      const f = await pickTextFile();
      if (f) { setFile(f); run(f.text + '\n' + text); }
    } catch (e) { setErr('Could not open the file: ' + (e.message || e)); }
    setBusy(false);
  };
  const analyze = () => {
    if (!text.trim() && !file) return setErr('Pick a file or paste some statement lines first.');
    run((file ? file.text + '\n' : '') + text);
  };
  const chosen = res ? res.subs.filter((s) => sel[s.key]) : [];

  return (
    <ModalShell visible={visible} onClose={onClose} title="UPI & Subscription Leak Detector">
      <Text style={{ color: C.muted, fontSize: 12.5, lineHeight: 18 }}>
        Read entirely on this phone. Nothing is uploaded. Account numbers, IFSC codes, names and balances are ignored, and the raw statement is never saved.
      </Text>
      <View style={{ marginTop: 14 }}>
        <Pill icon="document-outline" label={busy ? 'Reading file...' : file ? `File: ${file.name}` : 'Pick .csv / .txt statement'} onPress={pick} color={C.cyan} />
      </View>
      <Field label="Or paste statement lines" placeholder={'12/10/2026 UPI/DR/428910/NETFLIX COM/AXIS 649.00 Dr\n12/11/2026 UPI/DR/519022/NETFLIX COM/AXIS 649.00 Dr'} multiline value={text} onChangeText={setText} />
      <View style={{ marginTop: 14 }}><Pill icon="search" label="Analyze Statement" onPress={analyze} color={C.emerald} /></View>
      {err ? <Text style={{ color: C.amber, marginTop: 12, fontSize: 13, lineHeight: 18 }}>{err}</Text> : null}

      {res && res.stats.debits > 0 ? (
        <View>
          <Text style={[{ color: C.muted, fontSize: 12, marginTop: 14 }, NUM]}>Read {res.stats.lines} lines · {res.stats.debits} debits · {res.subs.length} repeating</Text>
          {res.subs.length === 0 ? (
            <Text style={{ color: C.muted, marginTop: 12, lineHeight: 19 }}>No repeating debits found. Try a statement that covers at least 2 months.</Text>
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <Glass style={{ flex: 1 }} padding={12} glow={C.rose} radius={18}>
                  <Text style={{ color: C.muted, fontSize: 12 }}>Monthly leak</Text>
                  <Text style={[{ color: C.text, fontSize: 22, fontWeight: '800', marginTop: 4 }, NUM]}>{inr(res.totalMonthly)}</Text>
                </Glass>
                <Glass style={{ flex: 1 }} padding={12} glow={C.amber} radius={18}>
                  <Text style={{ color: C.muted, fontSize: 12 }}>Yearly leak</Text>
                  <Text style={[{ color: C.text, fontSize: 22, fontWeight: '800', marginTop: 4 }, NUM]}>{inr(res.totalYearly)}</Text>
                </Glass>
              </View>

              {res.findings.length > 0 && (
                <View style={{ marginTop: 14, gap: 8 }}>
                  {res.findings.map((a) => (
                    <View key={a.id} style={{ flexDirection: 'row', gap: 10, padding: 10, borderRadius: 14, backgroundColor: STATUS[a.status].color + '18', borderWidth: 1, borderColor: STATUS[a.status].color + '55' }}>
                      <Ionicons name={a.icon} size={18} color={STATUS[a.status].color} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: C.text, fontSize: 13.5, fontWeight: '700' }}>{a.title}</Text>
                        <Text style={[{ color: C.muted, fontSize: 12, marginTop: 1 }, NUM]}>{a.sub}</Text>
                      </View>
                    </View>
                  ))}
                  <Text style={{ color: C.muted, fontSize: 11.5 }}>These findings are saved to your Alerts tab.</Text>
                </View>
              )}

              <Text style={{ color: C.text, fontSize: 15, fontWeight: '700', marginTop: 16 }}>Pick what to track</Text>
              {res.subs.map((s) => {
                const on = !!sel[s.key];
                return (
                  <Pressable key={s.key} onPress={() => setSel((p) => ({ ...p, [s.key]: !p[s.key] }))} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)' }}>
                    <Ionicons name={on ? 'checkbox' : 'square-outline'} size={24} color={on ? C.cyan : C.muted} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: C.text, fontSize: 14.5, fontWeight: '700' }}>{s.name}</Text>
                      <Text style={[{ color: C.muted, fontSize: 12, marginTop: 1 }, NUM]}>{inr(s.latest)} · {s.cycle} · {s.count} debits · next {fmtShort(s.next)}</Text>
                      {!s.known ? <Text style={{ color: C.amber, fontSize: 11.5, marginTop: 2 }}>Unrecognized merchant. Check it before adding.</Text> : null}
                      {s.hike ? <Text style={[{ color: C.rose, fontSize: 11.5, marginTop: 2 }, NUM]}>Price hike: {inr(s.hike.from)} → {inr(s.hike.to)}</Text> : null}
                    </View>
                  </Pressable>
                );
              })}
              <View style={{ marginTop: 14 }}>
                <Pill icon="add-circle" label={`Add Selected to AutoPay (${chosen.length})`} color={chosen.length ? C.cyan : C.muted} disabled={!chosen.length} onPress={() => onAdd(chosen)} />
              </View>
            </>
          )}
        </View>
      ) : null}
    </ModalShell>
  );
}

/* ═══════════════════════════ 9. APP ROOT ═══════════════════════════ */
export default function App() {
  const [keys, setKeys] = useState([]);
  const [bills, setBills] = useState([]);
  const [findings, setFindings] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState('home');
  const [syncing, setSyncing] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [keyModal, setKeyModal] = useState(false);
  const [billModal, setBillModal] = useState({ open: false, initial: null });
  const [scanOpen, setScanOpen] = useState(false);
  const [logTarget, setLogTarget] = useState(null);
  const [historyId, setHistoryId] = useState(null);
  const [snippetOpen, setSnippetOpen] = useState(false);

  const keysRef = useRef([]);
  const pollingRef = useRef(false);
  const toastTimer = useRef(null);

  const toast = (m) => { setToastMsg(m); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToastMsg(''), 2600); };
  const commitKeys = (next) => { keysRef.current = next; setKeys(next); };

  /* ---- load + save ---- */
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const d = JSON.parse(raw);
          commitKeys(d.keys || []); setBills(d.bills || []); setFindings(d.findings || []);
        }
      } catch (e) { console.warn('Load failed', e); }
      await setupNotifications();
      setLoaded(true);
    })();
  }, []);

  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ keys, bills, findings })).catch(() => {});
  }, [keys, bills, findings, loaded]);

  useEffect(() => { if (loaded) rescheduleBills(bills); }, [bills, loaded]);

  /* ---- key usage engine ---- */
  const applyUsage = (id, patch) => {
    const list = keysRef.current;
    const k = list.find((x) => x.id === id);
    if (!k) return;
    let used = patch.delta != null ? k.used + patch.delta : patch.used != null ? patch.used : k.used;
    used = Math.max(0, used);
    const limit = patch.limit || k.limit;
    const nk = { ...k, used, limit, history: [{ t: Date.now(), used, src: patch.src }, ...(k.history || [])].slice(0, 100) };
    if (patch.sync) { nk.lastSync = Date.now(); nk.syncError = null; }
    const raw = limit > 0 ? (used / limit) * 100 : 0;
    if (raw >= 100) {
      if (!k.n100) notifyNow(`${k.label} hit its quota limit`, `${fmt(used)} of ${fmt(limit)} ${k.unit} used.`);
      nk.n70 = true; nk.n100 = true;
    } else if (raw >= 70) {
      if (!k.n70) notifyNow(`${k.label} is at ${Math.floor(raw)}%`, `${fmt(used)} of ${fmt(limit)} ${k.unit} used. Slow down before the limit.`);
      nk.n70 = true; nk.n100 = false;
    } else { nk.n70 = false; nk.n100 = false; }
    commitKeys(list.map((x) => (x.id === id ? nk : x)));
  };

  const markSyncError = (id, msg) => commitKeys(keysRef.current.map((x) => (x.id === id ? { ...x, syncError: msg, lastSync: x.lastSync } : x)));

  const resetKey = (id, src) => {
    commitKeys(keysRef.current.map((k) => (k.id === id ? {
      ...k, used: 0, n70: false, n100: false, resetDate: at9am(addDays(new Date(), k.cycleDays)).toISOString(),
      history: [{ t: Date.now(), used: 0, src }, ...(k.history || [])].slice(0, 100),
    } : k)));
  };

  const maintainKeys = () => {
    keysRef.current.forEach((k) => { if (new Date(k.resetDate) <= new Date()) resetKey(k.id, 'auto-reset'); });
  };

  const pollAll = async (manual) => {
    if (pollingRef.current) return;
    const targets = keysRef.current.filter((k) => k.pollUrl);
    if (!targets.length) { if (manual) toast('No key has a Live Polling URL yet'); return; }
    pollingRef.current = true; setSyncing(true);
    let ok = 0;
    for (const k of targets) {
      try {
        const r = await fetchUsage(k.pollUrl);
        applyUsage(k.id, { used: r.used, limit: r.limit, src: 'poll', sync: true });
        ok++;
      } catch (e) {
        markSyncError(k.id, e && e.name === 'AbortError' ? 'timed out' : String((e && e.message) || e));
      }
    }
    pollingRef.current = false; setSyncing(false);
    if (manual) toast(`Synced ${ok} of ${targets.length} key${targets.length > 1 ? 's' : ''}`);
  };

  useEffect(() => {
    if (!loaded) return;
    maintainKeys();
    pollAll(false);
    const i = setInterval(() => { maintainKeys(); pollAll(false); }, 60000);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') { maintainKeys(); pollAll(false); } });
    return () => { clearInterval(i); sub.remove(); };
  }, [loaded]);

  /* ---- handlers ---- */
  const saveKey = (k) => {
    commitKeys([k, ...keysRef.current]);
    setKeyModal(false);
    toast('API key added');
    if (k.pollUrl) setTimeout(() => pollAll(false), 300);
  };
  const deleteKey = (k) => Alert.alert('Delete key?', `${k.label} and its usage history will be removed from this phone.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => commitKeys(keysRef.current.filter((x) => x.id !== k.id)) },
  ]);
  const importLog = async (k) => {
    try {
      const f = await pickTextFile();
      if (!f) return;
      const r = parseUsageLog(f.text);
      if (r.mode === 'set') applyUsage(k.id, { used: r.used, limit: r.limit, src: 'import' });
      else applyUsage(k.id, { delta: r.add, src: 'import' });
      toast(r.mode === 'set' ? `Usage set to ${fmt(r.used)}` : `Added ${fmt(r.add)} ${k.unit} from ${r.rows} rows`);
    } catch (e) { Alert.alert('Could not import log', String((e && e.message) || e)); }
  };
  const copy = async (txt) => {
    try { await Clipboard.setStringAsync(txt); toast('Snippet copied'); }
    catch (e) { try { await Share.share({ message: txt }); } catch (e2) {} }
  };

  const saveBill = (b) => {
    setBills((bs) => (bs.some((x) => x.id === b.id) ? bs.map((x) => (x.id === b.id ? b : x)) : [...bs, b]));
    setBillModal({ open: false, initial: null });
    toast('Bill saved. Reminders scheduled');
  };
  const markPaid = (b) => {
    const next = addCycle(b.nextDate, b.cycle);
    setBills((bs) => bs.map((x) => (x.id === b.id ? { ...x, nextDate: at9am(next).toISOString() } : x)));
    toast(`${b.name} paid. Next debit ${fmtShort(next)}`);
  };
  const togglePause = (b) => setBills((bs) => bs.map((x) => (x.id === b.id ? { ...x, paused: !x.paused } : x)));
  const deleteBill = (b) => Alert.alert('Delete bill?', `${b.name} will stop being tracked.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => setBills((bs) => bs.filter((x) => x.id !== b.id)) },
  ]);
  const addFromScan = (subs) => {
    setBills((bs) => {
      const next = [...bs];
      subs.forEach((s) => {
        const i = next.findIndex((b) => b.name.toLowerCase() === s.name.toLowerCase());
        const bill = { id: i >= 0 ? next[i].id : uid(), name: s.name, amount: s.latest, cycle: s.cycle, nextDate: s.next, paused: false, icon: CAT_ICON[s.cat] || 'card' };
        if (i >= 0) next[i] = bill; else next.push(bill);
      });
      return next;
    });
    setScanOpen(false);
    setTab('pay');
    toast(`${subs.length} AutoPay${subs.length > 1 ? 's' : ''} added. Reminders scheduled`);
  };
  const sendTest = async () => {
    try {
      const T = Notifications.SchedulableTriggerInputTypes || {};
      await Notifications.scheduleNotificationAsync({
        content: { title: 'KeyPulse test reminder', body: 'Local reminders are working.' },
        trigger: T.TIME_INTERVAL ? { type: T.TIME_INTERVAL, seconds: 3, channelId: 'keypulse' } : { seconds: 3, channelId: 'keypulse' },
      });
      toast('Test reminder in 3 seconds');
    } catch (e) { Alert.alert('Notifications unavailable', String((e && e.message) || e)); }
  };

  /* ---- derived ---- */
  const timeline = [];
  bills.forEach((b) => {
    const d = daysUntil(b.nextDate);
    if (!b.paused && d <= 7) timeline.push({ id: 'b' + b.id, days: d, title: `${b.name} AutoPay`, sub: `${inr(b.amount)} · ${b.cycle}`, icon: b.icon || 'card', status: billStatus(b) });
  });
  keys.forEach((k) => {
    const d = daysUntil(k.resetDate);
    if (d <= 7) timeline.push({ id: 'k' + k.id, days: d, title: `${k.label} quota resets`, sub: `${pctOf(k)}% used · ${k.provider}`, icon: 'refresh-circle', status: keyStatus(pctOf(k)) });
  });
  timeline.sort((a, b) => a.days - b.days);

  const alerts = [];
  keys.forEach((k) => {
    const p = pctOf(k);
    if (k.limit > 0 && k.used >= k.limit) alerts.push({ id: 'q' + k.id, group: 'Quota warnings', status: 'critical', icon: 'key', title: `${k.label} hit its limit`, sub: `${fmt(k.used)} / ${fmt(k.limit)} ${k.unit}` });
    else if (p >= 70) alerts.push({ id: 'q' + k.id, group: 'Quota warnings', status: keyStatus(p), icon: 'key', title: `${k.label} is at ${p}%`, sub: `${fmt(k.used)} / ${fmt(k.limit)} ${k.unit}` });
  });
  bills.forEach((b) => {
    if (!b.paused && daysUntil(b.nextDate) <= 3) alerts.push({ id: 'd' + b.id, group: 'Upcoming deadlines', status: billStatus(b), icon: 'card', title: `${b.name} · ${billBadge(b)}`, sub: `${inr(b.amount)} ${b.cycle.toLowerCase()} debit on ${fmtShort(b.nextDate)}` });
  });
  findings.forEach((f) => alerts.push({ ...f, dismissable: true }));

  const liveKeys = keys.filter((k) => k.pollUrl);
  const lastSync = liveKeys.reduce((m, k) => Math.max(m, k.lastSync || 0), 0) || null;
  const historyKey = keys.find((k) => k.id === historyId) || null;
  const titles = { keys: 'API Keys', pay: 'AutoPay & Bills', alerts: 'Alerts' };

  const goScan = () => { setTab('pay'); setScanOpen(true); };

  return (
    <View style={{ flex: 1, backgroundColor: C.bgTop }}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <LinearGradient colors={[C.bgTop, C.bgBottom]} style={StyleSheet.absoluteFill} />
      <Orb color={C.cyan} size={420} style={{ top: -90, left: -140 }} />
      <Orb color={C.violet} size={460} style={{ top: 300, right: -200 }} />
      <Orb color={C.emerald} size={400} style={{ bottom: -80, left: -120 }} />

      <TopBar alertCount={alerts.length} onBell={() => setTab('alerts')} />
      <Toast msg={toastMsg} />

      <ScrollView contentContainerStyle={{ paddingTop: TOP_PAD + 84, paddingHorizontal: 16, paddingBottom: 130 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {tab !== 'home' && <Text style={{ color: C.text, fontSize: 24, fontWeight: '800', marginBottom: 10 }}>{titles[tab]}</Text>}
        {tab === 'home' && (
          <Dashboard keys={keys} bills={bills} timeline={timeline} liveCount={liveKeys.length} lastSync={lastSync} syncing={syncing}
            onSync={() => pollAll(true)} goScan={goScan} goAddKey={() => { setTab('keys'); setKeyModal(true); }} />
        )}
        {tab === 'keys' && (
          <KeysScreen keys={keys} syncing={syncing} onAdd={() => setKeyModal(true)} onSnippet={() => setSnippetOpen(true)} onLog={setLogTarget}
            onReset={(k) => { resetKey(k.id, 'reset'); toast(`${k.label} reset`); }} onImport={importLog} onHistory={(k) => setHistoryId(k.id)}
            onDelete={deleteKey} onSync={() => pollAll(true)} />
        )}
        {tab === 'pay' && (
          <BillsScreen bills={bills} onScan={() => setScanOpen(true)} onAdd={() => setBillModal({ open: true, initial: null })}
            onPaid={markPaid} onPause={togglePause} onEdit={(b) => setBillModal({ open: true, initial: b })} onDelete={deleteBill} />
        )}
        {tab === 'alerts' && <AlertsScreen alerts={alerts} onDismiss={(id) => setFindings((f) => f.filter((x) => x.id !== id))} onTest={sendTest} />}
      </ScrollView>

      <Dock tab={tab} onChange={setTab} />

      <KeyModal visible={keyModal} onClose={() => setKeyModal(false)} onSave={saveKey} />
      <BillModal visible={billModal.open} initial={billModal.initial} onClose={() => setBillModal({ open: false, initial: null })} onSave={saveBill} />
      <LogModal target={logTarget} onClose={() => setLogTarget(null)} onSave={(k, n) => { applyUsage(k.id, { delta: n, src: 'manual' }); setLogTarget(null); }} />
      <HistoryModal target={historyKey} onClose={() => setHistoryId(null)} />
      <SnippetModal visible={snippetOpen} onClose={() => setSnippetOpen(false)} onCopy={copy} />
      <ScanModal visible={scanOpen} onClose={() => setScanOpen(false)} onScanned={setFindings} onAdd={addFromScan} />
    </View>
  );
}