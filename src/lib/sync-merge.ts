// Per-record merge for household state shared by several phones.
//
// Every inventory item, grocery item, and meal log is merged by id: the copy
// with the newest timestamp wins. Deletions are kept as tombstones (deletedAt)
// so a phone that has not synced yet cannot resurrect a deleted item.
//
// mergeStates is commutative and idempotent, so every phone and the server
// converge on the same state regardless of the order syncs arrive in.

import type { GroceryItem, HouseholdState, InventoryItem, MealLog } from './types';

// Tombstones older than this are dropped. A phone offline for longer than this
// could bring a deleted item back; that is an acceptable trade-off for a
// household app.
export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface SyncRecord {
  id: string;
  updatedAt?: number;
  deletedAt?: number;
  addedAt?: number;
  createdAt?: number;
}

export function recordStamp(record: SyncRecord): number {
  return Math.max(record.updatedAt ?? 0, record.deletedAt ?? 0, record.addedAt ?? 0, record.createdAt ?? 0);
}

function createdStamp(record: SyncRecord): number {
  return record.addedAt ?? record.createdAt ?? 0;
}

// Deterministic choice between two copies of the same record.
function pick<T extends SyncRecord>(a: T, b: T): T {
  const stampA = recordStamp(a);
  const stampB = recordStamp(b);
  if (stampA !== stampB) return stampA > stampB ? a : b;
  // Same instant: a deletion wins, then a stable content comparison.
  if (!!a.deletedAt !== !!b.deletedAt) return a.deletedAt ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

function byCreation(a: SyncRecord, b: SyncRecord): number {
  return createdStamp(a) - createdStamp(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function mergeRecords<T extends SyncRecord>(a: T[] = [], b: T[] = [], now = Date.now()): T[] {
  const byId = new Map<string, T>();
  for (const record of [...a, ...b]) {
    if (!record || typeof record.id !== 'string') continue;
    const existing = byId.get(record.id);
    byId.set(record.id, existing ? pick(existing, record) : record);
  }
  return [...byId.values()]
    .filter(record => !record.deletedAt || now - record.deletedAt < TOMBSTONE_TTL_MS)
    .sort(byCreation);
}

// Two phones adding "Milk" at the same time create two ids. Keep the earliest
// and turn the rest into tombstones. The rule depends only on the merged set,
// so every replica makes the same choice.
function dedupeGroceries(items: GroceryItem[]): GroceryItem[] {
  const keep = new Map<string, GroceryItem>();
  const groups = new Map<string, GroceryItem[]>();
  for (const item of items) {
    if (item.deletedAt) continue;
    const key = item.name.trim().toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  for (const [key, group] of groups) keep.set(key, [...group].sort(byCreation)[0]);

  return items.map(item => {
    if (item.deletedAt) return item;
    const key = item.name.trim().toLowerCase();
    const group = groups.get(key) ?? [];
    if (group.length < 2 || keep.get(key) === item) return item;
    const stamp = Math.max(...group.map(recordStamp));
    return { ...item, deletedAt: stamp, updatedAt: stamp };
  });
}

export function emptyState(): HouseholdState {
  return { inventory: [], groceryList: [], mealLog: [], lastUpdated: 0 };
}

export function mergeStates(
  a: HouseholdState | null | undefined,
  b: HouseholdState | null | undefined,
  now = Date.now()
): HouseholdState {
  const left = a ?? emptyState();
  const right = b ?? emptyState();

  const leftName = left.householdNameUpdatedAt ?? 0;
  const rightName = right.householdNameUpdatedAt ?? 0;
  const nameSource =
    leftName !== rightName
      ? (leftName > rightName ? left : right)
      : (left.householdName ?? '') >= (right.householdName ?? '') ? left : right;

  const merged: HouseholdState = {
    inventory: mergeRecords<InventoryItem>(left.inventory, right.inventory, now),
    groceryList: dedupeGroceries(mergeRecords<GroceryItem>(left.groceryList, right.groceryList, now)),
    mealLog: mergeRecords<MealLog>(left.mealLog, right.mealLog, now),
    lastUpdated: Math.max(left.lastUpdated ?? 0, right.lastUpdated ?? 0),
  };

  const householdCode = left.householdCode ?? right.householdCode;
  if (householdCode) merged.householdCode = householdCode;
  const householdName = nameSource.householdName ?? left.householdName ?? right.householdName;
  if (householdName) merged.householdName = householdName;
  const nameUpdatedAt = Math.max(leftName, rightName);
  if (nameUpdatedAt) merged.householdNameUpdatedAt = nameUpdatedAt;
  const rev = Math.max(left.rev ?? 0, right.rev ?? 0);
  if (rev) merged.rev = rev;

  return merged;
}

// Content equality ignoring bookkeeping fields, used to decide whether a sync
// changed anything the screen shows.
export function sameContent(a: HouseholdState, b: HouseholdState): boolean {
  const strip = (s: HouseholdState) => JSON.stringify([s.inventory, s.groceryList, s.mealLog, s.householdName ?? null]);
  return strip(a) === strip(b);
}

export function isLive<T extends { deletedAt?: number }>(record: T): boolean {
  return !record.deletedAt;
}
