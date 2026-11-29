import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

// Load TypeScript modules from src/ without a bundler: transpile to CommonJS and
// resolve relative and "@/" imports between them.
function loadModule(entry) {
  const cache = new Map();
  const load = file => {
    if (cache.has(file)) return cache.get(file).exports;
    if (file.endsWith('.json')) return JSON.parse(fs.readFileSync(file, 'utf8'));
    const mod = { exports: {} };
    cache.set(file, mod);
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const require = spec => {
      const base = spec.startsWith('@/') ? path.join('src', spec.slice(2)) : path.join(path.dirname(file), spec);
      const resolved = [base, `${base}.ts`, `${base}.tsx`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (!resolved) throw new Error(`Cannot resolve ${spec} from ${file}`);
      return load(resolved);
    };
    vm.runInNewContext(js, { module: mod, exports: mod.exports, require, console });
    return mod.exports;
  };
  return load(entry);
}

const { itemMatchesIngredient, ingredientKey } = loadModule('src/lib/ingredient-match.ts');
const { getHouseholdMealPatterns, catalogEntryToPattern, suggestionPatterns, deviceMealPatterns } = loadModule('src/lib/catalog-meals.ts');
const { calculateOpportunities, deriveGrocerySuggestions } = loadModule('src/lib/matching.ts');
const catalog = JSON.parse(fs.readFileSync('data/food/catalog.json', 'utf8'));

let nextId = 0;
const inventory = names => names.map(name => ({
  id: `item-${nextId++}`, name, category: 'other', location: 'fridge', quantity: 'some',
  freshness: 'good', confidence: 'sure', addedAt: 0, updatedAt: 0,
}));
// Values created inside the vm context have a different Array prototype.
const plain = value => JSON.parse(JSON.stringify(value));
const byName = (opportunities, name) => opportunities.find(o => o.pattern.name === name);

test('ingredient names match common inventory phrasing', () => {
  const matches = [
    ['Chicken', 'Chicken breast'], ['Chicken', 'Chicken thighs'], ['Beef', 'Ground beef'],
    ['Peppers', 'Bell peppers'], ['Onion', 'Onions'], ['Soft tortillas', 'Tortillas'],
    ['Soft-shell tortilla', 'Flour tortillas'], ['Lemon juice', 'Lemons'], ['Rolled oats', 'Oats'],
    ['Eggs', 'Egg'], ['Cheese', 'Cheddar'], ['Cheese', 'Shredded cheese'], ['Fresh mozzarella', 'Mozzarella'],
    ['Flax/chia seed mix', 'Chia seeds'], ['Tzatziki sauce', 'Tzatziki'], ['Pasta', 'Spaghetti'],
    ['Romaine', 'Romaine lettuce'], ['Parmesan', 'Parmesan cheese'], ['Tomatoes', 'Cherry tomatoes'],
    ['Milk', 'Oat milk'], ['Mushrooms', 'Mushroom'],
  ];
  for (const [ingredient, item] of matches) {
    assert.ok(itemMatchesIngredient(ingredient, item), `${item} should satisfy ${ingredient}`);
  }
});

test('different products with shared words do not match', () => {
  const nonMatches = [
    ['Garlic', 'Garlic powder'], ['Garlic powder', 'Garlic'], ['Peppers', 'Black pepper'],
    ['Beef', 'Beef broth'], ['Eggs', 'Egg noodles'], ['Egg noodles', 'Eggs'], ['Olive oil', 'Olives'],
    ['Cheese', 'Cream cheese'], ['Sour cream', 'Heavy cream'], ['Parmesan', 'Cheese'],
    ['Flour', 'Flour tortillas'], ['Tomatoes', 'Tomato sauce'], ['Chicken', 'Chicken broth'],
    ['Mushroom/superfood powder (possibly Om)', 'Mushrooms'], ['Oats', 'Oat milk'], ['Rice', 'Licorice'],
    ['Romaine', 'Lettuce'],
  ];
  for (const [ingredient, item] of nonMatches) {
    assert.ok(!itemMatchesIngredient(ingredient, item), `${item} should not satisfy ${ingredient}`);
  }
});

// Synthetic meals keep these tests stable while the real catalog audit changes.
const meal = (id, title, ingredients, extra = {}) => ({
  id, kind: 'meal', status: 'cooked', title, description: '', tags: [], notes: [],
  source: { type: 'user-chat', reference: 'test', notes: '' }, preparedBy: 'Zoe', mealTypes: ['dinner'],
  meal: { components: ['x'] }, ingredientReview: { status: 'needs-audit', notes: [] }, ingredients, ...extra,
});
const ing = (name, certainty = 'confirmed', optional = false, component = 'Main') => ({ name, certainty, optional, component });
const fixture = {
  schemaVersion: 1,
  activeCollectionId: 'active',
  collections: [{ id: 'active', title: 'Active', entryIds: ['taquitos', 'fajitas', 'dressed-salad'] }, { id: 'other', title: 'Other', entryIds: ['ignored'] }],
  entries: [
    meal('taquitos', 'Egg Taquitos', [ing('Soft-shell tortilla'), ing('Eggs'), ing('Cheese'), ing('Bacon', 'confirmed', true), ing('Salsa', 'confirmed', false, 'Topping')], { mealTypes: ['breakfast'] }),
    meal('fajitas', 'Chicken Fajitas', [ing('Chicken'), ing('Peppers'), ing('Onion'), ing('Soft tortillas'), ing('Cumin', 'draft'), ing('Salt'), ing('Black pepper', 'draft')]),
    meal('dressed-salad', 'Dressed Salad', [ing('Kale'), ing('Lemon juice', 'draft', false, 'Dressing'), ing('Lemon juice', 'confirmed', false, 'Marinade'), ing('Garlic', 'draft', true), ing('Garlic', 'draft', false, 'Marinade')],
      { kind: 'pattern', pattern: { id: 'dressed-salad', name: 'Dressed Salad', requiredSlots: [{ role: 'green', specificItems: ['Spinach'], optional: false }], flexibleSlots: [], optionalUpgrades: [], components: [{ name: 'Old dressing', slots: [] }], effort: 'moderate', mealTypes: ['dinner'], tags: [] } }),
    meal('ignored', 'Not Active', [ing('Tofu')]),
    meal('archived', 'Archived', [ing('Tofu')], { status: 'archived' }),
  ],
};

test('household meals come from the active collection, in order', () => {
  const household = getHouseholdMealPatterns(fixture);
  assert.deepEqual(plain(household.map(p => p.id)), ['taquitos', 'fajitas', 'dressed-salad']);
  assert.ok(household.every(p => p.origin === 'catalog' && p.auditStatus === 'needs-audit'));
  assert.equal(household[0].preparedBy, 'Zoe');
  assert.deepEqual(plain(household[0].mealTypes), ['breakfast']);
  assert.equal(catalogEntryToPattern(fixture.entries.find(e => e.id === 'archived')), null);
});

test('confirmed ingredients are required, drafts and staples are flexible, optional ones are upgrades', () => {
  const [taquitos, fajitas, salad] = getHouseholdMealPatterns(fixture);
  assert.deepEqual(plain(taquitos.requiredSlots.map(s => s.role)), ['Soft-shell tortilla', 'Eggs', 'Cheese', 'Salsa']);
  assert.deepEqual(plain(taquitos.optionalUpgrades.map(s => s.role)), ['Bacon']);
  assert.deepEqual(plain(fajitas.requiredSlots.map(s => s.role)), ['Chicken', 'Peppers', 'Onion', 'Soft tortillas']);
  // Confirmed salt is a staple: shown, never blocking.
  assert.deepEqual(plain(fajitas.flexibleSlots.map(s => [s.role, s.certainty])), [['Cumin', 'draft'], ['Salt', 'confirmed'], ['Black pepper', 'draft']]);
  // The explicit ingredient list wins over a legacy pattern template, and
  // duplicate mentions merge: confirmed if any mention is, required if any mention is.
  assert.deepEqual(plain(salad.requiredSlots.map(s => s.role)), ['Kale', 'Lemon juice']);
  assert.deepEqual(plain(salad.flexibleSlots.map(s => [s.role, s.optional])), [['Garlic', true]]);
  assert.equal(salad.components, undefined);
  assert.equal(salad.effort, 'moderate');
});

test('household meals become ready from realistic inventory names', () => {
  const household = getHouseholdMealPatterns(fixture);
  const results = calculateOpportunities(
    inventory(['Eggs', 'Flour tortillas', 'Cheddar', 'Salsa', 'Chicken breast', 'Bell peppers', 'Lemons', 'Kale']),
    household
  );
  assert.equal(byName(results, 'Egg Taquitos').frictionLevel, 'ready');
  assert.equal(byName(results, 'Dressed Salad').frictionLevel, 'ready');
  const fajitas = byName(results, 'Chicken Fajitas');
  assert.equal(fajitas.frictionLevel, 'oneAway');
  assert.deepEqual(plain(fajitas.missing.map(s => s.role)), ['Onion']);
});

test('draft ingredients never become grocery suggestions', () => {
  const household = getHouseholdMealPatterns(fixture);
  const names = deriveGrocerySuggestions(inventory(['Chicken thighs', 'Peppers', 'Tortillas']), household).map(s => s.name);
  assert.ok(names.includes('Onion'), 'confirmed missing onion is suggested');
  assert.ok(!names.includes('Cumin') && !names.includes('Black pepper') && !names.includes('Salt'));
});

test('every active catalog meal derives a pattern that respects audit status', () => {
  const household = getHouseholdMealPatterns(catalog);
  const collection = catalog.collections.find(c => c.id === catalog.activeCollectionId);
  const entries = new Map(catalog.entries.map(e => [e.id, e]));
  assert.deepEqual(plain(household.map(p => p.id)), collection.entryIds.filter(id => entries.get(id).status !== 'archived'));
  for (const pattern of household) {
    const entry = entries.get(pattern.id);
    assert.equal(pattern.name, entry.title);
    if (!entry.ingredients) continue;
    for (const slot of pattern.requiredSlots) {
      assert.equal(slot.certainty, 'confirmed', `${pattern.name}: draft ${slot.role} must not be required`);
    }
    const confirmed = entry.ingredients.filter(i => i.certainty === 'confirmed' && !i.optional);
    for (const ingredient of confirmed) {
      const slots = [...pattern.requiredSlots, ...pattern.flexibleSlots];
      assert.ok(slots.some(s => s.role === ingredient.name || ingredientKey(s.role) === ingredientKey(ingredient.name)), `${pattern.name}: ${ingredient.name} missing`);
    }
  }
});

test('device meals exclude household name collisions; suggestions exclude old seeded templates', () => {
  const household = getHouseholdMealPatterns(catalog);
  const seeded = { ...catalog.entries.find(e => e.id === 'mediterranean-chicken-salad').pattern, id: 'init-1-0' };
  const seededOther = { ...catalog.entries.find(e => e.kind === 'pattern' && e.id !== 'mediterranean-chicken-salad').pattern, id: 'init-1-1' };
  const custom = { ...seededOther, id: 'custom-1', name: 'My custom meal' };
  const device = deviceMealPatterns(household, [seeded, seededOther, custom]);
  assert.deepEqual(plain(device.map(p => p.id)), ['init-1-1', 'custom-1']);
  assert.ok(device.every(p => p.origin === 'device'));
  const pool = suggestionPatterns(household, [seeded, seededOther, custom]);
  assert.equal(pool.length, household.length + 1);
  assert.equal(pool.at(-1).id, 'custom-1');
});
