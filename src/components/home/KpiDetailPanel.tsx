import { ArrowLeft, ArrowRight, CheckCircle2, Clock, Database, ShieldCheck } from 'lucide-react';
import { jalaliDateLabel } from '../../engine/jalali.ts';
import { formatToman } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import type { SourceTrace } from '../../engine/types.ts';
import { useI18n } from '../../i18n/index.tsx';
import type {
  CriticalAlertItem,
  HomeKpiItem,
  HomePriorityItem,
  IntelligenceInsightItem,
  WorkspaceTaskItem,
} from '../../services/homeAggregation.ts';
import { ContextualPanel } from '../os/ContextualPanel.tsx';

export type HomeInspectorPayload =
  | { kind: 'kpi'; kpi: HomeKpiItem }
  | { kind: 'priority'; priority: HomePriorityItem }
  | { kind: 'alert'; alert: CriticalAlertItem }
  | { kind: 'insight'; insight: IntelligenceInsightItem }
  | { kind: 'task'; task: WorkspaceTaskItem }
  | null;

interface KpiDetailPanelProps {
  payload: HomeInspectorPayload;
  onClose: () => void;
  onNavigate: (pillar: 'workflow' | 'finance_people' | 'command', subTarget: string) => void;
  onInspectTrace: (trace: SourceTrace) => void;
  suspended?: boolean;
}

function formatIsoTime(iso: string, isEn: boolean): string {
  try {
    const dt = new Date(iso);
    const time = dt.toLocaleTimeString(isEn ? 'en-US' : 'fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return isEn ? `${iso.slice(0, 10)} · ${time}` : `${jalaliDateLabel(iso.slice(0, 10))} · ${time}`;
  } catch {
    return iso.slice(0, 10);
  }
}

export function KpiDetailPanel({
  payload,
  onClose,
  onNavigate,
  onInspectTrace,
  suspended = false,
}: KpiDetailPanelProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const ArrowIcon = isEn ? ArrowRight : ArrowLeft;

  const title = !payload
    ? ''
    : payload.kind === 'kpi'
      ? isEn
        ? payload.kpi.labelEn
        : payload.kpi.labelFa
      : payload.kind === 'priority'
        ? isEn
          ? payload.priority.titleEn
          : payload.priority.titleFa
        : payload.kind === 'alert'
          ? isEn
            ? payload.alert.titleEn
            : payload.alert.titleFa
          : payload.kind === 'insight'
            ? t('تحلیل و پیشنهاد بریس', 'Beris Insight & Recommendation')
            : payload.task.titleFa;

  const subtitle = !payload
    ? undefined
    : payload.kind === 'kpi'
      ? `${isEn ? payload.kpi.periodLabelEn : payload.kpi.periodLabelFa} · ${formatIsoTime(payload.kpi.lastUpdatedIso, isEn)}`
      : payload.kind === 'priority'
        ? `${isEn ? payload.priority.sourceLabelEn : payload.priority.sourceLabelFa} · ${isEn ? payload.priority.statusLabelEn : payload.priority.statusLabelFa}`
        : payload.kind === 'alert'
          ? `${payload.alert.sourceLabelFa} · ${payload.alert.severity === 'critical' ? t('بحرانی', 'Critical') : t('مهم', 'High')}`
          : payload.kind === 'insight'
            ? formatIsoTime(payload.insight.asOfIso, isEn)
            : payload.task.metaFa;

  const navigateAction =
    payload?.kind === 'kpi'
      ? {
          pillar: payload.kpi.fullPageTarget.pillar,
          subTarget: payload.kpi.fullPageTarget.subTarget,
          label: isEn ? payload.kpi.fullPageTarget.labelEn : payload.kpi.fullPageTarget.labelFa,
        }
      : payload?.kind === 'priority'
        ? {
            pillar: payload.priority.target.pillar,
            subTarget: payload.priority.target.subTarget,
            label: isEn ? payload.priority.ctaLabelEn : payload.priority.ctaLabelFa,
          }
        : payload?.kind === 'alert'
          ? {
              pillar: payload.alert.target.pillar,
              subTarget: payload.alert.target.subTarget,
              label: t('بررسی در صفحه مرتبط', 'Open Related Page'),
            }
          : payload?.kind === 'insight' && payload.insight.target
            ? {
                pillar: payload.insight.target.pillar,
                subTarget: payload.insight.target.subTarget,
                label: payload.insight.target.labelFa,
              }
            : payload?.kind === 'task'
              ? {
                  pillar: payload.task.target.pillar,
                  subTarget: payload.task.target.subTarget,
                  label: t('باز کردن صفحه کامل', 'Open Full Page'),
                }
              : null;

  const trace =
    payload?.kind === 'kpi'
      ? payload.kpi.trace
      : payload?.kind === 'priority'
        ? payload.priority.trace
        : payload?.kind === 'alert'
          ? payload.alert.trace
          : payload?.kind === 'insight'
            ? payload.insight.trace
            : payload?.kind === 'task'
              ? payload.task.trace
              : null;

  return (
    <ContextualPanel
      open={Boolean(payload)}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      suspended={suspended}
      footer={
        payload && (
          <div className="flex items-center gap-2.5">
            {trace && (
              <button
                type="button"
                onClick={() => onInspectTrace(trace)}
                className="min-h-[42px] px-4 rounded-xl bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-[var(--text-primary)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ShieldCheck className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>{t('زنجیره حسابرسی', 'Audit Chain')}</span>
              </button>
            )}
            {navigateAction && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(navigateAction.pillar, navigateAction.subTarget);
                }}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>{navigateAction.label}</span>
                <ArrowIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )
      }
    >
      {payload?.kind === 'kpi' && (
        <div className="space-y-5 text-sm">
          <div className="pb-4 border-b border-[var(--border-hairline)] space-y-1.5">
            <div className="text-3xl font-bold tabular-nums text-[var(--text-primary)]">
              {isEn ? payload.kpi.formattedEn : payload.kpi.formattedFa}
            </div>
            <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2 tabular-nums">
              <span>{t('واحد:', 'Unit:')} {isEn ? payload.kpi.unitEn : payload.kpi.unitFa}</span>
              <span aria-hidden="true">·</span>
              <span>{isEn ? payload.kpi.periodLabelEn : payload.kpi.periodLabelFa}</span>
              {payload.kpi.comparison && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[var(--brand-primary)]">
                    {isEn ? payload.kpi.comparison.labelEn : payload.kpi.comparison.labelFa}
                  </span>
                </>
              )}
            </div>
            {payload.kpi.value === null && (
              <p className="text-xs text-[var(--status-warning)] pt-1">
                {isEn
                  ? payload.kpi.noDataReasonEn ?? 'No underlying data available yet (never defaulted to zero).'
                  : payload.kpi.noDataReasonFa ?? 'داده واقعی برای محاسبه وجود ندارد (صفر فرض نشده است).'}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-[var(--text-secondary)]">
              {t('تعریف و فرمول محاسبه قطعی', 'Deterministic Formula')}
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-primary)]">
              {isEn ? payload.kpi.formulaEn : payload.kpi.formulaFa}
            </p>
            {payload.kpi.sourceDependenciesFa && (
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {payload.kpi.sourceDependenciesFa}
              </p>
            )}
          </div>

          <div className="space-y-2 pt-3 border-t border-[var(--border-hairline)]">
            <div className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5" />
              <span>{t('منابع داده و فیلترهای مؤثر', 'Data Sources & Filters')}</span>
            </div>
            <div className="text-xs text-[var(--text-primary)] space-y-1">
              <div>{(isEn ? payload.kpi.dataSourcesEn : payload.kpi.dataSourcesFa).join(' · ')}</div>
              <div className="text-[var(--text-secondary)]">
                {(isEn ? payload.kpi.filtersEn : payload.kpi.filtersFa).join(' · ')}
              </div>
              <div className="text-[var(--text-secondary)] flex items-center gap-1 tabular-nums pt-0.5">
                <Clock className="w-3 h-3" />
                <span>
                  {t('آخرین به‌روزرسانی:', 'Last updated:')} {formatIsoTime(payload.kpi.lastUpdatedIso, isEn)}
                </span>
              </div>
            </div>
          </div>

          {payload.kpi.relatedRecords.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-[var(--border-hairline)]">
              <div className="text-xs font-semibold text-[var(--text-secondary)]">
                {t('رکوردهای مرتبط', 'Related Records')} ({isEn ? payload.kpi.relatedRecords.length : toPersianDigits(payload.kpi.relatedRecords.length)})
              </div>
              <div className="divide-y divide-[var(--border-hairline)]">
                {payload.kpi.relatedRecords.map((rec) => (
                  <div key={rec.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text-primary)] truncate">{rec.title}</div>
                      <div className="text-[var(--text-secondary)] truncate">{rec.meta}</div>
                    </div>
                    {typeof rec.amountRial === 'number' && (
                      <span className="font-semibold tabular-nums whitespace-nowrap text-[var(--text-primary)]">
                        {formatToman(rec.amountRial)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {payload?.kind === 'priority' && (
        <div className="space-y-4 text-xs leading-relaxed">
          <div className="pb-3 border-b border-[var(--border-hairline)] space-y-1.5">
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              {isEn ? payload.priority.reasonEn : payload.priority.reasonFa}
            </div>
            {typeof payload.priority.amountRial === 'number' && (
              <div className="text-lg font-bold tabular-nums text-[var(--brand-primary)]">
                {formatToman(payload.priority.amountRial)}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <div>
              <div className="text-[var(--text-secondary)]">{t('مسئول فعلی', 'Owner')}</div>
              <div className="font-medium mt-0.5">{isEn ? payload.priority.ownerLabelEn : payload.priority.ownerLabelFa}</div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">{t('سررسید', 'Due Date')}</div>
              <div className="font-medium mt-0.5">
                {payload.priority.dueDateIso
                  ? isEn
                    ? payload.priority.dueDateIso
                    : jalaliDateLabel(payload.priority.dueDateIso)
                  : t('اقدام جاری', 'Immediate')}
              </div>
            </div>
            <div className="col-span-2">
              <div className="text-[var(--text-secondary)]">{t('دلیل اولویت‌بندی (قاعده قطعی)', 'Deterministic Priority Rule')}</div>
              <div className="font-medium mt-0.5">{payload.priority.rankReasonFa}</div>
            </div>
          </div>
        </div>
      )}

      {payload?.kind === 'alert' && (
        <div className="space-y-4 text-xs leading-relaxed">
          <div className="pb-3 border-b border-[var(--border-hairline)] space-y-1.5">
            <div className="font-semibold text-[var(--status-danger)]">
              {payload.alert.severity === 'critical' ? t('هشدار بحرانی', 'Critical Alert') : t('هشدار مهم', 'High Alert')}
            </div>
            <p className="text-sm text-[var(--text-primary)]">
              {isEn ? payload.alert.reasonEn : payload.alert.reasonFa}
            </p>
          </div>
          <div className="space-y-2">
            <div>
              <span className="text-[var(--text-secondary)]">{t('پیامد احتمالی:', 'Potential Impact:')} </span>
              <span className="font-medium text-[var(--text-primary)]">{payload.alert.impactFa}</span>
            </div>
            <div>
              <span className="text-[var(--text-secondary)]">{t('منبع:', 'Source:')} </span>
              <span className="font-medium text-[var(--text-primary)]">{payload.alert.sourceLabelFa}</span>
            </div>
          </div>
        </div>
      )}

      {payload?.kind === 'insight' && (
        <div className="space-y-4 text-xs leading-relaxed">
          <div className="pb-3 border-b border-[var(--border-hairline)] space-y-1">
            <div className="text-[var(--text-secondary)]">{t('مشاهده (داده واقعی)', 'Observation (Real Data)')}</div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              {isEn ? payload.insight.observationEn : payload.insight.observationFa}
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <div className="text-[var(--text-secondary)]">{t('منبع داده', 'Data Source')}</div>
              <div className="text-[var(--text-primary)] mt-0.5">{payload.insight.dataSourceFa}</div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">{t('چرا اهمیت دارد؟', 'Why It Matters')}</div>
              <div className="text-[var(--text-primary)] mt-0.5">{payload.insight.whyItMattersFa}</div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">{t('پیامد احتمالی', 'Possible Impact')}</div>
              <div className="text-[var(--text-primary)] mt-0.5">{payload.insight.possibleImpactFa}</div>
            </div>
            <div className="pt-2 border-t border-[var(--border-hairline)]">
              <div className="text-[var(--brand-primary)] font-semibold">{t('اقدام پیشنهادی (پیشنهاد — نه دستور قطعی)', 'Suggested Action (Recommendation)')}</div>
              <div className="text-[var(--text-primary)] mt-0.5">{payload.insight.suggestedActionFa}</div>
            </div>
            <div className="text-[var(--text-secondary)] flex items-center gap-1.5">
              <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${payload.insight.isReliable ? 'text-[var(--status-success)]' : 'text-[var(--status-warning)]'}`} />
              <span>{isEn ? payload.insight.confidenceNoteEn : payload.insight.confidenceNoteFa}</span>
            </div>
          </div>
        </div>
      )}

      {payload?.kind === 'task' && (
        <div className="space-y-4 text-xs leading-relaxed">
          <div className="pb-3 border-b border-[var(--border-hairline)] space-y-1">
            <div className="text-sm font-semibold text-[var(--text-primary)]">{payload.task.titleFa}</div>
            <div className="text-[var(--text-secondary)]">{payload.task.metaFa}</div>
            {typeof payload.task.amountRial === 'number' && (
              <div className="text-lg font-bold tabular-nums text-[var(--brand-primary)] pt-1">
                {formatToman(payload.task.amountRial)}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <div className="text-[var(--text-secondary)]">{t('منبع وظیفه', 'Source')}</div>
            <div className="font-medium text-[var(--text-primary)]">{payload.task.trace.formula}</div>
          </div>
        </div>
      )}
    </ContextualPanel>
  );
}
