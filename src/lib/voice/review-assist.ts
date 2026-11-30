// First-pass review of parsed voice/typed/pasted items, done in code before the
// person sees the review screen. It fixes what is safe to fix (filler words,
// where something keeps best, duplicates) and offers one-tap suggestions for
// the rest (likely mis-hearings, unsafe storage, freezing short-lived food).
// Nothing is added until the person confirms the review.

import { commonItems } from '@/data/common-items';
import { foodCatalog } from '@/lib/food-catalog';
import { itemMatchesIngredient } from '@/lib/ingredient-match';
import { SHELF_LIFE, findShelfLife } from '@/lib/shelf-life';
import type { InventoryItem, LLMParsedItem, LLMParseResult, ReviewSuggestion, StorageLocation } from '@/lib/types';

const FILLER = new Set(['um', 'uh', 'erm', 'like', 'okay', 'ok', 'so', 'please', 'also', 'just', 'some', 'a', 'an', 'the', 'of', 'and', 'yeah', 'oh']);

const sameFood = (a: string, b: string) => itemMatchesIngredient(a, b) && itemMatchesIngredient(b, a);

let vocabularyCache: string[] | null = null;

// Every food name FridgeBud knows: quick-add items, researched foods and
// their aliases, and ingredients in the food catalog.
export function knownFoodNames(): string[] {
  if (vocabularyCache) return vocabularyCache;
  const names = new Set<string>();
  for (const item of commonItems) names.add(item.name);
  for (const entry of SHELF_LIFE) {
    names.add(entry.name.replace(/\s*\(.*\)$/, ''));
    entry.aliases.forEach(alias => names.add(alias));
  }
  for (const entry of foodCatalog.entries) for (const ingredient of entry.ingredients ?? []) names.add(ingredient.name);
  vocabularyCache = [...names].filter(name => !/[/(]/.test(name));
  return vocabularyCache;
}

function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z]/g, '');
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = temp;
    }
  }
  return row[b.length];
}

// Rough "sounds like" code so "brock lee" finds "broccoli".
function soundex(text: string): string {
  const s = squash(text);
  if (!s) return '';
  const codes: Record<string, string> = { b: '1', f: '1', p: '1', v: '1', c: '2', g: '2', j: '2', k: '2', q: '2', s: '2', x: '2', z: '2', d: '3', t: '3', l: '4', m: '5', n: '5', r: '6' };
  let out = s[0];
  let last = codes[s[0]] ?? '';
  for (const ch of s.slice(1)) {
    const code = codes[ch] ?? '';
    if (code && code !== last) out += code;
    if (ch !== 'h' && ch !== 'w') last = code;
  }
  return (out + '000').slice(0, 4);
}

// The closest known name, if it is close enough to be a likely mis-hearing.
export function closestName(name: string, candidates: string[]): string | null {
  const target = squash(name);
  if (target.length < 3) return null;
  const sound = soundex(name);
  let best: { name: string; score: number } | null = null;
  for (const candidate of candidates) {
    const c = squash(candidate);
    if (!c || c === target) continue;
    const ratio = levenshtein(target, c) / Math.max(target.length, c.length);
    const soundsAlike = sound === soundex(candidate) && target[0] === c[0] && ratio <= 0.5;
    if ((ratio <= 0.25 || soundsAlike) && (!best || ratio < best.score)) best = { name: candidate, score: ratio };
  }
  return best?.name ?? null;
}

function cleanName(name: string): string {
  const words = name.trim().split(/\s+/);
  while (words.length > 1 && FILLER.has(words[0].toLowerCase())) words.shift();
  while (words.length > 1 && FILLER.has(words[words.length - 1].toLowerCase())) words.pop();
  const cleaned = words.join(' ');
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

let suggestionId = 0;
const suggestion = (label: string, patch: ReviewSuggestion['patch'], kind: ReviewSuggestion['kind']): ReviewSuggestion => ({
  id: `s${++suggestionId}`, kind, label, patch,
});

function where(location: StorageLocation): string {
  return location === 'pantry' ? 'the pantry/counter' : `the ${location}`;
}

function reviewAdd(item: LLMParsedItem, userChoseLocation: boolean, inventory: InventoryItem[]): LLMParsedItem {
  const next: LLMParsedItem = { ...item, notes: [...(item.notes ?? [])], suggestions: [...(item.suggestions ?? [])] };
  const known = knownFoodNames().some(n => sameFood(next.name, n));

  if (!known) {
    const guess = closestName(next.name, knownFoodNames());
    if (guess) {
      next.suggestions!.push(suggestion(`Did you mean ${guess}?`, { name: guess }, 'rename'));
    } else {
      next.notes!.push({ tone: 'info', text: 'New to FridgeBud: check the name.' });
    }
  }

  const entry = findShelfLife(next.name);
  if (entry) {
    if (next.category === 'other') next.category = entry.category;
    const unsafeHere = !entry.days[next.location] && (next.location === 'pantry' || entry.days.pantry === null);
    // An opened jar (mayo, capers, salsa) belongs in the fridge even though the
    // unopened jar keeps in the pantry.
    const openedInFridge = next.location === 'fridge' && !entry.days.fridge && /refrigerat/i.test(entry.afterOpening ?? '');
    if (!userChoseLocation && next.location !== entry.bestStorage && !openedInFridge) {
      const from = next.location;
      next.location = entry.bestStorage;
      next.notes!.push({ tone: 'info', text: `Put in ${where(entry.bestStorage)}: keeps best there.` });
      next.suggestions!.push(suggestion(`Keep in ${from}`, { location: from }, 'location'));
    } else if (unsafeHere && next.location === 'pantry') {
      next.notes!.push({ tone: 'warn', text: `${next.name} shouldn't be kept in the pantry.` });
      next.suggestions!.push(suggestion(`Move to ${entry.bestStorage}`, { location: entry.bestStorage }, 'location'));
    }
    const fridge = entry.days.fridge;
    if (next.location === 'fridge' && fridge && fridge[1] <= 2 && entry.days.freezer) {
      next.notes!.push({ tone: 'info', text: `Use or freeze within ${fridge[1]} day${fridge[1] === 1 ? '' : 's'}.` });
      next.suggestions!.push(suggestion('Put in freezer', { location: 'freezer' }, 'location'));
    }
  }

  const have = inventory.find(inv => !inv.deletedAt && sameFood(inv.name, next.name));
  if (have) {
    next.possibleDuplicate = true;
    next.duplicateItemId = have.id;
    next.notes!.push({ tone: 'info', text: `Already have ${have.name} (${have.quantity}): will top up.` });
  }
  return next;
}

function reviewRemove(item: LLMParsedItem, inventory: InventoryItem[]): LLMParsedItem {
  const next: LLMParsedItem = { ...item, notes: [...(item.notes ?? [])], suggestions: [...(item.suggestions ?? [])] };
  const live = inventory.filter(inv => !inv.deletedAt);
  const match = live.find(inv => sameFood(inv.name, next.name)) ?? live.find(inv => itemMatchesIngredient(next.name, inv.name));
  if (match) {
    if (match.name !== next.name) next.name = match.name; // use the inventory's own name
    next.duplicateItemId = match.id;
    return next;
  }
  const guess = closestName(next.name, live.map(inv => inv.name));
  next.selected = false;
  if (guess) {
    next.notes!.push({ tone: 'warn', text: `${next.name} isn't in your inventory.` });
    next.suggestions!.push(suggestion(`Did you mean ${guess}?`, { name: guess, selected: true }, 'rename'));
  } else {
    next.notes!.push({ tone: 'warn', text: `${next.name} isn't in your inventory, so there's nothing to remove.` });
  }
  return next;
}

export function assistReview(result: LLMParseResult, inventory: InventoryItem[]): LLMParseResult {
  if (result.intent !== 'add_items' && result.intent !== 'remove_items') return result;

  const seen = new Set<string>();
  const items: LLMParsedItem[] = [];
  let fixes = 0;
  let suggestions = 0;

  for (const original of result.items) {
    const name = cleanName(original.name);
    const key = name.toLowerCase();
    if (seen.has(key)) continue; // said twice
    seen.add(key);
    const item = { ...original, name };
    const userChoseLocation = original.locationOverridden || result.extractedLocation != null;
    const reviewed = result.intent === 'add_items' ? reviewAdd(item, userChoseLocation, inventory) : reviewRemove(item, inventory);
    if (reviewed.name !== original.name || reviewed.location !== original.location || reviewed.selected === false) fixes++;
    suggestions += reviewed.suggestions?.length ?? 0;
    items.push(reviewed);
  }

  return {
    ...result,
    items,
    checkSummary: items.length ? { fixes, suggestions } : undefined,
  };
}
