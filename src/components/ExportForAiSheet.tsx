'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';

// Bottom sheet that shows the export and copies or shares it. Share opens the
// phone's share sheet, so the text can go straight into the ChatGPT app.
export function ExportForAiSheet({ text, onClose }: { text: string; onClose: () => void }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const canShare = useMemo(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function', []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: 'Our kitchen', text });
    } catch {
      // Cancelled or unavailable: nothing to do.
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={onClose}>
      <div
        className="w-full max-h-[85dvh] flex flex-col bg-zinc-900 rounded-t-3xl border-t border-zinc-800 p-4 pb-8"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-xl font-bold">Copy for ChatGPT</h2>
          <button onClick={onClose} className="text-zinc-400 text-2xl px-3 py-1" aria-label="Close">×</button>
        </div>
        <p className="text-sm text-zinc-400 mb-3">
          Your inventory, grocery list and meals, ready to paste into ChatGPT (or any AI chat) to brainstorm. No household code is included.
        </p>
        <textarea
          readOnly
          value={text}
          onFocus={event => event.currentTarget.select()}
          className="flex-1 min-h-[30dvh] w-full rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-xs text-zinc-300 font-mono"
        />
        {status === 'failed' && (
          <p className="text-sm text-yellow-400 mt-2">Couldn&apos;t copy automatically. Tap the text, Select All, then Copy.</p>
        )}
        <div className="mt-3 flex gap-2">
          <Button onClick={copy} className="flex-1">
            {status === 'copied' ? 'Copied ✓' : 'Copy'}
          </Button>
          {canShare && (
            <Button variant="secondary" onClick={share} className="flex-1">
              Share…
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
