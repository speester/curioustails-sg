// Decides whether a feed with too little stock may be published.
//
// The guard exists because a half-answered SpreadSimple feed would silently wipe
// every listing. But "nothing in stock" can also be true: on 2027-01-01 the last
// three Balestier puppies moved to Choa Chu Kang, the sheet was read whole, and
// the sync still failed. So below the floor we look at what was actually read
// (`source`, written by sync-puppies.mjs) and only refuse when the read, not the
// shop, explains the missing stock.

export const breedsInStock = (feed) =>
  Object.values(feed.breeds ?? {}).filter((b) => b.available.length > 0).length;

/** Returns null when the feed may be published, else the reason it may not. */
export function stockProblem(feed, minBreeds) {
  if (breedsInStock(feed) >= minBreeds) return null;

  const { source, excluded = [] } = feed;
  if (!source) return 'the feed carries no record of what was read from the sheet';
  if (!source.rows) return 'the sheet returned no rows';
  if (source.rows < source.totalRows) {
    return `only ${source.rows} of ${source.totalRows} sheet rows were read`;
  }

  // The location gate matches "Balestier Area" exactly, so a respelt label would
  // drop every puppy in the shop.
  const respelt = excluded.find((p) => /balestier/i.test(p.location ?? ''));
  if (respelt) {
    return `puppy ${respelt.id} was dropped although its location is "${respelt.location}"`;
  }

  const blank = excluded.filter((p) => !p.location?.trim()).length;
  if (blank * 2 > source.liveRows) {
    return `${blank} of the ${source.liveRows} newest sheet rows have no location`;
  }
  return null;
}
