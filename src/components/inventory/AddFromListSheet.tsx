'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { PHOTO_PROMPT } from '@/lib/voice/list-import';
import { requestListReview } from '@/hooks/useVoiceInput';

// Add many items at once: paste a list (notes, an order email, a receipt), or
// get one from a photo through ChatGPT and paste its reply.
export function AddFromListSheet({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [promptCopied, setPromptCopied] = useState(false);

  const copyPromptAndOpenChatGPT = async () => {
    try {
      await navigator.clipboard.writeText(PHOTO_PROMPT);
      setPromptCopied(true);
    } catch {
      setPromptCopied(false);
    }
    // Opens the ChatGPT app on iPhone when it is installed.
    window.open('https://chatgpt.com/', '_blank', 'noopener');
  };

  const pasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) setText(clip);
    } catch {
      // Clipboard read not allowed: the person can paste into the box.
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={onClose}>
      <div
        className="w-full max-h-[90dvh] overflow-y-auto bg-zinc-900 rounded-t-3xl border-t border-zinc-800 p-4 pb-8"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-bold">Add from a list or photo</h2>
          <button onClick={onClose} className="text-zinc-400 text-2xl px-3 py-1" aria-label="Close">×</button>
        </div>

        <section className="rounded-2xl border border-zinc-800 p-4 mb-4">
          <h3 className="font-semibold">📷 From a photo</h3>
          <ol className="text-sm text-zinc-400 mt-1 mb-3 list-decimal pl-5 space-y-0.5">
            <li>Tap below: it copies a prompt and opens ChatGPT.</li>
            <li>Paste the prompt, attach a photo of the fridge, pantry or a receipt, and send.</li>
            <li>Copy ChatGPT&apos;s reply, come back, and paste it below.</li>
          </ol>
          <Button variant="secondary" onClick={copyPromptAndOpenChatGPT} className="w-full">
            {promptCopied ? 'Prompt copied ✓ (open ChatGPT)' : 'Copy prompt & open ChatGPT'}
          </Button>
        </section>

        <section>
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="paste-list" className="font-semibold">📋 Paste a list</label>
            <button onClick={pasteFromClipboard} className="text-sm text-green-400 px-2 py-2">Paste</button>
          </div>
          <textarea
            id="paste-list"
            value={text}
            onChange={event => setText(event.target.value)}
            placeholder={'One item per line, or separated by commas.\nReceipts and ChatGPT replies work too.'}
            rows={7}
            className="w-full rounded-xl bg-zinc-950 border border-zinc-700 p-3 text-base text-white placeholder:text-zinc-600 focus:outline-none focus:border-green-600"
          />
          <Button
            onClick={() => {
              requestListReview(text);
              onClose();
            }}
            disabled={!text.trim()}
            className="w-full mt-3"
          >
            Review items
          </Button>
        </section>
      </div>
    </div>
  );
}
