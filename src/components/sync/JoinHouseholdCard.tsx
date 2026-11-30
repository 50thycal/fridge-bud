'use client';

import { useState, useSyncExternalStore } from 'react';
import { useSync } from '@/hooks/useSync';
import { Button } from '@/components/ui/Button';

const noopSubscribe = () => () => {};

// Shown on Home while this phone is not part of a household. On iPhone the
// home-screen app has its own storage, separate from Safari, so each install
// needs to join once.
export function JoinHouseholdCard({ onCreateNew }: { onCreateNew: () => void }) {
  const { isConnected, join, error } = useSync();
  // Avoid flashing the card for joined phones while the page hydrates.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [code, setCode] = useState('');
  const [joining, setJoining] = useState(false);

  if (!hydrated || isConnected) return null;

  const cleaned = code.replace(/[^a-z0-9]/gi, '').toUpperCase();

  return (
    <form
      className="rounded-2xl border border-green-700 bg-green-950/40 p-4"
      onSubmit={async event => {
        event.preventDefault();
        if (cleaned.length < 4 || joining) return;
        setJoining(true);
        const ok = await join(cleaned);
        if (!ok) setJoining(false);
      }}
    >
      <h2 className="text-lg font-semibold text-white">Join your household</h2>
      <p className="text-sm text-zinc-400 mt-1 mb-3">
        Enter the household code from the other phone to see your shared food.
      </p>
      <div className="flex gap-2">
        <input
          aria-label="Household code"
          value={code}
          onChange={event => setCode(event.target.value.toUpperCase())}
          placeholder="6-letter code"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={12}
          className="min-w-0 flex-1 rounded-xl bg-zinc-900 border border-zinc-700 px-4 py-3 text-lg tracking-widest text-white placeholder:tracking-normal placeholder:text-zinc-600 focus:outline-none focus:border-green-600"
        />
        <Button type="submit" size="md" disabled={cleaned.length < 4 || joining}>
          {joining ? 'Joining…' : 'Join'}
        </Button>
      </div>
      {error && <p className="text-red-400 text-sm mt-2">{error}</p>}
      <button
        type="button"
        onClick={onCreateNew}
        className="mt-3 py-2 text-sm text-zinc-400 underline underline-offset-4"
      >
        No household yet? Create one
      </button>
    </form>
  );
}
