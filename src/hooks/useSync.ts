'use client';

import { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import {
  createHousehold,
  joinHousehold,
  pullAndMerge,
  clearHouseholdCode,
  getHouseholdCode,
  pollForChanges,
  syncToCloud,
  updateHouseholdName,
  getSyncSnapshot,
  subscribeToSyncState,
  SERVER_SYNC_SNAPSHOT,
  SYNC_STATE_EVENT,
} from '@/lib/storage';

export type { SyncStatus } from '@/lib/storage';

// Check for the other phone's changes this often while the app is open.
const POLL_INTERVAL_MS = 15000;

const getServerSnapshot = () => SERVER_SYNC_SNAPSHOT;

// Household connection, sync status and sync actions. Every component that
// calls this sees the same state (it lives in the storage layer).
export function useSync() {
  const snapshot = useSyncExternalStore(subscribeToSyncState, getSyncSnapshot, getServerSnapshot);
  const [error, setError] = useState<string | null>(null);

  const create = useCallback(async (name?: string): Promise<boolean> => {
    setError(null);
    const result = await createHousehold(name);
    if (!result.success) setError(result.error || 'Failed to create household');
    return result.success;
  }, []);

  const join = useCallback(async (code: string): Promise<boolean> => {
    setError(null);
    const result = await joinHousehold(code.trim().toUpperCase());
    if (!result.success) {
      setError(result.error || 'Failed to join household');
      return false;
    }
    // Reload so every screen shows the household's data.
    window.location.reload();
    return true;
  }, []);

  const sync = useCallback(async (): Promise<boolean> => {
    setError(null);
    await pullAndMerge();
    const ok = getSyncSnapshot().syncStatus !== 'error';
    if (!ok) setError('Sync failed. Check your connection and try again.');
    return ok;
  }, []);

  const disconnect = useCallback(() => {
    setError(null);
    clearHouseholdCode();
  }, []);

  const updateName = useCallback((name: string) => updateHouseholdName(name), []);

  return {
    ...snapshot,
    error,
    isConnected: !!snapshot.householdCode,
    create,
    join,
    sync,
    disconnect,
    updateName,
  };
}

// Runs once for the whole app (in AppShell): sync on open, when the app comes
// back to the foreground or online, and every 15 seconds while visible.
export function useBackgroundSync() {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let polling = false;

    const poll = async () => {
      if (polling || !getHouseholdCode()) return;
      polling = true;
      try {
        await pollForChanges();
      } finally {
        polling = false;
      }
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const start = () => {
      if (!timer && getHouseholdCode()) timer = setInterval(poll, POLL_INTERVAL_MS);
    };
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        void poll();
        start();
      }
    };
    const onHouseholdChange = () => {
      if (getHouseholdCode()) start();
      else stop();
    };

    if (getHouseholdCode()) void syncToCloud();
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', poll);
    window.addEventListener(SYNC_STATE_EVENT, onHouseholdChange);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', poll);
      window.removeEventListener(SYNC_STATE_EVENT, onHouseholdChange);
    };
  }, []);
}
