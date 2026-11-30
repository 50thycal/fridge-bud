// Bridge between the shared food catalog (data/food/catalog.json) and the
// meal matcher. Household meals are derived fresh from the committed catalog on
// every build, so merged audits reach every device without touching localStorage.

import type { FoodCatalog, FoodEntry } from './food-catalog';
import type { IngredientCategory, IngredientSlot, MealPattern } from './types';
import { commonItems } from '../data/common-items';
import { ingredientKey, itemMatchesIngredient } from './ingredient-match';

// Assumed to be on hand; they never block readiness even once confirmed.
const PANTRY_STAPLES = ['Salt', 'Black pepper', 'Olive oil', 'Water'];

export function isPantryStaple(name: string): boolean {
  return PANTRY_STAPLES.some(staple => itemMatchesIngredient(staple, name) && itemMatchesIngredient(name, staple));
}

// Dried herbs and spices (the "Seasoning" component) are assumed to be in the
// spice cabinet, like salt: the inventory usually tracks them as one "Spices"
// item, so they never block a meal or land on the grocery list.
function isSeasoning(ingredient: { component: string }): boolean {
  return ingredient.component.trim().toLowerCase() === 'seasoning';
}

export function inferCategory(name: string): IngredientCategory | undefined {
  return commonItems.find(item => itemMatchesIngredient(name, item.name))?.category;
}

type CatalogIngredient = NonNullable<FoodEntry['ingredients']>[number];

// The same ingredient can appear in several components (garlic in a marinade and
// a dressing). Merge them: required if any mention is required, confirmed if any
// mention is confirmed.
function mergeIngredients(ingredients: CatalogIngredient[]): CatalogIngredient[] {
  const merged = new Map<string, CatalogIngredient>();
  for (const ingredient of ingredients) {
    const key = ingredientKey(ingredient.name);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...ingredient });
      continue;
    }
    existing.optional = existing.optional && ingredient.optional;
    if (ingredient.certainty === 'confirmed') existing.certainty = 'confirmed';
  }
  return [...merged.values()];
}

function toSlot(ingredient: CatalogIngredient, optional: boolean): IngredientSlot {
  const category = inferCategory(ingredient.name);
  return {
    role: ingredient.name,
    specificItems: [ingredient.name],
    ...(category ? { acceptedCategories: [category] } : {}),
    optional,
    certainty: ingredient.certainty,
  };
}

// Convert one catalog entry into a matchable pattern.
//
// When an entry has an explicit ingredient list (the Meals V2 audit format), that
// list wins over any legacy pattern template:
// - confirmed, non-optional ingredients are required (they decide "ready");
// - draft ingredients are flexible: they add to the score and are shown as
//   unconfirmed, but never block readiness or create grocery suggestions;
// - pantry staples (salt, pepper, olive oil) and "Seasoning" ingredients are
//   flexible even when confirmed;
// - optional ingredients (bacon, honey) are upgrades.
export function catalogEntryToPattern(entry: FoodEntry): MealPattern | null {
  if (entry.status === 'archived') return null;

  const base = {
    id: entry.id,
    name: entry.title,
    description: entry.description || undefined,
    mealTypes: entry.mealTypes ?? entry.pattern?.mealTypes ?? [],
    tags: entry.tags,
    origin: 'catalog' as const,
    preparedBy: entry.preparedBy,
    auditStatus: entry.ingredientReview?.status,
    ...(entry.pattern?.effort ? { effort: entry.pattern.effort } : {}),
  };

  if (entry.ingredients && entry.ingredients.length > 0) {
    const requiredSlots: IngredientSlot[] = [];
    const flexibleSlots: IngredientSlot[] = [];
    const optionalUpgrades: IngredientSlot[] = [];

    for (const ingredient of mergeIngredients(entry.ingredients)) {
      if (ingredient.optional) {
        optionalUpgrades.push(toSlot(ingredient, true));
      } else if (ingredient.certainty === 'draft' || isPantryStaple(ingredient.name) || isSeasoning(ingredient)) {
        flexibleSlots.push(toSlot(ingredient, true));
      } else {
        requiredSlots.push(toSlot(ingredient, false));
      }
    }

    return { ...base, requiredSlots, flexibleSlots, optionalUpgrades };
  }

  if (entry.pattern) {
    return { ...entry.pattern, ...base, components: entry.pattern.components };
  }

  // Ideas, and recipes without structured ingredients, cannot be matched yet.
  return null;
}

// Patterns for the active household collection (Meals V2), in collection order.
export function getHouseholdMealPatterns(catalog: FoodCatalog): MealPattern[] {
  const collection = catalog.collections?.find(c => c.id === catalog.activeCollectionId);
  if (!collection) return [];
  const byId = new Map(catalog.entries.map(entry => [entry.id, entry]));
  return collection.entryIds.flatMap(id => {
    const entry = byId.get(id);
    const pattern = entry ? catalogEntryToPattern(entry) : null;
    return pattern ? [pattern] : [];
  });
}

// Copies of the old built-in templates seeded into localStorage on first launch.
export function isSeededTemplate(pattern: MealPattern): boolean {
  return pattern.id.startsWith('init-');
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

// Device patterns worth matching: everything stored locally except copies that
// share a name with a household meal (the catalog version is authoritative).
export function deviceMealPatterns(household: MealPattern[], device: MealPattern[]): MealPattern[] {
  return device
    .filter(pattern => !household.some(meal => sameName(meal.name, pattern.name)))
    .map(pattern => ({ ...pattern, origin: 'device' as const }));
}

// Patterns that feed the home screen and derived grocery list: household meals
// plus meals someone created on this device. Old seeded templates are excluded
// because Meals V2 replaced them as the household list.
export function suggestionPatterns(household: MealPattern[], device: MealPattern[]): MealPattern[] {
  return [...household, ...deviceMealPatterns(household, device).filter(p => !isSeededTemplate(p))];
}
