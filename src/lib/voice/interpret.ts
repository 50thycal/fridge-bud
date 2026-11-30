// Turn a spoken or typed sentence into reviewable inventory or meal changes,
// entirely on the phone with the keyword parser (no AI model or API key).

import { parseVoiceInput, ParsedVoiceInput, splitKnownItems } from './parser';
import type { InventoryItem, LLMParsedItem, LLMParsedPattern, LLMParseResult, MealPattern } from '@/lib/types';

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

// Find the existing meal a phrase refers to: exact name first, then the
// meal whose name contains the phrase (or the reverse).
function findPattern(name: string | undefined, patterns: MealPattern[]): MealPattern | null {
  if (!name) return null;
  const target = normalizeName(name);
  return (
    patterns.find(p => normalizeName(p.name) === target) ??
    patterns.find(p => normalizeName(p.name).includes(target) || target.includes(normalizeName(p.name))) ??
    null
  );
}

export function toReviewResult(
  keywordResult: ParsedVoiceInput,
  currentInventory: InventoryItem[],
  existingPatterns: MealPattern[] = []
): LLMParseResult {
  const items: LLMParsedItem[] = (keywordResult.items || []).map(item => {
    const duplicate = currentInventory.find(inv => normalizeName(inv.name) === normalizeName(item.name));
    return {
      name: item.name,
      matchedKnownItem: item.confidence >= 0.9 ? item.name : null,
      category: item.category,
      location: item.location,
      quantity: item.quantity,
      confidence: item.confidence,
      possibleDuplicate: !!duplicate,
      duplicateItemId: duplicate?.id || null,
      reasoning: item.ambiguous ? `Could also be: ${item.alternatives?.join(', ')}` : 'Matched a common item',
      locationOverridden: false,
    };
  });

  let pattern: LLMParsedPattern | undefined;
  if (keywordResult.pattern && (keywordResult.intent === 'create_pattern' || keywordResult.intent === 'edit_pattern')) {
    const spokenName = keywordResult.pattern.name || keywordResult.pattern.targetPattern;
    const existing = keywordResult.intent === 'edit_pattern' ? findPattern(spokenName, existingPatterns) : null;
    pattern = {
      name: existing?.name || spokenName || 'New Meal',
      matchedExistingPattern: existing?.name ?? null,
      matchedExistingId: existing?.id ?? null,
      description: existing?.description ?? '',
      ingredients: keywordResult.pattern.addIngredients || [],
      effort: existing?.effort ?? 'moderate',
      mealTypes: existing?.mealTypes ?? ['dinner'],
      confidence: keywordResult.confidence,
      reasoning: existing ? `Editing ${existing.name}` : 'New meal',
    };
  }

  return {
    intent: keywordResult.intent,
    confidence: keywordResult.confidence,
    items,
    pattern,
    extractedLocation: keywordResult.extractedLocation || null,
    warnings: keywordResult.confidence < 0.5 ? ['Not sure I understood. Check the items below.'] : [],
    raw: keywordResult.raw,
  };
}

const simplify = (text: string) => ` ${text.toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
const EDIT_FILLER = /\b(add|adding|put|to|the|our|my|recipe|meal|edit|update|change|modify|with|include|including|and|in|into|for|please)\b/g;

// "add broccoli to the stir fry recipe" / "update stir fry with broccoli":
// a sentence naming one of this phone's meals plus a recipe/edit word edits it.
function detectMealEdit(text: string, patterns: MealPattern[]): LLMParseResult | null {
  const spoken = simplify(text);
  const mentionsRecipe = /\b(recipe|meal)\b/.test(spoken) || /^ (edit|update|change|modify)\b/.test(spoken);
  if (!mentionsRecipe) return null;

  const meal = [...patterns]
    .sort((a, b) => b.name.length - a.name.length)
    .find(p => spoken.includes(simplify(p.name)));
  if (!meal) return null;

  const ingredients = splitKnownItems(spoken.replace(simplify(meal.name), ' ').replace(EDIT_FILLER, ' '));
  if (ingredients.length === 0) return null;

  return {
    intent: 'edit_pattern',
    confidence: 0.85,
    items: [],
    pattern: {
      name: meal.name,
      matchedExistingPattern: meal.name,
      matchedExistingId: meal.id,
      description: meal.description ?? '',
      ingredients,
      effort: meal.effort ?? 'moderate',
      mealTypes: meal.mealTypes,
      confidence: 0.85,
      reasoning: `Editing ${meal.name}`,
    },
    extractedLocation: null,
    warnings: [],
    raw: text,
  };
}

export function interpretSpeech(
  text: string,
  currentInventory: InventoryItem[],
  existingPatterns: MealPattern[] = [],
  recentItems: string[] = []
): LLMParseResult {
  return (
    detectMealEdit(text, existingPatterns) ??
    toReviewResult(parseVoiceInput(text, recentItems), currentInventory, existingPatterns)
  );
}
