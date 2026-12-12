import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toPublicIreland, IRELAND_KEYS } from '../lib/public-ireland.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FEED = JSON.parse(readFileSync(join(here, 'fixtures', 'imported-puppies-2026-12-08.json'), 'utf8'));

const EXPECTED_KEYS = [
  'id', 'ref', 'breedLabel', 'crossLabel', 'sex', 'colours', 'dob', 'priceSGD', 'depositSGD',
  'balanceSGD', 'arrivalEstimate', 'hdbApproved', 'status', 'photos', 'addedAt',
];

const allPhotos = (file, alt) => ({ url: `https://curioustails.sg/_astro/${file}`, alt, width: 720, height: 540 });

test('the key list is exactly the public field list', () => {
  assert.deepEqual([...IRELAND_KEYS].sort(), [...EXPECTED_KEYS].sort());
});

test('every pup carries exactly the public keys and no private one', () => {
  const out = toPublicIreland(FEED, allPhotos);
  assert.equal(out.schema, 1);
  assert.equal(out.syncedAt, FEED.syncedAt);
  assert.equal(out.pups.length, 6);
  for (const p of out.pups) {
    assert.deepEqual(Object.keys(p).sort(), [...EXPECTED_KEYS].sort());
    for (const k of ['sourceHash', 'perks', 'balanceDue', 'publishedAt', 'arrivalBasis', 'specified', 'photoAlt']) {
      assert.equal(k in p, false, `${k} leaked`);
    }
    for (const ph of p.photos) assert.deepEqual(Object.keys(ph).sort(), ['alt', 'height', 'url', 'width']);
  }
});

test('a draft pup is dropped and a reserved one is kept', () => {
  const pups = FEED.pups.map((p, i) => (i === 0 ? { ...p, status: 'draft' } : i === 1 ? { ...p, status: 'reserved' } : p));
  const out = toPublicIreland({ ...FEED, pups }, allPhotos);
  assert.equal(out.pups.length, 5);
  assert.equal(out.pups.some((p) => p.id === FEED.pups[0].id), false);
  assert.equal(out.pups.find((p) => p.id === FEED.pups[1].id).status, 'reserved');
});

test('only IE litters are kept', () => {
  const pups = FEED.pups.map((p, i) => (i === 0 ? { ...p, origin: 'AU' } : p));
  assert.equal(toPublicIreland({ ...FEED, pups }, allPhotos).pups.length, 5);
});

test('unresolvable photos are dropped; a pup with none left is dropped', () => {
  const first = FEED.pups[0];
  const resolver = (file, alt) => {
    if (file === first.photos[0]) return null;
    if (FEED.pups[1].photos.includes(file)) return null;
    return allPhotos(file, alt);
  };
  const out = toPublicIreland(FEED, resolver);
  const p0 = out.pups.find((p) => p.id === first.id);
  assert.equal(p0.photos.length, first.photos.length - 1);
  assert.equal(out.pups.some((p) => p.id === FEED.pups[1].id), false);
});

test('photos[0].alt is photoAlt[0]', () => {
  const out = toPublicIreland(FEED, allPhotos);
  for (const p of out.pups) {
    const src = FEED.pups.find((s) => s.id === p.id);
    assert.equal(p.photos[0].alt, src.photoAlt[0]);
  }
});

test('hdbApproved is true, false or null, never undefined', () => {
  const pups = FEED.pups.map((p, i) => (i === 0 ? { ...p, hdbApproved: undefined } : p));
  const out = toPublicIreland({ ...FEED, pups }, allPhotos);
  assert.equal(out.pups.find((p) => p.id === FEED.pups[0].id).hdbApproved, null);
});

test('IRELAND_KEYS ends with addedAt', () => {
  assert.equal(IRELAND_KEYS[IRELAND_KEYS.length - 1], 'addedAt');
});

test('addedAt is the Singapore date of publishedAt', () => {
  const pups = [{ ...FEED.pups[0], publishedAt: '2026-12-05T22:15:01.599Z' }];
  const out = toPublicIreland({ ...FEED, pups }, allPhotos);
  assert.equal(out.pups[0].addedAt, '2026-12-06');
});

test('addedAt is null when the pup has no publishedAt', () => {
  const { publishedAt, ...rest } = FEED.pups[0];
  const out = toPublicIreland({ ...FEED, pups: [rest] }, allPhotos);
  assert.equal(out.pups[0].addedAt, null);
});

test('a pup\'s output keys equal IRELAND_KEYS exactly, in order', () => {
  const out = toPublicIreland(FEED, allPhotos);
  for (const p of out.pups) assert.deepEqual(Object.keys(p), [...IRELAND_KEYS]);
});
