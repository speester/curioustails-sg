import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePrice, endIn88, depositFor, MIN_PRICE_SGD, sellingTerms } from '../lib/price.mjs';

test('endIn88 keeps the thousands and hundreds and ends the price in 88 (owner, 2026-12-06)', () => {
  for (const [from, to] of [[4450, 4488], [4350, 4388], [8000, 8088], [4490, 4488], [4488, 4488]]) assert.equal(endIn88(from), to, String(from));
});

test('depositFor is half the price rounded down to a whole S$100 (owner D1 = B, 2026-12-11)', () => {
  for (const [price, dep] of [[4488, 2200], [4388, 2100], [4588, 2200], [7088, 3500], [7588, 3700], [11588, 5700], [1088, 500]]) {
    assert.equal(depositFor(price), dep, String(price));
    assert.equal((price - dep) % 100, 88, String(price));
  }
});

test('€500 gives 4588 / 2200 / 2388', () => {
  const p = computePrice({ priceRaw: '€500' });
  assert.deepEqual([p.priceSGD, p.depositSGD, p.balanceSGD], [4588, 2200, 2388]);
  assert.deepEqual(p.review, []);
});

test("'€1,200.00 (Negotiable)' gives 5288 with negotiable:true", () => {
  const p = computePrice({ priceRaw: '€1,200.00 (Negotiable)' });
  assert.equal(p.priceSGD, 5288);
  assert.equal(p.negotiable, true);
  assert.deepEqual(p.review, []);
});

test("'POA', '£450', '€1234', '€100' and '€4500' each return a review reason", () => {
  const expect = { 'POA': 'price-unparsed', '£450': 'currency-gbp', '€1234': 'price-placeholder', '€100': 'price-out-of-band', '€4500': 'price-out-of-band' };
  for (const [raw, reason] of Object.entries(expect)) {
    const p = computePrice({ priceRaw: raw });
    assert.ok(p.review.includes(reason), `${raw}: ${p.review}`);
  }
  assert.equal(computePrice({ priceRaw: 'POA' }).priceSGD, null);
});

test('per-puppy prices [650, 700] give 4688 with from:true', () => {
  const p = computePrice({ priceRaw: '€650', puppyPrices: [650, 700] });
  assert.equal(p.priceSGD, 4688);
  assert.equal(p.from, true);
  assert.equal(computePrice({ priceRaw: '€650', puppyPrices: [650, 650] }).from, false);
});

test('numeric price with a currency hint; "/ Negotiable" and "offers" wording', () => {
  assert.equal(computePrice({ priceRaw: 690, currency: 'EUR' }).priceSGD, 4688);
  assert.equal(computePrice({ priceRaw: '€450 / Negotiable' }).negotiable, true);
  assert.ok(computePrice({ priceRaw: '€500 or nearest offers' }).review.includes('price-unparsed'));
  assert.ok(computePrice({ priceRaw: '500' }).review.includes('currency-unknown'));
});

test('margin is S$4,000 then the 88 ending, no FX', () => {
  for (const [n, sgd] of [[777, 4788], [4000, 8088]]) assert.equal(computePrice({ priceRaw: n, currency: 'EUR' }).priceSGD, sgd, String(n));
});

test('the deposit is a round hundred, the balance ends in 88, and deposit + balance is the price', () => {
  for (const n of [150, 500, 690, 777, 1200, 4000]) {
    const p = computePrice({ priceRaw: n, currency: 'EUR' });
    assert.equal(p.priceSGD % 100, 88);
    assert.equal(p.depositSGD, depositFor(p.priceSGD));
    assert.equal(p.depositSGD % 100, 0);
    assert.equal(p.balanceSGD % 100, 88);
    assert.equal(p.depositSGD + p.balanceSGD, p.priceSGD);
  }
});

test('no selling price is under S$4,488 (owner, 2026-12-12)', () => {
  assert.equal(MIN_PRICE_SGD, 4488);
  for (const n of [150, 200, 288, 300, 400, 487]) {
    const p = computePrice({ priceRaw: n, currency: 'EUR' });
    assert.deepEqual([p.priceSGD, p.depositSGD, p.balanceSGD], [4488, 2200, 2288], String(n));
  }
  assert.equal(computePrice({ priceRaw: 488, currency: 'EUR' }).priceSGD, 4488);
  assert.equal(computePrice({ priceRaw: 500, currency: 'EUR' }).priceSGD, 4588);
});

test('sellingTerms: a sheet price gets the minimum and a deposit ending in 00, never an exact half (owner, 2026-12-12)', () => {
  assert.deepEqual(sellingTerms(5088), { price: 5088, deposit: 2500 });
  assert.deepEqual(sellingTerms(4588), { price: 4588, deposit: 2200 });
  assert.deepEqual(sellingTerms(4188), { price: 4488, deposit: 2200 });
  assert.deepEqual(sellingTerms(11588), { price: 11588, deposit: 5700 });
  assert.deepEqual(sellingTerms(null), { price: null, deposit: null });
  assert.deepEqual(sellingTerms(0), { price: null, deposit: null });
});
