import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Brain,
  Camera,
  CheckCircle2,
  CreditCard,
  MessageSquareText,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { computeLiquiditySummary, computePartyBalances, computeProfitAndLoss, getCheckReminderStage } from '../engine/accounting.ts';
import { todayIsoDate } from '../engine/jalali.ts';
import { formatToman } from '../engine/money.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { parseNaturalPolicyCommand } from '../engine/policies.ts';
import type { UserPolicy } from '../engine/osContracts.ts';
import type { WorkspaceSnapshot } from '../types/workspace.ts';

export interface AdvisorSuggestedAction {
  label: string;
  targetSection: string;
  targetSubTab?: string;
}

export interface AdvisorConversationTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AdvisorPersonalMemory {
  id: string;
  memoryType: 'preference' | 'workflow' | 'role_context';
  title: string;
  content: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PersistedAdvisorConversation {
  id: string;
  title: string;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    providerName: string;
    suggestedActions: AdvisorSuggestedAction[];
    createdAtIso: string;
  }>;
}

export interface AdvisorMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  providerName?: string;
  suggestedActions?: AdvisorSuggestedAction[];
}

interface AiAdvisorDrawerProps {
  open: boolean;
  workspace: WorkspaceSnapshot;
  onClose: () => void;
  onAskAdvisor: (
    question: string,
    history: AdvisorConversationTurn[],
    request: { conversationId?: string; requestId: string }
  ) => Promise<{
    conversationId: string;
    providerName: string;
    reply: string;
    suggestedActions: AdvisorSuggestedAction[];
  }>;
  onLoadLatestConversation: () => Promise<PersistedAdvisorConversation | null>;
  onLoadPersonalMemories: () => Promise<AdvisorPersonalMemory[]>;
  onDeletePersonalMemory: (memoryId: string) => Promise<void>;
  onRunCommand: (commandText: string) => Promise<void>;
  onNavigate: (section: string, subTab?: string) => void;
  onOpenQuickAction: (type: 'sale' | 'purchase' | 'check' | 'expense' | 'party' | 'settlement' | 'product') => void;
  onApplyUserPolicy?: (userId: string, patch: Partial<UserPolicy>, summaryFa: string) => Promise<void>;
}

const STARTER_PROMPTS = [
  'وضعیت امروز کسب‌وکار و سود چطوره؟',
  'کدوم مشتری‌ها الان بدهکارن و باید پیگیری بشن؟',
  'وضعیت چک‌ها و نقدینگی ۷ روز آینده چطوره؟',
  'سقف تایید فروشنده را ۵ میلیون تومان کن',
];

export function AiAdvisorDrawer({
  open,
  workspace,
  onClose,
  onAskAdvisor,
  onLoadLatestConversation,
  onLoadPersonalMemories,
  onDeletePersonalMemory,
  onRunCommand,
  onNavigate,
  onOpenQuickAction,
  onApplyUserPolicy,
}: AiAdvisorDrawerProps) {
  const [messages, setMessages] = useState<AdvisorMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [memoryPanelOpen, setMemoryPanelOpen] = useState(false);
  const [personalMemories, setPersonalMemories] = useState<AdvisorPersonalMemory[]>([]);
  const [loadingMemories, setLoadingMemories] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [deletingMemoryId, setDeletingMemoryId] = useState<string | null>(null);
  const loadConversationRef = useRef(onLoadLatestConversation);
  const loadMemoriesRef = useRef(onLoadPersonalMemories);
  const deleteMemoryRef = useRef(onDeletePersonalMemory);

  useEffect(() => {
    loadConversationRef.current = onLoadLatestConversation;
    loadMemoriesRef.current = onLoadPersonalMemories;
    deleteMemoryRef.current = onDeletePersonalMemory;
  }, [onLoadLatestConversation, onLoadPersonalMemories, onDeletePersonalMemory]);

  const refreshPersonalMemories = async () => {
    setLoadingMemories(true);
    setMemoryError(null);
    try {
      const memories = await loadMemoriesRef.current();
      setPersonalMemories(memories);
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : 'بارگذاری حافظه ناموفق بود.');
    } finally {
      setLoadingMemories(false);
    }
  };

  const toggleMemoryPanel = () => {
    const nextOpen = !memoryPanelOpen;
    setMemoryPanelOpen(nextOpen);
    if (nextOpen) void refreshPersonalMemories();
  };

  const removePersonalMemory = async (memoryId: string) => {
    setDeletingMemoryId(memoryId);
    setMemoryError(null);
    try {
      await deleteMemoryRef.current(memoryId);
      setPersonalMemories((current) => current.filter((item) => item.id !== memoryId));
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : 'حذف حافظه ناموفق بود.');
    } finally {
      setDeletingMemoryId(null);
    }
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingConversation(true);
    void loadConversationRef.current()
      .then((conversation) => {
        if (!active) return;
        setConversationId(conversation?.id ?? null);
        setMessages((conversation?.messages ?? []).map((message) => ({
          id: message.id,
          sender: message.role,
          text: message.content,
          providerName: message.providerName || undefined,
          suggestedActions: message.suggestedActions,
        })));
      })
      .catch(() => {
        if (!active) return;
        setConversationId(null);
        setMessages([]);
      })
      .finally(() => {
        if (active) setLoadingConversation(false);
      });
    return () => { active = false; };
  }, [open]);

  const startNewConversation = () => {
    if (busy) return;
    setConversationId(null);
    setMessages([]);
    setInput('');
  };

  const today = todayIsoDate();
  const liquidity = computeLiquiditySummary(workspace.journalEntries, workspace.invoices, workspace.checks, today);
  const pnl = computeProfitAndLoss(workspace.journalEntries);
  const balances = computePartyBalances(
    workspace.parties,
    workspace.invoices,
    workspace.checks,
    workspace.journalEntries,
    today
  );
  const lowStock = workspace.products.filter((p) => p.stockQty <= p.minStockThreshold);
  const dueChecks = workspace.checks.filter(
    (c) => (c.status === 'in_flow' || c.status === 'deposited') && getCheckReminderStage(c.dueDateIso, today) !== null
  );
  const pendingReviews = workspace.reviewQueue.filter((r) => r.status === 'pending').length;

  const sendQuestion = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    const userMsg: AdvisorMessage = { id: `u_${Date.now()}`, sender: 'user', text };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setBusy(true);
    try {
      const history = messages.slice(-8).map((message) => ({
        role: message.sender === 'user' ? 'user' as const : 'assistant' as const,
        text: message.text,
      }));
      const requestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : 'req_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
      const answer = await onAskAdvisor(text, history, {
        conversationId: conversationId ?? undefined,
        requestId,
      });
      setConversationId(answer.conversationId);
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          sender: 'assistant',
          text: answer.reply,
          providerName: answer.providerName,
          suggestedActions: answer.suggestedActions,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          sender: 'assistant',
          text: err instanceof Error ? err.message : 'خطا در ارتباط با دستیار.',
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50"
          />
          <motion.aside
            initial={{ x: -380, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -380, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            aria-label="دستیار هوشمند و ناظر کسب‌وکار"
            className="fixed top-0 left-0 bottom-0 w-full max-w-[430px] z-50 frosted-surface border-r border-[var(--border-hairline)] flex flex-col shadow-2xl"
          >
            {/* Header */}
            <div className="p-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 girih-subtle-bg">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[var(--brand-primary)] text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm truncate">دستیار هوشمند کسب‌وکار</div>
                  <div className="text-[11px] text-[var(--text-secondary)] truncate">
                    اعداد از موتور قطعی · هیچ عددی حدس زده نمی‌شود
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={toggleMemoryPanel}
                  aria-label="حافظه شخصی من"
                  aria-expanded={memoryPanelOpen}
                  title="حافظه شخصی من"
                  className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer ${memoryPanelOpen ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]' : 'hover:bg-[var(--bg-surface-muted)]'}`}
                >
                  <Brain className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={startNewConversation}
                  disabled={busy || loadingConversation}
                  aria-label="گفتگوی جدید"
                  title="گفتگوی جدید"
                  className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer disabled:opacity-40"
                >
                  <Plus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="بستن دستیار"
                className="w-9 h-9 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
              >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {memoryPanelOpen && (
              <section
                aria-label="حافظه شخصی من"
                className="p-4 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/80 space-y-3 max-h-[34vh] overflow-y-auto"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold">حافظه شخصی من</p>
                    <p className="text-[10px] text-[var(--text-secondary)] mt-0.5">
                      فقط برای حساب خودت · حداکثر ۱۰۰ مورد
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void refreshPersonalMemories()}
                    disabled={loadingMemories}
                    className="text-[10px] px-2.5 py-1.5 rounded-lg border border-[var(--border-hairline)] hover:bg-[var(--bg-surface)] disabled:opacity-50"
                  >
                    تازه‌سازی
                  </button>
                </div>
                {loadingMemories ? (
                  <p role="status" className="text-xs text-[var(--text-secondary)]">در حال بارگذاری حافظه…</p>
                ) : memoryError ? (
                  <p role="alert" className="text-xs text-[var(--status-danger)]">{memoryError}</p>
                ) : personalMemories.length === 0 ? (
                  <p className="text-xs leading-5 text-[var(--text-secondary)]">
                    هنوز موردی ذخیره نشده است. در گفتگو صریحاً بگو «این را به خاطر بسپار».
                  </p>
                ) : (
                  <div className="space-y-2">
                    {personalMemories.map((memory) => (
                      <article key={memory.id} className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold break-words">{memory.title}</p>
                            <p className="text-[9px] text-[var(--text-secondary)]">
                              {memory.memoryType === 'workflow' ? 'روش کار' : memory.memoryType === 'role_context' ? 'زمینه نقش' : 'ترجیح شخصی'}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={`حذف حافظه ${memory.title}`}
                            onClick={() => void removePersonalMemory(memory.id)}
                            disabled={deletingMemoryId === memory.id}
                            className="w-8 h-8 rounded-lg text-[var(--status-danger)] hover:bg-[var(--bg-canvas)] flex items-center justify-center shrink-0 disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-[11px] leading-5 text-[var(--text-secondary)] whitespace-pre-wrap break-words">{memory.content}</p>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Live AI Supervisor Snapshot */}
            <div className="p-4 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 space-y-2.5">
              <div className="text-xs font-semibold text-[var(--text-secondary)]">پایش خودکار الان ({workspace.business.name})</div>
              <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div className="p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                  <div className="text-[11px] text-[var(--text-secondary)]">نقد و بانک</div>
                  <div className="font-bold text-[var(--brand-primary)] mt-0.5">{formatToman(liquidity.totalLiquidRial)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                  <div className="text-[11px] text-[var(--text-secondary)]">سود عملیاتی</div>
                  <div className="font-bold mt-0.5">{formatToman(pnl.operatingProfitRial)}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-success)]" />
                  {toPersianDigits(balances.filter((b) => b.netReceivableRial > 0).length)} بدهکار
                </span>
                <span>·</span>
                <span>{toPersianDigits(dueChecks.length)} چک سررسید نزدیک</span>
                <span>·</span>
                <span>{toPersianDigits(lowStock.length)} کمبود انبار</span>
                {pendingReviews > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-[var(--brand-gold)] font-semibold">
                      {toPersianDigits(pendingReviews)} صف عکس
                    </span>
                  </>
                )}
              </div>

              {/* Quick One-Tap Workflows */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigate('review');
                  }}
                  className="px-3 py-1.5 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>عکس فاکتور</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenQuickAction('check');
                  }}
                  className="px-3 py-1.5 rounded-full bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>ثبت چک</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenQuickAction('settlement');
                  }}
                  className="px-3 py-1.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[11px] font-medium cursor-pointer"
                >
                  دریافت / پرداخت وجه
                </button>
              </div>
            </div>

            {/* Chat Feed */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {messages.length === 0 ? (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] text-sm leading-relaxed">
                    سلام! هر سؤالی درباره فروش، بدهی مشتری‌ها، چک‌ها، سود و زیان یا سفارش کالا دارید به زبان ساده بپرسید یا از گزینه‌های آماده زیر انتخاب کنید:
                  </div>
                  <div className="space-y-2">
                    {STARTER_PROMPTS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => sendQuestion(p)}
                        className="w-full text-right p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <MessageSquareText className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                          <span>{p}</span>
                        </span>
                        <ArrowLeft className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.sender === 'user' ? 'items-start' : 'items-end'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        m.sender === 'user'
                          ? 'bg-[var(--brand-primary)] text-white'
                          : 'bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)]'
                      }`}
                    >
                      {m.text}
                      {m.providerName && (
                        <div className="text-[10px] text-[var(--text-secondary)] mt-1.5">
                          {m.providerName}
                        </div>
                      )}
                      {m.suggestedActions && m.suggestedActions.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-2.5">
                          {m.suggestedActions.map((act) => (
                            <button
                              key={act.label}
                              type="button"
                              onClick={() => {
                                onClose();
                                onNavigate(act.targetSection, act.targetSubTab);
                              }}
                              className="px-3 py-1 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>{act.label}</span>
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}

              {loadingConversation && (
                <div className="text-xs text-[var(--text-secondary)] px-2">در حال بازیابی گفتگوی قبلی…</div>
              )}
              {busy && (
                <div className="text-xs text-[var(--text-secondary)] px-2">دستیار در حال بررسی آمارهای قطعی است...</div>
              )}
            </div>

            {/* Footer Input */}
            <div className="p-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendQuestion(input);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="از وضعیت کار بپرسید یا دستور ثبت بنویسید…"
                  className="flex-1 h-10 px-3.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--brand-primary)]"
                />
                <button
                  type="submit"
                  disabled={busy || !input.trim()}
                  className="w-10 h-10 rounded-full bg-[var(--brand-primary)] text-white flex items-center justify-center disabled:opacity-50 shrink-0 cursor-pointer"
                  aria-label="ارسال سؤال به دستیار"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
              {onApplyUserPolicy &&
                input.trim().length > 5 &&
                (() => {
                  const parsed = parseNaturalPolicyCommand(
                    input.trim(),
                    workspace.userPolicies ?? [],
                    workspace.warehouses
                  );
                  if (!parsed) return null;
                  return (
                    <button
                      type="button"
                      onClick={async () => {
                        setInput('');
                        onClose();
                        await onApplyUserPolicy(parsed.userId, parsed.patch, parsed.summaryFa);
                      }}
                      className="w-full py-2 px-3 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[11px] font-semibold cursor-pointer text-start"
                    >
                      اعمال سیاست: {parsed.summaryFa}
                    </button>
                  );
                })()}
              {input.trim().length > 4 && (
                <button
                  type="button"
                  onClick={async () => {
                    const txt = input.trim();
                    setInput('');
                    onClose();
                    await onRunCommand(txt);
                  }}
                  className="w-full py-1.5 rounded-lg bg-[var(--brand-gold-soft)] text-[var(--brand-gold)] text-[11px] font-medium cursor-pointer"
                >
                  تبدیل این جمله به پیش‌نویس فاکتور / هزینه ←
                </button>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
