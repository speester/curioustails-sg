// Fails loudly when src/data/available-puppies.json has gone stale.
// The breed pages' Product schema derives availability from that file: InStock
// when a puppy is in the shop, otherwise no availability at all (owner rule
// 2026-12-13 - a breed is never out of stock, it can always be imported). So a
// stale feed now means a wrong InStock (a puppy that has gone) or a missing one
// (a puppy that arrived), not a false out-of-stock claim.
// Audited 2026-08-20: the feed was 21 days old and 34 of 48 breed pages were
// advertising InStock with an empty available[] array.
import { readFile } from 'node:fs/promises';
import { breedsInStock, stockProblem } from './lib/feed-guard.mjs';

const MAX_AGE_DAYS = Number(process.env.FEED_MAX_AGE_DAYS ?? 4);
// Stock floor for automated syncs: below it, the feed is only accepted when the
// sheet was read whole and its locations look right, i.e. the shop really is that
// empty (see lib/feed-guard.mjs). Off (0) locally.
const MIN_IN_STOCK_BREEDS = Number(process.env.MIN_IN_STOCK_BREEDS ?? 0);
const FEED = new URL('../src/data/available-puppies.json', import.meta.url);

const feed = JSON.parse(await readFile(FEED, 'utf8'));
const { syncedAt, breeds } = feed;
const ageDays = (Date.now() - Date.parse(syncedAt)) / 86_400_000;
const inStock = breedsInStock(feed);

console.log(
  `feed synced ${ageDays.toFixed(1)} days ago · ${inStock}/${Object.keys(breeds).length} breeds in stock`,
);

const problem = stockProblem(feed, MIN_IN_STOCK_BREEDS);
if (problem) {
  console.error(
    `
EMPTY FEED: only ${inStock} breeds in stock (expected at least ${MIN_IN_STOCK_BREEDS}), and ${problem}.
` +
      `Refusing to publish — check the SpreadSimple sheet before re-running the sync.
`,
  );
  process.exit(1);
}

if (inStock < MIN_IN_STOCK_BREEDS) {
  console.log(`no stock at Balestier today: all ${feed.source.totalRows} sheet rows were read, so this is the real count`);
}

if (ageDays > MAX_AGE_DAYS) {
  console.error(
    `\nSTALE FEED: ${ageDays.toFixed(1)} days old (limit ${MAX_AGE_DAYS}).\n` +
      `Run \`npm run sync:puppies\` before deploying, or the availability schema will lie.\n`,
  );
  process.exit(1);
}
