import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Clock3,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { SourceTrace } from '../../engine/types.ts';
import { jalaliDateLabel } from '../../engine/jalali.ts';
import type {
  BusinessActivityItem,
  CriticalAlertItem,
  HomePriorityItem,
  IntelligenceInsightItem,
} from '../../services/homeAggregation.ts';

type MissionTarget = HomePriorityItem['target'];

interface AdaptiveMissionControlProps {
  priorities: HomePriorityItem[];
  alerts: CriticalAlertItem[];
  insights: IntelligenceInsightItem[];
  activities: BusinessActivityItem[];
  isEn: boolean;
  onOpenTarget: (pillar: MissionTarget['pillar'], subTarget?: string) => void;
  onInspectTrace: (trace: SourceTrace) => void;
}

const severityClass = (severity: HomePriorityItem['severity']) => {
  if (severity === 'critical') return 'mission-severity-critical';
  if (severity === 'high') return 'mission-severity-high';
  if (severity === 'medium') return 'mission-severity-medium';
  return 'mission-severity-low';
};

export function AdaptiveMissionControl({
  priorities,
  alerts,
  insights,
  activities,
  isEn,
  onOpenTarget,
  onInspectTrace,
}: AdaptiveMissionControlProps) {
  const tr = (fa: string, en: string) => (isEn ? en : fa);
  // Expiry has a dedicated FEFO widget and may also appear in personal work.
  // Keep the same operational signal from being repeated in the new overview.
  const topPriorities = priorities.filter((item) => item.kind !== 'expiry').slice(0, 3);
  const topAlerts = alerts.slice(0, 2);
  const leadInsight = insights[0];
  const recentActivities = activities.slice(0, 2);
  const hasSignals = topPriorities.length + topAlerts.length + (leadInsight ? 1 : 0) + recentActivities.length > 0;

  return (
    <section
      data-testid="adaptive-mission-control"
      aria-label={tr('مرکز فرمان امروز', 'Today mission control')}
      className="mission-control space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="mission-control-mark"><Sparkles className="w-4 h-4" /></span>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              {tr('مرکز فرمان امروز', 'Today mission control')}
            </h2>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            {tr('مهم‌ترین اتفاق‌ها و تصمیم‌های این فضای کاری، بدون شلوغ‌کاری.', 'The most important signals and decisions in this workspace, without the noise.')}
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
          <span>{tr('اولویت‌ها', 'Priorities')}: {topPriorities.length}</span>
          <span aria-hidden="true">·</span>
          <span>{tr('هشدارها', 'Alerts')}: {topAlerts.length}</span>
        </div>
      </div>

      {!hasSignals ? (
        <div className="mission-control-empty">
          <CheckCircle2 className="w-5 h-5 text-[var(--status-success)] shrink-0" />
          <div>
            <div className="text-sm font-semibold">{tr('مورد فوری برای نمایش وجود ندارد', 'Nothing urgent to show')}</div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {tr('وقتی داده یا رویداد تازه‌ای ثبت شود، اینجا ظاهر می‌شود.', 'New data and activity will appear here when available.')}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          <div className="mission-control-panel xl:col-span-7">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="text-xs font-bold flex items-center gap-2">
                <Clock3 className="w-4 h-4 text-[var(--brand-primary)]" />
                {tr('نیازمند توجه', 'Needs attention')}
              </h3>
              <span className="text-[10px] text-[var(--text-secondary)]">{tr('بر اساس اولویت عملیاتی', 'Ranked by operational priority')}</span>
            </div>
            {topPriorities.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-3">{tr('اولویت بازی وجود ندارد.', 'No open priorities.')}</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {topPriorities.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenTarget(item.target.pillar, item.target.subTarget)}
                    className="mission-priority-row w-full text-start py-3 first:pt-1 last:pb-1 flex items-start gap-3"
                    aria-label={tr(`بازکردن: ${item.titleFa}`, `Open: ${item.titleEn}`)}
                  >
                    <span className={`mission-severity-dot ${severityClass(item.severity)}`} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-[var(--text-primary)]">
                        {isEn ? item.titleEn : item.titleFa}
                      </span>
                      <span className="block text-[11px] leading-relaxed text-[var(--text-secondary)] mt-0.5">
                        {isEn ? item.reasonEn : item.reasonFa}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--text-secondary)]">
                        <span>{isEn ? item.ownerLabelEn : item.ownerLabelFa}</span>
                        <span aria-hidden="true">·</span>
                        <span>{isEn ? item.sourceLabelEn : item.sourceLabelFa}</span>
                      </span>
                    </span>
                    <span className="mission-action-link shrink-0">
                      {isEn ? item.ctaLabelEn : item.ctaLabelFa}
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="mission-control-panel xl:col-span-5">
            <div className="flex items-center gap-2 mb-2">
              <ShieldAlert className="w-4 h-4 text-[var(--status-danger)]" />
              <h3 className="text-xs font-bold">{tr('هشدارهای مهم', 'Important alerts')}</h3>
            </div>
            {alerts.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-3">{tr('هشدار بحرانی فعالی ثبت نشده است.', 'No active critical alerts.')}</p>
            ) : (
              <div className="flex items-center gap-3 py-2">
                <span className="mission-alert-count" aria-label={tr(`${alerts.length} هشدار ثبت‌شده`, `${alerts.length} active alerts`)}>
                  {alerts.length}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold">{tr('هشدار مهم ثبت شده', 'Important alerts recorded')}</div>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                    {tr('جزئیات و دلیل هر هشدار در فید هشدارهای بحرانی پایین داشبورد آمده است.', 'Details and reasons are listed in the critical alerts feed below.')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTarget(alerts[0].target.pillar, alerts[0].target.subTarget)}
                  className="mission-action-link shrink-0"
                >
                  {tr('رفتن به بخش', 'Open area')} <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="mission-control-panel xl:col-span-6">
            <div className="flex items-center gap-2 mb-2">
              <Bot className="w-4 h-4 text-[var(--brand-primary)]" />
              <h3 className="text-xs font-bold">{tr('بینش بریس', 'Beris insight')}</h3>
              {leadInsight && (
                <span className="mission-confidence">
                  {leadInsight.isReliable ? tr('مبتنی بر داده', 'Data-backed') : tr('داده ناکافی', 'Limited data')}
                </span>
              )}
            </div>
            {leadInsight ? (
              <>
                <p className="text-xs font-semibold leading-relaxed">{isEn ? leadInsight.observationEn : leadInsight.observationFa}</p>
                <p className="text-[11px] leading-relaxed text-[var(--text-secondary)] mt-1">{leadInsight.suggestedActionFa}</p>
                <button
                  type="button"
                  onClick={() => onInspectTrace(leadInsight.trace)}
                  className="mission-action-link mt-2"
                >
                  {tr('مشاهده منبع تحلیل', 'Inspect insight source')} <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <p className="text-xs text-[var(--text-secondary)]">{tr('هنوز بینش قابل ارائه‌ای وجود ندارد.', 'No insight available yet.')}</p>
            )}
          </div>

          <div className="mission-control-panel xl:col-span-6">
            <div className="flex items-center gap-2 mb-2">
              <Activity className="w-4 h-4 text-[var(--text-secondary)]" />
              <h3 className="text-xs font-bold">{tr('تازه‌ترین فعالیت', 'Recent activity')}</h3>
              <span className="text-[10px] text-[var(--text-secondary)] ms-auto">{tr('از گزارش ممیزی', 'From audit log')}</span>
            </div>
            {recentActivities.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">{tr('فعالیتی در محدوده دسترسی شما ثبت نشده است.', 'No permitted activity yet.')}</p>
            ) : (
              <div className="space-y-2">
                {recentActivities.map((event) => (
                  <div key={event.id} className="border-s-2 border-[var(--border-hairline)] ps-3">
                    <div className="text-xs font-semibold truncate">{event.titleFa}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">{event.summary}</div>
                    <div className="text-[10px] text-[var(--text-secondary)] mt-1 flex flex-wrap gap-1.5">
                      <span>{event.actorName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{event.actorType === 'ai' ? tr('هوش مصنوعی', 'AI') : event.actorType === 'system' ? tr('سیستم', 'System') : tr('کاربر', 'User')}</span>
                      <span aria-hidden="true">·</span>
                      <time dateTime={event.timestampIso}>{isEn ? event.timestampIso.slice(0, 10) : jalaliDateLabel(event.timestampIso.slice(0, 10))}</time>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
