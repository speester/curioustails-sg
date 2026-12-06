#!/usr/bin/env node
// npm run test:swiper - behaviour tests for the Pawder swiper (src/components/PuppyMatchSwiper.astro).
//
//   node scripts/test-swiper.mjs --url http://localhost:4391/   test a running server (dev or preview)
//   node scripts/test-swiper.mjs                                serve ./dist on a free port and test that
//
// Fixture tests inject scripts/fixtures/swiper/deck.json through window.__PMS_FIXTURE__ (the component
// honours it on localhost / 127.0.0.1 only), so they never depend on live inventory. Every click on a
// link inside .pms is cancelled in the capture phase: no test leaves the page or opens WhatsApp, while
// the site's own bubble-phase click tracking still runs and writes to window.dataLayer.
// Only ever point this at localhost: BaseLayout keeps GA disabled there, so no test tap reaches GA4.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const args = process.argv.slice(2);
const urlArg = args.includes('--url') ? args[args.indexOf('--url') + 1] : null;
const FIXTURE = JSON.parse(fs.readFileSync(path.join('scripts', 'fixtures', 'swiper', 'deck.json'), 'utf8'));
const byId = (id) => FIXTURE.find((p) => p.id === id);

let server = null;
let BASE = urlArg;
if (BASE) {
  const host = new URL(BASE).hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') {
    console.error(`FAIL test-swiper runs against localhost only, not ${host}`);
    process.exit(1);
  }
} else {
  if (!fs.existsSync(path.join('dist', 'index.html'))) {
    console.error('FAIL dist/index.html missing: run npm run build first, or pass --url');
    process.exit(1);
  }
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
    '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json' };
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    let file = path.join('dist', p);
    if (p.endsWith('/')) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('404'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}/`;
}
const SERVING_DIST = !urlArg;

const { chromium } = await import('playwright');
const browser = await chromium.launch();

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '  ok  ' : '  FAIL'} ${msg}`);
  if (!cond) failures++;
};

/** Open the home page with the swiper in view. `fixture` null = the real deck. */
async function open({ viewport = { width: 375, height: 812 }, fixture = FIXTURE } = {}) {
  const ctx = await browser.newContext({ viewport });
  // GA's loader is never fetched; the inline gtag() still fills window.dataLayer.
  await ctx.route(/googletagmanager\.com|google-analytics\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  if (fixture) await page.addInitScript((f) => { window.__PMS_FIXTURE__ = f; }, fixture);
  await page.addInitScript(() => {
    document.addEventListener('click', (e) => {
      const a = e.target instanceof Element ? e.target.closest('.pms a') : null;
      if (a) e.preventDefault();
    }, true);
  });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#pmsApp').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  return { ctx, page };
}
const like = async (page) => { await page.click('#pmsLike'); await page.waitForTimeout(700); };
const pass = async (page) => { await page.click('#pmsNope'); await page.waitForTimeout(700); };
const rect = (page, sel) => page.locator(sel).first().evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
});
const shown = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el || el.hidden) return false;
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
}, sel);
/** True when the topmost element at the centre of `sel` is `sel` itself or inside it. */
const hitsSelf = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!hit && (hit === el || el.contains(hit));
}, sel);
const text = (page, sel) => page.locator(sel).first().evaluate((el) => el.textContent.trim().replace(/\s+/g, ' '));
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
/** Layout top of the top card inside the widget: offsets, so neither the idle nudge animation
 *  nor anything above the widget changing height moves it. */
const cardTop = (page) => page.evaluate(() => {
  const c = document.querySelector('.pms .card.top');
  const deck = document.getElementById('pmsDeck');
  return deck.getBoundingClientRect().top - document.getElementById('pmsApp').getBoundingClientRect().top + c.offsetTop;
});
const cardHeight = (page) => page.evaluate(() => document.querySelector('.pms .card.top').offsetHeight);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---------- Shortlist bar ----------
test('S1 bar visible after a like', async () => {
  const { ctx, page } = await open();
  await like(page);
  ok(await shown(page, '#pmsBar'), 'S1 #pmsBar is shown after one like');
  ok(await hitsSelf(page, '#pmsBar'), 'S1 hit test at the bar centre returns the bar');
  ok((await text(page, '#pmsBar')) === 'Ask if Biscuit is available', `S1 bar text is "Ask if Biscuit is available" (got "${await text(page, '#pmsBar').catch(() => '')}")`);
  ok((await page.getAttribute('#pmsBar', 'data-wa-source')) === 'swiper:bar', 'S1 data-wa-source is swiper:bar');
  ok(((await page.getAttribute('#pmsBar', 'href')) || '').startsWith('https://wa.me/65'), 'S1 href starts with https://wa.me/65');
  await ctx.close();
});
test('S2 bar persists', async () => {
  const { ctx, page } = await open();
  await like(page);
  await page.waitForTimeout(6000);
  ok(await hitsSelf(page, '#pmsBar'), 'S2 bar still on top 6 s after the like');
  await ctx.close();
});
test('S3 bar never overlaps the card or the counter', async () => {
  const { ctx, page } = await open();
  await like(page);
  const bar = await rect(page, '#pmsBar');
  ok(!overlaps(bar, await rect(page, '.pms .card.top')), 'S3 bar does not overlap the top card');
  ok(!overlaps(bar, await rect(page, '#pmsCounter')), 'S3 bar does not overlap the counter');
  await ctx.close();
});
test('S4 bar follows the shortlist', async () => {
  const { ctx, page } = await open();
  await like(page);
  await like(page);
  ok((await text(page, '#pmsBar')) === 'Ask about my 2 favourites', 'S4 two likes: "Ask about my 2 favourites"');
  await page.click('#pmsUndo'); await page.waitForTimeout(300);
  ok((await text(page, '#pmsBar')) === 'Ask if Biscuit is available', 'S4 undo to one like: "Ask if Biscuit is available"');
  await page.click('#pmsUndo'); await page.waitForTimeout(300);
  ok(!(await shown(page, '#pmsBar')), 'S4 undo to zero likes hides the bar');
  ok(await shown(page, '#pmsTag'), 'S4 undo to zero likes shows the tagline');
  await ctx.close();
});
test('S5 no layout shift', async () => {
  const { ctx, page } = await open();
  const before = await cardTop(page);
  await like(page);
  const after = await cardTop(page);
  ok(Math.abs(before - after) <= 1, `S5 top card top edge unchanged by the bar (${before.toFixed(1)} -> ${after.toFixed(1)})`);
  await ctx.close();
});
test('S6 pill removed', async () => {
  const { ctx, page } = await open();
  ok((await page.evaluate(() => document.getElementById('pmsChatNow'))) === null, 'S6 #pmsChatNow does not exist');
  await ctx.close();
});
test('S7 long name stays on one line', async () => {
  const fx = [byId('9002'), ...FIXTURE.filter((p) => p.id !== '9002')];
  const { ctx, page } = await open({ viewport: { width: 320, height: 568 }, fixture: fx });
  await like(page);
  const bar = await rect(page, '#pmsBar');
  const app = await rect(page, '#pmsApp');
  ok(bar.height < 50, `S7 bar height under 50 px (${bar.height.toFixed(1)})`);
  ok(bar.left >= app.left - 0.5 && bar.right <= app.right + 0.5, 'S7 bar stays inside #pmsApp');
  await ctx.close();
});
test('S8 short phone keeps a usable card', async () => {
  const { ctx, page } = await open({ viewport: { width: 360, height: 640 } });
  const before = await cardHeight(page);
  await like(page);
  const after = await cardHeight(page);
  ok(before >= 260 && after >= 260, `S8 top card at least 260 px tall at 360 x 640 (${before} / ${after})`);
  await ctx.close();
});
test('S9 keyboard', async () => {
  const { ctx, page } = await open();
  await like(page);
  await page.focus('#pmsLike');
  let reached = false;
  for (let i = 0; i < 6 && !reached; i++) {
    await page.keyboard.press('Shift+Tab');
    reached = await page.evaluate(() => document.activeElement && document.activeElement.id === 'pmsBar');
  }
  ok(reached, 'S9 Shift+Tab from Love reaches the bar');
  ok(reached && (await text(page, '#pmsBar')).length > 0, 'S9 focused bar has text');
  await ctx.close();
});

// ---------- End screen ----------
/** Swipe the whole deck: like the puppies whose id is in `ids`, pass the rest. */
async function finishWith(page, ids, deck = FIXTURE) {
  for (const p of deck) {
    if (ids.includes(p.id)) await like(page); else await pass(page);
  }
  await page.waitForSelector('.pms .end');
}
const ASK = '.pms .end a.wa-all';
const waCount = (page) => page.locator('.pms .end a[href*="wa.me"]').count();

test('E1 one ask', async () => {
  const { ctx, page } = await open();
  await finishWith(page, ['9001', '9002', '9005']);
  ok((await waCount(page)) === 1, `E1 exactly one WhatsApp link on the end screen (got ${await waCount(page)})`);
  ok((await page.locator('.pms .end a.wa-all[data-kind="all"][data-wa-source="swiper:end-all"]').count()) === 1, 'E1 the ask matches the with-likes contract');
  ok((await text(page, ASK)) === 'Ask about my 3 favourites', `E1 ask text is "Ask about my 3 favourites" (got "${await text(page, ASK)}")`);
  ok((await page.locator('.pms .wa-feat, .pms .mini').count()) === 0, 'E1 no .wa-feat and no .mini');
  await ctx.close();
});
test('E2 ask is first and fully visible', async () => {
  const { ctx, page } = await open();
  await finishWith(page, ['9001', '9002', '9005']);
  const ask = await rect(page, ASK);
  const row = await rect(page, '.pms .end .sl');
  const end = await rect(page, '.pms .end');
  ok(ask.bottom <= row.top, 'E2 ask sits above the first shortlist row');
  ok(ask.top >= end.top && ask.bottom <= end.bottom, 'E2 ask is inside the end box');
  ok((await page.locator('.pms .end').evaluate((e) => e.scrollTop)) === 0, 'E2 end box is not scrolled');
  await ctx.close();
});
test('E3 rows link to the page and to booking', async () => {
  const { ctx, page } = await open();
  await finishWith(page, ['9001', '9002', '9005']);
  const rows = await page.$$eval('.pms .end .sl', (els) => els.map((r) => {
    const n = r.querySelector('a.sl-name'); const b = r.querySelector('a.sl-book');
    return { name: n && n.textContent.trim(), href: n && n.getAttribute('href'), book: b && b.textContent.trim(), bookHref: b && b.getAttribute('href') };
  }));
  ok(rows.length === 3, `E3 three shortlist rows (got ${rows.length})`);
  const want = ['9001', '9002', '9005'].map(byId);
  ok(rows.every((r) => r.href && /^\/puppies\/[^/]+\/[^/]+\/$/.test(r.href)), 'E3 every name links to /puppies/<breed>/<slug>/');
  ok(rows.every((r, i) => r.name && r.name.startsWith(want[i].name)), 'E3 every name link starts with the puppy name');
  ok(rows.every((r, i) => r.book === 'Book visit' && r.bookHref === want[i].book), 'E3 every row has "Book visit" to the fixture booking link');
  await ctx.close();
});
test('E4 nothing covers the heading', async () => {
  const { ctx, page } = await open();
  await finishWith(page, ['9001', '9002', '9005']);
  ok(await hitsSelf(page, '.pms .end h2'), 'E4 hit test at the heading centre returns the heading');
  ok(!(await shown(page, '#pmsBar')), 'E4 bar hidden on the end screen');
  await ctx.close();
});
test('E5 more than three likes', async () => {
  const { ctx, page } = await open();
  await finishWith(page, FIXTURE.map((p) => p.id));
  ok((await page.locator('.pms .end .sl').count()) === 3, 'E5 exactly three rows');
  ok((await text(page, '.pms .end p.more').catch(() => '')) === '+ 2 more in your WhatsApp message', 'E5 "+ 2 more in your WhatsApp message"');
  ok((await text(page, ASK)) === 'Ask about my 5 favourites', 'E5 ask text is "Ask about my 5 favourites"');
  await ctx.close();
});
test('E6 no booking link, no button', async () => {
  const { ctx, page } = await open();
  await finishWith(page, ['9003']);
  ok((await page.locator('.pms .end .sl a.sl-name').count()) === 1, 'E6 Cream Girl row has a name link');
  ok((await page.locator('.pms .end .sl a.sl-book').count()) === 0, 'E6 Cream Girl row has no Book visit');
  ok((await text(page, ASK)) === 'Ask if Cream Girl is available', 'E6 ask text is "Ask if Cream Girl is available"');
  await ctx.close();
});
test('E7 deck of one', async () => {
  const one = [byId('9001')];
  const { ctx, page } = await open({ fixture: one });
  await finishWith(page, ['9001'], one);
  ok((await text(page, ASK)) === 'Ask if Biscuit is available', 'E7 liking the only puppy ends on "Ask if Biscuit is available"');
  await page.reload({ waitUntil: 'load' });
  await page.locator('#pmsApp').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await finishWith(page, [], one);
  ok((await page.locator('.pms .end a.wa-all[data-kind="empty"]').count()) === 1, 'E7 passing the only puppy ends on the empty state');
  await ctx.close();
});
test('E8 empty state', async () => {
  const { ctx, page } = await open();
  await finishWith(page, []);
  ok((await waCount(page)) === 1, 'E8 exactly one WhatsApp link');
  ok((await page.locator('.pms .end a.wa-all[data-kind="empty"][data-wa-source="swiper:end-empty"]').count()) === 1, 'E8 the ask matches the empty contract');
  ok((await text(page, ASK)) === 'Help me choose a puppy', 'E8 ask text is "Help me choose a puppy"');
  const endText = await text(page, '.pms .end');
  ok(FIXTURE.every((p) => !endText.includes(p.name)), 'E8 no rejected puppy is named');
  await ctx.close();
});
test('E9 swipe again resets', async () => {
  const { ctx, page } = await open();
  await finishWith(page, ['9001']);
  await page.click('#pmsAgain'); await page.waitForTimeout(300);
  ok(!(await shown(page, '#pmsBar')), 'E9 bar hidden after Swipe again');
  ok(await shown(page, '#pmsTag'), 'E9 tagline back after Swipe again');
  ok((await text(page, '.pms .card.top h2')) === 'Biscuit', 'E9 top card is Biscuit again');
  await ctx.close();
});

// ---------- Real deck ----------
test('R1 real deck smoke', async () => {
  const { ctx, page } = await open({ fixture: null });
  ok((await page.locator('.pms .card').count()) >= 1, 'R1 at least one real card renders');
  await like(page);
  ok(await shown(page, '#pmsBar') && await hitsSelf(page, '#pmsBar'), 'R1 one like shows the bar on top');
  await ctx.close();
});
test('R2 real details links resolve', async () => {
  if (!SERVING_DIST) { console.log('  skip R2 real details links resolve (runs only against dist/, not --url)'); return; }
  const { ctx, page } = await open({ fixture: null });
  for (let i = 0; i < 60 && (await page.locator('.pms .end').count()) === 0; i++) await like(page);
  const hrefs = await page.$$eval('.pms .end a.sl-name', (as) => as.map((a) => a.getAttribute('href')));
  ok(hrefs.length > 0, `R2 shortlist rows rendered (${hrefs.length})`);
  for (const h of hrefs) {
    const status = await page.evaluate((u) => fetch(u).then((r) => r.status), h);
    ok(status === 200, `R2 ${h} -> ${status}`);
  }
  await ctx.close();
});

// ---------- run ----------
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
console.log(`test-swiper against ${BASE}${SERVING_DIST ? ' (dist/)' : ''}`);
for (const t of tests) {
  if (only && !only.some((o) => t.name.startsWith(o))) continue;
  try {
    await t.fn();
  } catch (err) {
    ok(false, `${t.name} threw: ${String(err && err.message || err).split('\n')[0]}`);
  }
}
await browser.close();
if (server) server.close();
console.log(failures ? `\nFAIL test-swiper: ${failures} failed` : '\nPASS test-swiper');
process.exit(failures ? 1 : 0);
