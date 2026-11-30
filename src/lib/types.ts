// Core Types for FridgeBud

export type IngredientCategory =
  | 'protein'
  | 'vegetable'
  | 'fruit'
  | 'dairy'
  | 'grain'
  | 'condiment'
  | 'spice'
  | 'beverage'
  | 'frozen'
  | 'other';

export type StorageLocation = 'fridge' | 'freezer' | 'pantry';

export type QuantityLevel = 'plenty' | 'some' | 'low';

export type FreshnessState = 'fresh' | 'good' | 'useSoon' | 'bad';

export type ConfidenceLevel = 'sure' | 'unsure';

export type EffortLevel = 'minimal' | 'moderate' | 'involved';

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

// Inventory Item - what exists in the household
export interface InventoryItem {
  id: string;
  name: string;
  category: IngredientCategory;
  location: StorageLocation;
  quantity: QuantityLevel;
  freshness: FreshnessState;
  confidence: ConfidenceLevel;
  addedAt: number; // timestamp
  updatedAt: number; // timestamp
  deletedAt?: number; // tombstone: kept so other phones learn about the deletion
  boughtAt?: number; // last purchase/restock; spoilage estimates count from here (falls back to addedAt)
  stillGoodAt?: number; // someone checked a past-date item and said it's still good
  // Computed when read (never stored): how long it should last where it is kept.
  spoilage?: import('./shelf-life').SpoilageEstimate | null;
}

// Ingredient Slot - defines what a meal pattern accepts
export interface IngredientSlot {
  role: string; // e.g., "protein", "green", "grain"
  acceptedCategories?: IngredientCategory[];
  specificItems?: string[]; // specific item names that satisfy this slot
  optional: boolean;
  // Catalog meals only: whether Calvin confirmed this ingredient during the audit.
  // Draft ingredients never block readiness or create grocery suggestions.
  certainty?: 'confirmed' | 'draft';
}

// Meal Component - a sub-recipe like a dressing, marinade, or sauce
// These are tracked separately from main meal readiness
export interface MealComponent {
  name: string; // e.g., "Lemon-Dijon Dressing", "Herb Marinade"
  slots: IngredientSlot[]; // ingredients needed for this component
}

// Meal Pattern - a template for a meal (not a recipe)
export interface MealPattern {
  id: string;
  name: string;
  description?: string;
  requiredSlots: IngredientSlot[];
  flexibleSlots: IngredientSlot[];
  optionalUpgrades: IngredientSlot[];
  components?: MealComponent[]; // optional sub-recipes (dressings, marinades, sauces)
  effort?: EffortLevel; // unknown for household meals that have not recorded it
  mealTypes: MealType[];
  tags: string[];
  // 'catalog': derived from data/food/catalog.json at build time (read-only in the app).
  // 'device': stored in this browser's localStorage (local draft). Absent means device.
  origin?: 'catalog' | 'device';
  preparedBy?: 'Calvin' | 'Zoe';
  auditStatus?: 'needs-audit' | 'approved';
}

// Component Status - tracks whether a sub-recipe can be made
export interface ComponentStatus {
  component: MealComponent;
  satisfied: { slot: IngredientSlot; item: InventoryItem }[];
  missing: IngredientSlot[];
  ready: boolean; // true if all component slots are satisfied
}

// Meal Opportunity - computed result showing what's possible
export interface MealOpportunity {
  pattern: MealPattern;
  score: number; // 0-100
  satisfied: { slot: IngredientSlot; item: InventoryItem }[];
  missing: IngredientSlot[];
  usesAgingItems: InventoryItem[];
  frictionLevel: 'ready' | 'oneAway' | 'needsShopping';
  componentStatuses?: ComponentStatus[]; // status of optional sub-recipes
}

// Grocery Item - derived shopping list item
export interface GroceryItem {
  id: string;
  name: string;
  category: IngredientCategory;
  reason: string; // why this is on the list
  priority: 'urgent' | 'replenish' | 'opportunity' | 'manual';
  checked: boolean;
  addedAt: number;
  updatedAt?: number; // last change (check/uncheck); older items fall back to addedAt
  deletedAt?: number; // tombstone
  // Set while checked: the inventory item this purchase added or topped up,
  // so unchecking can undo it.
  restock?: {
    itemId: string;
    created: boolean;
    location: StorageLocation;
    previous?: { quantity: QuantityLevel; freshness: FreshnessState; boughtAt?: number };
  };
}

// Meal Log - record of what was eaten
export interface MealLog {
  id: string;
  date: string; // ISO date string
  mealType: MealType;
  patternId?: string;
  description?: string;
  itemsUsed: string[]; // inventory item IDs
  createdAt: number;
  deletedAt?: number; // tombstone
}

// Household State - the complete data model
export interface HouseholdState {
  inventory: InventoryItem[];
  groceryList: GroceryItem[];
  mealLog: MealLog[];
  lastUpdated: number;
  householdCode?: string; // for sync
  householdName?: string; // custom name for the household (e.g., "Cal's Kitchen")
  householdNameUpdatedAt?: number;
  rev?: number; // server revision, incremented on every cloud save
}

// Common Item - predefined item for quick add
export interface CommonItem {
  name: string;
  category: IngredientCategory;
  defaultLocation: StorageLocation;
  typicalFreshnessDays?: number;
}

// =============================================================================
// Voice Input Types
// =============================================================================

export type VoiceState = 'idle' | 'recording' | 'typing' | 'transcribing' | 'parsing' | 'reviewing' | 'error';

export type VoiceIntent = 'add_items' | 'remove_items' | 'create_pattern' | 'edit_pattern' | 'unknown';

export interface ParsedItem {
  name: string;
  category: IngredientCategory;
  location: StorageLocation;
  quantity: QuantityLevel;
  confidence: number;
  ambiguous: boolean;
  alternatives?: string[];
}

export interface ParsedPattern {
  name?: string;
  targetPattern?: string;
  addIngredients?: string[];
  removeIngredients?: string[];
}

export interface ParsedVoiceInput {
  intent: VoiceIntent;
  confidence: number;
  items?: ParsedItem[];
  pattern?: ParsedPattern;
  extractedLocation?: StorageLocation;
  raw: string;
}

export interface VoiceRecordingResult {
  audioBlob: Blob;
  durationMs: number;
}

export interface TranscriptionResult {
  text: string;
  confidence?: number;
}

// =============================================================================
// LLM Parsing Types
// =============================================================================

export interface LLMParsedItem {
  name: string;
  matchedKnownItem: string | null;
  category: IngredientCategory;
  location: StorageLocation;
  quantity: QuantityLevel;
  confidence: number;
  possibleDuplicate: boolean;
  duplicateItemId: string | null;
  reasoning: string;
  locationOverridden: boolean;
  originalLocation?: StorageLocation;
  // From the automatic first-pass review (src/lib/voice/review-assist.ts).
  selected?: boolean; // start unticked when there is nothing to act on
  notes?: { tone: 'info' | 'warn'; text: string }[];
  suggestions?: ReviewSuggestion[];
}

// A one-tap change offered on the review screen.
export interface ReviewSuggestion {
  id: string;
  kind: 'rename' | 'location';
  label: string;
  patch: Partial<Pick<LLMParsedItem, 'name' | 'location' | 'selected'>>;
}

export interface LLMParseResult {
  intent: VoiceIntent;
  confidence: number;
  items: LLMParsedItem[];
  pattern?: LLMParsedPattern;
  extractedLocation: StorageLocation | null;
  warnings: string[];
  raw: string;
  checkSummary?: { fixes: number; suggestions: number };
}

// LLM-parsed meal pattern for voice input
export interface LLMParsedPattern {
  name: string;
  matchedExistingPattern: string | null; // existing pattern name if editing
  matchedExistingId: string | null; // existing pattern ID if editing
  description: string;
  ingredients: string[]; // simplified ingredient list from voice
  effort: EffortLevel;
  mealTypes: MealType[];
  confidence: number;
  reasoning: string;
}

export interface ReviewablePattern extends LLMParsedPattern {
  id: string; // temporary id for tracking in review UI
}

export type DuplicateAction = 'add' | 'update_quantity' | 'skip';

export interface ReviewableItem extends LLMParsedItem {
  id: string; // temporary id for tracking in review UI
  selected: boolean;
  duplicateAction?: DuplicateAction;
}
