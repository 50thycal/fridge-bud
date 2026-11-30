'use client';

import { useMemo } from 'react';
import { InventoryItem, MealOpportunity, MealPattern } from '@/lib/types';
import { householdMealPatterns } from '@/data/meal-patterns';
import { deviceMealPatterns, suggestionPatterns } from '@/lib/catalog-meals';
import { calculateOpportunities } from '@/lib/matching';

// devicePatterns comes from useMealPatterns() so edits in the meal library are
// reflected in suggestions immediately.
export function useMeals(inventory: InventoryItem[], devicePatterns: MealPattern[]) {
  // Household meals (Meals V2 from the shared catalog), ranked.
  const household = useMemo(
    () => calculateOpportunities(inventory, householdMealPatterns),
    [inventory]
  );

  // Other meals stored only on this device (old templates and custom meals).
  const device = useMemo(
    () => calculateOpportunities(inventory, deviceMealPatterns(householdMealPatterns, devicePatterns)),
    [inventory, devicePatterns]
  );

  // Home-screen pool: household meals plus meals created on this device.
  const pool = useMemo(
    () => calculateOpportunities(inventory, suggestionPatterns(householdMealPatterns, devicePatterns)),
    [inventory, devicePatterns]
  );

  const topSuggestions = useMemo((): MealOpportunity[] => {
    const ready = pool.filter(o => o.frictionLevel === 'ready');
    const agingReady = ready.filter(o => o.usesAgingItems.length > 0);
    const otherReady = ready.filter(o => o.usesAgingItems.length === 0);
    // Then meals one ingredient away (aging items first), so there is always
    // something useful to show once there is food in the house.
    const almost = pool.filter(o => o.frictionLevel === 'oneAway');
    const agingAlmost = almost.filter(o => o.usesAgingItems.length > 0);
    const otherAlmost = almost.filter(o => o.usesAgingItems.length === 0);
    return [...agingReady, ...otherReady, ...agingAlmost, ...otherAlmost].slice(0, 5);
  }, [pool]);

  return {
    household,
    device,
    ready: household.filter(o => o.frictionLevel === 'ready'),
    almostReady: household.filter(o => o.frictionLevel === 'oneAway'),
    topSuggestions,
    readyCount: pool.filter(o => o.frictionLevel === 'ready').length,
  };
}
