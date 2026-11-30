// Server-side save for household state: read, merge, compare-and-set, retry.
// Kept free of the Redis client so it can be tested with an in-memory store.

import type { HouseholdState } from './types';
import { mergeStates } from './sync-merge';

export interface HouseholdStore {
  // Must read state and revision atomically (for example with MGET).
  read(code: string): Promise<{ state: HouseholdState | null; rev: number }>;
  // Writes only if the stored revision still equals expectedRev.
  compareAndSet(code: string, expectedRev: number, state: HouseholdState): Promise<boolean>;
}

export const MAX_SAVE_ATTEMPTS = 8;

export async function saveMerged(
  store: HouseholdStore,
  code: string,
  incoming: HouseholdState,
  now = Date.now()
): Promise<HouseholdState> {
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const { state: current, rev } = await store.read(code);
    const merged = mergeStates(current, incoming, now);
    const next: HouseholdState = { ...merged, householdCode: code, rev: rev + 1, lastUpdated: now };
    if (await store.compareAndSet(code, rev, next)) return next;
  }
  throw new Error('Household is busy; try again');
}

const CODE_PATTERN = /^[A-Z0-9]{4,12}$/;

export function isValidHouseholdCode(code: unknown): code is string {
  return typeof code === 'string' && CODE_PATTERN.test(code);
}

export function isHouseholdState(value: unknown): value is HouseholdState {
  if (!value || typeof value !== 'object') return false;
  const state = value as Record<string, unknown>;
  return Array.isArray(state.inventory) && Array.isArray(state.groceryList) && Array.isArray(state.mealLog);
}
