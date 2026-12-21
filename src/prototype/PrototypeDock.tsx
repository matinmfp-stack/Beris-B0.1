import { useRef, useState, type FormEvent } from 'react';
import { Camera, Mic, Send, Sparkles, Square } from 'lucide-react';
import type { PrototypeAction } from './state.ts';
import type { PrototypeState } from './types.ts';

interface SpeechResultLike {
  0: { transcript: string };
  length: number;
}
interface SpeechEventLike {
  results: ArrayLike<SpeechResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type SpeechConstructor = new () => SpeechRecognitionLike;

export function PrototypeDock({
  state,
  dispatch,
  sidebarCollapsed,
  onOpenCommand,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
  sidebarCollapsed: boolean;
  onOpenCommand: () => void;
}) {
  const [input, setInput] = useState('');
  const [recording, setRecording] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function submitPrompt(event: FormEvent) {
    event.preventDefault();
    const prompt = input.trim();
    if (!prompt) return;
    dispatch({ type: 'SET_AI_DRAWER', open: true });
    dispatch({ type: 'ASK_AI', prompt, activeContext: state.contextStack.at(-1) ?? null });
    setInput('');
  }

  function toggleVoice() {
    if (recording && recognitionRef.current) {
      recognitionRef.current.stop();
      setRecording(false);
      return;
    }

    const speechWindow = window as Window & {
      SpeechRecognition?: SpeechConstructor;
      webkitSpeechRecognition?: SpeechConstructor;
    };
    const SpeechCtor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechCtor) {
      dispatch({ type: 'SHOW_TOAST', message: 'مرورگر فعلی ورودی گفتاری را پشتیبانی نمی‌کند. از تایپ فرمان استفاده کنید.', tone: 'warning' });
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.lang = 'fa-IR';
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        setRecording(false);
        recognitionRef.current = null;
        if (transcript) {
          dispatch({ type: 'SET_AI_DRAWER', open: true });
          dispatch({ type: 'ASK_AI', prompt: transcript, activeContext: state.contextStack.at(-1) ?? null });
        }
      };
      recognition.onerror = () => {
        setRecording(false);
        recognitionRef.current = null;
        dispatch({ type: 'SHOW_TOAST', message: 'ضبط گفتار ناموفق بود. مجوز میکروفون و تنظیمات مرورگر را بررسی کنید.', tone: 'warning' });
      };
      recognition.onend = () => {
        setRecording(false);
        recognitionRef.current = null;
      };
      recognitionRef.current = recognition;
      recognition.start();
      setRecording(true);
    } catch {
      setRecording(false);
      recognitionRef.current = null;
      dispatch({ type: 'SHOW_TOAST', message: 'شروع ضبط صدا ممکن نشد. مجوز میکروفون را بررسی کنید.', tone: 'warning' });
    }
  }

  function handleFile(file?: File) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      dispatch({ type: 'SHOW_TOAST', message: 'در Prototype فقط انتخاب تصویر آزمایشی پشتیبانی می‌شود.', tone: 'warning' });
      return;
    }
    dispatch({
      type: 'SHOW_TOAST',
      message: 'تصویر انتخاب شد، اما OCR در محیط Prototype به موتور واقعی متصل نیست. برای استخراج واقعی از نسخه اصلی استفاده کنید.',
      tone: 'info',
    });
  }

  return (
    <div
      role="complementary"
      aria-label="نوار فرمان پایین Prototype"
      className={`no-print fixed inset-x-0 md:inset-x-auto md:end-0 ${
        sidebarCollapsed ? 'md:start-[76px]' : 'md:start-[248px]'
      } bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-5 z-40 flex justify-center px-3 sm:px-6 pointer-events-none`}
    >
      <div className="pointer-events-auto w-full max-w-[960px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/95 backdrop-blur-2xl shadow-2xl p-1.5 sm:p-2">
        <form onSubmit={submitPrompt} className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={toggleVoice}
            aria-label={recording ? 'توقف ضبط صدا' : 'فرمان صوتی'}
            title={recording ? 'توقف ضبط صدا' : 'فرمان صوتی'}
            className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
              recording ? 'bg-[var(--status-danger)] text-white' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]'
            }`}
          >
            {recording ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            aria-label="انتخاب تصویر برای OCR"
            title="انتخاب تصویر برای OCR"
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center shrink-0 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] cursor-pointer"
          >
            <Camera className="w-5 h-5" />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => {
              handleFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={`فرمان یا سؤال درباره ${state.activeRole === 'owner' ? 'کسب‌وکار' : 'میز کار'}...`}
            aria-label="فرمان هوشمند پایین صفحه"
            className="min-w-0 flex-1 h-11 px-2 sm:px-3 bg-transparent text-xs sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onOpenCommand}
            aria-label="باز کردن جستجوی سراسری"
            title="جستجوی سراسری"
            className="hidden sm:flex w-10 h-10 rounded-full items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
          </button>
          <button
            type="submit"
            aria-label="ارسال فرمان به دستیار"
            disabled={!input.trim()}
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[var(--brand-primary)] text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
