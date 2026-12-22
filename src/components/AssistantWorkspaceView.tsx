import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Cpu,
  FileText,
  Mic,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { AiMemoryItem } from '../engine/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { HttpJsonError, safeReadJson } from '../lib/http.ts';
import { RequestScopeGuard } from '../lib/requestScopeGuard.ts';
import {
  type BrowserSpeechHandle,
  describeVoiceError,
  pickSupportedAudioMimeType,
  startBrowserSpeechRecognition,
} from '../lib/voiceInput.ts';
import type { BusinessSubTab, FinanceSubTab, NavSection, WorkspaceSnapshot } from '../types/workspace.ts';
import { AiCommandCenterPanel } from './ai/AiCommandCenterPanel.tsx';

export interface AgentDraftPreview {
  docKind: 'invoice' | 'quote' | 'proforma' | 'order';
  invoiceType: 'sale' | 'purchase' | 'sale_return' | 'purchase_return';
  partyId: string;
  partyName: string;
  issueDateIso: string;
  dueDateIso: string;
  lines: Array<{
    productId?: string;
    description: string;
    qty: number;
    unit: string;
    unitPriceRial: number;
  }>;
  grandTotalRial: number;
  notes?: string;
}

interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  providerName?: string;
  toolsUsed?: string[];
  preparedDraft?: AgentDraftPreview;
  suggestedActions?: Array<{
    label: string;
    targetSection: NavSection;
    targetSubTab?: string;
  }>;
}

interface AssistantWorkspaceViewProps {
  workspace: WorkspaceSnapshot;
  token: string;
  aiProviderMode: 'gemini' | 'local';
  aiStatus: {
    mode: 'online' | 'local';
    model: string;
    attemptedModel?: string;
    fallbackUsed: boolean;
    reason?: string;
  };
  onRefreshWorkspace: () => Promise<void>;
  onNavigate: (section: NavSection, subTab?: BusinessSubTab | FinanceSubTab | string) => void;
  onSaveDraftFromAgent: (draft: AgentDraftPreview, confirmNow: boolean) => Promise<void>;
  activeWorkspace?: string;
  activeSubTab?: string;
  onAiStatusChange?: (status: {
    mode: 'online' | 'local';
    model: string;
    attemptedModel?: string;
    fallbackUsed: boolean;
    reason?: string;
  }) => void;
}

export function AssistantWorkspaceView({
  workspace,
  token,
  aiProviderMode,
  aiStatus,
  onRefreshWorkspace,
  onNavigate,
  onSaveDraftFromAgent,
  activeWorkspace = 'ai_workforce',
  activeSubTab,
  onAiStatusChange,
}: AssistantWorkspaceViewProps) {
  const { lang, t, formatMoney, formatDate } = useI18n();
  const [workspaceTab, setWorkspaceTab] = useState<'command_center' | 'chat_memory'>('command_center');
  const [messages, setMessages] = useState<AgentMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text:
        lang === 'en'
          ? `Hello! I am your AI Business Agent for ${workspace.business.name}. I inspect your live ledger, inventory, batches, and checks using verified backend tools—never guessing numbers.`
          : `سلام! من دستیار هوشمند کسب‌وکار «${workspace.business.name}» هستم. مستقیماً به دفتر کل، انبار، بچ‌ها و چک‌های شما دسترسی دارم و فقط با اعداد قطعی سیستم پاسخ می‌دهم و پیش‌نویس آماده می‌کنم.`,
      suggestedActions: [
        { label: t('نمای کلی خانه', 'Home Overview'), targetSection: 'home' },
        { label: t('گزارش‌های تحلیلی', 'Analytics & Simulator'), targetSection: 'analytics' },
      ],
    },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversationLoading, setConversationLoading] = useState(true);
  const [recording, setRecording] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const speechRef = useRef<BrowserSpeechHandle | null>(null);
  const requestScopeGuardRef = useRef(new RequestScopeGuard());

  // Business Memory composer
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memScope, setMemScope] = useState<AiMemoryItem['scope']>('business');
  const [memBusy, setMemBusy] = useState(false);


  useEffect(() => {
    const scopeToken = requestScopeGuardRef.current.begin();
    let active = true;
    setBusy(false);
    setInput('');
    setRecording(false);
    setVoiceError(null);
    setMemTitle('');
    setMemContent('');
    setMemScope('business');
    setMemBusy(false);
    setConversationLoading(true);
    setConversationId(null);
    // Do not leave a previous tenant's transcript visible while the next scope loads.
    setMessages([{
      id: 'welcome',
      role: 'assistant',
      text: lang === 'en'
        ? `Hello! I am your AI Business Agent for ${workspace.business.name}. I inspect only verified data available to your role.`
        : `سلام! من دستیار هوشمند کسب‌وکار «${workspace.business.name}» هستم. فقط داده‌های معتبر و مجاز نقش شما را بررسی می‌کنم.`,
      suggestedActions: [
        { label: t('نمای کلی خانه', 'Home Overview'), targetSection: 'home' },
        { label: t('گزارش‌های تحلیلی', 'Analytics & Simulator'), targetSection: 'analytics' },
      ],
    }]);
    void fetch('/api/ai/advisor/conversation/latest', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((response) => safeReadJson<{
        conversation: null | {
          id: string;
          messages: Array<{
            id: string;
            role: 'user' | 'assistant';
            content: string;
            providerName: string;
            suggestedActions: AgentMessage['suggestedActions'];
            responseMetadata?: Record<string, unknown>;
          }>;
        };
      }>(response, 'بازیابی گفتگوی دستیار ناموفق بود'))
      .then(({ conversation }) => {
        if (!active) return;
        setConversationId(conversation?.id ?? null);
        if (conversation?.messages?.length) {
          setMessages(conversation.messages.map((message) => {
            const metadata = message.responseMetadata ?? {};
            return {
              id: message.id,
              role: message.role,
              text: message.content,
              providerName: message.providerName || undefined,
              suggestedActions: message.suggestedActions,
              toolsUsed: Array.isArray(metadata.toolsUsed)
                ? metadata.toolsUsed.filter((item): item is string => typeof item === 'string').slice(0, 20)
                : undefined,
              preparedDraft: metadata.preparedDraft && typeof metadata.preparedDraft === 'object'
                ? metadata.preparedDraft as AgentDraftPreview
                : undefined,
            };
          }));
        }
      })
      .catch(() => {
        if (active && requestScopeGuardRef.current.isCurrent(scopeToken)) setConversationId(null);
      })
      .finally(() => {
        if (active && requestScopeGuardRef.current.isCurrent(scopeToken)) setConversationLoading(false);
      });
    return () => {
      active = false;
      if (requestScopeGuardRef.current.isCurrent(scopeToken)) requestScopeGuardRef.current.invalidate();
      const recorder = recorderRef.current;
      if (recorder) {
        recorder.onstop = null;
        if (recorder.state !== 'inactive') recorder.stop();
        recorderRef.current = null;
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      speechRef.current?.stop();
      speechRef.current = null;
    };
  }, [token, workspace.business.id, lang]);

  const sendQuestion = async (questionText: string, expectedScopeToken?: number) => {
    const q = questionText.trim();
    if (!q || busy || conversationLoading) return;
    const scopeToken = expectedScopeToken ?? requestScopeGuardRef.current.capture();
    if (!requestScopeGuardRef.current.isCurrent(scopeToken)) return;

    const userMsg: AgentMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setBusy(true);

    try {
      const requestId = `beris_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const res = await fetch('/api/ai/advisor', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          question: q,
          conversationId,
          requestId,
          uiContext: { activeWorkspace, activeSubTab },
          providerMode: aiProviderMode,
          lang,
        }),
      });
      const data = await safeReadJson<{
        conversationId: string;
        answer: {
          providerName: string;
          reply: string;
          suggestedActions?: AgentMessage['suggestedActions'];
        };
        aiStatus?: AssistantWorkspaceViewProps['aiStatus'];
        toolsUsed?: string[];
        preparedDraft?: AgentDraftPreview;
        memorySaved?: unknown;
      }>(res, 'خطای دستیار');
      if (!requestScopeGuardRef.current.isCurrent(scopeToken)) return;

      setConversationId(data.conversationId);
      const ag = data.answer;
      if (data.aiStatus && onAiStatusChange) {
        onAiStatusChange(data.aiStatus);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: ag.reply,
          providerName: ag.providerName,
          toolsUsed: data.toolsUsed,
          preparedDraft: data.preparedDraft,
          suggestedActions: ag.suggestedActions,
        },
      ]);
      if (data.memorySaved) {
        await onRefreshWorkspace();
      }
    } catch (err) {
      if (!requestScopeGuardRef.current.isCurrent(scopeToken)) return;
      if (err instanceof HttpJsonError && err.payload && typeof err.payload === 'object' && 'aiStatus' in err.payload && onAiStatusChange) {
        onAiStatusChange((err.payload as { aiStatus: AssistantWorkspaceViewProps['aiStatus'] }).aiStatus);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : t('خطا در ارتباط با دستیار.', 'Error contacting agent.'),
        },
      ]);
    } finally {
      if (requestScopeGuardRef.current.isCurrent(scopeToken)) setBusy(false);
    }
  };


  const handleNewConversation = async () => {
    if (busy || conversationLoading) return;
    const scopeToken = requestScopeGuardRef.current.capture();
    setConversationLoading(true);
    try {
      const response = await fetch('/api/ai/advisor/conversation', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeReadJson<{ conversationId: string }>(response, 'ساخت گفتگوی جدید ناموفق بود');
      if (!requestScopeGuardRef.current.isCurrent(scopeToken)) return;
      setConversationId(data.conversationId);
      setMessages([{
        id: 'welcome',
        role: 'assistant',
        text: lang === 'en'
          ? `New conversation started for ${workspace.business.name}. I will use only verified business data available to your role.`
          : `گفتگوی تازه شروع شد. وضعیت «${workspace.business.name}» را با داده‌های معتبر و فقط در محدوده دسترسی شما بررسی می‌کنم.`,
        suggestedActions: [
          { label: t('نمای کلی خانه', 'Home Overview'), targetSection: 'home' },
          { label: t('گزارش‌های تحلیلی', 'Analytics & Simulator'), targetSection: 'analytics' },
        ],
      }]);
    } catch (error) {
      if (!requestScopeGuardRef.current.isCurrent(scopeToken)) return;
      setMessages((previous) => [...previous, {
        id: `conversation_error_${Date.now()}`,
        role: 'assistant',
        text: error instanceof Error ? error.message : t('ساخت گفتگوی جدید ناموفق بود.', 'Could not start a new conversation.'),
      }]);
    } finally {
      if (requestScopeGuardRef.current.isCurrent(scopeToken)) setConversationLoading(false);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim() || memBusy) return;
    const scopeToken = requestScopeGuardRef.current.capture();
    setMemBusy(true);
    try {
      const res = await fetch('/api/ai/memories', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: memTitle.trim(),
          content: memContent.trim(),
          scope: memScope,
        }),
      });
      if (!requestScopeGuardRef.current.isCurrent(scopeToken)) return;
      if (res.ok) {
        setMemTitle('');
        setMemContent('');
        await onRefreshWorkspace();
      }
    } finally {
      if (requestScopeGuardRef.current.isCurrent(scopeToken)) setMemBusy(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    const scopeToken = requestScopeGuardRef.current.capture();
    const res = await fetch(`/api/ai/memories/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok && requestScopeGuardRef.current.isCurrent(scopeToken)) {
      await onRefreshWorkspace();
    }
  };

  const handleToggleVoice = async () => {
    const voiceScopeToken = requestScopeGuardRef.current.capture();
    setVoiceError(null);
    if (recording) {
      if (recorderRef.current) {
        recorderRef.current.stop();
      } else if (speechRef.current) {
        speechRef.current.stop();
        speechRef.current = null;
      }
      setRecording(false);
      return;
    }

    if (
      aiProviderMode !== 'local' &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== 'undefined'
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const mime = pickSupportedAudioMimeType();
        const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        const resolvedMime = mime || recorder.mimeType || 'audio/webm';
        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = async () => {
          streamRef.current?.getTracks().forEach((tr) => tr.stop());
          streamRef.current = null;
          recorderRef.current = null;
          const blob = new Blob(chunks, { type: resolvedMime });
          if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
          if (blob.size < 200) {
            setVoiceError(t('صدایی ضبط نشد؛ لطفاً هنگام صحبت کمی بیشتر صبر کنید.', 'No audio captured; please speak slightly longer.'));
            return;
          }
          setBusy(true);
          try {
            const audioDataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(new Error('خطا در خواندن فایل صوتی'));
              reader.readAsDataURL(blob);
            });
            if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
            const res = await fetch('/api/ai/transcribe-command', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ audioDataUrl, providerMode: aiProviderMode, lang }),
            });
            const data = await safeReadJson<{
              transcript?: string;
              aiStatus?: AssistantWorkspaceViewProps['aiStatus'];
            }>(res, 'تبدیل صدا انجام نشد');
            if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
            if (data.aiStatus && onAiStatusChange) {
              onAiStatusChange(data.aiStatus);
            }
            if (data.transcript) {
              setBusy(false);
              await sendQuestion(data.transcript, voiceScopeToken);
              return;
            }
          } catch (err) {
            if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
            if (err instanceof HttpJsonError && err.payload && typeof err.payload === 'object' && 'aiStatus' in err.payload && onAiStatusChange) {
              onAiStatusChange((err.payload as { aiStatus: AssistantWorkspaceViewProps['aiStatus'] }).aiStatus);
            }
            setVoiceError(err instanceof Error ? err.message : t('خطا در تبدیل صوت به متن', 'Voice transcription failed'));
          } finally {
            if (requestScopeGuardRef.current.isCurrent(voiceScopeToken)) setBusy(false);
          }
        };
        recorderRef.current = recorder;
        recorder.start();
        setRecording(true);
        return;
      } catch (err) {
        if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
        streamRef.current?.getTracks().forEach((tr) => tr.stop());
        streamRef.current = null;
        const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setVoiceError(describeVoiceError(err, lang));
          return;
        }
        // Fallback to browser SpeechRecognition if MediaRecorder setup fails
      }
    }

    if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
    setRecording(true);
    const handle = startBrowserSpeechRecognition({
      lang,
      onTranscript: (transcript) => {
        if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
        setRecording(false);
        speechRef.current = null;
        sendQuestion(transcript, voiceScopeToken);
      },
      onError: (msg) => {
        if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
        setRecording(false);
        speechRef.current = null;
        setVoiceError(msg);
      },
      onEnd: () => {
        if (!requestScopeGuardRef.current.isCurrent(voiceScopeToken)) return;
        setRecording(false);
        speechRef.current = null;
      },
    });
    if (!handle) {
      setRecording(false);
    } else {
      speechRef.current = handle;
    }
  };

  const quickPrompts =
    lang === 'en'
      ? [
          'Scan the business for anomalies, overdue debt, and expiring batches',
          'Summarize current cash, operating profit, and 30-day forecast',
          'Which products are below reorder point?',
          'Remember: never approve credit sales above 20M Toman without a check',
        ]
      : [
          'کل کسب‌وکار را برای ناهنجاری، بدهی معوق و انقضا بررسی کن',
          'وضعیت نقدینگی، سود عملیاتی و پیش‌بینی ۳۰ روزه را بده',
          'کدام کالاها زیر نقطه سفارش هستند؟',
          'به خاطر بسپار فروش نسیه بالای ۲۰ میلیون بدون چک ثبت نشود',
        ];

  return (
    <div className="space-y-4 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center p-1 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => setWorkspaceTab('command_center')}
            className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              workspaceTab === 'command_center'
                ? 'bg-[var(--brand-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t('مرکز فرمان عملیاتی AI', 'AI Command Center')}
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceTab('chat_memory')}
            className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              workspaceTab === 'chat_memory'
                ? 'bg-[var(--brand-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t('گفتگو و حافظه کسب‌وکار', 'Chat & Business Memory')}
          </button>
        </div>
      </div>

      {workspaceTab === 'command_center' ? (
        <AiCommandCenterPanel
          token={token}
          aiProviderMode={aiProviderMode}
          activeWorkspace={activeWorkspace}
          activeSubTab={activeSubTab}
          userRole={workspace.activeUserPolicy?.role ?? 'salesperson'}
          onRefreshWorkspace={onRefreshWorkspace}
          onNavigate={onNavigate}
        />
      ) : (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Main Conversational Agent Workspace */}
      <section className="lg:col-span-8 soft-card flex flex-col min-h-[600px] max-h-[78vh]">
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base font-bold">
                {t('مرکز فرماندهی دستیار هوشمند (AI Agent)', 'AI Business Command Center')}
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">
                {t(
                  'اجرای ابزارهای قطعی روی پایگاه داده، تهیه پیش‌نویس با تأیید شما، و حافظه اختصاصی',
                  'Tool-calling agent over verified accounting & inventory engines'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleNewConversation()}
            disabled={busy || conversationLoading}
            className="min-h-[34px] px-3 rounded-xl border border-[var(--border-hairline)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('گفتگوی جدید', 'New chat')}
          </button>
          <span
            title={aiStatus.reason || aiStatus.model}
            className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full ${
              aiStatus.mode === 'online' && !aiStatus.fallbackUsed
                ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                : 'bg-[var(--brand-gold-soft)] text-[var(--brand-gold)]'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>
              {aiStatus.mode === 'online' && !aiStatus.fallbackUsed
                ? `${t('آنلاین', 'Online')} · ${aiStatus.model}`
                : aiStatus.fallbackUsed
                  ? `${t('محلی (بازگشت از', 'Local (fallback from')} ${aiStatus.attemptedModel || 'gemini'}${t(')', ')')}`
                  : `${t('محلی', 'Local')} · ${aiStatus.model}`}
            </span>
          </span>
        </div>

        {/* Quick prompts */}
        <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex flex-wrap gap-1.5 bg-[var(--bg-canvas)]/40">
          {quickPrompts.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => sendQuestion(p)}
              className="text-xs px-3 py-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
            >
              {p}
            </button>
          ))}
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {conversationLoading && (
            <div className="text-xs text-[var(--text-secondary)] animate-pulse px-2" role="status">
              {t('در حال بازیابی گفتگوی قبلی…', 'Restoring previous conversation…')}
            </div>
          )}
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-[var(--brand-primary)] text-white'
                    : 'bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)]'
                }`}
              >
                <div className="whitespace-pre-line">{m.text}</div>

                {m.toolsUsed && m.toolsUsed.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                    <Wrench className="w-3 h-3 text-[var(--brand-primary)]" />
                    <span>{t('ابزارهای اجراشده:', 'Verified tools:')}</span>
                    {m.toolsUsed.map((tool) => (
                      <code
                        key={tool}
                        className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                      >
                        {tool}
                      </code>
                    ))}
                  </div>
                )}

                {m.preparedDraft && (
                  <div className="mt-3 p-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--brand-primary)]/30 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold flex items-center gap-1.5 text-[var(--brand-primary)]">
                        <FileText className="w-4 h-4" />
                        {t('پیش‌نویس آماده تأیید', 'Draft Ready for Approval')} ({m.preparedDraft.docKind})
                      </span>
                      <span className="text-xs font-bold tabular-nums">
                        {formatMoney(m.preparedDraft.grandTotalRial)}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {m.preparedDraft.partyName} · {m.preparedDraft.lines.map((l) => `${l.qty} ${l.unit} ${l.description}`).join('، ')}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSaveDraftFromAgent(m.preparedDraft!, false)}
                        className="px-4 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t('ایجاد پیش‌نویس در سیستم (بدون ثبت قطعی)', 'Create Draft Only')}</span>
                      </button>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {t(
                          'ثبت نهایی فقط پس از بازبینی انسانی در ماژول فروش/خرید انجام می‌شود.',
                          'Final posting requires human review inside Sales/Purchases.'
                        )}
                      </span>
                    </div>
                  </div>
                )}

                {m.suggestedActions && m.suggestedActions.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {m.suggestedActions.map((act) => (
                      <button
                        key={act.label}
                        type="button"
                        onClick={() => onNavigate(act.targetSection, act.targetSubTab)}
                        className="text-xs px-3 py-1 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-medium cursor-pointer"
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {m.providerName && (
                <span className="text-[10px] text-[var(--text-secondary)] mt-1 px-1">
                  {m.providerName}
                </span>
              )}
            </div>
          ))}
          {busy && (
            <div className="text-xs text-[var(--text-secondary)] animate-pulse px-2">
              {t('دستیار در حال اجرای ابزارها و بررسی داده‌های قطعی است…', 'Agent is querying verified tools…')}
            </div>
          )}
        </div>

        {/* Input */}
        {voiceError && (
          <div className="mx-4 mt-2 px-3 py-2 rounded-xl bg-[var(--brand-gold-soft)] text-[var(--status-danger)] text-xs flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{voiceError}</span>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion(input);
          }}
          className="p-4 border-t border-[var(--border-hairline)] flex items-center gap-2"
        >
          <button
            type="button"
            onClick={handleToggleVoice}
            aria-label={recording ? t('توقف ضبط صدا', 'Stop recording') : t('ورودی صوتی', 'Voice input')}
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
              recording
                ? 'bg-[var(--status-danger)] text-white animate-pulse'
                : 'bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--brand-primary)] hover:border-[var(--brand-primary)]'
            }`}
          >
            {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <input
            type="text"
            value={input}
            disabled={conversationLoading}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              recording
                ? t('در حال ضبط صدا… برای ارسال دوباره دکمه توقف را بزنید', 'Recording… tap stop to transcribe')
                : t(
                    'سؤال مالی بپرسید، گزارش بخواهید، یا دستور ساخت پیش‌فاکتور بدهید…',
                    'Ask about cashflow, overdue customers, inventory, or draft an order…'
                  )
            }
            className="flex-1 h-11 px-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--brand-primary)]"
          />
          <button
            type="submit"
            disabled={busy || conversationLoading || !input.trim()}
            className="h-11 px-5 rounded-2xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-medium flex items-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">{t('ارسال', 'Send')}</span>
          </button>
        </form>
      </section>

      {/* Right Column: Editable Business Memory */}
      <aside className="lg:col-span-4 space-y-4">
        <div className="soft-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-[var(--brand-primary)]" />
              <h2 className="text-sm font-bold">{t('حافظه اختصاصی کسب‌وکار', 'Business Memory')}</h2>
            </div>
            <span className="text-[11px] text-[var(--text-secondary)]">
              {workspace.aiMemories.length} {t('قانون', 'rules')}
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {t(
              'قوانین قیمت‌گذاری، سقف اعتبار، ترجیحات تامین‌کنندگان و اصول عملیاتی که دستیار همیشه در نظر می‌گیرد.',
              'Tenant-isolated pricing rules, credit policies, and operational preferences used by the AI Agent.'
            )}
          </p>

          <form onSubmit={handleAddMemory} className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={memTitle}
                onChange={(e) => setMemTitle(e.target.value)}
                placeholder={t('عنوان قانون', 'Rule title')}
                className="col-span-2 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              />
              <select
                value={memScope}
                onChange={(e) => setMemScope(e.target.value as AiMemoryItem['scope'])}
                className="px-2 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              >
                <option value="business">{t('عمومی', 'General')}</option>
                <option value="pricing">{t('قیمت', 'Pricing')}</option>
                <option value="inventory">{t('انبار', 'Inventory')}</option>
                <option value="customer">{t('مشتری', 'Customer')}</option>
                <option value="policy">{t('سیاست', 'Policy')}</option>
              </select>
            </div>
            <textarea
              rows={2}
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              placeholder={t('متن قانون یا یادداشت برای دستیار…', 'Policy or operational note…')}
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
            />
            <button
              type="submit"
              disabled={memBusy || !memTitle.trim() || !memContent.trim()}
              className="w-full py-2 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('افزودن به حافظه', 'Save Memory')}</span>
            </button>
          </form>

          <div className="space-y-2 max-h-72 overflow-y-auto pt-2">
            {workspace.aiMemories.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)] py-3 text-center">
                {t('هنوز قانونی ثبت نشده است.', 'No business memories saved yet.')}
              </div>
            ) : (
              workspace.aiMemories.map((mem) => (
                <div
                  key={mem.id}
                  className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold truncate">{mem.title}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteMemory(mem.id)}
                      aria-label={t('حذف حافظه', 'Delete memory')}
                      className="text-[var(--text-secondary)] hover:text-[var(--status-danger)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{mem.content}</p>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    {mem.scope} · {formatDate(mem.updatedAt)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="soft-card p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--status-warning)]">
            <AlertTriangle className="w-4 h-4" />
            <span>{t('تضمین حسابرسی و کنترل انسانی', 'Human-in-the-Loop Safety')}</span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {t(
              'دستیار هرگز عدد حسابداری محاسبه نمی‌کند و بدون تأیید شما فاکتور قطعی یا چک ثبت نمی‌نماید.',
              'The AI Agent never computes accounting totals and never posts confirmed invoices or payments without explicit approval.'
            )}
          </p>
        </div>
      </aside>

      <div className="lg:col-span-12 soft-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[var(--text-secondary)]">
          {t(
            'غرفه‌های همکاری و تحویل بین‌نقشی در بخش واحد «غرفه‌های همکاری» همین ستون مدیریت می‌شوند.',
            'Cross-role Work Pods and handoffs live in the single Work Pods board inside Workflow.'
          )}
        </div>
        <button
          type="button"
          onClick={() => onNavigate('business', 'pods')}
          className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          {t('باز کردن غرفه‌های همکاری ←', 'Open Work Pods →')}
        </button>
      </div>
    </div>
      )}
    </div>
  );
}
