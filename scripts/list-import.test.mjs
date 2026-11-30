import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, plain } from './lib/load-ts.mjs';

const { parseItemList } = loadModule('src/lib/voice/list-import.ts');
const rows = text => plain(parseItemList(text).items.map(i => [i.name, i.location, i.quantity]));

test('ChatGPT photo format: name with location and quantity', () => {
  assert.deepEqual(rows('- Greek yogurt (fridge, some)\n- Frozen peas (freezer, low)\n- Rice (pantry, plenty)\n- Mystery jar? (fridge, some)'), [
    ['Greek yogurt', 'fridge', 'some'], ['Frozen peas', 'freezer', 'low'], ['Rice', 'pantry', 'plenty'], ['Mystery jar', 'fridge', 'some'],
  ]);
  assert.equal(parseItemList('- Mystery jar? (fridge, some)').items[0].confidence, 0.5);
});

test('plain, comma, and numbered lists map to known items and their usual place', () => {
  assert.deepEqual(rows('milk\n2 avocados\n1. Bananas\neggs, bread and cheddar cheese'), [
    ['Milk', 'fridge', 'plenty'], ['Avocado', 'pantry', 'plenty'], ['Bananas', 'pantry', 'plenty'],
    ['Eggs', 'fridge', 'plenty'], ['Bread', 'pantry', 'plenty'], ['Cheddar cheese', 'fridge', 'plenty'],
  ]);
});

test('section headings set the location for the lines below', () => {
  assert.deepEqual(rows('Freezer:\n- chicken thighs\n- ice cream\n**Pantry**\n- tortilla chips'), [
    ['Chicken thighs', 'freezer', 'plenty'], ['Ice cream', 'freezer', 'plenty'], ['Tortilla chips', 'pantry', 'plenty'],
  ]);
});

test('receipt lines lose prices, sizes and codes; totals are skipped', () => {
  const receipt = 'BANANAS 2.1 LB $1.29\nORGANIC SPINACH 5 OZ 3.99\nGROUND BEEF 1 LB 6.49\n00412345678 GREEK YOGURT 4.29\nSUBTOTAL 16.06\nTAX 0.00\nVISA ****1234';
  assert.deepEqual(plain(parseItemList(receipt).items.map(i => i.name)), ['Bananas', 'Spinach', 'Ground beef', 'Greek yogurt']);
});

test('the FridgeBud export reads back in (round trip)', () => {
  const exported = '## In the kitchen\n\n**Fridge**\n- Kale (low, use soon)\n- Milk (plenty, fresh)\n\n**Pantry**\n- Rice (plenty, fresh)';
  assert.deepEqual(rows(exported), [['Kale', 'fridge', 'low'], ['Milk', 'fridge', 'plenty'], ['Rice', 'pantry', 'plenty']]);
});

test('existing inventory is flagged as a duplicate; repeats are dropped; different products stay apart', () => {
  const result = parseItemList('milk\nMilk\ncream cheese', [{ id: 'm1', name: 'Milk' }, { id: 'c1', name: 'Cheese' }]);
  assert.deepEqual(plain(result.items.map(i => [i.name, i.possibleDuplicate])), [['Milk', true], ['Cream cheese', false]]);
  assert.equal(parseItemList('').items.length, 0);
  assert.match(parseItemList('Total 12.00\n## Notes').warnings[0] ?? '', /No food/);
});
