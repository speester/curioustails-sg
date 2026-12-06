# Pawder Swiper Lead Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the swiper's invisible "Chat" pill and three-way end screen with one always-visible ask, make every swiper button countable in GA4, and leave a dated verdict rule.

**Architecture:** All behaviour stays in the one self-contained component, `src/components/PuppyMatchSwiper.astro` (build-time frontmatter plus one inline client script, styles scoped under `.pms`). Deck ordering moves to a small pure module so it can be unit tested. A Playwright script drives the real page with an injected fixture deck, so tests never depend on live inventory.

**Tech Stack:** Astro 5 component, vanilla JS inline script (`define:vars`), `node --test`, Playwright ^1.63 (already a dependency), GA4 via the existing `gtag` wrapper and the delegated click handler in `src/layouts/BaseLayout.astro`.

**Spec:** `docs/superpowers/specs/2026-12-06-swiper-lead-step-design.md` (read it first: it holds the evidence, the screen sketches and the verdict rule).

## Global Constraints

- Work only in the worktree `D:\Claude Code\Curious Tails\.claude\worktrees\swiper-lead-step` on branch `feat/swiper-lead-step`. Never edit files in the main checkout `D:\Claude Code\Curious Tails`: scheduled jobs build and deploy from it.
- GA4 has exactly two registered custom dimensions: `wa_source` and `wa_variant`. Button identity travels in `data-wa-source`. Exact values: `swiper:bar`, `swiper:end-all`, `swiper:end-empty`. Booking and details links keep `pms:<id>`.
- Event names kept: `pms_view`, `pms_start`, `pms_swipe`, `pms_end`, `pms_whatsapp`. One added: `pms_like_first`. No `pms_*` event may carry a `wa_variant` parameter.
- Do not modify `src/layouts/BaseLayout.astro`.
- No new dependencies.
- All new CSS stays under the `.pms` scope in the component's existing `<style is:global>` block.
- The WhatsApp bar and the end screen's WhatsApp button are at least 44 px tall.
- UI copy is exact as written in this plan: straight quotes, no em dashes.
- Tests run only against `localhost`. BaseLayout disables GA on every host except `curioustails.sg`; never point a test at the live site.
- Merging to `reservation-terms-final` and deploying need the owner's go-ahead at that moment (Task 5).

## Review Focus

1. Deck of one puppy: liking it must land on an end screen with one working ask; passing it must land on the empty state. (Test `E7`, Task 3.)
2. Long or unnamed puppy name ("Maximilian Alexander the Third", "Cream Girl") at 320 px width: the bar must stay on one line inside the widget, never wrap onto the card. (Test `S7`, Task 2.)
3. Liked puppy with no booking link: its row shows no "Book visit" button and no empty anchor. (Test `E6`, Task 3.)
4. Details link for a puppy whose page was not generated: every details link in the real deck must resolve in `dist/`. (Test `R2`, Task 3.)
5. Short phone (360 x 640): the reserved bar slot must not crush the card. Top card height stays at least 260 px. (Test `S8`, Task 2.)

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `src/lib/swiper-deck.mjs` | Create | Pure build-time helpers: is a listing complete, how the deck is ordered |
| `scripts/tests/swiper-deck.test.mjs` | Create | `node --test` unit tests for the helpers |
| `src/components/PuppyMatchSwiper.astro` | Modify | Markup, client script and styles of the swiper |
| `scripts/fixtures/swiper/deck.json` | Create | Five fixture puppies for the behaviour tests |
| `scripts/test-swiper.mjs` | Create | Playwright behaviour tests against a URL or a built `dist/` |
| `package.json` | Modify | `test:swiper` script |

---

### Task 0: Worktree setup

**Files:** none changed.

- [ ] **Step 1: Install and copy the env file**

```bash
cd "/d/Claude Code/Curious Tails/.claude/worktrees/swiper-lead-step"
npm ci
cp "/d/Claude Code/Curious Tails/.env" .env
```

Expected: `npm ci` exits 0. `.env` is git-ignored; confirm with `git status --short` showing nothing new.

- [ ] **Step 2: Start the dev server in the background and leave it running for Tasks 1 to 4**

Run: `npx astro dev --port 4391`
Expected: `http://localhost:4391/` serves the home page with the swiper.

---

### Task 1: Deck order and honest availability label

**Files:**
- Create: `src/lib/swiper-deck.mjs`
- Create: `scripts/tests/swiper-deck.test.mjs`
- Modify: `src/components/PuppyMatchSwiper.astro` (frontmatter lines 8 to 49; card template line 180)

**Interfaces:**
- Produces: `isReady(p) -> boolean`, `deckScore(p) -> number`, `orderDeck(rows, pick = (r) => r) -> rows` from `src/lib/swiper-deck.mjs`. `p` is a raw feed row (`age`, `dob`, `images`, `video`); `pick` returns the feed row from each element, so callers can order wrapper objects.
- Produces: two new fields on every client-side puppy object: `ready: boolean` and `page: string` (the puppy's own page, from `pupPageHref(slug, p)` in `src/lib/puppy-cards.ts`). Tasks 2 to 4 and the fixture rely on these names.

- [ ] **Step 1: Write the failing unit tests** in `scripts/tests/swiper-deck.test.mjs`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { isReady, deckScore, orderDeck } from '../../src/lib/swiper-deck.mjs';

const thin = { id: 1, age: null, dob: null, images: ['a.webp'], video: null };
const full = { id: 2, age: '2 months', dob: '2026-09-10', images: ['a', 'b', 'c', 'd'], video: null };
const fullVideo = { id: 3, age: '2 months', dob: '2026-08-24', images: ['a', 'b', 'c', 'd'], video: 'https://x/v' };

test('isReady needs an age or a birth date', () => {
  assert.equal(isReady(thin), false);
  assert.equal(isReady(full), true);
  assert.equal(isReady({ age: null, dob: '2026-09-10' }), true);
});
test('complete listings outrank thin ones, video breaks ties', () => {
  assert.ok(deckScore(full) > deckScore(thin));
  assert.ok(deckScore(fullVideo) > deckScore(full));
});
test('orderDeck puts thin listings last and keeps feed order on ties', () => {
  const full2 = { ...full, id: 4 };
  assert.deepEqual(orderDeck([thin, full, full2, fullVideo]).map((p) => p.id), [3, 2, 4, 1]);
});
test('orderDeck does not mutate its input', () => {
  const input = [thin, full];
  orderDeck(input);
  assert.deepEqual(input.map((p) => p.id), [1, 2]);
});
test('orderDeck orders wrapper objects through pick', () => {
  const pairs = [{ slug: 'a', p: thin }, { slug: 'b', p: full }];
  assert.deepEqual(orderDeck(pairs, (r) => r.p).map((r) => r.slug), ['b', 'a']);
});
```

`scripts/tests/` is a new folder.

- [ ] **Step 2: Run and confirm it fails**

Run: `node --test scripts/tests/swiper-deck.test.mjs`
Expected: FAIL, cannot find module `swiper-deck.mjs`.

- [ ] **Step 3: Implement `src/lib/swiper-deck.mjs`**

`isReady(p)`: `Boolean(p.age || p.dob)`.
`deckScore(p)`: `(isReady(p) ? 100 : 0) + Math.min((p.images ?? []).length, 4) * 10 + (p.video ? 5 : 0)`.
`orderDeck(rows, pick)`: a copy sorted by `deckScore(pick(row))` descending; equal scores keep input order.

- [ ] **Step 4: Run and confirm it passes**

Run: `node --test scripts/tests/swiper-deck.test.mjs`
Expected: 5 passing.

- [ ] **Step 5: Wire the helpers into the component frontmatter**

In `PuppyMatchSwiper.astro`: import `orderDeck, isReady` from `../lib/swiper-deck.mjs` and `pupPageHref` from `../lib/puppy-cards`. Collect `{ slug, p }` pairs for every available puppy that has a photo, order them with `orderDeck(pairs, (r) => r.p)`, then map to the client object, adding `ready: isReady(p)` and `page: pupPageHref(slug, p)`. While there, remove the duplicate `id` in the `SwipePup` type and in the object literal.

- [ ] **Step 6: Show "Available now" only for ready puppies**

In the card template (line 180), emit `<span class="avail">&#9679; Available now</span>` only when `p.ready`.

- [ ] **Step 7: Verify in the browser**

Open `http://localhost:4391/`. Expected with today's feed: the first card is Rowan (four photos and a video); Waffles and Aspen are the last two cards and carry no "Available now" chip.

- [ ] **Step 8: Commit**

```bash
git add src/lib/swiper-deck.mjs scripts/tests/swiper-deck.test.mjs src/components/PuppyMatchSwiper.astro
git commit -m "feat(swiper): lead the deck with complete listings, drop unsupported Available now"
```

---

### Task 2: Test harness and the shortlist bar

**Files:**
- Create: `scripts/fixtures/swiper/deck.json`
- Create: `scripts/test-swiper.mjs`
- Modify: `package.json` (scripts)
- Modify: `src/components/PuppyMatchSwiper.astro` (head markup lines 57 to 63; pill markup line 102; `commit`, `showChatNow`, `undo`, `reset`, `renderEnd`; init at line 320; `.chatnow` styles lines 463 to 468)

**Interfaces:**
- Consumes: `ready`, `page` fields from Task 1.
- Produces: test seam `window.__PMS_FIXTURE__` (array of client puppy objects), honoured only when `location.hostname` is `localhost` or `127.0.0.1`.
- Produces: DOM ids `pmsTag` (tagline) and `pmsBar` (the bar), wrapper class `pms-slot`.
- Produces: client functions `askLabel(list) -> string` and `updateBar() -> void`. Task 3 reuses `askLabel`.
- Produces: `scripts/test-swiper.mjs` CLI: `--url <base>` tests a running server; with no flag it serves `./dist` itself on a free port. Exit code 1 on any failed assertion. Output style matches `scripts/test-puppy-page.mjs` (`  ok  ` / `  FAIL` lines).

- [ ] **Step 1: Create the fixture** `scripts/fixtures/swiper/deck.json`

Five objects with every client field (`id, name, breed, age, gender, price, priceStr, hdb, size, coat, color, origin, traits, book, video, img, page, ready`). Pinned values:

| id | name | book | ready | age |
|---|---|---|---|---|
| `9001` | `Biscuit` | `https://cal.com/puppy-singapore/appointment?puppyid=9001` | true | `2 months` |
| `9002` | `Maximilian Alexander the Third` | `https://cal.com/puppy-singapore/appointment?puppyid=9002` | true | `3 months` |
| `9003` | `Cream Girl` | `""` | true | `2 months` |
| `9004` | `Olive` | `https://cal.com/puppy-singapore/appointment?puppyid=9004` | false | `""` |
| `9005` | `Juno` | `https://cal.com/puppy-singapore/appointment?puppyid=9005` | true | `2 months` |

All five: `breed` `Toy Poodle`, `price` `3888`, `priceStr` `$3,888`, `video` `""`, `img` a 1 x 1 data URI, `page` `/puppies/toy-poodle/<id>-fixture/`.

- [ ] **Step 2: Write the harness and the failing bar tests** in `scripts/test-swiper.mjs`

Launch as `scripts/check-form-states.mjs` does (`const { chromium } = await import('playwright')`). For each fixture test: new page at the given viewport, `page.addInitScript` sets `window.__PMS_FIXTURE__`, a capture-phase click listener on `document` calls `preventDefault()` for any click on an `a` element inside `.pms` (so no test leaves the page or opens WhatsApp, while the site's own bubble-phase tracking still runs), then load the home page and scroll `#pmsApp` into view. "Like" means click `#pmsLike` and wait 700 ms; "pass" means click `#pmsNope` and wait 700 ms.

Default viewport 375 x 812. Tests:

- `S1 bar visible after a like`: after one like, `#pmsBar` is not hidden; `document.elementFromPoint` at the bar's centre is the bar or inside it; text is `Ask if Biscuit is available`; `data-wa-source` is `swiper:bar`; `href` starts with `https://wa.me/65`.
- `S2 bar persists`: 6000 ms after the like the same hit test still returns the bar.
- `S3 bar never overlaps the card or the counter`: the bar's rectangle intersects neither `.pms .card.top` nor `#pmsCounter`.
- `S4 bar follows the shortlist`: second like, text is `Ask about my 2 favourites`; click `#pmsUndo`, text is `Ask if Biscuit is available`; click `#pmsUndo` again, `#pmsBar` is hidden and `#pmsTag` is visible.
- `S5 no layout shift`: `.pms .card.top` top edge before the first like equals its top edge after the bar appears, within 1 px.
- `S6 pill removed`: `document.getElementById('pmsChatNow')` is `null`.
- `S7 long name stays on one line` (320 x 568, fixture reordered so `9002` is first): like it. The bar's height is under 50 px and its left and right edges are inside `#pmsApp`.
- `S8 short phone keeps a usable card` (360 x 640): `.pms .card.top` height is at least 260 px before and after a like.
- `S9 keyboard`: after one like, focus `#pmsLike` and press Shift+Tab up to 6 times. `document.activeElement` becomes `#pmsBar`, and the bar has non-empty text content.

- [ ] **Step 3: Add the npm script**

`"test:swiper": "node --test scripts/tests/swiper-deck.test.mjs && node scripts/test-swiper.mjs"`

- [ ] **Step 4: Run and confirm the bar tests fail**

Run: `node scripts/test-swiper.mjs --url http://localhost:4391/`
Expected: FAIL on S1 (no `#pmsBar`; the fixture is also ignored, so the first name is not Biscuit).

- [ ] **Step 5: Add the fixture seam**

In the client script, before `POOL` is first filled: use `window.__PMS_FIXTURE__` in place of `PUPPIES` when it is an array and `location.hostname` is `localhost` or `127.0.0.1`. All later reads of the deck go through that one variable.

- [ ] **Step 6: Replace the pill with the bar**

Markup: wrap the tagline in `<div class="pms-slot">`, give the tagline `id="pmsTag"`, and add after it
`<a class="pms-bar" id="pmsBar" hidden target="_blank" rel="noopener" data-wa-source="swiper:bar"></a>`.
Delete the `#pmsChatNow` anchor, `showChatNow`, `chatTimer` and the `.chatnow` rules.

Script:
- `askLabel(list)`: one puppy returns `` `Ask if ${name} is available` ``; two or more returns `` `Ask about my ${n} favourites` ``.
- `updateBar()`: when `liked.length === 0` or the deck is finished, hide the bar and show the tagline; otherwise set `href` to `waLink(liked)`, content to the WhatsApp icon plus the escaped `askLabel(liked)`, show the bar and hide the tagline.
- Call `updateBar()` at the end of `commit`, `undo`, `reset`, and at the start of `renderEnd`.

Styles (under `.pms`): `.pms-slot` is a centred flex row with `min-height:44px`. `.pms-bar` is an inline-flex green pill using the same colours as `.wa-all` (`#25D366` background, `#063d20` text, `#1eb257` border), `min-height:44px`, `max-width:100%`, one line with ellipsis, a visible `:focus-visible` outline, and `[hidden]` set to `display:none`.

- [ ] **Step 7: Run and confirm S1 to S9 pass**

Run: `node scripts/test-swiper.mjs --url http://localhost:4391/`
Expected: every S test prints `  ok  `.

- [ ] **Step 8: Commit**

```bash
git add scripts/fixtures/swiper/deck.json scripts/test-swiper.mjs package.json src/components/PuppyMatchSwiper.astro
git commit -m "feat(swiper): persistent shortlist bar replaces the hidden chat pill"
```

---

### Task 3: End screen with one ask

**Files:**
- Modify: `scripts/test-swiper.mjs`
- Modify: `src/components/PuppyMatchSwiper.astro` (`renderEnd` lines 265 to 300; styles `.wa-feat`, `.mini`, `.sl`, `.acts` lines 445 to 461)

**Interfaces:**
- Consumes: `askLabel(list)`, `updateBar()`, `waLink(list)`, fields `page`, `book`.
- Produces: end-screen DOM contract. With likes: exactly one `a.wa-all[data-kind="all"][data-wa-source="swiper:end-all"]`; rows `.sl` each holding `a.sl-name[data-card-action="details"][data-wa-source="pms:<id>"]` and, when the puppy has a booking link, `a.sl-book[data-card-action="book"][data-wa-source="pms:<id>"]`; optional `p.more`. Without likes: exactly one `a.wa-all[data-kind="empty"][data-wa-source="swiper:end-empty"]`.

- [ ] **Step 1: Write the failing end-screen tests**

"Finish with likes on X" means: for each fixture puppy in order, like if its id is in X, else pass.

- `E1 one ask`: finish liking `9001, 9002, 9005`. Inside `.pms .end`, `a[href*="wa.me"]` count is exactly 1; it matches the contract; its text is `Ask about my 3 favourites`; no `.wa-feat` and no `.mini` exist.
- `E2 ask is first and fully visible`: the ask's bottom edge is above the first `.sl` row's top edge and inside the `.end` box without scrolling (`.end` `scrollTop` is 0).
- `E3 rows link to the page and to booking`: three `.sl` rows; each `a.sl-name` `href` matches `^/puppies/[^/]+/[^/]+/$` and its text starts with the puppy's name; each `a.sl-book` text is `Book visit` and its `href` is the fixture `book` value.
- `E4 nothing covers the heading`: the hit test at the centre of `.pms .end h2` returns the heading; `#pmsBar` is hidden.
- `E5 more than three likes`: like all five. Exactly three `.sl` rows are rendered; `p.more` text is `+ 2 more in your WhatsApp message`; the ask text is `Ask about my 5 favourites`.
- `E6 no booking link, no button`: finish liking only `9003`. Its row has `a.sl-name` and no `a.sl-book`; the ask text is `Ask if Cream Girl is available`.
- `E7 deck of one`: fixture reduced to `9001`. Like it: the end screen appears with ask text `Ask if Biscuit is available`. Reload, pass it: the empty state appears.
- `E8 empty state`: pass all five. Exactly one `a[href*="wa.me"]` inside `.end`; it matches the empty contract; its text is `Help me choose a puppy`; the `.end` text contains none of the five fixture names.
- `E9 swipe again resets`: on the end screen click `#pmsAgain`. `#pmsBar` is hidden, `#pmsTag` is visible, the top card is `9001` again.
- `R1 real deck smoke` (no fixture): at least one card renders; one like shows `#pmsBar` passing the S1 hit test.
- `R2 real details links resolve` (no fixture, runs only when the harness serves `dist/`; skipped with a printed note under `--url`): like every card, then `fetch` each `a.sl-name` `href` and expect status 200. (With more than three likes only three rows exist; that is enough.)

- [ ] **Step 2: Run and confirm the E tests fail**

Run: `node scripts/test-swiper.mjs --url http://localhost:4391/`
Expected: FAIL on E1 (five WhatsApp links, `.wa-feat` present).

- [ ] **Step 3: Rewrite `renderEnd()` to the contract**

With likes, in this order: the existing heading and lead text, the ask (`a.wa-all`, label from `askLabel(liked)`), up to three `.sl` rows (thumbnail, `a.sl-name` with the name followed by ` ›`, the breed and price line, `a.sl-book` reading `Book visit` when `p.book` is set), `p.more` reading `` `+ ${n - 3} more in your WhatsApp message` `` when `n > 3`, the existing Share and Swipe again row, the existing trust row.
Without likes: the existing "No favourites yet?" heading and lead text, the single ask reading `Help me choose a puppy`, the Swipe again button, the trust row.
Remove `feat`, `featHtml`, the per-row WhatsApp icon, and the `.wa-feat` and `.mini` rules. Style `.sl-book` as a small labelled button at least 36 px tall and `.sl-name` as an underlined-on-hover link in the row's text colour. Give `.wa-all` `min-height:44px`.

- [ ] **Step 4: Run and confirm every test passes**

Run: `node scripts/test-swiper.mjs --url http://localhost:4391/`
Expected: all S, E and R1 lines print `  ok  `; R2 prints its skip note.

- [ ] **Step 5: Commit**

```bash
git add scripts/test-swiper.mjs src/components/PuppyMatchSwiper.astro
git commit -m "feat(swiper): end screen makes one ask, labelled Book visit, links to puppy pages"
```

---

### Task 4: Message text and tracking

**Files:**
- Modify: `scripts/test-swiper.mjs`
- Modify: `src/components/PuppyMatchSwiper.astro` (funnel comment and `ga` wrapper lines 116 to 121; `commit` line 213; `waLink` and `homeLabel` lines 253 to 260; end-screen click wiring lines 293 to 297; `pms_view` line 326)

**Interfaces:**
- Consumes: the bar and end-screen DOM from Tasks 2 and 3.
- Produces: `waLink(list) -> string` with the three exact messages below. Events as listed in Global Constraints.

- [ ] **Step 1: Write the failing message and event tests**

Read the message by decoding the `text` query parameter of the link's `href`. Read events with
`window.dataLayer.filter((a) => a[0] === 'event').map((a) => ({ name: a[1], params: a[2] }))`.

- `M1 one puppy`: like `9001`; the bar's message is exactly
  `Hi Curious Tails! Is Biscuit (ID 9001, Toy Poodle, $3,888) still available? I found Biscuit on Pawder.`
  (the fixture gives `9001` breed `Toy Poodle` and `priceStr` `$3,888`).
- `M2 several puppies`: finish liking `9001, 9002, 9005`; the ask's message is exactly
  `Hi Curious Tails! I liked these puppies on Pawder: Biscuit (ID 9001), Maximilian Alexander the Third (ID 9002), Juno (ID 9005). Which ones are still available?`
- `M3 no likes`: pass all; the ask's message is exactly
  `Hi Curious Tails! I tried Pawder on your site but could not pick. Could you help me find a puppy that fits my home?`
- `M4 no leftovers`: none of the three messages contains `(home:`.
- `T1 first like fires once`: like two puppies; exactly one `pms_like_first` event exists.
- `T2 bar tap is attributed`: like one puppy, click `#pmsBar`. One `whatsapp_click` event exists whose `wa_source` is `/ swiper:bar`, and one `pms_whatsapp` event whose `pms_button` is `bar`.
- `T3 end taps are attributed`: finish with likes, click the ask: `whatsapp_click` with `wa_source` `/ swiper:end-all` and `pms_whatsapp` with `pms_button` `all`. Empty state: `/ swiper:end-empty` and `empty`. Click a `Book visit`: `book_click` with `wa_source` `/ pms:9001`. Click a name: `details_click` with `wa_source` `/ pms:9001`.
- `T4 wording test retired`: after a full run, no event whose name starts with `pms_` has a `wa_variant` key, and `sessionStorage.getItem('pms_wa_variant')` is `null`.

- [ ] **Step 2: Run and confirm they fail**

Run: `node scripts/test-swiper.mjs --url http://localhost:4391/`
Expected: FAIL on M1 (message still contains `(home: home)`).

- [ ] **Step 3: Implement**

- `waLink(list)` builds the three messages above. Delete `homeLabel`.
- In `commit`, on the first like of a page load, send `pms_like_first` with `{ pms_swipe_n: swipes }`. A module-level flag guards it; `reset()` does not clear the flag.
- One click listener on `#pmsBar` sends `pms_whatsapp` with `{ pms_button: 'bar', pms_likes: liked.length }`.
- In `renderEnd`, stop overwriting `data-wa-source` with `swiper`; send `pms_whatsapp` with `pms_button` taken from `data-kind` (`all` or `empty`).
- Delete `WA_LABEL`, `variant` and every `wa_variant` parameter.
- Update the funnel comment to: `pms_view -> pms_start -> pms_swipe -> pms_like_first -> pms_end -> pms_whatsapp`.

- [ ] **Step 4: Run and confirm everything passes**

Run: `node scripts/test-swiper.mjs --url http://localhost:4391/`
Expected: all S, E, M, T and R1 lines print `  ok  `.

- [ ] **Step 5: Commit**

```bash
git add scripts/test-swiper.mjs src/components/PuppyMatchSwiper.astro
git commit -m "feat(swiper): clean WhatsApp message, per-button attribution, retire label test"
```

---

### Task 5: Build gates, owner check, merge, deploy, read-back

**Files:** none new. Stop the dev server from Task 0 first.

- [ ] **Step 1: Full build and every test against the build**

```bash
npm run build
npm run test:swiper
```

Expected: build and its three chained checks exit 0; every test line prints `  ok  ` including `R2`.

- [ ] **Step 2: Project gates the change can affect**

```bash
npm run check:links
npm run check:contrast
npm run check:keyboard
```

Expected: each exits 0. A failure that also fails on the base commit `52ece1a` is recorded in the hand-off note and not fixed here.

- [ ] **Step 3: Screenshots for the owner**

Serve `dist/` on localhost and capture, at 375 x 812 and 1280 x 800: the deck before a like, the deck after one like (bar showing), the end screen with three likes, the empty end screen. Save under `outputs/swiper-lead-step/` and send them to the owner.

- [ ] **Step 4: Owner go-ahead (hard stop)**

Ask the owner to approve the screenshots and to say "merge and deploy". Do nothing further in this task without that.

- [ ] **Step 5: Merge into the main checkout's branch**

```bash
cd "/d/Claude Code/Curious Tails"
git merge --no-ff feat/swiper-lead-step -m "feat(swiper): visible lead step with per-button tracking"
```

Expected: clean merge. The main checkout has unrelated uncommitted changes (logs, imported images); leave them exactly as they are. If the merge reports a conflict, stop and report it.

- [ ] **Step 6: Deploy by the project's normal path**

```bash
npm run build:deploy
python ~/.claude/scripts/with_env.py -- bash scripts/deploy-pages.sh
```

Expected: the deploy script prints the Cloudflare Pages deployment URL. Record the deploy date as day 0 of the measurement window in `config/pending-tasks.md`, with the readout date (day 28).

- [ ] **Step 7: Read back from the live site**

Load `https://curioustails.sg/` on a phone-sized viewport. Do not swipe and do not tap any WhatsApp or booking link (actions on the live host are counted). Confirm by reading the page only: `#pmsBar` exists with `data-wa-source="swiper:bar"`, `#pmsChatNow` does not exist, the first card is not Waffles or Aspen.

- [ ] **Step 8: Confirm events arrive (next day)**

With analytics-mcp `run_report` on property `530833097`, yesterday to today, dimension `eventName`, metric `eventCount`, filter `eventName` begins with `pms_`. Expected: `pms_like_first` appears. If it does not appear after 48 hours with `pms_swipe` still arriving, treat as a bug.

---

### Task 6: Day-28 readout and decision

**Files:**
- Create: `reports/swiper-lead-step-readout-<date>.md`

- [ ] **Step 1: Pull the numbers** for day 0 to day 28, property `530833097`, `hostName` exactly `curioustails.sg`:

| Number | Report |
|---|---|
| Swipers | `totalUsers` where `eventName` = `pms_start` |
| Viewers, finishers, likers | `totalUsers` by `eventName` in `pms_view`, `pms_end`, `pms_like_first` |
| Lead people (counted once) | `totalUsers`, no `eventName` dimension, filter: (`eventName` = `whatsapp_click` AND `customEvent:wa_source` contains `swiper`) OR (`eventName` = `book_click` AND `customEvent:wa_source` contains `pms:`) |
| Taps by button | `eventCount` and `totalUsers` by `customEvent:wa_source`, same filter |
| Puppy page visits from the swiper | `totalUsers` where `eventName` = `details_click` AND `customEvent:wa_source` contains `pms:` |
| Home WhatsApp rate | `totalUsers` with `whatsapp_click` on `pagePath` `/`, divided by `totalUsers` with `page_view` on `pagePath` `/` |

- [ ] **Step 2: Ask the owner for the inbox count**: WhatsApp enquiries in the window containing the word "Pawder".

- [ ] **Step 3: Apply the rule from the spec's "How the verdict will be read"** exactly as written there, including the 150-swiper minimum and the two engagement checks. Write the numbers, the band and the decision into the readout file.

- [ ] **Step 4: Carry out the decision only after the owner confirms it.** Under 3% means deleting the `<PuppyMatchSwiper />` line and its import from `src/pages/index.astro`; the component file stays.

---

## Execution notes

- Tasks 1 to 4 each change the same component and build on each other; run them in order.
- Task 5 Step 4 and Task 6 Step 4 are owner decisions. Nothing reaches the live site without the first.
- The live deck comes from the feed. If the feed changes before Task 1 Step 7, the expected first card changes with it; the unit tests are the proof, the browser check is a sanity look.
