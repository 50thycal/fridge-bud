// Plain-text export of the household's food for pasting into an AI chat
// (ChatGPT, Claude, ...) to brainstorm meals. Contains no household code or
// other access details.

import type { FoodCatalog, FoodEntry } from './food-catalog';
import type { GroceryItem, InventoryItem, MealOpportunity, MealPattern } from './types';

const LOCATIONS: { key: InventoryItem['location']; label: string }[] = [
  { key: 'fridge', label: 'Fridge' },
  { key: 'freezer', label: 'Freezer' },
  { key: 'pantry', label: 'Pantry' },
];

const FRESHNESS: Record<InventoryItem['freshness'], string> = {
  fresh: 'fresh',
  good: 'good',
  useSoon: 'use soon',
  bad: 'going bad',
};

const MEAL_TYPE: Record<string, string> = { dinner: 'supper', breakfast: 'breakfast', lunch: 'lunch', snack: 'snack' };

export interface AiExportInput {
  inventory: InventoryItem[];
  groceryList: GroceryItem[];
  catalog: FoodCatalog;
  deviceMeals: MealPattern[];
  opportunities: MealOpportunity[];
  date?: Date;
}

function activeEntries(catalog: FoodCatalog): FoodEntry[] {
  const collection = catalog.collections?.find(c => c.id === catalog.activeCollectionId);
  const byId = new Map(catalog.entries.map(entry => [entry.id, entry]));
  return (collection?.entryIds ?? [])
    .map(id => byId.get(id))
    .filter((entry): entry is FoodEntry => !!entry && entry.status !== 'archived');
}

function describeIngredients(entry: FoodEntry): string {
  if (entry.ingredients?.length) {
    const seen = new Set<string>();
    return entry.ingredients
      .filter(i => {
        const key = i.name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(i => {
        const tags = [i.optional ? 'optional' : '', i.certainty === 'draft' ? 'unconfirmed' : ''].filter(Boolean);
        return tags.length ? `${i.name} (${tags.join(', ')})` : i.name;
      })
      .join(', ');
  }
  if (entry.meal?.components?.length) return entry.meal.components.join(', ');
  if (entry.recipe?.ingredients?.length) return entry.recipe.ingredients.join(', ');
  return '';
}

function describePattern(pattern: MealPattern): string {
  const names = (slots: MealPattern['requiredSlots']) =>
    slots.map(s => s.specificItems?.length ? s.specificItems.join(' or ') : s.role);
  const parts = [
    names(pattern.requiredSlots).join(', '),
    pattern.flexibleSlots.length ? `nice to have: ${names(pattern.flexibleSlots).join(', ')}` : '',
    pattern.optionalUpgrades.length ? `extras: ${names(pattern.optionalUpgrades).join(', ')}` : '',
  ].filter(Boolean);
  return parts.join('; ');
}

export function buildAiExport({ inventory, groceryList, catalog, deviceMeals, opportunities, date = new Date() }: AiExportInput): string {
  const lines: string[] = [];
  const day = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  lines.push(`# Our kitchen (from FridgeBud, ${day})`, '');
  lines.push(
    "This is what food we have at home and the meals we like to make. Please use it to brainstorm meal ideas, suggest what to cook in the next few days (using up anything marked \"use soon\" first), and point out the few things most worth buying.",
    'Quantities are rough: plenty / some / low. Ingredients marked "unconfirmed" are guesses we have not checked yet.',
    ''
  );

  lines.push('## In the kitchen', '');
  const live = inventory.filter(item => !item.deletedAt);
  if (live.length === 0) lines.push('(Nothing recorded yet.)', '');
  for (const { key, label } of LOCATIONS) {
    const items = live.filter(item => item.location === key).sort((a, b) => a.name.localeCompare(b.name));
    if (items.length === 0) continue;
    lines.push(`**${label}**`);
    for (const item of items) lines.push(`- ${item.name} (${item.quantity}, ${FRESHNESS[item.freshness]})`);
    lines.push('');
  }

  const toBuy = groceryList.filter(item => !item.deletedAt && !item.checked);
  if (toBuy.length) {
    lines.push('## Already on our grocery list', '');
    for (const item of toBuy) lines.push(`- ${item.name}`);
    lines.push('');
  }

  const meals = activeEntries(catalog);
  if (meals.length) {
    lines.push('## Meals we make', '');
    for (const entry of meals) {
      const details = [
        (entry.mealTypes ?? []).map(t => MEAL_TYPE[t] ?? t).join('/'),
        entry.preparedBy ? `${entry.preparedBy} cooks` : '',
      ].filter(Boolean).join(', ');
      lines.push(`- **${entry.title}**${details ? ` (${details})` : ''}`);
      const ingredients = describeIngredients(entry);
      if (ingredients) lines.push(`  - Ingredients: ${ingredients}`);
      if (entry.recipe?.steps?.length) lines.push(`  - Steps: ${entry.recipe.steps.join(' ')}`);
    }
    lines.push('');
  }

  const custom = deviceMeals.filter(p => !p.id.startsWith('init-'));
  if (custom.length) {
    lines.push('## Other meals saved on this phone', '');
    for (const pattern of custom) lines.push(`- **${pattern.name}**: ${describePattern(pattern)}`);
    lines.push('');
  }

  const ready = opportunities.filter(o => o.frictionLevel === 'ready');
  const almost = opportunities.filter(o => o.frictionLevel === 'oneAway');
  if (ready.length || almost.length) {
    lines.push('## What FridgeBud thinks we can make', '');
    if (ready.length) lines.push(`- Ready now: ${ready.map(o => o.pattern.name).join(', ')}`);
    for (const o of almost) {
      const need = o.missing.map(m => m.specificItems?.[0] || m.role).join(', ');
      lines.push(`- ${o.pattern.name}: needs ${need}`);
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}
