import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  FileText,
  History,
  Loader2,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type { AgentDraftPreview } from '../AssistantWorkspaceView.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { safeReadJson } from '../../lib/http.ts';
import type { NavSection } from '../../types/workspace.ts';
import type { OsPillarId } from '../OsShellLayout.tsx';

interface AssistantStatus {
  mode: 'online' | 'local';
  model: string;
  attemptedModel?: string;
  fallbackUsed: boolean;
  reason?: string;
}

interface InlineSuggestion {
  label: string;
  targetSection: NavSection;
  targetSubTab?: string;
}

interface AiExecutionMetrics {
  modelRoundTrips: number;
  modelExecutionMs: number;
  toolExecutionMs: number;
  toolCalls: number;
}

interface InlineMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  providerName?: string;
  toolsUsed?: string[];
  suggestedActions?: InlineSuggestion[];
  preparedDraft?: AgentDraftPreview;
  processingMs?: number;
  executionMetrics?: AiExecutionMetrics;
}

interface ConversationSummary {
  id: string;
  title: string;
  createdAtIso: string;
  updatedAtIso: string;
  messageCount: number;
  lastMessage: string;
}

interface PersistedConversation {
  id: string;
  title: string;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    providerName?: string;
    suggestedActions?: InlineSuggestion[];
    responseMetadata?: Record<string, unknown>;
    createdAtIso: string;
  }>;
}

interface AiInlineConversationPanelProps {
  open: boolean;
  queuedQuestion: { id: string; text: string } | null;
  onQuestionConsumed: (id: string) => void;
  token: string;
  businessId: string;
  aiProviderMode: 'gemini' | 'local';
  lang: 'fa' | 'en';
  activeWorkspace: string;
  activeSubTab?: string;
  onAiStatusChange: (status: AssistantStatus) => void;
  onAssistantBusyChange: (busy: boolean) => void;
  onSaveDraftFromAgent: (draft: AgentDraftPreview, confirmNow: boolean) => Promise<void>;
  onNavigate: (section: NavSection, subTab?: string) => void;
  onNavigateHub: (pillar: OsPillarId, subTarget?: string) => void;
  onTriggerScan: () => void;
  onOpenHistoricalDocuments?: () => void;
  onRefreshWorkspace: () => Promise<void>;
  onOpenFullAssistant: () => void;
  onClose: () => void;
}

function parseExecutionMetrics(value: unknown): AiExecutionMetrics | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const metrics = value as Record<string, unknown>;
  const fields: Array<keyof AiExecutionMetrics> = [
    'modelRoundTrips', 'modelExecutionMs', 'toolExecutionMs', 'toolCalls',
  ];
  if (!fields.every((field) => Number.isSafeInteger(metrics[field]) && Number(metrics[field]) >= 0)) {
    return undefined;
  }
  return {
    modelRoundTrips: Number(metrics.modelRoundTrips),
    modelExecutionMs: Number(metrics.modelExecutionMs),
    toolExecutionMs: Number(metrics.toolExecutionMs),
    toolCalls: Number(metrics.toolCalls),
  };
}

function mapConversationMessages(conversation: PersistedConversation): InlineMessage[] {
  return conversation.messages.map((message) => {
    const metadata = message.responseMetadata ?? {};
    return {
      id: message.id,
      role: message.role,
      text: message.content,
      providerName: message.providerName,
      suggestedActions: message.suggestedActions ?? [],
      toolsUsed: Array.isArray(metadata.toolsUsed)
        ? metadata.toolsUsed.filter((item): item is string => typeof item === 'string').slice(0, 20)
        : [],
      preparedDraft:
        metadata.preparedDraft && typeof metadata.preparedDraft === 'object'
          ? metadata.preparedDraft as AgentDraftPreview
          : undefined,
      processingMs: typeof metadata.processingMs === 'number' ? metadata.processingMs : undefined,
      executionMetrics: parseExecutionMetrics(metadata.executionMetrics),
    };
  });
}

export function AiInlineConversationPanel({
  open,
  queuedQuestion,
  onQuestionConsumed,
  token,
  businessId,
  aiProviderMode,
  lang,
  activeWorkspace,
  activeSubTab,
  onAiStatusChange,
  onAssistantBusyChange,
  onSaveDraftFromAgent,
  onNavigate,
  onNavigateHub,
  onTriggerScan,
  onOpenHistoricalDocuments,
  onRefreshWorkspace,
  onOpenFullAssistant,
  onClose,
}: AiInlineConversationPanelProps) {
  const { t, formatMoney, formatDate, formatNum } = useI18n();
  const isEn = lang === 'en';
  const [messages, setMessages] = useState<InlineMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversationTitle, setConversationTitle] = useState('');
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [historyItems, setHistoryItems] = useState<ConversationSummary[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingDraftId, setSavingDraftId] = useState<string | null>(null);
  const handledQuestionRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const busyRef = useRef(false);
  const loadedScopeRef = useRef<string | null>(null);
  const conversationHydratingRef = useRef(true);

  const welcomeMessage = useCallback((): InlineMessage => ({
    id: 'beris-inline-welcome',
    role: 'assistant',
    text: t(
      'سلام. درخواستت را همین‌جا بنویس؛ پاسخ، نتیجهٔ بررسی و پیش‌نویس‌ها در همین گفتگو نمایش داده می‌شوند. برای ثبت قطعی سند، تأیید انسانی لازم است.',
      'Hello. Ask here and I will show the answer, analysis and any prepared draft in this thread. Human approval is required before final posting.'
    ),
  }), [t]);

  const loadHistory = useCallback(async () => {
    if (!token) return;
    setLoadingHistory(true);
    try {
      const response = await fetch('/api/ai/advisor/conversations?limit=30', {
        headers: { Authorization: 'Bearer ' + token },
      });
      const data = await safeReadJson<{ conversations: ConversationSummary[] }>(
        response,
        t('تاریخچه گفتگو بارگذاری نشد.', 'Conversation history could not be loaded.')
      );
      setHistoryItems(data.conversations ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('خطا در بارگذاری تاریخچه.', 'Could not load history.'));
    } finally {
      setLoadingHistory(false);
    }
  }, [token, t]);

  const sendQuestion = useCallback(async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || !token || busyRef.current) return;

    busyRef.current = true;
    setBusy(true);
    onAssistantBusyChange(true);
    setError(null);
    setHistoryOpen(false);
    setExpanded(false);
    setMessages((current) => current.concat([{
      id: 'user_' + Date.now(),
      role: 'user',
      text: question,
    }]));

    const requestId = 'beris_inline_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
    try {
      const response = await fetch('/api/ai/advisor', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({
          question,
          conversationId,
          requestId,
          uiContext: {
            activeWorkspace: activeWorkspace.slice(0, 60),
            activeSubTab: activeSubTab?.slice(0, 60),
          },
          providerMode: aiProviderMode,
          lang,
        }),
      });
      const data = await safeReadJson<{
        conversationId: string;
        answer: {
          providerName: string;
          reply: string;
          suggestedActions?: InlineSuggestion[];
        };
        aiStatus?: AssistantStatus;
        toolsUsed?: string[];
        preparedDraft?: AgentDraftPreview;
        memorySaved?: unknown;
        processingMs?: number;
        executionMetrics?: AiExecutionMetrics;
      }>(response, t('پاسخ دستیار دریافت نشد.', 'The assistant response could not be loaded.'));

      setConversationId(data.conversationId);
      // Keep the header calm and generic; the user's question already appears in the thread.
      if (data.aiStatus) onAiStatusChange(data.aiStatus);
      setMessages((current) => current.concat([{
        id: 'assistant_' + Date.now(),
        role: 'assistant',
        text: data.answer.reply,
        providerName: data.answer.providerName,
        suggestedActions: data.answer.suggestedActions ?? [],
        toolsUsed: data.toolsUsed ?? [],
        preparedDraft: data.preparedDraft,
        processingMs: data.processingMs,
        executionMetrics: parseExecutionMetrics(data.executionMetrics),
      }]));
      if (data.memorySaved) await onRefreshWorkspace();
      void loadHistory();
    } catch (err) {
      const message = err instanceof Error ? err.message : t('ارتباط با دستیار ناموفق بود.', 'Could not contact the assistant.');
      setError(message);
      setMessages((current) => current.concat([{
        id: 'assistant_error_' + Date.now(),
        role: 'assistant',
        text: message,
      }]));
    } finally {
      busyRef.current = false;
      setBusy(false);
      onAssistantBusyChange(false);
    }
  }, [
    token,
    conversationId,
    activeWorkspace,
    activeSubTab,
    aiProviderMode,
    lang,
    onAiStatusChange,
    onAssistantBusyChange,
    onRefreshWorkspace,
    loadHistory,
    t,
  ]);

  const openConversation = useCallback(async (id: string) => {
    if (!token || busyRef.current) return;
    setLoadingConversation(true);
    setError(null);
    try {
      const response = await fetch('/api/ai/advisor/conversations/' + encodeURIComponent(id), {
        headers: { Authorization: 'Bearer ' + token },
      });
      const data = await safeReadJson<{ conversation: PersistedConversation }>(
        response,
        t('بازیابی گفتگو ناموفق بود.', 'Could not open this conversation.')
      );
      setConversationId(data.conversation.id);
      setConversationTitle(data.conversation.title);
      setMessages(mapConversationMessages(data.conversation));
      setHistoryOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('بازیابی گفتگو ناموفق بود.', 'Could not open this conversation.'));
    } finally {
      setLoadingConversation(false);
    }
  }, [token, t]);

  const startNewConversation = useCallback(async () => {
    if (!token || busyRef.current) return;
    setLoadingConversation(true);
    setError(null);
    try {
      const response = await fetch('/api/ai/advisor/conversation', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
      });
      const data = await safeReadJson<{ conversationId: string }>(
        response,
        t('ساخت گفتگوی تازه ناموفق بود.', 'Could not start a new conversation.')
      );
      setConversationId(data.conversationId);
      setConversationTitle('');
      setMessages([welcomeMessage()]);
      setHistoryOpen(false);
      void loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('ساخت گفتگوی تازه ناموفق بود.', 'Could not start a new conversation.'));
    } finally {
      setLoadingConversation(false);
    }
  }, [token, t, welcomeMessage, loadHistory]);

  // Load the latest persistent conversation whenever the small surface is opened.
  useEffect(() => {
    if (!open || !token) return;
    if (loadedScopeRef.current === businessId) return;
    let active = true;
    const controller = new AbortController();
    conversationHydratingRef.current = true;
    setLoadingConversation(true);
    setError(null);
    fetch('/api/ai/advisor/conversation/latest', {
      headers: { Authorization: 'Bearer ' + token },
      signal: controller.signal,
    })
      .then((response) => safeReadJson<{ conversation: PersistedConversation | null }>(
        response,
        t('بازیابی گفتگوی قبلی ناموفق بود.', 'Could not load the previous conversation.')
      ))
      .then(({ conversation }) => {
        if (!active) return;
        loadedScopeRef.current = businessId;
        if (conversation?.messages?.length) {
          setConversationId(conversation.id);
          setConversationTitle(conversation.title);
          setMessages(mapConversationMessages(conversation));
        } else {
          setConversationId(conversation?.id ?? null);
          setConversationTitle('');
          setMessages([welcomeMessage()]);
        }
      })
      .catch((err) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError(err instanceof Error ? err.message : t('بازیابی گفتگو ناموفق بود.', 'Could not load the previous conversation.'));
        setMessages([welcomeMessage()]);
      })
      .finally(() => {
        if (active) {
          conversationHydratingRef.current = false;
          setLoadingConversation(false);
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [open, token, businessId, welcomeMessage, t]);

  // Open the user request from the dock only after the latest thread is ready.
  useEffect(() => {
    if (!open || !queuedQuestion || conversationHydratingRef.current || loadingConversation || busy || !token) return;
    if (handledQuestionRef.current === queuedQuestion.id) return;
    handledQuestionRef.current = queuedQuestion.id;
    onQuestionConsumed(queuedQuestion.id);
    void sendQuestion(queuedQuestion.text);
  }, [open, queuedQuestion, loadingConversation, busy, token, onQuestionConsumed, sendQuestion]);

  useEffect(() => {
    if (!open) return;
    const node = scrollRef.current;
    if (node && typeof node.scrollTo === 'function') node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
  }, [messages, busy, open, historyOpen]);

  const hasUserRequests = messages.some((message) => message.role === 'user');
  const queuedDockRequestPending = Boolean(
    queuedQuestion && handledQuestionRef.current !== queuedQuestion.id
  );
  const isThinking = busy || loadingConversation || queuedDockRequestPending;
  const panelPhase = error
    ? 'error'
    : isThinking
      ? 'thinking'
      : hasUserRequests
        ? 'answered'
        : 'idle';
  const visibleMessages = expanded || historyOpen ? messages : messages.slice(-2);

  const filteredHistory = historyItems.filter((item) => {
    const query = historyQuery.trim().toLocaleLowerCase();
    return !query || (item.title + ' ' + item.lastMessage).toLocaleLowerCase().includes(query);
  });

  const quickActions: Array<{
    label: string;
    prompt?: string;
    hub?: OsPillarId;
    subTarget?: string;
    scan?: boolean;
    historical?: boolean;
    settings?: string;
  }> = activeWorkspace === 'business_space' && activeSubTab === 'purchases'
    ? [
        { label: t('عکس فوری فاکتور خرید', 'Capture supplier invoice'), scan: true },
        { label: t('ساخت پیش‌نویس خرید', 'Prepare purchase draft'), prompt: t('برای خریدی که توضیح می‌دهم پیش‌نویس سند خرید بساز؛ فروشنده، کالا، تعداد و قیمت را از داده‌های معتبر تطبیق بده و هر مورد مبهم را سؤال کن.', 'Prepare a purchase draft from the details I provide. Match supplier, products, quantities and prices against verified records, and ask about anything unclear.') },
      ]
    : activeWorkspace === 'business_space' && activeSubTab === 'inventory'
      ? [
          { label: t('ثبت رسید کالا (GRN)', 'Post goods receipt (GRN)'), settings: 'enterprise' },
          { label: t('میز تحویل بین تیمی', 'Warehouse handoff desk'), hub: 'work_center', subTarget: 'pods' },
          { label: t('تحلیل کمبود و انقضا', 'Stock and expiry review'), prompt: t('موجودی زیر نقطه سفارش، بچ‌های نزدیک انقضا و اقلام دارای مغایرت را بر اساس داده قطعی انبار مرتب کن.', 'Review low-stock items, batches near expiry and stock discrepancies using verified inventory data.') },
        ]
      : activeWorkspace === 'business_space' && activeSubTab === 'sales'
        ? [
            { label: t('پیش‌فاکتور فروش', 'Prepare sales proforma'), prompt: t('برای مشتری و اقلامی که در ادامه می‌گویم پیش‌فاکتور فروش آماده کن؛ قبل از ساخت پیش‌نویس، نام مشتری و قیمت هر قلم را با اطلاعات بریس تطبیق بده.', 'Prepare a sales proforma for the customer and items I describe. Verify the customer and each item price against Beris before preparing the draft.') },
            { label: t('پیگیری مطالبات', 'Follow up receivables'), prompt: t('مشتریان بدهکار و مطالبات سررسیدگذشته را با اولویت پیگیری مرتب کن.', 'Prioritize overdue customer balances and receivables for follow-up.') },
          ]
        : activeWorkspace === 'business_space' && activeSubTab === 'accountant'
          ? [
              ...(onOpenHistoricalDocuments
                ? [{ label: t('بارگذاری دفاتر و اسناد برای تحلیل', 'Upload ledgers and documents'), historical: true }]
                : []),
              { label: t('بررسی مغایرت‌های مالی', 'Review financial discrepancies'), prompt: t('مغایرت‌های مالی، اسناد تکراری و موارد نیازمند تطبیق را با شواهد و مسیر سند گزارش کن؛ هیچ عددی را حدس نزن.', 'Review financial discrepancies, duplicate documents and reconciliation issues with evidence and source trace. Never guess any figures.') },
            ]
          : activeWorkspace === 'business_space' && activeSubTab === 'review'
            ? [
                { label: t('ارجاع سند خرید به انبار', 'Handoff purchase document to warehouse'), hub: 'work_center', subTarget: 'pods' },
                { label: t('بازبینی OCR و اسناد استخراج‌شده', 'Review OCR documents'), hub: 'work_center', subTarget: 'approvals' },
              ]
            : activeWorkspace === 'work_center' && activeSubTab === 'ocr'
              ? [
                { label: t('بازبینی اسناد استخراج‌شده', 'Review extracted documents'), hub: 'work_center', subTarget: 'approvals' },
                { label: t('ارجاع به انبار', 'Handoff to warehouse'), hub: 'work_center', subTarget: 'pods' },
              ]
            : [
                { label: t('خلاصه وضعیت امروز', 'Today’s business summary'), prompt: t('خلاصه وضعیت امروز کسب‌وکار، کارهای معوق و مهم‌ترین ریسک‌ها را با داده قطعی ارائه کن.', 'Summarize today’s business status, overdue work and key risks using verified data.') },
              ];

  const handleSaveDraft = async (message: InlineMessage, confirmNow: boolean) => {
    if (!message.preparedDraft || savingDraftId) return;
    setSavingDraftId(message.id);
    setError(null);
    try {
      await onSaveDraftFromAgent(message.preparedDraft, confirmNow);
      setMessages((current) => current.map((item) =>
        item.id === message.id ? { ...item, preparedDraft: undefined } : item
      ));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('ذخیره پیش‌نویس ناموفق بود.', 'Could not save the draft.'));
    } finally {
      setSavingDraftId(null);
    }
  };

  if (!open) return null;

  return (
    <section
      data-testid="ai-inline-conversation"
      data-phase={panelPhase}
      role="region"
      aria-busy={isThinking}
      aria-label={t('پاسخ شناور دستیار بریس', 'Beris floating assistant response')}
      className={
        'ai-inline-panel fixed inset-x-3 z-[34] mx-auto w-auto rounded-[24px] border border-[var(--border-hairline)] shadow-2xl overflow-hidden ' +
        (expanded || historyOpen
          ? 'ai-inline-panel-expanded bottom-[calc(4.75rem+4.5rem+env(safe-area-inset-bottom))] md:bottom-24 max-w-[900px]'
          : 'ai-inline-panel-compact bottom-[calc(4.75rem+4.5rem+env(safe-area-inset-bottom))] md:bottom-24 max-w-[720px]')
      }
    >
      <header className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-[var(--border-hairline)]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="ai-inline-status-mark" aria-hidden="true">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold text-[var(--text-primary)]">{t('دستیار بریس', 'Beris Assistant')}</div>
            <div className="text-[10px] text-[var(--text-secondary)] truncate">
              {busy ? t('در حال بررسی درخواست شما', 'Working on your request') : conversationTitle || t('پاسخ‌ها در همین گفتگو نمایش داده می‌شوند', 'Answers appear in this thread')}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setHistoryOpen((current) => !current);
              setExpanded(true);
              if (!historyOpen) void loadHistory();
            }}
            aria-label={t('تاریخچه گفتگوها', 'Conversation history')}
            className={'w-9 h-9 rounded-full flex items-center justify-center cursor-pointer ' + (historyOpen ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]' : 'hover:bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]')}
          >
            <History className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setHistoryOpen(false);
              setExpanded((current) => !current);
            }}
            aria-label={expanded ? t('جمع کردن گفتگو', 'Collapse conversation') : t('نمایش گفتگوی کامل', 'Expand conversation')}
            aria-expanded={expanded || historyOpen}
            className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
          >
            {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => void startNewConversation()}
            aria-label={t('گفتگوی جدید', 'New conversation')}
            disabled={busy || loadingConversation}
            className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenFullAssistant}
            aria-label={t('باز کردن محیط کامل دستیار', 'Open full assistant workspace')}
            className="h-9 px-2.5 sm:px-3 rounded-full hover:bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] items-center gap-1 text-[10px] font-semibold cursor-pointer flex"
          >
            {t('محیط کامل', 'Full view')}
            <ArrowUpLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('بستن گفتگو', 'Close conversation')}
            className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {historyOpen ? (
        <div className="ai-inline-history p-3 space-y-2" data-testid="ai-conversation-history">
          <input
            type="search"
            value={historyQuery}
            onChange={(event) => setHistoryQuery(event.target.value)}
            aria-label={t('جستجو در تاریخچه گفتگو', 'Search conversation history')}
            placeholder={t('جستجو در گفتگوهای قبلی…', 'Search previous conversations…')}
            className="w-full min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs outline-none focus:border-[var(--brand-primary)]/50"
          />
          {loadingHistory ? (
            <div className="py-5 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              {t('در حال بارگذاری تاریخچه…', 'Loading history…')}
            </div>
          ) : filteredHistory.length === 0 ? (
            <p className="py-5 text-center text-xs text-[var(--text-secondary)]">{t('گفتگوی قبلی پیدا نشد.', 'No previous conversations found.')}</p>
          ) : (
            <div className="max-h-[min(34vh,300px)] overflow-y-auto space-y-1.5">
              {filteredHistory.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={loadingConversation || busy}
                  onClick={() => void openConversation(item.id)}
                  className={'w-full rounded-xl px-3 py-2.5 text-start border transition-colors cursor-pointer ' + (item.id === conversationId ? 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/30' : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/25')}
                >
                  <span className="block text-xs font-semibold text-[var(--text-primary)] truncate">{item.title || t('گفتگوی بدون عنوان', 'Untitled conversation')}</span>
                  <span className="block mt-1 text-[10px] text-[var(--text-secondary)] line-clamp-2">{item.lastMessage}</span>
                  <span className="mt-1.5 flex items-center justify-between gap-2 text-[9px] text-[var(--text-secondary)]">
                    <span>{formatDate(item.updatedAtIso)}</span>
                    <span>{isEn ? formatNum(item.messageCount) + ' messages' : formatNum(item.messageCount) + ' پیام'}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {expanded && messages.length <= 1 && quickActions.length > 0 && (
            <div className="px-3.5 pt-3 flex flex-wrap gap-1.5" data-testid="ai-context-actions">
              {quickActions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  disabled={busy || loadingConversation}
                  onClick={() => {
                    if (action.prompt) void sendQuestion(action.prompt);
                    else if (action.scan) onTriggerScan();
                    else if (action.historical) onOpenHistoricalDocuments?.();
                    else if (action.hub) onNavigateHub(action.hub, action.subTarget);
                    else if (action.settings) onNavigate('settings', action.settings);
                  }}
                  className="min-h-[32px] px-2.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/35 text-[10px] text-[var(--text-primary)] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  {action.historical || action.scan ? <FileText className="w-3 h-3 text-[var(--brand-primary)]" /> : <Sparkles className="w-3 h-3 text-[var(--brand-primary)]" />}
                  {action.label}
                </button>
              ))}
            </div>
          )}
          <div
            ref={scrollRef}
            className={
              'ai-inline-thread overflow-y-auto px-3.5 py-3 space-y-3 ' +
              (expanded || historyOpen ? 'max-h-[min(62vh,620px)]' : 'max-h-[min(19vh,180px)]')
            }
          >
          {loadingConversation ? (
            <div className="space-y-3" data-testid="ai-inline-conversation-hydrating">
              {queuedQuestion && handledQuestionRef.current !== queuedQuestion.id && (
                <article className="flex justify-start" data-testid="ai-inline-pending-question">
                  <div className="max-w-[92%] min-w-0 rounded-2xl px-3.5 py-2.5 bg-[var(--brand-primary-soft)]/80 text-[var(--text-primary)]">
                    <div className="text-xs leading-relaxed whitespace-pre-wrap break-words">{queuedQuestion.text}</div>
                  </div>
                </article>
              )}
              <div
                className="py-3 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]"
                data-testid="ai-inline-conversation-hydration-status"
                role="status"
                aria-live="polite"
              >
                <Loader2 className="w-4 h-4 animate-spin" />
                {queuedQuestion && handledQuestionRef.current !== queuedQuestion.id
                  ? t('در حال آماده‌سازی پاسخ…', 'Preparing your response…')
                  : t('در حال بازیابی گفتگوی قبلی…', 'Restoring your last conversation…')}
              </div>
            </div>
          ) : visibleMessages.map((message) => (
            <article key={message.id} className={'flex ' + (message.role === 'user' ? 'justify-start' : 'justify-end')}>
              <div className={'max-w-[92%] min-w-0 rounded-2xl px-3.5 py-2.5 ' + (message.role === 'user' ? 'bg-[var(--brand-primary-soft)]/80 text-[var(--text-primary)]' : 'bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)]')}>
                <div className="text-xs leading-relaxed whitespace-pre-wrap break-words">{message.text}</div>
                {message.role === 'assistant' && message.providerName && (
                  <div className="mt-2 flex items-center flex-wrap gap-2 text-[9px] text-[var(--text-secondary)]">
                    <span>{message.providerName}</span>
                    {typeof message.processingMs === 'number' && (
                      <span className="inline-flex items-center gap-1">
                        <Clock3 className="w-3 h-3" />
                        {(Math.round(message.processingMs / 100) / 10).toFixed(1)}s
                      </span>
                    )}
                  </div>
                )}
                {message.role === 'assistant' && message.executionMetrics && (
                  <div data-testid="ai-execution-metrics" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-[var(--text-secondary)] tabular-nums">
                    <span data-testid="ai-model-execution-time">
                      {t('مدل ', 'Model ')}{(message.executionMetrics.modelExecutionMs / 1000).toFixed(1)}s
                    </span>
                    <span data-testid="ai-tool-execution-time">
                      {t('ابزارها ', 'Tools ')}{(message.executionMetrics.toolExecutionMs / 1000).toFixed(1)}s
                    </span>
                    <span data-testid="ai-model-roundtrips">{t('رفت‌وبرگشت مدل ', 'Model calls ')}{formatNum(message.executionMetrics.modelRoundTrips)}</span>
                    <span data-testid="ai-tool-calls">{t('فراخوانی ابزار ', 'Tool calls ')}{formatNum(message.executionMetrics.toolCalls)}</span>
                  </div>
                )}
                {message.toolsUsed && message.toolsUsed.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {message.toolsUsed.slice(0, 4).map((tool) => (
                      <span key={tool} className="px-2 py-1 rounded-full bg-[var(--bg-surface-muted)] text-[9px] text-[var(--text-secondary)]">{tool}</span>
                    ))}
                  </div>
                )}
                {message.suggestedActions && message.suggestedActions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {message.suggestedActions.map((action, index) => (
                      <button
                        key={message.id + '_action_' + index}
                        type="button"
                        onClick={() => {
                          onNavigate(action.targetSection, action.targetSubTab);
                          onClose();
                        }}
                        className="min-h-[32px] px-2.5 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {action.label}
                        <ArrowUpLeft className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                )}
                {message.preparedDraft && (
                  <div className="mt-3 rounded-xl border border-[var(--brand-primary)]/20 bg-[var(--brand-primary-soft)]/35 p-3 space-y-2.5" data-testid="ai-prepared-draft">
                    <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
                      <FileText className="w-4 h-4 text-[var(--brand-primary)]" />
                      {message.preparedDraft.docKind === 'quote'
                        ? t('پیش‌نویس پیش‌فاکتور', 'Proforma draft')
                        : message.preparedDraft.docKind === 'order'
                          ? t('پیش‌نویس سفارش', 'Order draft')
                          : t('پیش‌نویس فاکتور', 'Invoice draft')}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate">{message.preparedDraft.partyName}</span>
                      <span className="font-bold tabular-nums">{formatMoney(message.preparedDraft.grandTotalRial)}</span>
                    </div>
                    <div className="space-y-1">
                      {message.preparedDraft.lines.slice(0, 4).map((line, index) => (
                        <div key={message.id + '_line_' + index} className="flex justify-between gap-2 text-[10px] text-[var(--text-secondary)]">
                          <span className="truncate">{line.description} × {formatNum(line.qty)}</span>
                          <span className="shrink-0 tabular-nums">{formatMoney(line.qty * line.unitPriceRial)}</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={savingDraftId === message.id}
                        onClick={() => void handleSaveDraft(message, false)}
                        className="min-h-[34px] px-3 rounded-full bg-[var(--brand-primary)] text-white text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {savingDraftId === message.id ? t('در حال ذخیره…', 'Saving…') : t('ذخیره پیش‌نویس', 'Save draft')}
                      </button>
                      {message.preparedDraft.docKind === 'invoice' && (
                        <button
                          type="button"
                          disabled={savingDraftId === message.id}
                          onClick={() => void handleSaveDraft(message, true)}
                          className="min-h-[34px] px-3 rounded-full bg-[var(--bg-surface-muted)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3 h-3 inline-block me-1" />
                          {t('تأیید و ثبت فاکتور', 'Confirm invoice')}
                        </button>
                      )}
                    </div>
                    <p className="text-[9px] leading-relaxed text-[var(--text-secondary)]">
                      {t('مبالغ محاسباتی از موتور قطعی بریس می‌آیند؛ پیش‌فاکتور و سفارش بدون ثبت قطعی نگه داشته می‌شوند.', 'Totals come from Beris deterministic calculations. Quotes and orders remain drafts.')}
                    </p>
                  </div>
                )}
              </div>
            </article>
          ))}
          {isThinking && (
            <div className="flex justify-end" data-testid="ai-inline-response-loading" role="status" aria-live="polite">
              <div className="ai-inline-live-status inline-flex items-center gap-2 rounded-full px-3 py-2 text-[10px]">
                <span className="ai-inline-live-pulse" aria-hidden="true" />
                <span className="ai-inline-live-bars" aria-hidden="true"><i /><i /><i /></span>
                {busy || queuedDockRequestPending
                  ? t('در حال بررسی داده‌های مجاز و آماده‌سازی پاسخ…', 'Checking permitted data and preparing a response…')
                  : t('در حال بازیابی گفتگوی قبلی…', 'Restoring your last conversation…')}
              </div>
            </div>
          )}
          </div>
        </>
      )}

      {error && (
        <div role="alert" className="mx-3 mb-2 rounded-xl bg-[var(--status-danger)]/10 border border-[var(--status-danger)]/20 px-3 py-2 text-[10px] text-[var(--status-danger)]">{error}</div>
      )}

    </section>
  );
}
