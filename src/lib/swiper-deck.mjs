// Build-time helpers for the Pawder swiper deck (PuppyMatchSwiper.astro).
// Pure functions so the ordering rule can be unit tested (scripts/tests/swiper-deck.test.mjs).

/** A listing is "ready" when the feed gives it an age or a birth date. */
export const isReady = (p) => Boolean(p.age || p.dob);

/** Higher score = stronger card: ready first, then more photos (up to 4), then a video. */
export const deckScore = (p) =>
  (isReady(p) ? 100 : 0) + Math.min((p.images ?? []).length, 4) * 10 + (p.video ? 5 : 0);

/**
 * Returns a copy of rows ordered by deckScore, strongest first. Equal scores keep input order.
 * `pick` returns the feed row from each element, so wrapper objects can be ordered.
 */
export function orderDeck(rows, pick = (r) => r) {
  return rows
    .map((row, i) => ({ row, i, s: deckScore(pick(row)) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.row);
}
