// Run: npm run test:feed
// The daily sync refuses to publish a feed that lost its stock because the read
// broke, but must accept a shop that really has no puppy at Balestier today.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockProblem } from '../lib/feed-guard.mjs';

const pup = { id: 1 };
const moved = Array.from({ length: 65 }, (_, i) => ({ id: i, location: 'Choa Chu Kang' }));
const wholeSheet = { rows: 1271, totalRows: 1271, liveRows: 66 };
const feed = (over = {}) => ({
  breeds: { 'toy-poodle': { available: [], recentlyPlaced: [pup] } },
  other: [],
  excluded: moved,
  source: wholeSheet,
  ...over,
});

test('stock at or above the floor passes', () => {
  assert.equal(stockProblem(feed({ breeds: { corgi: { available: [pup] } } }), 1), null);
});

test('2027-01-01: every puppy moved out of Balestier, whole sheet read, passes', () => {
  assert.equal(stockProblem(feed(), 1), null);
});

test('a floor of 0 switches the guard off', () => {
  assert.equal(stockProblem(feed({ source: undefined }), 0), null);
});

test('no stock and no record of what was read fails', () => {
  assert.match(stockProblem(feed({ source: undefined }), 1), /no record/);
});

test('no stock and an empty sheet fails', () => {
  assert.match(stockProblem(feed({ excluded: [], source: { rows: 0, totalRows: 0, liveRows: 0 } }), 1), /no rows/);
});

test('no stock and a half-read sheet fails', () => {
  assert.match(stockProblem(feed({ source: { ...wholeSheet, rows: 600 } }), 1), /600 of 1271/);
});

test('no stock because the Location column came back blank fails', () => {
  const blank = moved.map((p) => ({ ...p, location: null }));
  assert.match(stockProblem(feed({ excluded: blank }), 1), /no location/);
});

test('no stock because Balestier is spelled another way fails', () => {
  const excluded = [...moved.slice(1), { id: 99, location: 'Balestier' }];
  assert.match(stockProblem(feed({ excluded }), 1), /99.*Balestier/);
});
