// Spoilage prediction from researched shelf-life data (src/data/shelf-life.json,
// sourced from USDA FoodKeeper / FoodSafety.gov / university extensions).
//
// Estimates are rough on purpose: they turn "when did we buy this?" into a
// freshness state the rest of the app already understands, and a short
// "use within N days" hint. A manual freshness choice always wins when it is
// worse than the estimate; "Still good" quiets a past-date estimate for a while.

import shelfLifeData from '../data/shelf-life.json';
import { itemMatchesIngredient } from './ingredient-match';
import type { FreshnessState, IngredientCategory, InventoryItem, StorageLocation } from './types';

export interface ShelfLifeEntry {
  name: string;
  aliases: string[];
  category: IngredientCategory;
  bestStorage: StorageLocation;
  days: Partial<Record<StorageLocation, [number, number] | null>>;
  afterOpening: string | null;
  tip: string;
  source: string;
}

export interface SpoilageEstimate {
  entry: ShelfLifeEntry;
  location: StorageLocation;
  window: [number, number] | null; // days after purchase in this location
  daysSincePurchase: number;
  daysLeft: number | null; // until the end of the typical window
  status: FreshnessState;
  label: string; // "Use within 3 days", "Use today", "Probably past its best"
  betterLocation: StorageLocation | null; // set when the item is not kept where it lasts longest
}

const DAY_MS = 24 * 60 * 60 * 1000;
// After "Still good", don't flag the item as past its best again for this long.
export const STILL_GOOD_GRACE_DAYS = 2;

export const SHELF_LIFE = shelfLifeData as ShelfLifeEntry[];

const SEVERITY: Record<FreshnessState, number> = { fresh: 0, good: 1, useSoon: 2, bad: 3 };

function sameFood(a: string, b: string): boolean {
  return itemMatchesIngredient(a, b) && itemMatchesIngredient(b, a);
}

export function findShelfLife(name: string, entries: ShelfLifeEntry[] = SHELF_LIFE): ShelfLifeEntry | null {
  const lower = name.trim().toLowerCase();
  return (
    entries.find(e => e.name.toLowerCase() === lower || e.aliases.some(a => a.toLowerCase() === lower)) ??
    entries.find(e => [e.name, ...e.aliases].some(n => sameFood(name, n))) ??
    // "Chicken breast" -> "Chicken (raw)": the inventory name is a more specific form of the entry.
    entries.find(e => [e.name, ...e.aliases].some(n => itemMatchesIngredient(n.replace(/\s*\(.*\)$/, ''), name))) ??
    null
  );
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function estimateSpoilage(
  item: Pick<InventoryItem, 'name' | 'location' | 'addedAt' | 'boughtAt' | 'stillGoodAt'>,
  now = Date.now(),
  entries: ShelfLifeEntry[] = SHELF_LIFE
): SpoilageEstimate | null {
  const entry = findShelfLife(item.name, entries);
  if (!entry) return null;

  const window = entry.days[item.location] ?? null;
  // The recommended place, even when another keeps it longer (tomatoes and
  // bananas are best on the counter for flavor and ripening).
  // A jar kept in the fridge whose guidance says "refrigerate after opening" is
  // simply open: the unopened pantry advice doesn't apply to it.
  const openedInFridge = item.location === 'fridge' && !entry.days.fridge && /refrigerat/i.test(entry.afterOpening ?? '');
  const betterLocation = item.location !== entry.bestStorage && !openedInFridge ? entry.bestStorage : null;
  const since = Math.max(0, Math.floor((now - (item.boughtAt ?? item.addedAt)) / DAY_MS));

  if (!window) {
    return {
      entry, location: item.location, window: null, daysSincePurchase: since, daysLeft: null,
      status: 'good', label: betterLocation ? `Best kept in the ${betterLocation}` : '', betterLocation,
    };
  }

  const [min, max] = window;
  let status: FreshnessState =
    since >= max ? 'bad' : since >= min ? 'useSoon' : since >= Math.max(1, Math.round(min / 2)) ? 'good' : 'fresh';

  // "Still good" recently: show "use soon" instead of "past its best".
  if (status === 'bad' && item.stillGoodAt && now - item.stillGoodAt < STILL_GOOD_GRACE_DAYS * DAY_MS) {
    status = 'useSoon';
  }

  const daysLeft = max - since;
  const label =
    status === 'bad'
      ? 'Probably past its best'
      : daysLeft <= 1
        ? 'Use today'
        : max >= 60
          ? `Keeps ~${max >= 365 ? plural(Math.round(max / 365), 'year') : plural(Math.round(max / 30), 'month')}`
          : `Use within ${plural(daysLeft, 'day')}`;

  return { entry, location: item.location, window, daysSincePurchase: since, daysLeft, status, label, betterLocation };
}

// The freshness shown everywhere: the worse of what someone set by hand and
// what the dates suggest.
export function effectiveFreshness(item: InventoryItem, estimate: SpoilageEstimate | null): FreshnessState {
  if (!estimate || !estimate.window) return item.freshness;
  return SEVERITY[estimate.status] > SEVERITY[item.freshness] ? estimate.status : item.freshness;
}

export function bestLocationFor(name: string): StorageLocation | null {
  return findShelfLife(name)?.bestStorage ?? null;
}
