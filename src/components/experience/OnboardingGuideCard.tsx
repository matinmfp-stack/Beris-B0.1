import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  FileSpreadsheet,
  SkipForward,
  Upload,
  X,
} from 'lucide-react';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { createIdempotencyKey, fetchApiJson, mutateApiJson } from '../../lib/apiClient.ts';
import { GlassCard } from '../os/GlassPrimitives.tsx';

type StepActionKind =
  | 'settings'
  | 'warehouse'
  | 'policies'
  | 'import'
  | 'photos'
  | 'scratch'
  | 'migration_preview';

interface OnboardingStep {
  id: string;
  titleFa: string;
  titleEn: string;
  descriptionFa: string;
  descriptionEn: string;
  completed: boolean;
  autoDetected: boolean;
  skipped: boolean;
  optional: boolean;
  actionKind: StepActionKind;
  phaseNoteFa?: string;
  phaseNoteEn?: string;
}

interface OnboardingStateDto {
  businessId: string;
  dismissed: boolean;
  activeStepId: string | null;
  completedCount: number;
  totalCount: number;
  progressPct: number;
  isComplete: boolean;
  canEdit: boolean;
  steps: OnboardingStep[];
}

interface OnboardingGuideCardProps {
  authToken: string | null;
  onTriggerAction: (kind: StepActionKind) => void;
  onOpenQuickScan: () => void;
  onOpenImportExcel: () => void;
  onOpenNewSale: () => void;
}

export function OnboardingGuideCard({
  authToken,
  onTriggerAction,
  onOpenQuickScan,
  onOpenImportExcel,
  onOpenNewSale,
}: OnboardingGuideCardProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));
  const ArrowIcon = isEn ? ArrowRight : ArrowLeft;

  const [state, setState] = useState<OnboardingStateDto | null>(null);
  const [busyStep, setBusyStep] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!authToken) return;
    try {
      const data = await fetchApiJson<OnboardingStateDto>({
        url: '/api/experience/onboarding',
        token: authToken,
      });
      setState(data);
    } catch {
      // Quietly hide optional onboarding guide if unauthorized or offline
    }
  }, [authToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const updateState = async (
    key: string,
    payload: {
      markCompleted?: string;
      markSkipped?: string;
      dismissed?: boolean;
    }
  ) => {
    if (!authToken || !state?.canEdit) return;
    setBusyStep(key);
    try {
      const next = await mutateApiJson<OnboardingStateDto>({
        url: '/api/experience/onboarding',
        method: 'PUT',
        token: authToken,
        idempotencyKey: createIdempotencyKey(),
        body: payload,
      });
      setState(next);
    } catch {
      // Keep UI responsive
    } finally {
      setBusyStep(null);
    }
  };

  if (!state || state.dismissed || state.isComplete) return null;

  return (
    <GlassCard as="section" className="girih-subtle-bg space-y-4" aria-label={t('راه‌اندازی هوشمند', 'Guided Onboarding')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            {t('راه‌اندازی قدم‌به‌قدم کسب‌وکار', 'Guided Business Setup')}
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            {t(
              'هدف طراحی: آماده‌سازی اولیه در حدود ۱۰ دقیقه. هر مرحله را می‌توانید ذخیره یا رد کنید.',
              'Design goal: ~10 minute initial setup. You can skip or resume any step.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xs font-bold tabular-nums text-[var(--brand-primary)]">
            {fmtNum(state.progressPct)}٪ ({fmtNum(state.completedCount)}/{fmtNum(state.totalCount)})
          </span>
          {state.canEdit && (
            <button
              type="button"
              onClick={() => void updateState('dismiss', { dismissed: true })}
              aria-label={t('بستن راهنمای راه‌اندازی', 'Dismiss setup guide')}
              className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-1.5 w-full rounded-full bg-[var(--bg-surface-muted)] overflow-hidden">
        <div
          className="h-full rounded-full bg-[var(--brand-primary)] transition-[width] duration-300"
          style={{ width: `${Math.min(100, Math.max(4, state.progressPct))}%` }}
        />
      </div>

      {/* Step Checklist */}
      <div className="divide-y divide-[var(--border-hairline)] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)]/60 overflow-hidden">
        {state.steps.map((step) => {
          const done = step.completed;
          return (
            <div key={step.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                {done ? (
                  <CheckCircle2 className="w-4 h-4 text-[var(--status-success)] shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-[var(--text-secondary)] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className={`text-xs font-semibold ${done ? 'text-[var(--text-secondary)] line-through' : 'text-[var(--text-primary)]'}`}>
                    {isEn ? step.titleEn : step.titleFa}
                    {step.skipped && !done && (
                      <span className="ms-2 text-[10px] font-normal text-[var(--text-secondary)]">
                        ({t('رد شده', 'Skipped')})
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                    {isEn ? step.descriptionEn : step.descriptionFa}
                  </div>
                  {step.phaseNoteFa && (
                    <div className="text-[10.5px] text-[var(--brand-primary)] mt-1">
                      {isEn ? step.phaseNoteEn : step.phaseNoteFa}
                    </div>
                  )}
                </div>
              </div>

              {!done && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {step.actionKind === 'import' ? (
                    <>
                      <button
                        type="button"
                        onClick={onOpenQuickScan}
                        className="min-h-[32px] px-2.5 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        <span>{t('اسکن', 'Scan')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onOpenImportExcel}
                        className="min-h-[32px] px-2.5 rounded-lg bg-[var(--bg-surface-muted)] text-[var(--text-primary)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3 h-3" />
                        <span>{t('اکسل', 'Excel')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onOpenNewSale}
                        className="min-h-[32px] px-2.5 rounded-lg bg-[var(--bg-surface-muted)] text-[var(--text-primary)] text-[11px] font-medium cursor-pointer"
                      >
                        {t('شروع از صفر', 'Scratch')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onTriggerAction(step.actionKind)}
                      className="min-h-[32px] px-3 rounded-lg bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{t('تکمیل', 'Set up')}</span>
                      <ArrowIcon className="w-3 h-3" />
                    </button>
                  )}

                  {state.canEdit && (
                    <button
                      type="button"
                      disabled={busyStep === step.id}
                      onClick={() => void updateState(step.id, { markSkipped: step.id })}
                      aria-label={t(`رد کردن ${step.titleFa}`, `Skip ${step.titleEn}`)}
                      className="min-h-[32px] px-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)] text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <SkipForward className="w-3 h-3" />
                      <span className="hidden sm:inline">{t('بعداً', 'Skip')}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </GlassCard>
  );
}
