#!/usr/bin/env node
// check-stock-label.mjs — puppy-site gate: no indexable page may tell Google a breed is out of stock.
//
// Owner rule (2026-12-13, D:\Claude Code\CLAUDE.md): a breed can always be imported from overseas,
// and an "Out of stock" label in a Google snippet stops people clicking. Google prints
// "Out of stock" for every value in BANNED, so none of them may appear in the `availability` of
// an indexable page. A breed with no puppy in the shop carries no `availability` at all;
// `InStock` is for a breed with a puppy in the shop. `noindex` pages are exempt.
//
// SOURCE OF TRUTH: D:\Claude Code\_shared\stock-label\check-stock-label.mjs. Each project holds a
// verbatim copy in scripts/; refresh with `node install.mjs <folder>`. Never edit a copy, never
// weaken or skip this gate to get a build through.
//
// CLI: node scripts/check-stock-label.mjs [--dist <dir>]     default: ./dist
//   exit 0  no indexable page carries a banned value
//   exit 1  at least one does; one line per hit:  <route>  <value>  <where>
//   exit 2  <dir> is missing or holds no .html file (a gate that scanned nothing must not pass)
//   always prints: stock-label: <n> indexable pages checked, <m> noindex skipped, <k> banned
//
// Zero dependencies, Node 20+.

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BANNED = ['OutOfStock', 'SoldOut', 'Discontinued', 'BackOrder', 'InStoreOnly'];

const BANNED_LC = new Map(BANNED.map((v) => [v.toLowerCase(), v]));
const SCHEMA_PREFIX = /^(?:https?:)?\/\/schema\.org\/|^schema:/i;

/** Normalise one availability value to a BANNED name, or null when it is not banned. */
function bannedName(raw) {
  if (raw && typeof raw === 'object' && typeof raw['@id'] === 'string') raw = raw['@id'];
  if (typeof raw !== 'string') return null;
  const word = raw.trim().replace(SCHEMA_PREFIX, '');
  return BANNED_LC.get(word.toLowerCase()) ?? null;
}

/** Attributes of one start tag, names lower-cased. */
function attrsOf(tag) {
  const out = {};
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const inner = tag.replace(/^<\s*[^\s>\/]+/, '').replace(/\/?>$/, '');
  let m;
  while ((m = re.exec(inner))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

function isIndexable(html) {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrsOf(m[0]);
    const name = (a.name || '').trim().toLowerCase();
    if ((name === 'robots' || name === 'googlebot') && /noindex/i.test(a.content || '')) return false;
  }
  return true;
}

function typeLabel(node) {
  const t = node && node['@type'];
  if (Array.isArray(t)) return t.join('/');
  return typeof t === 'string' ? t : null;
}

/** where = nearest ancestor's `name`, else nearest ancestor's `@type`, else the offer's own `@type`. */
function whereOf(ancestors, offer) {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const n = ancestors[i].name;
    if (typeof n === 'string' && n.trim()) return n.trim();
  }
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const t = typeLabel(ancestors[i]);
    if (t) return t;
  }
  return typeLabel(offer) || '(root)';
}

function walk(node, ancestors, hits) {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, ancestors, hits);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if ('availability' in node) {
    const vals = Array.isArray(node.availability) ? node.availability : [node.availability];
    for (const v of vals) {
      const b = bannedName(v);
      if (b) hits.push({ value: b, where: whereOf(ancestors, node) });
    }
  }
  const next = [...ancestors, node];
  for (const [k, v] of Object.entries(node)) {
    if (k === 'availability') continue;
    if (v && typeof v === 'object') walk(v, next, hits);
  }
}

const LD_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const RAW_BANNED = new RegExp(`schema\\.org\\/(${BANNED.join('|')})\\b`, 'gi');
const RAW_BARE = new RegExp(`"availability"\\s*:\\s*\\[?\\s*"(${BANNED.join('|')})"`, 'gi');

/**
 * @param {string} html one page's full HTML
 * @returns {{ indexable: boolean, hits: { value: string, where: string }[] }}
 */
export function scanHtml(html) {
  const hits = [];
  for (const m of html.matchAll(LD_BLOCK)) {
    const type = (attrsOf(`<script ${m[1]}>`).type || '').trim().toLowerCase();
    if (type !== 'application/ld+json') continue;
    const body = m[2];
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      // Unparseable block: never skip it — scan its text instead.
      for (const r of body.matchAll(RAW_BANNED)) hits.push({ value: BANNED_LC.get(r[1].toLowerCase()), where: '(unparsed JSON-LD)' });
      for (const r of body.matchAll(RAW_BARE)) hits.push({ value: BANNED_LC.get(r[1].toLowerCase()), where: '(unparsed JSON-LD)' });
      continue;
    }
    walk(data, [], hits);
  }
  // Microdata: <link itemprop="availability" href="…"> / <meta itemprop="availability" content="…">
  for (const m of html.matchAll(/<[a-z][^\s>\/]*\b[^>]*\bitemprop\s*=\s*["']?[^"'>]*\bavailability\b[^>]*>/gi)) {
    const a = attrsOf(m[0]);
    if (!/(^|\s)availability(\s|$)/i.test(a.itemprop || '')) continue;
    const b = bannedName(a.href) || bannedName(a.content);
    if (b) hits.push({ value: b, where: '(microdata)' });
  }
  return { indexable: isIndexable(html), hits };
}

function htmlFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.html')) out.push(p);
    }
  }
  return out.sort();
}

function routeOf(dist, file) {
  const rel = relative(dist, file).split(sep).join('/');
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return '/' + rel.slice(0, -'index.html'.length);
  return '/' + rel;
}

function main(argv) {
  let dist = 'dist';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dist') dist = argv[++i];
    else if (argv[i].startsWith('--dist=')) dist = argv[i].slice('--dist='.length);
  }
  const summary = (n, m, k) => console.log(`stock-label: ${n} indexable pages checked, ${m} noindex skipped, ${k} banned`);
  const abs = resolve(dist || '');
  if (!dist || !existsSync(abs) || !statSync(abs).isDirectory()) {
    console.error(`stock-label: dist directory not found: ${abs}`);
    summary(0, 0, 0);
    return 2;
  }
  const files = htmlFiles(abs);
  if (files.length === 0) {
    console.error(`stock-label: no .html files under ${abs} — refusing to pass a gate that scanned nothing`);
    summary(0, 0, 0);
    return 2;
  }
  let indexable = 0;
  let skipped = 0;
  const lines = [];
  for (const f of files) {
    const r = scanHtml(readFileSync(f, 'utf8'));
    if (!r.indexable) {
      skipped++;
      continue;
    }
    indexable++;
    for (const h of r.hits) lines.push(`${routeOf(abs, f)}  ${h.value}  ${h.where}`);
  }
  for (const l of lines) console.log(l);
  summary(indexable, skipped, lines.length);
  if (lines.length) {
    console.log('stock-label: FAIL — Google prints "Out of stock" for these values. A breed with no puppy in the shop gets no availability at all (owner rule 2026-12-13, D:\\Claude Code\\CLAUDE.md).');
    return 1;
  }
  return 0;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  const a = resolve(fileURLToPath(import.meta.url));
  const b = resolve(process.argv[1]);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
})();

if (isMain) process.exitCode = main(process.argv.slice(2));
