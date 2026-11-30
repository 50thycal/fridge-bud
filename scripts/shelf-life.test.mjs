import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, plain } from './lib/load-ts.mjs';

const { estimateSpoilage, effectiveFreshness, findShelfLife, STILL_GOOD_GRACE_DAYS } = loadModule('src/lib/shelf-life.ts');
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 30, 12);
const entries = [
  { name: 'Ground beef', aliases: ['Beef mince'], category: 'protein', bestStorage: 'fridge', days: { fridge: [1, 2], freezer: [90, 120], pantry: null }, afterOpening: null, tip: 'Keep on the bottom shelf.', source: 'FoodKeeper' },
  { name: 'Chicken (raw)', aliases: ['Chicken'], category: 'protein', bestStorage: 'fridge', days: { fridge: [1, 2], freezer: [270, 365], pantry: null }, afterOpening: null, tip: '', source: 'FoodKeeper' },
  { name: 'Milk', aliases: [], category: 'dairy', bestStorage: 'fridge', days: { fridge: [5, 7], freezer: [90, 90], pantry: null }, afterOpening: null, tip: '', source: 'FoodKeeper' },
  { name: 'Bananas', aliases: [], category: 'fruit', bestStorage: 'pantry', days: { pantry: [2, 7], fridge: [7, 14], freezer: [60, 90] }, afterOpening: null, tip: '', source: 'FoodKeeper' },
  { name: 'Rice (dry white)', aliases: ['Rice'], category: 'grain', bestStorage: 'pantry', days: { pantry: [730, 730], fridge: null, freezer: null }, afterOpening: null, tip: '', source: 'FoodKeeper' },
  { name: 'Tomatoes', aliases: [], category: 'vegetable', bestStorage: 'pantry', days: { pantry: [3, 5], fridge: [7, 14], freezer: null }, afterOpening: null, tip: '', source: 'Extension' },
  { name: 'Mayo', aliases: [], category: 'condiment', bestStorage: 'pantry', days: { pantry: [90, 180], fridge: null, freezer: null }, afterOpening: 'Refrigerate after opening; use within 2 months.', tip: '', source: 'FoodKeeper' },
];
const item = (name, location, daysAgo, extra = {}) => ({ name, location, addedAt: NOW - 30 * DAY, boughtAt: NOW - daysAgo * DAY, freshness: 'fresh', ...extra });
const est = (name, location, daysAgo, extra) => estimateSpoilage(item(name, location, daysAgo, extra), NOW, entries);

test('finds entries by name, alias, and more specific inventory names', () => {
  assert.equal(findShelfLife('ground beef', entries).name, 'Ground beef');
  assert.equal(findShelfLife('Beef mince', entries).name, 'Ground beef');
  assert.equal(findShelfLife('Chicken breast', entries).name, 'Chicken (raw)');
  assert.equal(findShelfLife('Rice', entries).name, 'Rice (dry white)');
  assert.equal(findShelfLife('Unicorn steak', entries), null);
});

test('freshness moves from fresh to use soon to past its best as days pass', () => {
  assert.deepEqual(plain([0, 3, 5, 6, 7].map(d => est('Milk', 'fridge', d).status)), ['fresh', 'good', 'useSoon', 'useSoon', 'bad']);
  assert.equal(est('Milk', 'fridge', 1).label, 'Use within 6 days');
  assert.equal(est('Milk', 'fridge', 6).label, 'Use today');
  assert.equal(est('Milk', 'fridge', 9).label, 'Probably past its best');
  assert.equal(est('Ground beef', 'fridge', 1).status, 'useSoon');
});

test('counts from the last purchase, not the first add', () => {
  const restocked = estimateSpoilage({ name: 'Milk', location: 'fridge', addedAt: NOW - 40 * DAY, boughtAt: NOW }, NOW, entries);
  assert.equal(restocked.status, 'fresh');
  const legacy = estimateSpoilage({ name: 'Milk', location: 'fridge', addedAt: NOW - 2 * DAY }, NOW, entries);
  assert.equal(legacy.daysSincePurchase, 2);
});

test('location matters: freezer keeps longer, and a better place is suggested', () => {
  assert.equal(est('Ground beef', 'freezer', 10).status, 'fresh');
  assert.match(est('Ground beef', 'freezer', 10).label, /Keeps ~4 months/);
  assert.equal(est('Tomatoes', 'fridge', 1).betterLocation, 'pantry');
  assert.equal(est('Rice', 'pantry', 10).label, 'Keeps ~2 years');
  const notThere = est('Rice', 'fridge', 1);
  assert.equal(notThere.window, null);
  assert.equal(notThere.betterLocation, 'pantry');
});

test('an opened jar in the fridge is not told to move to the pantry', () => {
  assert.equal(est('Mayo', 'fridge', 3).betterLocation, null);
  assert.equal(est('Mayo', 'pantry', 3).status, 'fresh');
});

test('"Still good" quiets a past-date item for a while, then it asks again', () => {
  assert.equal(est('Milk', 'fridge', 10, { stillGoodAt: NOW - 1 * DAY }).status, 'useSoon');
  assert.equal(est('Milk', 'fridge', 10, { stillGoodAt: NOW - (STILL_GOOD_GRACE_DAYS + 1) * DAY }).status, 'bad');
});

test('the shown freshness is the worse of the manual choice and the estimate', () => {
  const fresh = est('Milk', 'fridge', 0);
  const old = est('Milk', 'fridge', 8);
  assert.equal(effectiveFreshness({ freshness: 'useSoon' }, fresh), 'useSoon');
  assert.equal(effectiveFreshness({ freshness: 'fresh' }, old), 'bad');
  assert.equal(effectiveFreshness({ freshness: 'good' }, null), 'good');
});
