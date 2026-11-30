// Turn a pasted list into reviewable inventory additions. Handles plain lists,
// bullet lists, comma lists, receipt lines ("BANANAS 1.2 LB  $1.29"), section
// headings ("Fridge:", "**Freezer**"), and the format the ChatGPT photo prompt
// asks for: "- Greek yogurt (fridge, some)".

import { commonItems } from '@/data/common-items';
import { itemMatchesIngredient } from '@/lib/ingredient-match';
import { findShelfLife } from '@/lib/shelf-life';
import type {
  IngredientCategory, InventoryItem, LLMParsedItem, LLMParseResult, QuantityLevel, StorageLocation,
} from '@/lib/types';

// Prompt copied for ChatGPT, which reads the photo and answers in this format.
export const PHOTO_PROMPT = `Look at the attached photo(s) of our fridge, freezer, pantry, or a grocery receipt and list every food item you can identify.

Reply with ONLY the list, one item per line, in exactly this format:
- Item name (fridge|freezer|pantry, plenty|some|low)

Use plain everyday names (for example "Greek yogurt", not brand names). For a receipt, use where the item would normally be stored and "plenty". Skip non-food items. If you are unsure what an item is, put "?" after its name.`;

const LOCATION_WORDS: Record<string, StorageLocation> = {
  fridge: 'fridge', refrigerator: 'fridge', refrigerated: 'fridge', produce: 'fridge', dairy: 'fridge',
  freezer: 'freezer', frozen: 'freezer',
  pantry: 'pantry', cupboard: 'pantry', cabinet: 'pantry', shelf: 'pantry',
};

const QUANTITY_WORDS: Record<string, QuantityLevel> = {
  plenty: 'plenty', lots: 'plenty', full: 'plenty', new: 'plenty',
  some: 'some', half: 'some',
  low: 'low', little: 'low', 'almost out': 'low', 'running low': 'low',
};

// Lines that are clearly not food on a receipt or in a reply.
const JUNK = /\b(sub ?total|total|tax|balance|change|cash|visa|mastercard|amex|debit|credit|card|savings|discount|coupon|receipt|thank you|store|cashier|items? sold|member|points)\b/i;

const sameFood = (a: string, b: string) => itemMatchesIngredient(a, b) && itemMatchesIngredient(b, a);

function defaultLocationFor(category: IngredientCategory): StorageLocation {
  if (category === 'frozen') return 'freezer';
  if (category === 'grain' || category === 'condiment' || category === 'spice') return 'pantry';
  return 'fridge';
}

function titleCase(name: string): string {
  const lower = name.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

// "Fridge:", "**Freezer**", "## Pantry", "In the fridge" -> that location.
function headingLocation(line: string): StorageLocation | null {
  const bare = line.replace(/[#*_:>]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!bare || bare.split(' ').length > 4) return null;
  const match = Object.keys(LOCATION_WORDS).find(word => new RegExp(`\\b${word}\\b`).test(bare));
  return match && !/[,(]/.test(line) ? LOCATION_WORDS[match] : null;
}

interface Candidate {
  name: string;
  location?: StorageLocation;
  quantity?: QuantityLevel;
  unsure: boolean;
}

function parseDetails(details: string): Pick<Candidate, 'location' | 'quantity'> {
  const text = details.toLowerCase();
  const location = Object.entries(LOCATION_WORDS).find(([word]) => new RegExp(`\\b${word}\\b`).test(text))?.[1];
  const quantity = Object.entries(QUANTITY_WORDS).find(([word]) => text.includes(word))?.[1];
  return { location, quantity };
}

function cleanName(raw: string): { name: string; unsure: boolean } {
  let name = raw;
  const unsure = /\?/.test(name);
  name = name
    .replace(/\?/g, ' ')
    .replace(/\$?\d+[.,]\d{2}\b/g, ' ') // prices
    .replace(/\b\d+(\.\d+)?\s*(lbs?|lb|oz|kg|g|ct|pk|pack|ea|each|dozen|doz|gal|qt|l|ml)\b\.?/gi, ' ') // sizes
    .replace(/\b[x×]\s*\d+\b|\b\d+\s*[x×]\b/gi, ' ') // x2
    .replace(/^\s*\d+\s+(?=[a-z])/i, ' ') // "2 avocados"
    .replace(/\b\d{5,}\b/g, ' ') // product codes
    .replace(/[*_`"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { name, unsure };
}

function splitLine(line: string): Candidate[] {
  // Strip bullets, numbering and checkboxes.
  // Markdown headings and "Something:" labels are not items.
  if (/^\s*#/.test(line) || /:\s*$/.test(line)) return [];
  let body = line.replace(/^\s*(?:[-*•–·]|\d+[.)]|\[[ xX]?\])\s*/, '').trim();
  if (!body || !/[a-z]/i.test(body) || JUNK.test(body)) return [];

  let details: Pick<Candidate, 'location' | 'quantity'> = {};
  const paren = body.match(/\(([^)]*)\)\s*$/);
  if (paren) {
    details = parseDetails(paren[1]);
    body = body.slice(0, paren.index).trim();
  } else {
    const dash = body.match(/\s[-–—:]\s(.+)$/);
    if (dash && (parseDetails(dash[1]).location || parseDetails(dash[1]).quantity)) {
      details = parseDetails(dash[1]);
      body = body.slice(0, dash.index).trim();
    }
  }

  // "milk, eggs and bread" on one line.
  return body
    .split(/\s*,\s*|\s+and\s+|\s*;\s*/)
    .map(part => cleanName(part))
    .filter(part => part.name.length > 1 && /[a-z]/i.test(part.name))
    .map(part => ({ name: part.name, unsure: part.unsure, ...details }));
}

export function parseItemList(text: string, currentInventory: InventoryItem[] = []): LLMParseResult {
  const items: LLMParsedItem[] = [];
  const seen = new Set<string>();
  let sectionLocation: StorageLocation | null = null;

  for (const line of text.split(/\r?\n/)) {
    const heading = headingLocation(line);
    if (heading) {
      sectionLocation = heading;
      continue;
    }

    for (const candidate of splitLine(line)) {
      const known = commonItems.find(common => sameFood(candidate.name, common.name));
      const name = known?.name ?? titleCase(candidate.name);
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const shelf = findShelfLife(name);
      const category = known?.category ?? shelf?.category ?? 'other';
      // Curated quick-add defaults first (they assume an opened jar of mayo lives
      // in the fridge), then the researched best storage.
      const location = candidate.location ?? sectionLocation ?? known?.defaultLocation ?? shelf?.bestStorage ?? defaultLocationFor(category);
      const duplicate = currentInventory.find(inv => !inv.deletedAt && sameFood(inv.name, name));
      const confidence = candidate.unsure ? 0.5 : known ? 0.95 : 0.8;

      items.push({
        name,
        matchedKnownItem: known?.name ?? null,
        category,
        location,
        quantity: candidate.quantity ?? 'plenty',
        confidence,
        possibleDuplicate: !!duplicate,
        duplicateItemId: duplicate?.id ?? null,
        reasoning: candidate.unsure ? 'Marked as unsure' : known ? 'Matched a common item' : 'From your list',
        locationOverridden: !!(candidate.location || sectionLocation),
      });
    }
  }

  return {
    intent: 'add_items',
    confidence: items.length ? 0.9 : 0,
    items,
    extractedLocation: null,
    warnings: items.length ? [] : ['No food items found in that text.'],
    raw: text.trim().slice(0, 500),
  };
}
