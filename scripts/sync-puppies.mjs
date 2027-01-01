// Sync real puppy inventory from the owner's SpreadSimple site
// (availablepuppies.spread.name) into src/data/available-puppies.json and
// src/assets/live/*.webp. Re-runnable: `npm run sync:puppies`.
//
// Rules (see docs/superpowers/specs/2026-07-30-live-puppy-listings-design.md):
// - Available = top 33 feed rows (page 1 of the spread site), minus any pup
//   whose Image1 already carries the "found a loving home" sold overlay.
// - Recently placed per breed = newest historical pups with a clean photo
//   (collected for every breed, whether or not it currently has stock)
//   (Image2 preferred, else Image1 if it passes the overlay check), max 4.
// - Photos are downloaded, resized to 800px WebP, and served natively by
//   Astro; files no longer referenced get pruned.
// - Puppies that leave the available list are kept in src/data/placed-archive.json
//   (never rebuilt from scratch) for "Puppies That Found Their Loving Homes" and
//   their own pages. See the placed-archive section below.

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  archiveFile,
  archivePhotos,
  classify,
  isExpired,
  needsOverlayCheck,
  recordDepartures,
  sgtDate,
} from './lib/placed-archive.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSET_DIR = path.join(ROOT, 'src', 'assets', 'live');
const DATA_FILE = path.join(ROOT, 'src', 'data', 'available-puppies.json');
const ARCHIVE_FILE = path.join(ROOT, 'src', 'data', 'placed-archive.json');

// The "before" picture, read before this run overwrites anything: every puppy
// the last run listed that this run does not is a departure for the archive.
const prevFeed = existsSync(DATA_FILE) ? JSON.parse(await readFile(DATA_FILE, 'utf8')) : null;
const archive = existsSync(ARCHIVE_FILE)
  ? JSON.parse(await readFile(ARCHIVE_FILE, 'utf8'))
  : { pups: [] };

const SHEET = 'dlg55NJL1N96882pe1ZISdPxULIp0uQxp0zWdoaf-qstyqVRK-IKhTNhSjTA-HEU0S5w';
// Options blob as the live availablepuppies page uses it (66 rows/page, re-pointed 2026-11-18).
const OPTIONS =
  'eyJyb3dzTGltaXQiOjUwMDAsImRlYWxUeXBlIjoiYXBwc3VtbyIsImR5bmFtaWNEYXRhIjp7InNoZWV0SGFzaCI6IjE5MjIyOTYwMTMiLCJTQ1BUYWJsZUxhdGVzdFVwZGF0ZVRpbWVzdGFtcCI6MTc5NDk4ODk5MzMxNH0sInNlYXJjaCI6eyJlbmFibGVkIjp0cnVlLCJjb2x1bW5zIjpbIkJyZWVkLSIsIlByaWNlJC0iLCJDb2xvci0iLCJBZ2UtIiwiR2VuZGVyLSIsIkhEQkFwcHJvdmVkLSIsIlNpemUtIiwiTG9jYXRpb24tIiwiT3JpZ2luLSIsIkltYWdlLSJdfSwic29ydGluZyI6eyJlbmFibGVkIjp0cnVlLCJzaHVmZmxlIjpmYWxzZX0sInBhZ2luYXRpb24iOnsiZW5hYmxlZCI6dHJ1ZSwiaXRlbXNQZXJQYWdlIjoiNjYifSwiZmlsdGVycyI6eyJlbmFibGVkIjp0cnVlLCJ2YWx1ZXMiOlt7ImlkIjoiQnJlZWQtIiwidHlwZSI6Im11bHRpcGxlIn0seyJpZCI6IkdlbmRlci0iLCJ0eXBlIjoibXVsdGlwbGUifSx7ImlkIjoiTG9jYXRpb24tIiwidHlwZSI6Im11bHRpcGxlIn0seyJpZCI6IkhEQkFwcHJvdmVkLSIsInR5cGUiOiJtdWx0aXBsZSJ9XX0sIm1hcFZpZXciOnsiZW5hYmxlZCI6ZmFsc2UsImlkIjpudWxsLCJtYXJrZXJUeXBlIjoicGluIiwiaW1hZ2VDb2xJZCI6IiJ9LCJjYWxlbmRhclZpZXciOnsiZW5hYmxlZCI6ZmFsc2UsInN0YXJ0RGF0ZUNvbElkIjpudWxsLCJ0aXRsZUNvbElkIjoiQnJlZWQtIn19';

// Owner-reported sales the sheet has not marked yet (src/data/sold-overrides.json).
const MANUAL_SOLD = new Set(
  existsSync(path.join(ROOT, 'src', 'data', 'sold-overrides.json'))
    ? JSON.parse(await readFile(path.join(ROOT, 'src', 'data', 'sold-overrides.json'), 'utf8')).sold.map(Number)
    : [],
);

// Owner-reported moves the sheet's Location column has not caught up with
// (src/data/location-overrides.json, id -> location). Applied in normalize(),
// so the location gate and the archive both see the pup where it really is.
const LOCATION_OVERRIDES = existsSync(path.join(ROOT, 'src', 'data', 'location-overrides.json'))
  ? JSON.parse(await readFile(path.join(ROOT, 'src', 'data', 'location-overrides.json'), 'utf8')).locations
  : {};

const AVAILABLE_ROWS = 66; // top of the sheet = page 1 of the live spread site (itemsPerPage 66)
const MAX_PLACED = 4;
const IMG_WIDTH = 800;

// Owner decision 2026-09-29: only puppies physically at "Balestier Area" are
// shown on curioustails.sg. Choa Chu Kang (and every other location) is dropped
// from BOTH available and recently-placed.
const ALLOWED_LOCATIONS = new Set(['balestier area']);
const locationAllowed = (p) =>
  !!p.location && ALLOWED_LOCATIONS.has(p.location.trim().toLowerCase());

// Feed breed label (Chinese stripped, lowercased) -> breed page slug.
// Labels with no page here are reported as unmapped and never rendered.
const BREED_MAP = {
  'cavapoo': 'cavapoo',
  'maltipoo': 'maltipoo',
  'dachshund': 'mini-dachshund',
  'poodle': 'toy-poodle',
  'toy poodle': 'toy-poodle',
  'corgi': 'corgi',
  'welsh corgi': 'corgi',
  'golden retriever': 'golden-retriever',
  'border collie': 'border-collie',
  'goldendoodle': 'goldendoodle',
  'shih tzu': 'shih-tzu',
  'bichon frise': 'bichon-frise',
  'french bulldog': 'french-bulldog',
  'labradoodle': 'labradoodle',
  'cavalier king charles spaniel': 'cavalier-king-charles-spaniel',
  'poochon': 'bichonpoo',
  'bichonpoo': 'bichonpoo',
  'maltese': 'maltese',
  'japanese spitz': 'japanese-spitz',
  'cockapoo': 'cockapoo',
  'shiba inu': 'shiba-inu',
  'west highland terrier': 'westie',
  'west highland white terrier': 'westie',
  'westie': 'westie',
  'chihuahua': 'chihuahua',
  'yorkshire terrier': 'yorkshire-terrier',
  'cavachon': 'cavachon',
  'pug': 'pug',
  'chow chow': 'chow-chow',
  'schnauzer': 'miniature-schnauzer',
  'miniature schnauzer': 'miniature-schnauzer',
  'pomeranian': 'pomeranian',
  'jack russell terrier': 'jack-russell-terrier',
  'papillon': 'papillon',
  'cavapoochon': 'cavapoochon',
  'pomski': 'pomsky',
  'pomsky': 'pomsky',
  'american cocker spaniel': 'cocker-spaniel',
  'cocker spaniel': 'cocker-spaniel',
  'english cocker spaniel': 'cocker-spaniel',
  'whippet': 'whippet',
  'shihpoo': 'shihpoo',
  'shih poo': 'shihpoo',
  'samoyed': 'samoyed',
  'siberian husky': 'siberian-husky',
  'husky': 'siberian-husky',
  'beagle': 'beagle',
  'boston terrier': 'boston-terrier',
  'english bulldog': 'english-bulldog',
  'german shepherd': 'german-shepherd',
  'sheltie': 'sheltie',
  'shetland sheepdog': 'sheltie',
  'scottish terrier': 'scottish-terrier',
  'silky terrier': 'silky-terrier',
  'miniature pinscher': 'miniature-pinscher',
  'pekingese': 'pekingese',
  'havanese': 'havanese',
  'coton de tulear': 'coton-de-tulear',
  'italian greyhound': 'italian-greyhound',
  'japanese chin': 'japanese-chin',
};

// Crosses we can name a base breed for. These ride on the base breed's page,
// but `crossLabel` is carried onto the card so the listing never reads as the
// pure breed. Parentage confirmed by the shop owner 2026-09-04: Malshi =
// Maltese x Shih Tzu, Maltelier = Maltese x Cavalier King Charles (both parent
// breeds HDB approved in each case, so the puppy transfers to an HDB flat
// without the buyer needing HDB approval). A cross that is a different breed
// entirely (Sheepadoodle is Old English Sheepdog x Poodle, not a Goldendoodle)
// must NOT be mapped here — it goes to the `other` bucket under its own name.
const CROSS_MAP = {
  'cavapoo x': { slug: 'cavapoo', crossLabel: 'Cavapoo cross' },
  // "Poodle X" in the feed carries the Chinese 可卡贵宾犬 (Cocker + Poodle), i.e. a
  // Cockapoo, NOT a pure/toy Poodle. Owner confirmed 2026-09-29. Route it to the
  // Cockapoo page so the listing reads truthfully.
  'poodle x': { slug: 'cockapoo', crossLabel: 'Cockapoo' },
  'malshi': { slug: 'maltese', crossLabel: 'Maltese x Shih Tzu' },
  'mal-shi': { slug: 'maltese', crossLabel: 'Maltese x Shih Tzu' },
  'malshih': { slug: 'maltese', crossLabel: 'Maltese x Shih Tzu' },
  'maltese x shih tzu': { slug: 'maltese', crossLabel: 'Maltese x Shih Tzu' },
  'maltelier': { slug: 'maltese', crossLabel: 'Maltese x Cavalier King Charles' },
  'maltalier': { slug: 'maltese', crossLabel: 'Maltese x Cavalier King Charles' },
};

const cell = (row, key) => {
  const c = row.cells?.[key];
  return c && c.value != null ? String(c.value).trim() : '';
};
const numCell = (row, key) => {
  const c = row.cells?.[key];
  return c && typeof c.value === 'number' ? c.value : null;
};

async function fetchAllRows() {
  // Read in 300-row pages (the server honours it): ~5 requests, not one per 33 rows.
  const FETCH_OPTIONS = Buffer.from(
    JSON.stringify({ ...JSON.parse(Buffer.from(OPTIONS, 'base64').toString('utf8')), pagination: { enabled: true, itemsPerPage: 300 } }),
  ).toString('base64');
  const rows = [];
  let totalRows = 0;
  let page = 1;
  for (;;) {
    const query = Buffer.from(
      JSON.stringify({ paginate: { currentPage: page }, sortBy: { id: 'INDEX', direction: 'asc' } }),
    ).toString('base64');
    const url = `https://spread.name/sheet/${SHEET}?query=${encodeURIComponent(query)}&options=${encodeURIComponent(FETCH_OPTIONS)}`;
    // The feed rate-limits bursts with 403; retry 403/429/5xx with a growing pause.
    let res;
    for (let attempt = 1; ; attempt++) {
      res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (curious-tails sync)' } });
      if (res.ok) break;
      const retryable = res.status === 403 || res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= 6) throw new Error(`feed page ${page}: HTTP ${res.status}`);
      const wait = 20000 * attempt;
      process.stdout.write(`
feed HTTP ${res.status}; retry ${attempt} in ${wait / 1000}s
`);
      await new Promise((r) => setTimeout(r, wait));
    }
    const json = await res.json();
    const batch = json.table?.rows ?? [];
    totalRows = Math.max(totalRows, json.totalRows ?? 0);
    if (batch.length === 0) break;
    rows.push(...batch);
    process.stdout.write(`
feed: ${rows.length}/${json.totalRows} rows`);
    if (rows.length >= json.totalRows) break;
    page += 1;
    await new Promise((r) => setTimeout(r, 400));
  }
  process.stdout.write('\n');
  return { rows, totalRows };
}

// ---- overlay detection ------------------------------------------------------
// The "FOUND A LOVING HOME" sold overlay comes in two styles:
//  1. dark: photo multiplied dark + white text mid-frame
//     -> p95 of grayscale < 140 (clean photos measure 222-255) AND >0.5% of
//        pixels in the 42-58% vertical band near-white (>240)
//  2. bright: photo untouched, white text flanked by thin ruled lines
//     -> a 2..2%-of-height run of rows in the 35-65% band where BOTH edge
//        zones (5-25% and 75-95% width) are >65% near-white, isolated (rows
//        above/below the run are dark) — a white studio background floods the
//        surroundings and fails the isolation test.
// Calibrated 13/13 on live samples, 2026-07-30.
async function isOverlaid(buffer) {
  const { data, info } = await sharp(buffer, { pages: 1 })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const rowFrac = (y, x0, x1, thr) => {
    if (y < 0 || y >= h) return 0;
    let n = 0;
    const base = y * w;
    for (let x = x0; x < x1; x++) if (data[base + x] > thr) n++;
    return n / (x1 - x0);
  };

  // style 1: dark
  const hist = new Array(256).fill(0);
  for (let i = 0; i < data.length; i++) hist[data[i]]++;
  let acc = 0;
  let p95 = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= data.length * 0.95) { p95 = v; break; }
  }
  let centerWhite = 0;
  const cy0 = Math.floor(h * 0.42), cy1 = Math.floor(h * 0.58);
  for (let y = cy0; y < cy1; y++) centerWhite += rowFrac(y, 0, w, 240);
  centerWhite /= Math.max(1, cy1 - cy0);
  if (p95 < 140 && centerWhite > 0.005) return true;

  // style 2: bright streak
  const L = [Math.floor(w * 0.05), Math.floor(w * 0.25)];
  const R = [Math.floor(w * 0.75), Math.floor(w * 0.95)];
  const edgeWhite = (y, thr) => Math.min(rowFrac(y, L[0], L[1], thr), rowFrac(y, R[0], R[1], thr));
  const y0 = Math.floor(h * 0.35), y1 = Math.floor(h * 0.65);
  const marked = [];
  for (let y = y0; y < y1; y++) marked.push(edgeWhite(y, 240) > 0.65 ? 1 : 0);
  const maxRun = Math.max(4, Math.round(h * 0.02));
  let s = -1;
  for (let i = 0; i <= marked.length; i++) {
    if (i < marked.length && marked[i]) { if (s < 0) s = i; continue; }
    if (s >= 0) {
      const len = i - s;
      const yStart = y0 + s, yEnd = y0 + i - 1;
      let above = 0, below = 0;
      for (let k = 2; k <= 8; k++) { above += edgeWhite(yStart - k, 235); below += edgeWhite(yEnd + k, 235); }
      above /= 7; below /= 7;
      if (len >= 2 && len <= maxRun && above < 0.35 && below < 0.35) return true;
      s = -1;
    }
  }
  return false;
}

// ---- photo pipeline ---------------------------------------------------------
const urlHash = (url) => createHash('sha1').update(url).digest('hex').slice(0, 8);

// Overlay verdicts are stable per URL (the shop uploads a NEW image when it
// stamps the overlay), so cache them across runs to avoid re-downloading.
const VERDICT_FILE = path.join(ROOT, 'src', 'data', '.puppy-photo-verdicts.json');
const verdicts = existsSync(VERDICT_FILE)
  ? JSON.parse(await readFile(VERDICT_FILE, 'utf8'))
  : {};
async function checkOverlaid(url) {
  const key = urlHash(url);
  if (!(key in verdicts)) verdicts[key] = await isOverlaid(await fetchImage(url));
  return verdicts[key];
}

const downloadCache = new Map(); // url -> Buffer promise
function fetchImage(url) {
  if (!downloadCache.has(url)) {
    downloadCache.set(
      url,
      fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (curious-tails sync)' } }).then(async (res) => {
        if (!res.ok) throw new Error(`image HTTP ${res.status}: ${url}`);
        return Buffer.from(await res.arrayBuffer());
      }),
    );
  }
  return downloadCache.get(url);
}

// Returns the asset filename, downloading + converting if not cached on disk.
async function savePhoto(id, imgIndex, url) {
  const file = `${id}-${imgIndex}-${urlHash(url)}.webp`;
  const dest = path.join(ASSET_DIR, file);
  if (!existsSync(dest)) {
    const buf = await fetchImage(url);
    await sharp(buf, { pages: 1 })
      .rotate() // respect EXIF orientation
      .resize({ width: IMG_WIDTH, withoutEnlargement: true })
      .webp({ quality: 78 })
      .toFile(dest);
  }
  return file;
}

// ---- row normalization ------------------------------------------------------
const stripLabel = (s) => s.replace(/\s*\(.*?\)\s*/g, '').trim();

function parseGvizDate(s) {
  const m = /^Date\((\d+),(\d+),(\d+)/.exec(s);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]), Number(m[3])); // month is 0-based
}

// K-130 T01: the sheet's DOB- as an ISO date (yyyy-mm-dd), or null. Same
// plausibility rule as ageLabel (0..730 days old); the parts are read straight
// from the gviz Date(y,m,d) cell, so no timezone shift can move the day.
function dobIso(row) {
  const m = /^Date\((\d+),(\d+),(\d+)/.exec(cell(row, 'DOB-'));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) + 1, Number(m[3])];
  const days = (Date.now() - Date.UTC(y, mo - 1, d)) / 86400000;
  if (days < 0 || days > 730) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function ageLabel(row, { live }) {
  const ageText = cell(row, 'Age-');
  const dob = parseGvizDate(cell(row, 'DOB-')) ?? (Number.isNaN(Date.parse(ageText)) ? null : new Date(ageText));
  if (dob && live) {
    const days = (Date.now() - dob.getTime()) / 86400000;
    if (days < 0 || days > 730) return null; // implausible -> omit
    const months = Math.floor(days / 30.44);
    if (months < 2) return `${Math.max(1, Math.round(days / 7))} weeks`;
    return `${months} months`;
  }
  // Placed pups: age when listed is the honest figure; only text like
  // "2 Months" carries it (a bare date tells us nothing about sale time).
  if (/month|week/i.test(ageText)) return ageText.toLowerCase();
  if (live && ageText && !dob) return ageText.toLowerCase();
  return null;
}

function normalize(row) {
  const rawBreed = cell(row, 'Breed-');
  const label = stripLabel(rawBreed);
  const gender = /female/i.test(cell(row, 'Gender-')) ? 'Female' : /male/i.test(cell(row, 'Gender-')) ? 'Male' : null;
  const sizeNote = cell(row, 'Size-') || null;
  const key = label.toLowerCase();
  const cross = CROSS_MAP[key];
  const id = numCell(row, 'ID-') ?? cell(row, 'ID-') ?? String(row.rowIndex);
  return {
    id,
    breedLabel: label,
    slug: BREED_MAP[key] ?? cross?.slug ?? null,
    crossLabel: cross?.crossLabel ?? null,
    name: cell(row, 'Name-') || null,
    color: cell(row, 'Color-') || null,
    gender,
    price: numCell(row, 'Price$-'),
    location: LOCATION_OVERRIDES[String(id)] ?? (cell(row, 'Location-') || null),
    origin: cell(row, 'Origin-') || null,
    sizeNote,
    // Per-puppy short clip (owner fills the sheet's Video- column over time).
    // Empty until then; the card's video affordance only renders when set.
    video: cell(row, 'Video-') || null,
    // The shop's own cal.com booking link for this exact pup, carried straight
    // from the feed (CalLink-, e.g. cal.com/puppy-singapore/appointment?puppyid=2916).
    calLink: cell(row, 'CalLink-') || null,
    // The sheet's HDBApproved column is the shop's own transfer-tested answer
    // (a tick means the buyer needs no separate HDB approval to take the pup
    // into an HDB flat). Only a tick counts as yes; a blank is "unknown".
    hdbApproved: /✔|✓|yes/i.test(cell(row, 'HDBApproved-')) ? true : null,
    images: ['Image-', 'Image2-', 'Image3-', 'Image4-', 'Image5-']
      .map((k) => cell(row, k))
      .filter((u) => /^https?:\/\//.test(u)),
    row,
  };
}

// ---- main -------------------------------------------------------------------
const { rows, totalRows } = await fetchAllRows();
await mkdir(ASSET_DIR, { recursive: true });

const allPups = rows.map(normalize);
// Location gate (owner decision 2026-09-27): drop everything outside Choa Chu
// Kang / Balestier before any bucketing, so neither available nor recently
// placed can ever surface an out-of-area puppy.
const pups = allPups.filter(locationAllowed);
const droppedByLocation = allPups.length - pups.length;
// K-130 owner ruling (2026-11-14): only Balestier puppies are listed. A row
// anywhere else gets no page, no card and no listing; it is recorded here so
// check:puppy-pages can write it to NEEDS-ATTENTION.md. `excluded` lists the
// non-Balestier rows on page 1 of the sheet (the shop's current rows, the same
// AVAILABLE_ROWS window the spread site shows); `excludedByLocation` counts
// every row on the sheet, sold history included.
const liveWindowEnd = AVAILABLE_ROWS;
const excluded = allPups
  .slice(0, liveWindowEnd)
  .filter((p) => !locationAllowed(p))
  .map((p) => ({
    id: p.id,
    name: p.name,
    breedLabel: p.breedLabel,
    location: p.location,
    reason: p.location ? `location "${p.location}" is not Balestier` : 'no location in the sheet',
  }));
const excludedByLocation = {};
for (const p of allPups) {
  if (locationAllowed(p)) continue;
  const k = p.location ?? '(blank)';
  excludedByLocation[k] = (excludedByLocation[k] ?? 0) + 1;
}
const summary = { droppedOverlaid: [], unmapped: new Map(), imageErrors: [] };

// Owner-confirmed breed label per listing ID (src/data/breed-overrides.json), shown via crossLabel.
const BREED_OVERRIDES = existsSync(path.join(ROOT, 'src', 'data', 'breed-overrides.json'))
  ? JSON.parse(await readFile(path.join(ROOT, 'src', 'data', 'breed-overrides.json'), 'utf8')).breed ?? {}
  : {};

const breeds = {}; // slug -> { available: [], recentlyPlaced: [] }
const ensure = (slug) => (breeds[slug] ??= { available: [], recentlyPlaced: [] });

const toJson = (p, imageFile, { live, images } = {}) => ({
  id: p.id,
  name: p.name,
  color: p.color,
  gender: p.gender,
  age: ageLabel(p.row, { live }),
  // K-130 T01 (additive): DOB from the sheet, and every real photo (Image- ..
  // Image5-), each through the sold-overlay check; images[0] === image.
  dob: live ? dobIso(p.row) : null,
  images: images ?? (imageFile ? [imageFile] : []),
  price: p.price,
  image: imageFile,
  location: p.location,
  origin: p.origin,
  sizeNote: p.sizeNote,
  crossLabel: BREED_OVERRIDES[String(p.id)] ?? p.crossLabel ?? null,
  hdbApproved: p.hdbApproved ?? null,
  video: p.video ?? null,
  bookHref: p.calLink ?? null,
});

// Stock whose label matches no breed page and is not a nameable cross. It still
// exists and is still for sale, so it is listed on the site-wide available page
// under the label the shop actually uses, rather than dropped on the floor.
const other = [];

// Available: top rows, drop sold-overlaid photos. The sold rows dropped here are
// the newest sales on the sheet, so they lead the recently-placed walk below.
const soldTop = [];
for (const p of pups.slice(0, AVAILABLE_ROWS)) {
  if (MANUAL_SOLD.has(Number(p.id))) {
    summary.droppedOverlaid.push(`${p.id} ${p.breedLabel} (owner-reported sold)`);
    soldTop.push(p);
    continue;
  }
  let imageFile = null;
  if (p.images[0]) {
    try {
      if (await checkOverlaid(p.images[0])) {
        summary.droppedOverlaid.push(`${p.id} ${p.breedLabel}`);
        soldTop.push(p);
        continue; // sold between sheet edits — not available after all
      }
      imageFile = await savePhoto(p.id, 1, p.images[0]);
    } catch (e) {
      summary.imageErrors.push(`${p.id}: ${e.message}`);
    }
  }
  // Image2-..Image5-: each one through the same overlay check; a stamped or
  // broken photo is skipped, never shown.
  const images = imageFile ? [imageFile] : [];
  if (imageFile) {
    for (let n = 2; n <= p.images.length; n++) {
      try {
        if (await checkOverlaid(p.images[n - 1])) continue;
        images.push(await savePhoto(p.id, n, p.images[n - 1]));
      } catch (e) {
        summary.imageErrors.push(`${p.id} (photo ${n}): ${e.message}`);
      }
    }
  }
  if (p.slug) {
    ensure(p.slug).available.push(toJson(p, imageFile, { live: true, images }));
  } else {
    summary.unmapped.set(p.breedLabel, (summary.unmapped.get(p.breedLabel) ?? 0) + 1);
    other.push({ ...toJson(p, imageFile, { live: true, images }), breedLabel: p.breedLabel });
  }
}

// Recently placed: walk history (the sold rows still on page 1, then everything
// below the fold), newest first, per breed, until MAX_PLACED pups with a clean
// photo. Collected for EVERY breed, in stock or not. Since 2026-10-14 this is the
// undated top-up for "Puppies That Found Their Loving Homes": the dated placed
// archive leads, these fill a breed that has fewer than its card limit. Image2
// preferred (Image1 is usually the overlay); Image1 only if it passes the check.
for (const p of [...soldTop, ...pups.slice(AVAILABLE_ROWS)]) {
  if (!p.slug) continue;
  const bucket = ensure(p.slug);
  if (bucket.recentlyPlaced.length >= MAX_PLACED) continue;
  if (p.images.length === 0) continue;
  try {
    // Prefer any non-first photo (Image1 usually carries the sold overlay),
    // then Image1 itself — every candidate must pass the overlay check.
    let chosen = null; // [imgIndex, url]
    const order = [2, 3, 4, 5, 1];
    for (const n of order) {
      const url = p.images[n - 1];
      if (url && !(await checkOverlaid(url))) { chosen = [n, url]; break; }
    }
    if (!chosen) continue;
    const imageFile = await savePhoto(p.id, chosen[0], chosen[1]);
    bucket.recentlyPlaced.push(toJson(p, imageFile, { live: false }));
  } catch (e) {
    summary.imageErrors.push(`${p.id}: ${e.message}`);
  }
}

// ---- placed archive -----------------------------------------------------------
// Owner decision 2026-10-14: a puppy that leaves the available list is kept, not
// deleted. Each departure is recorded once, dated the day this sync first saw it
// gone, with the clean photo it was listed with. Its status is re-read from the
// sheet's own sold evidence on every run, because the shop often stamps the
// overlay days after a pup drops off page 1:
//   placed    - owner-reported sold (sold-overrides.json), or the row's current
//               Image1 carries the "found a loving home" overlay, at Balestier.
//               Shown under "Puppies That Found Their Loving Homes"; page stays up.
//   withdrawn - no sold evidence (row gone, moved out of Balestier, or sunk off
//               page 1 unstamped). Never shown; its page 301s to the breed page.
//   expired   - left more than RETENTION_DAYS (120) ago. Page 301s, photo pruned.
// A puppy that comes back onto the available list leaves the archive.
//
// The rules themselves live in scripts/lib/placed-archive.mjs (tested by
// scripts/test-placed-archive.mjs); this block feeds them the sheet and photos.
const today = sgtDate(Date.now());
const listedNow = new Set([
  ...Object.values(breeds).flatMap((b) => b.available.map((p) => String(p.id))),
  ...other.map((p) => String(p.id)),
]);
const { archived, departures } = recordDepartures({ archive, prevFeed, listedNow, today });

const rowById = new Map(allPups.map((p) => [String(p.id), p]));
const archiveCounts = { placed: 0, withdrawn: 0, expired: 0 };
for (const [id, a] of archived) {
  if (isExpired(a, today)) {
    a.status = 'expired';
    a.image = null;
    archiveCounts.expired++;
    continue;
  }
  const row = rowById.get(id);
  const facts = { id, row, manualSold: MANUAL_SOLD, locationAllowed };
  let overlaid;
  if (needsOverlayCheck(facts)) {
    try {
      overlaid = await checkOverlaid(row.images[0]);
    } catch (e) {
      // A failed download says nothing about the pup: classify() keeps the last verdict.
      summary.imageErrors.push(`${id} (archive): ${e.message}`);
    }
  }
  // `evidence` records WHY, so a surprising verdict can be checked without
  // re-running anything.
  const { evidence, status } = classify({ ...facts, overlaid, previous: a.evidence });
  a.evidence = evidence;
  a.status = status;
  // A placed card needs its photo. Departures keep the clean photo they were
  // listed with; if that is gone, take a clean one from the row (Image2 first,
  // as for recently placed), never the overlay itself.
  if (a.status === 'placed' && row && (!a.image || !existsSync(path.join(ASSET_DIR, a.image)))) {
    a.image = null;
    for (const n of [2, 3, 4, 5, 1]) {
      const url = row.images[n - 1];
      if (!url) continue;
      try {
        if (await checkOverlaid(url)) continue;
        a.image = await savePhoto(row.id, n, url);
        break;
      } catch (e) {
        summary.imageErrors.push(`${id} (archive photo): ${e.message}`);
      }
    }
  }
  archiveCounts[a.status]++;
}

const archiveOut = archiveFile({ archived, breeds, now: new Date().toISOString() });

// Prune assets no longer referenced. Withdrawn puppies keep their photo while in
// retention: a late overlay stamp turns them into placed, and CI has no git
// history to restore a pruned file from.
const referenced = new Set([
  ...[...Object.values(breeds).flatMap((b) => [...b.available, ...b.recentlyPlaced]), ...other]
    .flatMap((p) => [p.image, ...(p.images ?? [])])
    .filter(Boolean),
  ...archivePhotos(archiveOut.pups),
]);
let pruned = 0;
for (const f of await readdir(ASSET_DIR)) {
  if (f.endsWith('.webp') && !referenced.has(f)) {
    await unlink(path.join(ASSET_DIR, f));
    pruned++;
  }
}

const out = {
  syncedAt: new Date().toISOString(),
  breeds: Object.fromEntries(Object.entries(breeds).sort(([a], [b]) => a.localeCompare(b))),
  other: other.sort((a, b) => (a.breedLabel ?? '').localeCompare(b.breedLabel ?? '')),
  unmapped: [...summary.unmapped.keys()].sort(),
  excluded,
  excludedByLocation,
  // What was actually read, so feed:check can tell an empty shop from a broken read.
  source: { rows: rows.length, totalRows, liveRows: Math.min(rows.length, AVAILABLE_ROWS) },
};
await writeFile(DATA_FILE, JSON.stringify(out, null, 2) + '\n');
await writeFile(ARCHIVE_FILE, JSON.stringify(archiveOut, null, 2) + '\n');
await writeFile(VERDICT_FILE, JSON.stringify(verdicts) + '\n');

// ---- report -----------------------------------------------------------------
console.log('\n=== sync summary ===');
console.log(`location filter: kept ${pups.length}, dropped ${droppedByLocation} out-of-area (Balestier only)`);
console.log(`  excluded by location (whole sheet): ${JSON.stringify(excludedByLocation)}; in the live window: ${excluded.length}`);
const avail = Object.entries(breeds).filter(([, b]) => b.available.length > 0);
console.log(`available: ${avail.reduce((n, [, b]) => n + b.available.length, 0)} pups across ${avail.length} breeds`);
for (const [slug, b] of avail.sort()) console.log(`  ${slug}: ${b.available.length}`);
const placedOnly = Object.entries(breeds).filter(([, b]) => b.available.length === 0 && b.recentlyPlaced.length > 0);
console.log(`recently-placed sections: ${placedOnly.length} breeds (${MAX_PLACED} pups max each)`);
if (summary.droppedOverlaid.length)
  console.log(`dropped from available (sold overlay): ${summary.droppedOverlaid.join(', ')}`);
if (out.unmapped.length) {
  // Count per label. These have no breed page, so they appear only on the
  // site-wide available page; the number is how much stock that carries.
  const labels = [...summary.unmapped.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, n]) => `${label} (${n})`)
    .join(', ');
  console.log(
    `no breed page (top ${AVAILABLE_ROWS}): ${labels} — ${other.length} pup(s) listed under "other" on /available-puppies/`,
  );
}
console.log(
  `placed archive: ${archiveCounts.placed} placed, ${archiveCounts.withdrawn} withdrawn, ${archiveCounts.expired} expired` +
    (departures.length ? ` (left the list today: ${departures.join(', ')})` : ''),
);
if (summary.imageErrors.length) console.log(`image errors:\n  ${summary.imageErrors.join('\n  ')}`);
console.log(`photos pruned: ${pruned}`);
console.log(`wrote ${path.relative(ROOT, DATA_FILE)}`);
