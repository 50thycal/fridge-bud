'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { VoiceState, LLMParseResult, InventoryItem, MealPattern } from '@/lib/types';
import { SpeechListener, isSpeechRecognitionSupported } from '@/lib/voice/speech';
import { interpretSpeech } from '@/lib/voice/interpret';
import { parseItemList } from '@/lib/voice/list-import';
import { assistReview } from '@/lib/voice/review-assist';

// Other screens send pasted lists to the review overlay with this event.
export const REVIEW_LIST_EVENT = 'fridgebud:review-list';

export function requestListReview(text: string) {
  window.dispatchEvent(new CustomEvent(REVIEW_LIST_EVENT, { detail: text }));
}

// Voice input runs entirely on the phone: built-in speech recognition for the
// words, the keyword parser for the meaning. When speech recognition is not
// available (or fails), the person can type or use keyboard dictation instead.

export interface UseVoiceInputOptions {
  onResult?: (result: LLMParseResult) => void;
  onError?: (error: string) => void;
  recentItems?: string[];
  currentInventory?: InventoryItem[];
  existingPatterns?: MealPattern[];
}

export interface UseVoiceInputReturn {
  state: VoiceState;
  elapsedMs: number;
  liveTranscript: string;
  error: string | null;
  canType: boolean;
  parsedResult: LLMParseResult | null;
  transcription: string | null;

  startRecording: () => void;
  stopRecording: () => void;
  cancelRecording: () => void;
  startTyping: () => void;
  submitText: (text: string) => void;
  reviewList: (text: string) => void;
  confirmResult: () => void;
  clearResult: () => void;

  isSupported: boolean;
}

export function useVoiceInput(options: UseVoiceInputOptions = {}): UseVoiceInputReturn {
  const { onResult, onError, recentItems = [], currentInventory = [], existingPatterns = [] } = options;

  const [state, setState] = useState<VoiceState>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [canType, setCanType] = useState(false);
  const [parsedResult, setParsedResult] = useState<LLMParseResult | null>(null);
  const [transcription, setTranscription] = useState<string | null>(null);

  const listenerRef = useRef<SpeechListener | null>(null);
  const contextRef = useRef({ currentInventory, existingPatterns, recentItems });
  useEffect(() => {
    contextRef.current = { currentInventory, existingPatterns, recentItems };
  });

  const fail = useCallback((message: string, typeInstead: boolean) => {
    setError(message);
    setCanType(typeInstead);
    setState('error');
    onError?.(message);
  }, [onError]);

  const submitText = useCallback((text: string) => {
    const spoken = text.trim();
    if (!spoken) {
      fail("Didn't catch that. Try again or type it.", true);
      return;
    }
    const { currentInventory: inventory, existingPatterns: patterns, recentItems: recent } = contextRef.current;
    setTranscription(spoken);
    setParsedResult(assistReview(interpretSpeech(spoken, inventory, patterns, recent), inventory));
    setState('reviewing');
  }, [fail]);

  // A pasted list (or ChatGPT's reply to the photo prompt) -> review screen.
  const reviewList = useCallback((text: string) => {
    const { currentInventory: inventory } = contextRef.current;
    const result = assistReview(parseItemList(text, inventory), inventory);
    if (result.items.length === 0) {
      fail('No food items found in that text.', false);
      return;
    }
    listenerRef.current?.cancel();
    setError(null);
    setTranscription(null);
    setParsedResult(result);
    setState('reviewing');
  }, [fail]);

  useEffect(() => {
    const onReview = (event: Event) => reviewList(String((event as CustomEvent).detail ?? ''));
    window.addEventListener(REVIEW_LIST_EVENT, onReview);
    return () => window.removeEventListener(REVIEW_LIST_EVENT, onReview);
  }, [reviewList]);

  const startTyping = useCallback(() => {
    listenerRef.current?.cancel();
    setError(null);
    setParsedResult(null);
    setState('typing');
  }, []);

  const startRecording = useCallback(() => {
    setError(null);
    setParsedResult(null);
    setTranscription(null);
    setLiveTranscript('');
    setElapsedMs(0);

    if (!isSpeechRecognitionSupported()) {
      setState('typing');
      return;
    }

    const listener = new SpeechListener();
    listenerRef.current = listener;
    setState('recording');
    listener.start({
      onTranscript: setLiveTranscript,
      onTimeUpdate: setElapsedMs,
      onEnd: submitText,
      onError: fail,
    });
  }, [submitText, fail]);

  const stopRecording = useCallback(() => {
    listenerRef.current?.stop();
  }, []);

  const cancelRecording = useCallback(() => {
    listenerRef.current?.cancel();
    setState('idle');
    setElapsedMs(0);
    setLiveTranscript('');
    setParsedResult(null);
    setTranscription(null);
  }, []);

  const confirmResult = useCallback(() => {
    if (parsedResult) onResult?.(parsedResult);
    setState('idle');
    setParsedResult(null);
    setTranscription(null);
  }, [parsedResult, onResult]);

  const clearResult = useCallback(() => {
    setState('idle');
    setParsedResult(null);
    setTranscription(null);
    setError(null);
  }, []);

  useEffect(() => () => listenerRef.current?.cancel(), []);

  return {
    state,
    elapsedMs,
    liveTranscript,
    error,
    canType,
    parsedResult,
    transcription,
    startRecording,
    stopRecording,
    cancelRecording,
    startTyping,
    submitText,
    reviewList,
    confirmResult,
    clearResult,
    // Always usable: typing is the fallback when speech is unavailable.
    isSupported: true,
  };
}
