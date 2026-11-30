import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, plain } from './lib/load-ts.mjs';

const { assistReview, closestName } = loadModule('src/lib/voice/review-assist.ts');
const { interpretSpeech } = loadModule('src/lib/voice/interpret.ts');
const { parseItemList } = loadModule('src/lib/voice/list-import.ts');

const inv = (name, extra = {}) => ({ id: name.toLowerCase(), name, category: 'other', location: 'fridge', quantity: 'some', freshness: 'good', confidence: 'sure', addedAt: 1, updatedAt: 1, ...extra });
const said = (text, inventory = []) => plain(assistReview(interpretSpeech(text, inventory), inventory));
const pasted = (text, inventory = []) => plain(assistReview(parseItemList(text, inventory), inventory));
const byName = (result, name) => result.items.find(i => i.name === name);

test('likely mis-hearings get a one-tap correction', () => {
  assert.equal(closestName('Brock lee', ['Broccoli', 'Bread', 'Bacon']), 'Broccoli');
  assert.equal(closestName('Zuchinni', ['Zucchini', 'Zebra']), 'Zucchini');
  assert.equal(closestName('Spinich', ['Spinach', 'Spices']), 'Spinach');
  assert.equal(closestName('Pizza', ['Broccoli', 'Bread']), null);
  const r = pasted('brock lee');
  const s = r.items[0].suggestions.find(x => x.kind === 'rename');
  assert.equal(s.label, 'Did you mean Broccoli?');
  assert.deepEqual(s.patch, { name: 'Broccoli' });
});

test('filler words are cleaned and repeats dropped', () => {
  const r = pasted('um milk\nMilk please\nuh eggs');
  assert.deepEqual(r.items.map(i => i.name), ['Milk', 'Eggs']);
});

test('items go where they keep best unless the person said where, with an undo', () => {
  const basil = said('add basil').items[0];
  assert.equal(basil.location, 'pantry');
  assert.ok(basil.notes.some(n => /keeps best/.test(n.text)));
  assert.deepEqual(basil.suggestions.find(s => s.kind === 'location').patch, { location: 'fridge' });

  // An opened jar stays in the fridge.
  const capers = said('add capers').items[0];
  assert.equal(capers.location, 'fridge');

  const stated = pasted('- Tomatoes (fridge, some)');
  assert.equal(stated.items[0].location, 'fridge'); // they said fridge: respected
});

test('unsafe storage is flagged and short-lived food offers the freezer', () => {
  const pantryChicken = pasted('Pantry:\n- chicken breast');
  const chicken = pantryChicken.items[0];
  assert.equal(chicken.location, 'pantry');
  assert.ok(chicken.notes.some(n => n.tone === 'warn' && /pantry/.test(n.text)));
  assert.ok(chicken.suggestions.some(s => s.patch.location === 'fridge'));

  const fridgeBeef = pasted('ground beef');
  assert.equal(fridgeBeef.items[0].location, 'fridge');
  assert.ok(fridgeBeef.items[0].suggestions.some(s => s.label === 'Put in freezer'));
});

test('existing items are marked to top up, matching similar names', () => {
  const r = pasted('romaine', [inv('Romaine lettuce')]);
  assert.equal(r.items[0].possibleDuplicate, true);
  assert.equal(r.items[0].duplicateItemId, 'romaine lettuce');
  assert.ok(r.items[0].notes.some(n => /Already have Romaine lettuce/.test(n.text)));
});

test('removals match the real inventory item, suggest close names, and untick the rest', () => {
  const inventory = [inv('Chicken breast'), inv('Spinach')];
  const out = said("we're out of chicken", inventory);
  assert.equal(out.items[0].name, 'Chicken breast');
  assert.equal(out.items[0].duplicateItemId, 'chicken breast');

  const missing = assistReview({ intent: 'remove_items', confidence: 1, items: [{ name: 'Spinich', category: 'vegetable', location: 'fridge', quantity: 'low', confidence: 0.8, possibleDuplicate: false, duplicateItemId: null, reasoning: '', locationOverridden: false, matchedKnownItem: null }], extractedLocation: null, warnings: [], raw: 'used the spinich' }, inventory);
  const item = plain(missing.items[0]);
  assert.equal(item.selected, false);
  assert.deepEqual(item.suggestions[0].patch, { name: 'Spinach', selected: true });
});

test('the summary counts fixes and suggestions; meal intents pass through untouched', () => {
  assert.ok(said('add basil').checkSummary.fixes >= 1);
  assert.ok(pasted('brock lee').checkSummary.suggestions >= 1);
  assert.equal(pasted('milk').checkSummary.fixes, 0);
  const meal = { intent: 'create_pattern', confidence: 1, items: [], extractedLocation: null, warnings: [], raw: 'x' };
  assert.equal(assistReview(meal, []), meal);
});

test('spoken items the parser does not know still reach the review', () => {
  const r = said('add um milk, brock lee, ground beef and basil', [inv('Milk', { quantity: 'low' })]);
  assert.deepEqual(r.items.map(i => i.name), ['Milk', 'Brock Lee', 'Ground beef', 'Basil']);
  assert.ok(byName(r, 'Brock Lee').suggestions.some(s => s.patch.name === 'Broccoli'));
  assert.equal(byName(r, 'Basil').location, 'pantry');
  assert.equal(byName(r, 'Milk').possibleDuplicate, true);

  const sour = said('we picked up some sour cream and cold brew today');
  assert.deepEqual(sour.items.map(i => i.name.toLowerCase()), ['sour cream', 'cold brew']);
  assert.ok(!byName(sour, sour.items[0].name).suggestions.some(s => s.kind === 'rename'));
});
