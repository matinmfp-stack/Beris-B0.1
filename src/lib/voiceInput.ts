export function pickSupportedAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Continue trying next candidate
    }
  }
  return undefined;
}

export function describeVoiceError(err: unknown, lang: 'fa' | 'en' = 'fa'): string {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
  const code = err && typeof err === 'object' && 'error' in err ? String((err as { error?: unknown }).error) : '';
  const key = code || name;

  if (key === 'NotAllowedError' || key === 'PermissionDeniedError' || key === 'not-allowed' || key === 'service-not-allowed') {
    return lang === 'en'
      ? 'Microphone access is blocked. Please allow microphone permission in your browser settings.'
      : 'دسترسی به میکروفون مسدود است. لطفاً از تنظیمات مرورگر اجازه دسترسی به میکروفون را بدهید.';
  }
  if (key === 'NotFoundError' || key === 'DevicesNotFoundError' || key === 'audio-capture') {
    return lang === 'en'
      ? 'No microphone was detected on this device.'
      : 'میکروفونی روی دستگاه پیدا نشد یا در دسترس نیست.';
  }
  if (key === 'no-speech') {
    return lang === 'en'
      ? 'No speech was detected. Please speak closer to the microphone.'
      : 'صدایی شنیده نشد؛ لطفاً نزدیک‌تر به میکروفون و واضح‌تر صحبت کنید.';
  }
  if (key === 'network') {
    return lang === 'en'
      ? 'Browser speech recognition needs an active network connection.'
      : 'تشخیص گفتار مرورگر نیازمند اتصال اینترنت است؛ می‌توانید دستور را تایپ کنید.';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return lang === 'en'
    ? 'Voice capture failed. Please type your command instead.'
    : 'ضبط یا تشخیص صدا ناموفق بود. لطفاً دستور را تایپ کنید.';
}

export interface BrowserSpeechHandle {
  stop: () => void;
}

export function startBrowserSpeechRecognition(options: {
  lang: 'fa' | 'en';
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
  onEnd?: () => void;
}): BrowserSpeechHandle | null {
  if (typeof window === 'undefined') {
    options.onError(describeVoiceError({ error: 'unsupported' }, options.lang));
    return null;
  }

  const win = window as unknown as {
    SpeechRecognition?: new () => unknown;
    webkitSpeechRecognition?: new () => unknown;
  };
  const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!SpeechRec) {
    options.onError(
      options.lang === 'en'
        ? 'Voice recognition is not supported in this browser; please type your command.'
        : 'ورودی صوتی در این مرورگر پشتیبانی نمی‌شود؛ لطفاً دستور را تایپ کنید.'
    );
    return null;
  }

  try {
    const rec = new SpeechRec() as {
      lang: string;
      interimResults?: boolean;
      maxAlternatives?: number;
      continuous?: boolean;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: (ev: { error?: string }) => void;
      onend?: () => void;
      start: () => void;
      stop?: () => void;
    };

    rec.lang = options.lang === 'en' ? 'en-US' : 'fa-IR';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.continuous = false;

    let finished = false;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        finished = true;
        options.onTranscript(transcript);
      } else {
        options.onError(describeVoiceError({ error: 'no-speech' }, options.lang));
      }
    };
    rec.onerror = (ev) => {
      finished = true;
      options.onError(describeVoiceError(ev, options.lang));
    };
    rec.onend = () => {
      if (!finished) {
        // Clean completion even if no result arrived
      }
      options.onEnd?.();
    };
    rec.start();
    return {
      stop: () => {
        try {
          rec.stop?.();
        } catch {
          // Ignore stop race
        }
      },
    };
  } catch (err) {
    options.onError(describeVoiceError(err, options.lang));
    options.onEnd?.();
    return null;
  }
}
