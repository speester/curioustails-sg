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
