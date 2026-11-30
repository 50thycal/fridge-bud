import { HouseholdState, InventoryItem, GroceryItem, MealLog, MealPattern } from './types';
import { isLive, mergeStates, sameContent } from './sync-merge';
import { itemMatchesIngredient } from './ingredient-match';
import { commonItems } from '../data/common-items';
import { effectiveFreshness, estimateSpoilage, findShelfLife } from './shelf-life';
import type { IngredientCategory, StorageLocation } from './types';

const STORAGE_KEY = 'fridgebud_state';
const RECENT_ITEMS_KEY = 'fridgebud_recent';
const HOUSEHOLD_CODE_KEY = 'fridgebud_household_code';
const MEAL_PATTERNS_KEY = 'fridgebud_meal_patterns';
const PATTERNS_INITIALIZED_KEY = 'fridgebud_patterns_initialized';
const CLOUD_REV_KEY = 'fridgebud_cloud_rev';

// Fired on window whenever a sync changes what the screen should show.
export const DATA_CHANGED_EVENT = 'fridgebud:data-changed';
// Fired when the household connection or sync status changes, so every
// component showing sync state (badge, sync sheet) stays in agreement.
export const SYNC_STATE_EVENT = 'fridgebud:sync-state';

export type SyncStatus = 'disconnected' | 'syncing' | 'synced' | 'error';

export interface SyncSnapshot {
  householdCode: string | null;
  householdName: string | null;
  syncStatus: SyncStatus;
  lastSynced: number | null;
}

let lastSyncResult: 'ok' | 'error' | null = null;
let lastSyncedAt: number | null = null;
let syncSnapshot: SyncSnapshot | null = null;

export const SERVER_SYNC_SNAPSHOT: SyncSnapshot = {
  householdCode: null,
  householdName: null,
  syncStatus: 'disconnected',
  lastSynced: null,
};

function emit(eventName: string): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
    window.dispatchEvent(new Event(eventName));
  }
}

function syncStateChanged(): void {
  syncSnapshot = null;
  emit(SYNC_STATE_EVENT);
}

// Stable snapshot for useSyncExternalStore: rebuilt only after a change.
export function getSyncSnapshot(): SyncSnapshot {
  if (typeof window === 'undefined') return SERVER_SYNC_SNAPSHOT;
  if (!syncSnapshot) {
    const householdCode = getHouseholdCode();
    const syncStatus: SyncStatus = !householdCode
      ? 'disconnected'
      : currentSync
        ? 'syncing'
        : lastSyncResult === 'error'
          ? 'error'
          : 'synced';
    syncSnapshot = {
      householdCode,
      householdName: householdCode ? getHouseholdName() : null,
      syncStatus,
      lastSynced: householdCode ? lastSyncedAt : null,
    };
  }
  return syncSnapshot;
}

export function subscribeToSyncState(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  // A sync can also change the household name.
  const handleData = () => { syncSnapshot = null; onChange(); };
  window.addEventListener(SYNC_STATE_EVENT, onChange);
  window.addEventListener(DATA_CHANGED_EVENT, handleData);
  return () => {
    window.removeEventListener(SYNC_STATE_EVENT, onChange);
    window.removeEventListener(DATA_CHANGED_EVENT, handleData);
  };
}

// Sync status tracking
let currentSync: Promise<boolean> | null = null;
let syncPending = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
const SYNC_DEBOUNCE_MS = 1500; // Batch quick successive edits into one upload

// Default empty state
function getDefaultState(): HouseholdState {
  return {
    inventory: [],
    groceryList: [],
    mealLog: [],
    lastUpdated: Date.now(),
  };
}

// =============================================================================
// Household Code Management
// =============================================================================

export function getHouseholdCode(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(HOUSEHOLD_CODE_KEY);
}

export function setHouseholdCode(code: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(HOUSEHOLD_CODE_KEY, code);
  syncStateChanged();
}

export function clearHouseholdCode(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(HOUSEHOLD_CODE_KEY);
  localStorage.removeItem(CLOUD_REV_KEY);
  lastSyncResult = null;
  lastSyncedAt = null;
  syncStateChanged();
}

export function generateHouseholdCode(): string {
  // Generate a 6-character alphanumeric code
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Removed confusing chars (0, O, I, 1)
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

// =============================================================================
// Local Storage Operations
// =============================================================================

// Get state from localStorage
export function getState(): HouseholdState {
  if (typeof window === 'undefined') return getDefaultState();

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return getDefaultState();
    return JSON.parse(stored);
  } catch {
    return getDefaultState();
  }
}

// Save state to localStorage (and trigger sync)
export function saveState(state: HouseholdState): void {
  if (typeof window === 'undefined') return;

  state.lastUpdated = Date.now();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

  // Every screen showing this data reloads (several components keep copies).
  notifyDataChanged();

  // Trigger background sync (debounced)
  scheduleSyncToCloud();
}

// =============================================================================
// Cloud Sync Operations
// =============================================================================

// Write local state without scheduling another upload (used after a sync).
function writeLocal(state: HouseholdState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function notifyDataChanged(): void {
  emit(DATA_CHANGED_EVENT);
}

function getCloudRev(): number {
  return Number(localStorage.getItem(CLOUD_REV_KEY) ?? 0) || 0;
}

function setCloudRev(rev: number | undefined): void {
  if (rev) localStorage.setItem(CLOUD_REV_KEY, String(rev));
}

// Schedule a sync to cloud (debounced: one upload after edits settle)
function scheduleSyncToCloud(): void {
  if (!getHouseholdCode()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncToCloud();
  }, SYNC_DEBOUNCE_MS);
}

// Upload this phone's state. The server merges it with every other phone's
// changes and returns the household state, which is merged back locally.
// Nothing is overwritten on either side.
async function runSync(): Promise<boolean> {
  const code = getHouseholdCode();
  if (!code) return false;

  try {
    const response = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, state: getState() }),
    });

    if (!response.ok) {
      console.error('Sync to cloud failed:', response.statusText);
      return false;
    }

    const data = await response.json() as { state?: HouseholdState };
    if (data.state) {
      // Re-read: the person may have edited something while the request ran.
      const local = getState();
      const merged = mergeStates(local, data.state);
      writeLocal(merged);
      setCloudRev(data.state.rev);
      if (!sameContent(local, merged)) notifyDataChanged();
    }
    return true;
  } catch (error) {
    console.error('Sync to cloud error:', error);
    return false;
  }
}

// Sync now. If a sync is already running, run once more after it so edits
// made during the request are not left behind.
export function syncToCloud(): Promise<boolean> {
  if (currentSync) {
    syncPending = true;
    return currentSync;
  }
  currentSync = runSync().then(ok => {
    lastSyncResult = ok ? 'ok' : 'error';
    if (ok) lastSyncedAt = Date.now();
    return ok;
  }).finally(() => {
    currentSync = null;
    syncStateChanged();
    if (syncPending) {
      syncPending = false;
      void syncToCloud();
    }
  });
  syncStateChanged(); // now "syncing"
  return currentSync;
}

// Fetch state from the cloud
export async function syncFromCloud(): Promise<HouseholdState | null> {
  const code = getHouseholdCode();
  if (!code) return null;

  try {
    const response = await fetch(`/api/sync?code=${encodeURIComponent(code)}`);

    if (response.status === 404) {
      // Household doesn't exist in cloud yet
      return null;
    }

    if (!response.ok) {
      console.error('Sync from cloud failed:', response.statusText);
      return null;
    }

    const data = await response.json();
    return data.state as HouseholdState;
  } catch (error) {
    console.error('Sync from cloud error:', error);
    return null;
  }
}

// Lightweight check - fetch only the cloud revision
export async function checkCloudRevision(): Promise<number | null> {
  const code = getHouseholdCode();
  if (!code) return null;

  try {
    const response = await fetch(`/api/sync?code=${encodeURIComponent(code)}&timestamp=true`);
    if (!response.ok) return null;
    const data = await response.json();
    return typeof data.rev === 'number' ? data.rev : null;
  } catch (error) {
    console.error('Check cloud revision error:', error);
    return null;
  }
}

// Poll: when another phone has saved since our last sync, sync (which also
// uploads anything this phone has not sent yet).
export async function pollForChanges(): Promise<{ updated: boolean; state?: HouseholdState }> {
  const cloudRev = await checkCloudRevision();
  if (cloudRev === null || cloudRev === getCloudRev()) {
    return { updated: false };
  }

  const before = getState();
  await syncToCloud();
  const after = getState();
  return sameContent(before, after) ? { updated: false } : { updated: true, state: after };
}

// Join an existing household by code
export async function joinHousehold(code: string): Promise<{ success: boolean; state?: HouseholdState; error?: string }> {
  try {
    const response = await fetch(`/api/sync?code=${encodeURIComponent(code)}`);

    if (response.status === 404) {
      return { success: false, error: 'Household not found' };
    }

    if (!response.ok) {
      return { success: false, error: 'Failed to join household' };
    }

    const data = await response.json();
    const state = data.state as HouseholdState;

    // Joining adopts the household's data on this phone
    setHouseholdCode(code);
    writeLocal(state);
    setCloudRev(state.rev);
    lastSyncResult = 'ok';
    lastSyncedAt = Date.now();
    syncStateChanged();

    return { success: true, state };
  } catch (error) {
    console.error('Join household error:', error);
    return { success: false, error: 'Network error' };
  }
}

// Create a new household with optional name
export async function createHousehold(name?: string): Promise<{ success: boolean; code?: string; error?: string }> {
  const code = generateHouseholdCode();

  try {
    const state = getState();
    state.householdCode = code;
    if (name) {
      state.householdName = name;
    }

    const response = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, state }),
    });

    if (!response.ok) {
      return { success: false, error: 'Failed to create household' };
    }

    const data = await response.json() as { state?: HouseholdState };
    setHouseholdCode(code);
    writeLocal(data.state ?? state);
    setCloudRev(data.state?.rev);
    lastSyncResult = 'ok';
    lastSyncedAt = Date.now();
    syncStateChanged();

    return { success: true, code };
  } catch (error) {
    console.error('Create household error:', error);
    return { success: false, error: 'Network error' };
  }
}

// Get household name from state
export function getHouseholdName(): string | null {
  const state = getState();
  return state.householdName || null;
}

// Update household name
export async function updateHouseholdName(name: string): Promise<boolean> {
  const state = getState();
  state.householdName = name;
  state.householdNameUpdatedAt = Date.now();
  saveState(state);
  syncStateChanged();
  return true;
}

// Two-way sync: upload local changes and merge in everyone else's.
export async function pullAndMerge(): Promise<HouseholdState> {
  await syncToCloud();
  return getState();
}

// Generate unique ID
export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

// =============================================================================
// Inventory Operations
// =============================================================================

export function addInventoryItem(item: Omit<InventoryItem, 'id' | 'addedAt' | 'updatedAt'>): InventoryItem {
  const state = getState();
  const now = Date.now();

  const newItem: InventoryItem = {
    ...item,
    id: generateId(),
    addedAt: now,
    updatedAt: now,
    boughtAt: now,
  };
  delete newItem.spoilage;

  state.inventory.push(newItem);
  saveState(state);

  // Track as recent item
  addRecentItem(item.name);

  return newItem;
}

export function updateInventoryItem(id: string, updates: Partial<InventoryItem>): InventoryItem | null {
  const state = getState();
  const index = state.inventory.findIndex(item => item.id === id && isLive(item));

  if (index === -1) return null;

  const now = Date.now();
  const next: InventoryItem = { ...state.inventory[index], ...updates, updatedAt: now };
  delete next.spoilage; // computed on read, never stored
  // Marking something fresh/good by hand means someone just checked it.
  if (updates.freshness === 'fresh' || updates.freshness === 'good') next.stillGoodAt = now;
  state.inventory[index] = next;

  saveState(state);
  return state.inventory[index];
}

export function removeInventoryItem(id: string): boolean {
  const state = getState();
  const index = state.inventory.findIndex(item => item.id === id && isLive(item));

  if (index === -1) return false;

  // Keep a tombstone so other phones learn about the deletion.
  const now = Date.now();
  state.inventory[index] = { ...state.inventory[index], deletedAt: now, updatedAt: now };
  saveState(state);
  return true;
}

export function getInventoryItems(): InventoryItem[] {
  const now = Date.now();
  return getState().inventory.filter(isLive).map(item => {
    const spoilage = estimateSpoilage(item, now);
    return { ...item, spoilage, freshness: effectiveFreshness(item, spoilage) };
  });
}

// Someone looked at an item flagged as past its best and it's fine.
export function markStillGood(id: string): boolean {
  const state = getState();
  const item = state.inventory.find(inv => inv.id === id && isLive(inv));
  if (!item) return false;
  const now = Date.now();
  Object.assign(item, { stillGoodAt: now, updatedAt: now });
  saveState(state);
  return true;
}

// Bought again (restock): spoilage counts from today.
export function restockInventoryItem(id: string): boolean {
  const state = getState();
  const item = state.inventory.find(inv => inv.id === id && isLive(inv));
  if (!item) return false;
  const now = Date.now();
  Object.assign(item, { quantity: 'plenty', freshness: 'fresh', boughtAt: now, updatedAt: now });
  saveState(state);
  return true;
}

// =============================================================================
// Grocery List Operations
// =============================================================================

export function addGroceryItem(item: Omit<GroceryItem, 'id' | 'addedAt' | 'checked'>): GroceryItem | null {
  const state = getState();

  // Check if item with same name already exists (case-insensitive)
  const existingItem = state.groceryList.find(
    i => isLive(i) && i.name.toLowerCase() === item.name.toLowerCase()
  );
  if (existingItem) {
    return null; // Item already exists, don't add duplicate
  }

  const now = Date.now();
  const newItem: GroceryItem = {
    ...item,
    id: generateId(),
    addedAt: now,
    updatedAt: now,
    checked: false,
  };

  state.groceryList.push(newItem);
  saveState(state);
  return newItem;
}

// Where a bought item goes when it has no better information.
function defaultLocationFor(category: IngredientCategory): StorageLocation {
  if (category === 'frozen') return 'freezer';
  if (category === 'grain' || category === 'condiment' || category === 'spice') return 'pantry';
  return 'fridge';
}

// Same food under slightly different names ("Romaine" / "Romaine lettuce"),
// but not a different product ("Cheese" / "Cream cheese").
function sameFood(a: string, b: string): boolean {
  return itemMatchesIngredient(a, b) && itemMatchesIngredient(b, a);
}

// Checking an item off the grocery list puts it in the inventory: an existing
// item is topped up to plenty/fresh, otherwise a new one is added. Unchecking
// undoes exactly that, so a mis-tap at the store costs nothing.
export function toggleGroceryItem(id: string): boolean {
  const state = getState();
  const item = state.groceryList.find(i => i.id === id && isLive(i));

  if (!item) return false;

  const now = Date.now();
  item.checked = !item.checked;
  item.updatedAt = now;

  if (item.checked) {
    const existing = state.inventory.find(inv => isLive(inv) && sameFood(item.name, inv.name));
    if (existing) {
      item.restock = {
        itemId: existing.id,
        created: false,
        location: existing.location,
        previous: { quantity: existing.quantity, freshness: existing.freshness, boughtAt: existing.boughtAt ?? existing.addedAt },
      };
      Object.assign(existing, { quantity: 'plenty', freshness: 'fresh', boughtAt: now, updatedAt: now });
    } else {
      const known = commonItems.find(common => sameFood(item.name, common.name));
      const shelf = findShelfLife(item.name);
      const category = item.category !== 'other' ? item.category : known?.category ?? shelf?.category ?? 'other';
      const location = known?.defaultLocation ?? shelf?.bestStorage ?? defaultLocationFor(category);
      const added: InventoryItem = {
        id: generateId(),
        name: item.name,
        category,
        location,
        quantity: 'plenty',
        freshness: 'fresh',
        confidence: 'sure',
        addedAt: now,
        updatedAt: now,
        boughtAt: now,
      };
      state.inventory.push(added);
      item.restock = { itemId: added.id, created: true, location };
    }
  } else if (item.restock) {
    const target = state.inventory.find(inv => inv.id === item.restock!.itemId && isLive(inv));
    if (target) {
      if (item.restock.created) {
        Object.assign(target, { deletedAt: now, updatedAt: now });
      } else if (item.restock.previous) {
        Object.assign(target, { ...item.restock.previous, updatedAt: now });
      }
    }
    delete item.restock;
  }

  saveState(state); // also refreshes inventory screens
  return true;
}

export function removeGroceryItem(id: string): boolean {
  const state = getState();
  const index = state.groceryList.findIndex(item => item.id === id && isLive(item));

  if (index === -1) return false;

  const now = Date.now();
  state.groceryList[index] = { ...state.groceryList[index], deletedAt: now, updatedAt: now };
  saveState(state);
  return true;
}

export function clearCheckedGroceryItems(): void {
  const state = getState();
  const now = Date.now();
  state.groceryList = state.groceryList.map(item =>
    item.checked && isLive(item) ? { ...item, deletedAt: now, updatedAt: now } : item
  );
  saveState(state);
}

export function getGroceryItems(): GroceryItem[] {
  return getState().groceryList.filter(isLive);
}

// =============================================================================
// Meal Log Operations
// =============================================================================

export function logMeal(log: Omit<MealLog, 'id' | 'createdAt'>): MealLog {
  const state = getState();

  const newLog: MealLog = {
    ...log,
    id: generateId(),
    createdAt: Date.now(),
  };

  state.mealLog.push(newLog);
  saveState(state);
  return newLog;
}

export function getMealLogs(): MealLog[] {
  return getState().mealLog.filter(isLive);
}

// =============================================================================
// Recent Items Tracking
// =============================================================================

export function getRecentItemNames(): string[] {
  if (typeof window === 'undefined') return [];

  try {
    const stored = localStorage.getItem(RECENT_ITEMS_KEY);
    if (!stored) return [];
    return JSON.parse(stored);
  } catch {
    return [];
  }
}

export function addRecentItem(name: string): void {
  if (typeof window === 'undefined') return;

  const recent = getRecentItemNames();
  const filtered = recent.filter(n => n !== name);
  filtered.unshift(name);

  // Keep only last 10
  const trimmed = filtered.slice(0, 10);
  localStorage.setItem(RECENT_ITEMS_KEY, JSON.stringify(trimmed));
}

// =============================================================================
// Data Export/Import
// =============================================================================

export function exportData(): string {
  const state = getState();
  return JSON.stringify({ ...state, mealPatterns: getMealPatterns() }, null, 2);
}

// Recipe recovery must not include household access codes or inventory.
export function exportMealPatterns(): string {
  return JSON.stringify({ schemaVersion: 1, mealPatterns: getMealPatterns() }, null, 2);
}

export function importData(jsonString: string): boolean {
  try {
    const data = JSON.parse(jsonString) as HouseholdState & { mealPatterns?: MealPattern[] };

    // Basic validation
    if (!Array.isArray(data.inventory)) return false;
    if (!Array.isArray(data.groceryList)) return false;
    if (!Array.isArray(data.mealLog)) return false;
    if (data.mealPatterns !== undefined && (!Array.isArray(data.mealPatterns) ||
      !data.mealPatterns.every(pattern => pattern && typeof pattern.id === 'string' &&
        typeof pattern.name === 'string' && Array.isArray(pattern.requiredSlots) &&
        Array.isArray(pattern.flexibleSlots) && Array.isArray(pattern.optionalUpgrades) &&
        Array.isArray(pattern.tags) && Array.isArray(pattern.mealTypes)))) return false;

    const { mealPatterns, ...state } = data;
    if (mealPatterns !== undefined) {
      saveMealPatterns(mealPatterns);
      markPatternsInitialized();
    }
    saveState(state);
    return true;
  } catch {
    return false;
  }
}

export function clearAllData(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(RECENT_ITEMS_KEY);
  // Note: Not clearing household code - that's a separate action
}

// =============================================================================
// Meal Pattern Operations
// =============================================================================

export function getMealPatterns(): MealPattern[] {
  if (typeof window === 'undefined') return [];

  try {
    const stored = localStorage.getItem(MEAL_PATTERNS_KEY);
    if (!stored) return [];
    return JSON.parse(stored);
  } catch {
    return [];
  }
}

export function arePatternsInitialized(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(PATTERNS_INITIALIZED_KEY) === 'true';
}

export function markPatternsInitialized(): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(PATTERNS_INITIALIZED_KEY, 'true');
}

export function saveMealPatterns(patterns: MealPattern[]): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(MEAL_PATTERNS_KEY, JSON.stringify(patterns));
}

export function addMealPattern(pattern: Omit<MealPattern, 'id'>): MealPattern {
  const patterns = getMealPatterns();

  const newPattern: MealPattern = {
    ...pattern,
    id: generateId(),
  };

  patterns.push(newPattern);
  saveMealPatterns(patterns);
  return newPattern;
}

export function updateMealPattern(id: string, updates: Partial<MealPattern>): MealPattern | null {
  const patterns = getMealPatterns();
  const index = patterns.findIndex(p => p.id === id);

  if (index === -1) return null;

  patterns[index] = {
    ...patterns[index],
    ...updates,
  };

  saveMealPatterns(patterns);
  return patterns[index];
}

export function removeMealPattern(id: string): boolean {
  const patterns = getMealPatterns();
  const index = patterns.findIndex(p => p.id === id);

  if (index === -1) return false;

  patterns.splice(index, 1);
  saveMealPatterns(patterns);
  return true;
}
