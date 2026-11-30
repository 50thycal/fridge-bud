// Speech-to-text using the phone's built-in speech recognition (the Web Speech
// API: Siri dictation on iPhone, Google on Android). No API key and no audio is
// sent to FridgeBud's server.

const MAX_LISTEN_MS = 30000;

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}

interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}

interface RecognitionErrorEvent {
  error: string;
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => Recognition;

function getRecognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getRecognitionConstructor() !== null;
}

export interface SpeechCallbacks {
  onStart?: () => void;
  // Live text while the person is speaking.
  onTranscript?: (text: string) => void;
  onTimeUpdate?: (elapsedMs: number) => void;
  // Final text once listening ends (empty when nothing was heard).
  onEnd: (text: string) => void;
  onError: (message: string, canType: boolean) => void;
}

// User-facing messages. canType: offer the typed fallback instead.
function describeError(code: string): { message: string; canType: boolean } {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return { message: 'Microphone or speech recognition is turned off for this app. You can type instead.', canType: true };
    case 'no-speech':
      return { message: "Didn't catch that. Try again or type it.", canType: true };
    case 'audio-capture':
      return { message: 'No microphone found. You can type instead.', canType: true };
    case 'network':
      return { message: 'Speech recognition needs a connection right now. You can type instead.', canType: true };
    default:
      return { message: 'Voice input stopped unexpectedly. You can type instead.', canType: true };
  }
}

export class SpeechListener {
  private recognition: Recognition | null = null;
  private finalText = '';
  private interimText = '';
  private cancelled = false;
  private failed = false;
  private startedAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private limit: ReturnType<typeof setTimeout> | null = null;

  start(callbacks: SpeechCallbacks): void {
    const Constructor = getRecognitionConstructor();
    if (!Constructor) {
      callbacks.onError('Voice input is not available on this device. You can type instead.', true);
      return;
    }

    const recognition = new Constructor();
    this.recognition = recognition;
    recognition.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onstart = () => {
      this.startedAt = Date.now();
      this.timer = setInterval(() => callbacks.onTimeUpdate?.(Date.now() - this.startedAt), 100);
      this.limit = setTimeout(() => this.stop(), MAX_LISTEN_MS);
      callbacks.onStart?.();
    };

    recognition.onresult = event => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) this.finalText += `${result[0].transcript} `;
        else interim += result[0].transcript;
      }
      this.interimText = interim;
      callbacks.onTranscript?.(`${this.finalText}${interim}`.trim());
    };

    recognition.onerror = event => {
      // "aborted" follows cancel(); "no-speech" with text already heard is harmless.
      if (event.error === 'aborted') return;
      if (event.error === 'no-speech' && this.text()) return;
      this.failed = true;
      const { message, canType } = describeError(event.error);
      callbacks.onError(message, canType);
    };

    recognition.onend = () => {
      this.clearTimers();
      if (this.cancelled || this.failed) return;
      callbacks.onEnd(this.text());
    };

    try {
      recognition.start();
    } catch {
      this.failed = true;
      callbacks.onError('Could not start voice input. You can type instead.', true);
    }
  }

  stop(): void {
    this.recognition?.stop();
  }

  cancel(): void {
    this.cancelled = true;
    this.clearTimers();
    this.recognition?.abort();
  }

  private text(): string {
    return `${this.finalText}${this.interimText}`.trim();
  }

  private clearTimers(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.limit) clearTimeout(this.limit);
    this.timer = null;
    this.limit = null;
  }
}
