// The public Ireland feed served at https://curioustails.sg/feeds/ireland.json.
//
// The breed .sg sites read this file to show Irish litters. It is built from an
// explicit whitelist (IRELAND_KEYS), never by deleting fields from the import feed,
// so a field added to the import feed later stays private until it is listed here.
// Only Irish (origin IE) litters that are published or reserved are kept.

export const IRELAND_KEYS = [
  'id', 'ref', 'breedLabel', 'crossLabel', 'sex', 'colours', 'dob', 'priceSGD',
  'depositSGD', 'balanceSGD', 'arrivalEstimate', 'hdbApproved', 'status', 'photos',
  'addedAt',
];

const SHOWN = new Set(['published', 'reserved']);

// The Singapore calendar date (YYYY-MM-DD) a litter was published, or null.
// Only the date leaves the import feed, never the private publishedAt timestamp.
const SG_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit' });
export function addedAtOf(publishedAt) {
  if (!publishedAt) return null;
  const d = new Date(String(publishedAt));
  return Number.isNaN(d.getTime()) ? null : SG_DATE.format(d);
}

const int = (n) => (Number.isFinite(Number(n)) ? Math.max(0, Math.round(Number(n))) : 0);

/**
 * @param {{syncedAt: string, schema: number, pups: object[]}} feed  the import feed (src/data/imported-puppies.json)
 * @param {(file: string, alt: string) => ({url: string, alt: string, width: number, height: number} | null)} photoUrl
 * @returns {{syncedAt: string, schema: 1, pups: object[]}}
 */
export function toPublicIreland(feed, photoUrl) {
  const pups = [];
  for (const p of feed?.pups ?? []) {
    if (!p || !SHOWN.has(p.status)) continue;
    if (p.origin && p.origin !== 'IE') continue;
    const files = Array.isArray(p.photos) ? p.photos : [];
    const alts = Array.isArray(p.photoAlt) ? p.photoAlt : [];
    const photos = [];
    files.forEach((file, i) => {
      const r = photoUrl(String(file), String(alts[i] ?? alts[0] ?? ''));
      if (r && r.url) photos.push({ url: String(r.url), alt: String(r.alt ?? ''), width: int(r.width), height: int(r.height) });
    });
    if (!photos.length) continue;
    pups.push({
      id: String(p.id),
      ref: String(p.ref),
      breedLabel: String(p.breedLabel ?? ''),
      crossLabel: p.crossLabel ? String(p.crossLabel) : null,
      sex: { male: int(p.sex?.male), female: int(p.sex?.female) },
      colours: Array.isArray(p.colours) ? p.colours.map(String) : [],
      dob: p.dob ? String(p.dob) : null,
      priceSGD: int(p.priceSGD),
      depositSGD: int(p.depositSGD),
      balanceSGD: int(p.balanceSGD),
      arrivalEstimate: p.arrivalEstimate ? String(p.arrivalEstimate).slice(0, 7) : null,
      hdbApproved: p.hdbApproved === true ? true : p.hdbApproved === false ? false : null,
      status: p.status,
      photos,
      addedAt: addedAtOf(p.publishedAt),
    });
  }
  return { syncedAt: String(feed?.syncedAt ?? ''), schema: 1, pups };
}
