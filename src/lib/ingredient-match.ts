// Ingredient-name matching between recipe ingredients and inventory items.
//
// Matching is word-based rather than raw substring based so that
// "Soft-shell tortilla" matches "Tortillas" and "Lemon juice" matches "Lemons",
// while "Garlic powder" does not satisfy "Garlic" and "Black pepper" does not
// satisfy "Peppers". Rough is fine; the goal is "we probably have it".

// Words that describe a preparation or form without changing what the food is.
const DESCRIPTORS = new Set([
  'fresh', 'soft', 'shell', 'rolled', 'shredded', 'grated', 'chopped', 'sliced',
  'diced', 'minced', 'dried', 'boneless', 'skinless', 'large', 'small', 'whole',
  'raw', 'organic', 'plain', 'baby',
]);

// Filler words.
const STOP_WORDS = new Set(['and', 'of', 'the', 'a', 'an', 'with', 'possibly']);

// When one name has one of these extra words, it is a different product:
// garlic vs garlic powder, beef vs beef broth, eggs vs egg noodles.
const PRODUCT_WORDS = new Set([
  'powder', 'flake', 'sauce', 'broth', 'stock', 'paste', 'noodle', 'tortilla',
  'bread', 'chip', 'oil', 'vinegar', 'seasoning', 'dressing', 'cream', 'sour',
  'black', 'butter', 'syrup', 'jam', 'extract', 'glaze', 'crouton', 'pasta',
  'soup', 'sausage', 'nugget', 'jerky', 'peanut', 'milk',
]);

// Sauces commonly named with or without the word "sauce".
const SAUCE_NAMES = new Set([
  'tzatziki', 'pesto', 'salsa', 'soy', 'bbq', 'barbecue', 'teriyaki', 'alfredo',
  'marinara', 'sriracha', 'worcestershire', 'hot', 'fish', 'oyster', 'hoisin',
]);

// An inventory item with one of these words is also an instance of the mapped word,
// so "Cheddar" satisfies "Cheese" and "Spaghetti" satisfies "Pasta".
// Applied to the inventory side only: generic "Cheese" does not satisfy "Parmesan".
const IMPLIES: Record<string, string> = {
  cheddar: 'cheese', mozzarella: 'cheese', parmesan: 'cheese', feta: 'cheese',
  swiss: 'cheese', provolone: 'cheese', gouda: 'cheese', brie: 'cheese',
  colby: 'cheese', monterey: 'cheese', pepperjack: 'cheese', gruyere: 'cheese',
  asiago: 'cheese', romano: 'cheese', halloumi: 'cheese',
  spaghetti: 'pasta', penne: 'pasta', fettuccine: 'pasta', linguine: 'pasta',
  rotini: 'pasta', macaroni: 'pasta', rigatoni: 'pasta', fusilli: 'pasta',
  farfalle: 'pasta', orzo: 'pasta', ziti: 'pasta', tortellini: 'pasta',
  romaine: 'lettuce', iceberg: 'lettuce',
};

function singular(word: string): string {
  if (word.length <= 3 || word.endsWith('ss')) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('oes')) return word.slice(0, -2);
  if (/(sh|ch|x)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s')) return word.slice(0, -1);
  return word;
}

// Expand "Flax/chia seed mix" into ["flax seed mix", "chia seed mix"] and
// "Chicken or tofu" into ["chicken", "tofu"].
function alternatives(name: string): string[] {
  const cleaned = name.toLowerCase().replace(/\([^)]*\)/g, ' ');
  const results: string[] = [];
  for (const part of cleaned.split(/\s+or\s+|,/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    let expanded: string[][] = [[]];
    for (const word of words) {
      const options = word.split('/').filter(Boolean);
      expanded = expanded.flatMap(prefix => options.map(option => [...prefix, option])).slice(0, 8);
    }
    for (const option of expanded) {
      if (option.length > 0) results.push(option.join(' '));
    }
  }
  return results;
}

function tokens(phrase: string): Set<string> {
  const set = new Set(
    phrase
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/[\s-]+/)
      .filter(word => word && !STOP_WORDS.has(word) && !DESCRIPTORS.has(word))
      .map(singular)
  );
  if (set.has('sauce') && [...set].some(word => SAUCE_NAMES.has(word))) set.delete('sauce');
  return set;
}

function isSubset(a: Set<string>, b: Set<string>): boolean {
  for (const word of a) if (!b.has(word)) return false;
  return true;
}

function hasProductWord(words: Iterable<string>): boolean {
  for (const word of words) if (PRODUCT_WORDS.has(word)) return true;
  return false;
}

function alternativeMatches(ingredient: Set<string>, item: Set<string>): boolean {
  if (ingredient.size === 0 || item.size === 0) return false;

  const implied = new Set(item);
  for (const word of item) if (IMPLIES[word]) implied.add(IMPLIES[word]);

  // Item is the same or more specific: "Chicken" <- "Chicken breast".
  if (isSubset(ingredient, implied)) {
    const extra = [...item].filter(word => !ingredient.has(word));
    return !hasProductWord(extra);
  }

  // Item is more generic: "Soft tortillas" <- "Tortillas", "Lemon juice" <- "Lemons".
  if (isSubset(item, ingredient)) {
    const extra = [...ingredient].filter(word => !item.has(word));
    return !hasProductWord(extra);
  }

  return false;
}

// Does an inventory item with this name satisfy an ingredient with this name?
export function itemMatchesIngredient(ingredientName: string, itemName: string): boolean {
  const ingredientAlts = alternatives(ingredientName).map(tokens);
  const itemAlts = alternatives(itemName).map(tokens);
  return ingredientAlts.some(ingredient => itemAlts.some(item => alternativeMatches(ingredient, item)));
}

// Stable key used to merge duplicate ingredient mentions ("Garlic" in a marinade and a dressing).
export function ingredientKey(name: string): string {
  return alternatives(name).map(alt => [...tokens(alt)].sort().join(' ')).sort().join('|');
}
