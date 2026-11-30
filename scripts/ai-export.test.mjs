import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadModule } from './lib/load-ts.mjs';

const { buildAiExport } = loadModule('src/lib/ai-export.ts');
const { getHouseholdMealPatterns } = loadModule('src/lib/catalog-meals.ts');
const { calculateOpportunities } = loadModule('src/lib/matching.ts');
const catalog = JSON.parse(fs.readFileSync('data/food/catalog.json', 'utf8'));

const item = (name, location, extra = {}) => ({ id: name, name, category: 'other', location, quantity: 'plenty', freshness: 'fresh', confidence: 'sure', addedAt: 1, updatedAt: 1, ...extra });

test('export lists inventory by location, groceries, every active meal, and what is close', () => {
  const inventory = [item('Milk', 'fridge'), item('Kale', 'fridge', { freshness: 'useSoon', quantity: 'low' }), item('Rice', 'pantry'), item('Gone', 'fridge', { deletedAt: 5 })];
  const groceryList = [{ id: 'g', name: 'Romaine', checked: false, addedAt: 1 }, { id: 'h', name: 'Bought', checked: true, addedAt: 1 }];
  const opportunities = calculateOpportunities(inventory, getHouseholdMealPatterns(catalog));
  const custom = { id: 'c1', name: 'Taco Night', requiredSlots: [{ role: 'protein', specificItems: ['Ground beef'], optional: false }], flexibleSlots: [], optionalUpgrades: [], mealTypes: ['dinner'], tags: [] };
  const seeded = { ...custom, id: 'init-1-0', name: 'Old Template' };
  const text = buildAiExport({ inventory, groceryList, catalog, deviceMeals: [custom, seeded], opportunities, date: new Date('2026-11-30T12:00:00Z') });

  assert.match(text, /\*\*Fridge\*\*\n- Kale \(low, use soon\)\n- Milk \(plenty, fresh\)/);
  assert.match(text, /\*\*Pantry\*\*\n- Rice/);
  assert.doesNotMatch(text, /Gone/);
  assert.match(text, /grocery list\n\n- Romaine\n/);
  assert.doesNotMatch(text, /Bought/);

  const active = catalog.collections.find(c => c.id === catalog.activeCollectionId).entryIds;
  for (const id of active) {
    const entry = catalog.entries.find(e => e.id === id);
    assert.ok(text.includes(`**${entry.title}**`), `${entry.title} missing`);
  }
  assert.match(text, /Overnight Oats\*\* \(breakfast, Calvin cooks\)/);
  assert.match(text, /\(unconfirmed\)/);
  assert.match(text, /Taco Night\*\*: Ground beef/);
  assert.doesNotMatch(text, /Old Template/);
  assert.match(text, /Mediterranean Chicken Salad: needs Chicken/);
});

test('export never contains the household code', () => {
  const text = buildAiExport({ inventory: [], groceryList: [], catalog, deviceMeals: [], opportunities: [] });
  assert.doesNotMatch(text, /household code|householdCode/i);
  assert.match(text, /Nothing recorded yet/);
});
