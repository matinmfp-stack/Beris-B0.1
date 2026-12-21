import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  Lock,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { jalaliDateLabel } from '../../engine/jalali.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { createIdempotencyKey, fetchApiJson, mutateApiJson } from '../../lib/apiClient.ts';
import type { AiMission } from '../../types/workCenter.ts';
import type { NavSection } from '../../types/workspace.ts';

type UiCommandState =
  | 'idle'
  | 'understanding'
  | 'need_clarification'
  | 'planning'
  | 'preview'
  | 'awaiting_approval'
  | 'executing'
  | 'verifying'
  | 'completed'
  | 'cancelled'
  | 'failed';

interface PlanStep {
  stepId: string;
  operation: string;
  toolRef: string;
  titleFa: string;
  status: string;
  riskLevel: number;
  permissionCheck: {
    allowed: boolean;
    reasonFa: string;
    requiredPermission: string;
  };
}

interface EditableField {
  key: string;
  labelFa: string;
  type: 'text' | 'textarea' | 'select' | 'date' | 'number';
  value: string | number;
  required?: boolean;
  options?: Array<{ value: string; labelFa: string }>;
}

interface CommandDraftPreview {
  kind: 'task_draft' | 'handoff_draft' | 'purchase_request_draft';
  titleFa: string;
  confirmButtonLabelFa: string;
  cancelButtonLabelFa: string;
  warningFa?: string;
  editableFields: EditableField[];
  summary: Record<string, unknown>;
}

interface CommandPlanResult {
  missionId: string | null;
  state: UiCommandState;
  replyFa: string;
  clarifyingQuestion?: string;
  requiresApproval: boolean;
  providerMode: 'online' | 'local';
  modelId: string;
  latencyMs: number;
  fallbackUsed: boolean;
  warnings: string[];
  plan: PlanStep[];
  preview?: CommandDraftPreview;
  readResult?: {
    toolId: string;
    titleFa: string;
    summaryFa: string;
    data: Record<string, unknown>;
  };
}

interface ObservabilitySummary {
  windowLabelFa: string;
  totalEvents: number;
  totalPlans: number;
  totalExecutions: number;
  totalCancellations: number;
  totalFailures: number;
  totalInjectionsBlocked: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  successRatePct: number | null;
  approvalRatePct: number | null;
  topTools: Array<{ toolId: string; count: number; avgLatencyMs: number }>;
}

interface AiCommandCenterPanelProps {
  token: string;
  aiProviderMode: 'gemini' | 'local';
  activeWorkspace?: string;
  activeSubTab?: string;
  userRole: string;
  onRefreshWorkspace: () => Promise<void>;
  onNavigate: (section: NavSection, subTab?: string) => void;
}

const STATE_LABELS: Record<UiCommandState, { label: string; colorClass: string }> = {
  idle: { label: 'آماده دستور', colorClass: 'text-[var(--text-secondary)] bg-[var(--bg-canvas)]' },
  understanding: { label: 'در حال درک درخواست…', colorClass: 'text-[var(--brand-primary)] bg-[var(--brand-primary-soft)]' },
  need_clarification: { label: 'نیازمند شفاف‌سازی', colorClass: 'text-[var(--status-warning)] bg-[var(--brand-gold-soft)]' },
  planning: { label: 'در حال برنامه‌ریزی…', colorClass: 'text-[var(--brand-primary)] bg-[var(--brand-primary-soft)]' },
  preview: { label: 'پیش‌نمایش', colorClass: 'text-[var(--brand-primary)] bg-[var(--brand-primary-soft)]' },
  awaiting_approval: { label: 'در انتظار تأیید صریح شما', colorClass: 'text-[var(--status-warning)] bg-[var(--brand-gold-soft)]' },
  executing: { label: 'در حال اجرا…', colorClass: 'text-[var(--brand-primary)] bg-[var(--brand-primary-soft)]' },
  verifying: { label: 'در حال راستی‌آزمایی…', colorClass: 'text-[var(--brand-primary)] bg-[var(--brand-primary-soft)]' },
  completed: { label: 'تکمیل و تأیید شد', colorClass: 'text-[var(--status-success)] bg-emerald-500/10' },
  cancelled: { label: 'لغو شد', colorClass: 'text-[var(--text-secondary)] bg-[var(--bg-canvas)]' },
  failed: { label: 'متوقف / رد شد', colorClass: 'text-[var(--status-danger)] bg-rose-500/10' },
};

const QUICK_SEARCH_COMMANDS = [
  'چک‌های سررسید هفته آینده را نشان بده',
  'فاکتورهای پرداخت‌نشده کدامند؟',
  'کالاهای کم‌موجود و زیر نقطه سفارش',
  'خلاصه مطالبات و بدهکاران',
  'موارد منتظر تأیید در مرکز کار',
];

const QUICK_ACTION_COMMANDS = [
  'وظیفه پیگیری فاکتورهای معوق تا فردا بساز',
  'تحویل کار ارسال مرسوله به غرفه آماده کن',
  'پیش‌نویس درخواست خرید کالاهای کم‌موجود بساز',
];

export function AiCommandCenterPanel({
  token,
  aiProviderMode,
  activeWorkspace = 'ai_workforce',
  activeSubTab,
  userRole,
  onRefreshWorkspace,
  onNavigate,
}: AiCommandCenterPanelProps) {
  const [mode, setMode] = useState<'command' | 'search'>('command');
  const [input, setInput] = useState('');
  const [uiState, setUiState] = useState<UiCommandState>('idle');
  const [result, setResult] = useState<CommandPlanResult | null>(null);
  const [editedFields, setEditedFields] = useState<Record<string, string>>({});
  const [execFeedback, setExecFeedback] = useState<{
    type: 'success' | 'error' | 'cancelled';
    message: string;
    verificationNote?: string;
    createdType?: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeSubView, setActiveSubView] = useState<'console' | 'missions' | 'metrics'>('console');
  const [missions, setMissions] = useState<AiMission[]>([]);
  const [metrics, setMetrics] = useState<ObservabilitySummary | null>(null);
  const [loadingAux, setLoadingAux] = useState(false);

  const canViewMetrics = userRole === 'owner' || userRole === 'admin' || userRole === 'accountant';

  const loadMissions = useCallback(async () => {
    setLoadingAux(true);
    try {
      const data = await fetchApiJson<{ missions: AiMission[] }>({
        url: '/api/ai/command/missions',
        token,
      });
      setMissions(data.missions ?? []);
    } catch {
      // Ignore quietly; console remains operational
    } finally {
      setLoadingAux(false);
    }
  }, [token]);

  const loadMetrics = useCallback(async () => {
    if (!canViewMetrics) return;
    setLoadingAux(true);
    try {
      const data = await fetchApiJson<{ metrics: ObservabilitySummary }>({
        url: '/api/ai/command/metrics',
        token,
      });
      setMetrics(data.metrics);
    } catch {
      // Ignore quietly
    } finally {
      setLoadingAux(false);
    }
  }, [canViewMetrics, token]);

  useEffect(() => {
    if (activeSubView === 'missions') void loadMissions();
    if (activeSubView === 'metrics') void loadMetrics();
  }, [activeSubView, loadMissions, loadMetrics]);

  const handlePlan = async (textToSend?: string) => {
    const commandText = (textToSend ?? input).trim();
    if (commandText.length < 2) return;
    setErrorMsg(null);
    setExecFeedback(null);
    setUiState('understanding');
    setResult(null);

    try {
      const data = await mutateApiJson<CommandPlanResult>({
        url: '/api/ai/command/plan',
        method: 'POST',
        token,
        body: {
          commandText,
          uiContext: { activeWorkspace, activeSubTab },
          providerMode: aiProviderMode,
        },
      });
      setResult(data);
      setUiState(data.state);
      if (data.preview) {
        const initFields: Record<string, string> = {};
        for (const f of data.preview.editableFields) {
          initFields[f.key] = String(f.value ?? '');
        }
        setEditedFields(initFields);
      } else {
        setEditedFields({});
      }
      if (!textToSend) setInput('');
      if (activeSubView !== 'console') setActiveSubView('console');
    } catch (err) {
      setUiState('failed');
      setErrorMsg(err instanceof Error ? err.message : 'خطا در برنامه‌ریزی فرمان.');
    }
  };

  const handleExecute = async () => {
    if (!result?.missionId || uiState === 'executing') return;
    setErrorMsg(null);
    setUiState('executing');
    try {
      const execRes = await mutateApiJson<{
        missionId: string;
        state: UiCommandState;
        verified: boolean;
        verificationNoteFa: string;
        summaryFa: string;
        createdEntity?: { type: string; id: string; label: string };
        plan: PlanStep[];
      }>({
        url: `/api/ai/command/missions/${result.missionId}/execute`,
        method: 'POST',
        token,
        idempotencyKey: createIdempotencyKey(),
        body: {
          confirmed: true,
          editedFields,
        },
      });
      setUiState('verifying');
      setResult((prev) =>
        prev
          ? {
              ...prev,
              state: execRes.state,
              plan: execRes.plan,
            }
          : prev
      );
      setUiState(execRes.verified ? 'completed' : 'failed');
      setExecFeedback({
        type: execRes.verified ? 'success' : 'error',
        message: execRes.summaryFa,
        verificationNote: execRes.verificationNoteFa,
        createdType: execRes.createdEntity?.type,
      });
      await onRefreshWorkspace();
    } catch (err) {
      setUiState('awaiting_approval');
      setErrorMsg(err instanceof Error ? err.message : 'اجرای فرمان با خطا مواجه شد.');
    }
  };

  const handleCancel = async () => {
    if (!result?.missionId) {
      setResult(null);
      setUiState('idle');
      return;
    }
    setErrorMsg(null);
    try {
      const cancelRes = await mutateApiJson<{ summaryFa: string }>({
        url: `/api/ai/command/missions/${result.missionId}/cancel`,
        method: 'POST',
        token,
        idempotencyKey: createIdempotencyKey(),
        body: { reason: 'انصراف کاربر در پیش‌نمایش' },
      });
      setUiState('cancelled');
      setExecFeedback({ type: 'cancelled', message: cancelRes.summaryFa });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در لغو پیش‌نویس.');
    }
  };

  const stateMeta = STATE_LABELS[uiState];

  return (
    <div className="space-y-4">
      {/* Header & Sub-navigation */}
      <div className="soft-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">مرکز فرمان هوشمند (AI Command Center)</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                درک قصد ← برنامه‌ریزی ← اعتبارسنجی مجوز ← پیش‌نمایش ← تأیید انسانی ← اجرا و راستی‌آزمایی
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className={`px-3 py-1 rounded-full text-[11px] font-semibold ${stateMeta.colorClass}`}>
              {stateMeta.label}
            </span>
            <div className="flex items-center p-1 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => setActiveSubView('console')}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                  activeSubView === 'console'
                    ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                کنسول فرمان
              </button>
              <button
                type="button"
                onClick={() => setActiveSubView('missions')}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                  activeSubView === 'missions'
                    ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                مأموریت‌ها
              </button>
              {canViewMetrics && (
                <button
                  type="button"
                  onClick={() => setActiveSubView('metrics')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                    activeSubView === 'metrics'
                      ? 'bg-[var(--bg-surface)] text-[var(--brand-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  رصدپذیری
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Console Mode */}
        {activeSubView === 'console' && (
          <div className="space-y-4">
            {/* Search vs Command Switch */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMode('command')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer border transition-colors ${
                    mode === 'command'
                      ? 'bg-[var(--brand-primary)] text-white border-transparent'
                      : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Play className="w-3.5 h-3.5" />
                  فرمان عملیاتی AI
                </button>
                <button
                  type="button"
                  onClick={() => setMode('search')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer border transition-colors ${
                    mode === 'search'
                      ? 'bg-[var(--brand-primary)] text-white border-transparent'
                      : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                  جستجوی سریع کسب‌وکار
                </button>
              </div>
              <span className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1">
                <Lock className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                {mode === 'search'
                  ? 'حالت فقط‌خواندنی (سطح ۰) — بدون تغییر داده'
                  : 'اقدامات عملیاتی (سطح ۳) فقط با تأیید صریح شما اجرا می‌شوند'}
              </span>
            </div>

            {/* Command Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handlePlan();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  mode === 'search'
                    ? 'مثلاً: چک‌های سررسید هفته آینده را نشان بده یا کالاهای کم‌موجود'
                    : 'مثلاً: وظیفه پیگیری فاکتور آقای رضایی تا فردا بساز'
                }
                className="flex-1 h-12 px-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--brand-primary)]"
              />
              <button
                type="submit"
                disabled={uiState === 'understanding' || uiState === 'executing' || input.trim().length < 2}
                className="h-12 px-6 rounded-2xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {mode === 'search' ? 'جستجوی امن' : 'ساخت برنامه اجرایی'}
              </button>
            </form>

            {/* Quick Suggestion Chips */}
            <div className="flex flex-wrap gap-1.5">
              {(mode === 'search' ? QUICK_SEARCH_COMMANDS : QUICK_ACTION_COMMANDS).map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => void handlePlan(cmd)}
                  className="text-xs px-3 py-1.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] transition-colors cursor-pointer"
                >
                  {cmd}
                </button>
              ))}
            </div>

            {errorMsg && (
              <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-[var(--status-danger)] text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {execFeedback && (
              <div
                className={`p-4 rounded-2xl border text-xs space-y-2 ${
                  execFeedback.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-[var(--text-primary)]'
                    : execFeedback.type === 'cancelled'
                      ? 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                      : 'bg-rose-500/10 border-rose-500/25 text-[var(--status-danger)]'
                }`}
              >
                <div className="flex items-center gap-2 font-bold">
                  {execFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-[var(--status-success)]" />
                  ) : execFeedback.type === 'cancelled' ? (
                    <XCircle className="w-4 h-4" />
                  ) : (
                    <AlertTriangle className="w-4 h-4" />
                  )}
                  <span>{execFeedback.message}</span>
                </div>
                {execFeedback.verificationNote && (
                  <p className="text-[11px] text-[var(--text-secondary)]">{execFeedback.verificationNote}</p>
                )}
                {execFeedback.type === 'success' && execFeedback.createdType && (
                  <button
                    type="button"
                    onClick={() =>
                      execFeedback.createdType === 'purchase_order_draft'
                        ? onNavigate('business', 'purchases')
                        : onNavigate('home')
                    }
                    className="px-3.5 py-1.5 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold cursor-pointer"
                  >
                    {execFeedback.createdType === 'purchase_order_draft'
                      ? 'مشاهده در بخش خرید ←'
                      : 'مشاهده در مرکز کار ←'}
                  </button>
                )}
              </div>
            )}

            {/* Plan Result */}
            {result && (
              <div className="space-y-4 pt-2">
                {/* Summary reply */}
                <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--brand-primary)]">
                      {result.state === 'need_clarification'
                        ? 'پرسش شفاف‌سازی'
                        : result.state === 'failed'
                          ? 'درخواست متوقف شد'
                          : 'نتیجه تحلیل و برنامه‌ریزی'}
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {result.providerMode === 'online' ? 'آنلاین' : 'محلی قطعی'} · {toPersianDigits(result.latencyMs)} ms
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed">{result.replyFa}</p>
                  {result.warnings.length > 0 && (
                    <div className="space-y-1 pt-1">
                      {result.warnings.map((w) => (
                        <p key={w} className="text-[11px] text-[var(--status-warning)] flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{w}</span>
                        </p>
                      ))}
                    </div>
                  )}
                </div>

                {/* Read-only structured result table/list */}
                {result.readResult && (
                  <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold">{result.readResult.titleFa}</h3>
                      <span className="text-[11px] text-[var(--status-success)] flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        فقط‌خواندنی · {result.readResult.toolId}
                      </span>
                    </div>
                    {Array.isArray((result.readResult.data as { items?: unknown[] }).items) &&
                    ((result.readResult.data as { items: Array<Record<string, unknown>> }).items.length > 0) ? (
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {(result.readResult.data as { items: Array<Record<string, unknown>> }).items.map((item, idx) => (
                          <div
                            key={String(item.id ?? idx)}
                            className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="space-y-0.5">
                              <div className="font-semibold">
                                {String(item.name ?? item.title ?? item.partyName ?? item.number ?? `مورد ${toPersianDigits(idx + 1)}`)}
                              </div>
                              <div className="text-[11px] text-[var(--text-secondary)]">
                                {item.dueDateJalali ? `سررسید: ${String(item.dueDateJalali)}` : ''}
                                {item.serialNumber ? ` · سریال: ${String(item.serialNumber)}` : ''}
                                {typeof item.stockQty === 'number'
                                  ? `موجودی: ${toPersianDigits(item.stockQty)} (نقطه سفارش: ${toPersianDigits(Number(item.reorderPoint ?? 0))})`
                                  : ''}
                                {item.bankName ? ` · ${String(item.bankName)}` : ''}
                              </div>
                            </div>
                            <div className="font-bold tabular-nums text-[var(--brand-primary)]">
                              {String(
                                item.remainingFormatted ??
                                  item.amountFormatted ??
                                  item.netReceivableFormatted ??
                                  item.unitPriceFormatted ??
                                  ''
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : Array.isArray((result.readResult.data as { topDebtors?: unknown[] }).topDebtors) ? (
                      <div className="space-y-2">
                        {(result.readResult.data as { topDebtors: Array<Record<string, unknown>> }).topDebtors.map((d) => (
                          <div
                            key={String(d.partyId)}
                            className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center justify-between text-xs"
                          >
                            <span className="font-semibold">{String(d.partyName)}</span>
                            <span className="font-bold tabular-nums text-[var(--brand-primary)]">
                              {String(d.netReceivableFormatted)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        {Object.entries(result.readResult.data)
                          .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
                          .slice(0, 8)
                          .map(([k, v]) => (
                            <div key={k} className="p-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                              <div className="text-[10px] text-[var(--text-secondary)] truncate">{k}</div>
                              <div className="font-bold tabular-nums mt-0.5">{String(v)}</div>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Action Plan Steps */}
                {result.plan.length > 0 && (
                  <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-2.5">
                    <h3 className="text-xs font-bold">برنامه اجرایی (Action Plan)</h3>
                    <div className="space-y-2">
                      {result.plan.map((step, i) => (
                        <div
                          key={step.stepId}
                          className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex flex-wrap items-start justify-between gap-2 text-xs"
                        >
                          <div className="space-y-1">
                            <div className="font-semibold flex items-center gap-2">
                              <span className="w-5 h-5 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[10px] flex items-center justify-center font-bold">
                                {toPersianDigits(i + 1)}
                              </span>
                              <span>{step.titleFa}</span>
                              <code className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                                {step.toolRef}
                              </code>
                            </div>
                            <p className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
                              {step.permissionCheck.allowed ? (
                                <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-success)] shrink-0" />
                              ) : (
                                <ShieldAlert className="w-3.5 h-3.5 text-[var(--status-danger)] shrink-0" />
                              )}
                              <span>{step.permissionCheck.reasonFa}</span>
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-full text-[10px] bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                              سطح {toPersianDigits(step.riskLevel)}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]">
                              {step.status === 'awaiting_approval'
                                ? 'منتظر تأیید'
                                : step.status === 'completed'
                                  ? 'انجام‌شده'
                                  : step.status === 'blocked'
                                    ? 'مسدود'
                                    : step.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Editable Draft Preview & Explicit Approval Gate */}
                {result.preview && (uiState === 'awaiting_approval' || uiState === 'executing') && (
                  <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border-2 border-[var(--brand-primary)]/40 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-[var(--brand-primary)]">{result.preview.titleFa}</h3>
                      <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[var(--brand-gold-soft)] text-[var(--status-warning)] font-semibold">
                        پیش‌نویس قابل ویرایش — هنوز ثبت نشده است
                      </span>
                    </div>

                    {result.preview.warningFa && (
                      <div className="p-3 rounded-xl bg-[var(--brand-gold-soft)] text-[var(--status-warning)] text-xs flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{result.preview.warningFa}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {result.preview.editableFields.map((field) => (
                        <label
                          key={field.key}
                          className={`space-y-1 text-xs ${field.type === 'textarea' ? 'sm:col-span-2' : ''}`}
                        >
                          <span className="font-medium text-[var(--text-secondary)]">{field.labelFa}</span>
                          {field.type === 'textarea' ? (
                            <textarea
                              rows={2}
                              value={editedFields[field.key] ?? ''}
                              onChange={(e) => setEditedFields((p) => ({ ...p, [field.key]: e.target.value }))}
                              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                            />
                          ) : field.type === 'select' ? (
                            <select
                              value={editedFields[field.key] ?? ''}
                              onChange={(e) => setEditedFields((p) => ({ ...p, [field.key]: e.target.value }))}
                              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                            >
                              {field.options?.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.labelFa}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type={field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'}
                              value={editedFields[field.key] ?? ''}
                              onChange={(e) => setEditedFields((p) => ({ ...p, [field.key]: e.target.value }))}
                              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                            />
                          )}
                        </label>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-hairline)]">
                      <button
                        type="button"
                        disabled={uiState === 'executing'}
                        onClick={() => void handleExecute()}
                        className="px-5 py-2.5 rounded-2xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{uiState === 'executing' ? 'در حال ثبت و راستی‌آزمایی…' : result.preview.confirmButtonLabelFa}</span>
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'executing'}
                        onClick={() => void handleCancel()}
                        className="px-4 py-2.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-semibold hover:border-[var(--status-danger)] cursor-pointer"
                      >
                        {result.preview.cancelButtonLabelFa}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Missions History */}
        {activeSubView === 'missions' && (
          <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                تاریخچه مأموریت‌ها در محدوده مجاز شما (ai_missions)
              </span>
              <button
                type="button"
                onClick={() => void loadMissions()}
                className="text-xs px-3 py-1 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                بروزرسانی
              </button>
            </div>
            {loadingAux ? (
              <p className="text-xs text-[var(--text-secondary)]">در حال بارگذاری…</p>
            ) : missions.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-6 text-center">
                هنوز مأموریتی در محدوده مجاز شما ثبت نشده است.
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {missions.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold truncate">{m.title}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-2">
                        <span>{m.agentName}</span>
                        <span>·</span>
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {jalaliDateLabel(m.updatedAtIso.slice(0, 10))}
                        </span>
                      </div>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                      {m.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Real Observability Metrics */}
        {activeSubView === 'metrics' && canViewMetrics && (
          <div className="space-y-4 pt-2 border-t border-[var(--border-hairline)]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {metrics?.windowLabelFa ?? 'آمار واقعی رویدادهای مرکز فرمان'}
              </span>
              <button
                type="button"
                onClick={() => void loadMetrics()}
                className="text-xs px-3 py-1 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                بروزرسانی
              </button>
            </div>
            {metrics && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                    <div className="text-[11px] text-[var(--text-secondary)]">کل رویدادها</div>
                    <div className="text-lg font-bold tabular-nums mt-1">{toPersianDigits(metrics.totalEvents)}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                    <div className="text-[11px] text-[var(--text-secondary)]">اجراهای تأییدشده</div>
                    <div className="text-lg font-bold tabular-nums mt-1 text-[var(--status-success)]">
                      {toPersianDigits(metrics.totalExecutions)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                    <div className="text-[11px] text-[var(--text-secondary)]">تزریق دستور مسدودشده</div>
                    <div className="text-lg font-bold tabular-nums mt-1 text-[var(--status-warning)]">
                      {toPersianDigits(metrics.totalInjectionsBlocked)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                    <div className="text-[11px] text-[var(--text-secondary)]">میانگین تأخیر</div>
                    <div className="text-lg font-bold tabular-nums mt-1">
                      {toPersianDigits(metrics.avgLatencyMs)} ms
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center justify-between">
                    <span className="text-[var(--text-secondary)]">نرخ موفقیت واقعی اجرا</span>
                    <span className="font-bold tabular-nums">
                      {metrics.successRatePct !== null ? `${toPersianDigits(metrics.successRatePct)}٪` : 'داده‌ای ثبت نشده'}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center justify-between">
                    <span className="text-[var(--text-secondary)]">نرخ تأیید کاربر</span>
                    <span className="font-bold tabular-nums">
                      {metrics.approvalRatePct !== null ? `${toPersianDigits(metrics.approvalRatePct)}٪` : 'داده‌ای ثبت نشده'}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
