import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoader, plain } from './lib/load-ts.mjs';

function phone() {
  const values = new Map();
  const localStorage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
  return createLoader({ window: { dispatchEvent: () => {} }, localStorage, setTimeout: () => 0, clearTimeout: () => {}, fetch: async () => ({ ok: true, json: async () => ({}) }), Event: class { constructor(t) { this.type = t; } } })('src/lib/storage.ts');
}
const inv = (s) => plain(s.getInventoryItems().map(i => [i.name, i.location, i.quantity, i.freshness]));
const grocery = (s, name, category = 'other') => s.addGroceryItem({ name, category, reason: 'Manual add', priority: 'manual' });

test('checking off a new item adds it to its usual place; unchecking removes it', () => {
  const s = phone();
  const milk = grocery(s, 'Milk');
  s.toggleGroceryItem(milk.id);
  assert.deepEqual(inv(s), [['Milk', 'fridge', 'plenty', 'fresh']]);
  const checked = s.getGroceryItems()[0];
  assert.equal(checked.checked, true);
  assert.equal(checked.restock.created, true);
  assert.equal(checked.restock.location, 'fridge');

  s.toggleGroceryItem(milk.id);
  assert.deepEqual(inv(s), []);
  assert.equal(s.getGroceryItems()[0].restock, undefined);
});

test('checking off an item already in stock tops it up; unchecking restores it', () => {
  const s = phone();
  s.addInventoryItem({ name: 'Romaine lettuce', category: 'vegetable', location: 'fridge', quantity: 'low', freshness: 'useSoon', confidence: 'sure' });
  const romaine = grocery(s, 'Romaine');
  s.toggleGroceryItem(romaine.id);
  assert.deepEqual(inv(s), [['Romaine lettuce', 'fridge', 'plenty', 'fresh']]);
  s.toggleGroceryItem(romaine.id);
  assert.deepEqual(inv(s), [['Romaine lettuce', 'fridge', 'low', 'useSoon']]);
});

test('a different product is not mistaken for one in stock; categories pick the place', () => {
  const s = phone();
  s.addInventoryItem({ name: 'Cheese', category: 'dairy', location: 'fridge', quantity: 'low', freshness: 'good', confidence: 'sure' });
  s.toggleGroceryItem(grocery(s, 'Cream cheese').id);
  s.toggleGroceryItem(grocery(s, 'Frozen dumplings', 'frozen').id);
  s.toggleGroceryItem(grocery(s, 'Rice').id);
  assert.deepEqual(inv(s), [
    ['Cheese', 'fridge', 'low', 'good'],
    ['Cream cheese', 'fridge', 'plenty', 'fresh'],
    ['Frozen dumplings', 'freezer', 'plenty', 'fresh'],
    ['Rice', 'pantry', 'plenty', 'fresh'],
  ]);
});

test('clearing checked items keeps what was added to the inventory', () => {
  const s = phone();
  s.toggleGroceryItem(grocery(s, 'Eggs').id);
  s.clearCheckedGroceryItems();
  assert.equal(s.getGroceryItems().length, 0);
  assert.deepEqual(inv(s), [['Eggs', 'fridge', 'plenty', 'fresh']]);
});
