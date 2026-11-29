'use client';

import { useState, useEffect, useCallback } from 'react';
import { MealPattern } from '@/lib/types';
import {
  getMealPatterns,
  addMealPattern,
  updateMealPattern,
  removeMealPattern,
} from '@/lib/storage';

export function useMealPatterns() {
  const [patterns, setPatterns] = useState<MealPattern[]>([]);
  const [loading, setLoading] = useState(true);

  // Device meals live in localStorage. Household meals come from the shared
  // catalog (see useMeals), so new devices are no longer seeded with templates;
  // devices seeded earlier keep their copies as local drafts.
  useEffect(() => {
    setPatterns(getMealPatterns());
    setLoading(false);
  }, []);

  // Add pattern
  const add = useCallback((pattern: Omit<MealPattern, 'id'>) => {
    const newPattern = addMealPattern(pattern);
    setPatterns(prev => [...prev, newPattern]);
    return newPattern;
  }, []);

  // Update pattern
  const update = useCallback((id: string, updates: Partial<MealPattern>) => {
    const updated = updateMealPattern(id, updates);
    if (updated) {
      setPatterns(prev => prev.map(p => p.id === id ? updated : p));
    }
    return updated;
  }, []);

  // Remove pattern
  const remove = useCallback((id: string) => {
    const success = removeMealPattern(id);
    if (success) {
      setPatterns(prev => prev.filter(p => p.id !== id));
    }
    return success;
  }, []);

  // Get pattern by ID
  const getPattern = useCallback((id: string) => {
    return patterns.find(p => p.id === id) || null;
  }, [patterns]);

  return {
    patterns,
    loading,
    add,
    update,
    remove,
    getPattern,
  };
}
