import { MealPattern } from '@/lib/types';
import { foodCatalog } from '@/lib/food-catalog';
import { getHouseholdMealPatterns } from '@/lib/catalog-meals';

// The household's active meal list (Meals V2), derived from the committed
// catalog at build time. This is what "What can I make?" matches against.
export const householdMealPatterns: MealPattern[] = getHouseholdMealPatterns(foodCatalog);

// The original built-in templates (catalog entries of kind "pattern").
// Kept for reference; they are no longer seeded onto new devices.
export const defaultMealPatterns: MealPattern[] = foodCatalog.entries.flatMap(
  entry => entry.kind === 'pattern' && entry.status !== 'archived' && entry.pattern ? [entry.pattern] : []
);

export function getPatternsByMealType(mealType: string): MealPattern[] {
  return defaultMealPatterns.filter(p => p.mealTypes.includes(mealType as MealPattern['mealTypes'][number]));
}

export function getPatternsByTag(tag: string): MealPattern[] {
  return defaultMealPatterns.filter(p => p.tags.includes(tag));
}
