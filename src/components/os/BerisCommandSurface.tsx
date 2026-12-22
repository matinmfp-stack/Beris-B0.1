import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Camera,
  FileUp,
  Mic,
  Search,
  Send,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  GlobalSearchBar,
  type GlobalSearchResultItem,
} from './GlobalSearchBar.tsx';

type CommandMode = 'search' | 'assistant';

interface BerisCommandSurfaceProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  onSearchQueryChange?: (query: string) => void;
  onOpenSearchResult: (item: GlobalSearchResultItem) => void;
  authToken?: string | null;
  businessId: string;
  userId?: string;
  commandInput: string;
  onCommandInputChange: (value: string) => void;
  onSubmitCommand: (text: string) => void;
  commandBusy: boolean;
  intentLabel?: string | null;
  isRecordingVoice: boolean;
  onToggleVoice: () => void;
  onTriggerScanCamera: () => void;
  onTriggerUploadFile?: () => void;
  onOpenContextualAi?: () => void;
  onOpenAiWorkspace?: () => void;
  workspaceContextLabel?: string;
  isEn?: boolean;
}

/**
 * One entry point for finding records and asking Beris to analyse or prepare work.
 * Search stays on the scoped search API; assistant requests stay on the existing
 * permission-aware command pipeline. This component only unifies the interaction.
 */
export function BerisCommandSurface({
  searchValue,
  onSearchChange,
  onSearchQueryChange,
  onOpenSearchResult,
  authToken,
  businessId,
  userId,
  commandInput,
  onCommandInputChange,
  onSubmitCommand,
  commandBusy,
  intentLabel,
  isRecordingVoice,
  onToggleVoice,
  onTriggerScanCamera,
  onTriggerUploadFile,
  onOpenContextualAi,
  onOpenAiWorkspace,
  workspaceContextLabel,
  isEn = false,
}: BerisCommandSurfaceProps) {
  const [mode, setMode] = useState<CommandMode>('search');
  const assistantInputRef = useRef<HTMLInputElement>(null);
  const tr = (fa: string, en: string) => (isEn ? en : fa);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const wantsAssistant =
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'j') ||
        (event.altKey && event.key.toLowerCase() === 'a');
      if (!wantsAssistant) return;
      event.preventDefault();
      setMode('assistant');
      window.requestAnimationFrame(() => assistantInputRef.current?.focus());
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const submitCommand = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = commandInput.trim();
    if (!trimmed || commandBusy) return;
    onSubmitCommand(trimmed);
  };

  return (
    <div
      data-testid="beris-command-surface"
      aria-label={tr('فرمان واحد بریس', 'Beris command surface')}
      className="beris-command-surface min-w-0 w-full rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/95 shadow-sm"
    >
      <div className="flex min-w-0 items-center gap-1.5 p-1.5 sm:gap-2 sm:p-2">
        <div
          role="group"
          aria-label={tr('نوع فرمان', 'Command mode')}
          className="flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--bg-surface-muted)] p-0.5"
        >
          <button
            type="button"
            aria-pressed={mode === 'search'}
            onClick={() => setMode('search')}
            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
              mode === 'search'
                ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{tr('جست‌وجو', 'Find')}</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === 'assistant'}
            onClick={() => {
              setMode('assistant');
              window.requestAnimationFrame(() => assistantInputRef.current?.focus());
            }}
            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
              mode === 'assistant'
                ? 'bg-[var(--bg-surface-solid)] text-[var(--brand-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{tr('از بریس بپرس', 'Ask Beris')}</span>
          </button>
        </div>

        <div className="min-w-0 flex-1">
          {mode === 'search' ? (
            <GlobalSearchBar
              value={searchValue}
              onChange={onSearchChange}
              onSearchQueryChange={onSearchQueryChange}
              onOpenResult={onOpenSearchResult}
              authToken={authToken}
              businessId={businessId}
              userId={userId}
              isEn={isEn}
              placeholder={tr('مشتری، فاکتور، کالا یا سند را پیدا کن…', 'Find a customer, invoice, product or document…')}
            />
          ) : (
            <form onSubmit={submitCommand} className="flex min-w-0 items-center gap-2">
              <input
                ref={assistantInputRef}
                type="text"
                value={commandInput}
                onChange={(event) => onCommandInputChange(event.target.value)}
                disabled={commandBusy}
                aria-label={tr('فرمان یا پرسش از بریس', 'Ask or command Beris')}
                placeholder={tr('مثلاً افت فروش این ماه را تحلیل کن…', 'e.g. Analyse this month’s sales decline…')}
                className="h-9 min-w-0 flex-1 bg-transparent text-xs sm:text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]/80 disabled:opacity-60"
                autoComplete="off"
                enterKeyHint="send"
              />
              <button
                type="submit"
                disabled={!commandInput.trim() || commandBusy}
                aria-label={tr('ارسال فرمان', 'Send command')}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand-primary)] text-white transition-colors hover:bg-[var(--brand-primary-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          )}
        </div>

        {mode === 'assistant' && (
          <div className="flex shrink-0 items-center gap-0.5 border-s border-[var(--border-hairline)] ps-1">
            <button
              type="button"
              onClick={onToggleVoice}
              aria-label={isRecordingVoice ? tr('توقف ضبط صدا', 'Stop recording') : tr('فرمان صوتی', 'Voice command')}
              title={isRecordingVoice ? tr('توقف ضبط صدا', 'Stop recording') : tr('فرمان صوتی', 'Voice command')}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer ${
                isRecordingVoice
                  ? 'bg-[var(--status-danger)] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isRecordingVoice ? <Square className="h-3.5 w-3.5 fill-current" /> : <Mic className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onTriggerScanCamera}
              aria-label={tr('اسکن با دوربین', 'Scan with camera')}
              title={tr('اسکن با دوربین', 'Scan with camera')}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Camera className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onTriggerUploadFile ?? onTriggerScanCamera}
              aria-label={tr('بارگذاری فایل', 'Upload file')}
              title={tr('بارگذاری فایل', 'Upload file')}
              className="hidden sm:flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <FileUp className="h-4 w-4" />
            </button>
          </div>
        )}

        {mode === 'assistant' && (
          <div className="hidden 2xl:flex shrink-0 items-center gap-1 border-s border-[var(--border-hairline)] ps-2">
            {onOpenContextualAi && (
              <button
                type="button"
                onClick={onOpenContextualAi}
                aria-label={tr('گفت‌وگوی زمینه‌ای', 'Contextual assistant')}
                title={tr('گفت‌وگوی زمینه‌ای', 'Contextual assistant')}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Sparkles className="h-4 w-4" />
              </button>
            )}
            {onOpenAiWorkspace && (
              <button
                type="button"
                onClick={onOpenAiWorkspace}
                aria-label={tr('مرکز فرمان هوشمند', 'AI Command Center')}
                title={tr('مرکز فرمان هوشمند', 'AI Command Center')}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)] cursor-pointer"
              >
                <Bot className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {mode === 'assistant' && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-[var(--border-hairline)] px-3 py-1.5 text-[10px] text-[var(--text-secondary)]">
          <span className="min-w-0 truncate">
            {workspaceContextLabel
              ? tr(`فضای کاری فعال: ${workspaceContextLabel}`, `Workspace: ${workspaceContextLabel}`)
              : tr('پیش‌نویس و تحلیل در چارچوب مجوزهای شما', 'Drafts and analysis within your permissions')}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5">
            {commandBusy ? (
              <>
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--brand-primary)]" />
                {tr('در حال پردازش…', 'Working…')}
              </>
            ) : (
              intentLabel || tr('Ctrl + J برای فرمان سریع', 'Ctrl + J for quick command')
            )}
          </span>
        </div>
      )}
    </div>
  );
}
