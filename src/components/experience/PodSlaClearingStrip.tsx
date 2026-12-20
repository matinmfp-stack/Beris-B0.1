import { useCallback, useEffect, useState } from 'react';
import { Clock, GitBranch } from 'lucide-react';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { fetchApiJson } from '../../lib/apiClient.ts';

interface PodSlaSummary {
  podId: string;
  podName: string;
  openCount: number;
  overdueCount: number;
  completedCount: number;
  avgCycleHours: number | null;
  topBottleneckStage: string | null;
  status: 'healthy' | 'watch' | 'congested';
}

interface PodSlaPayload {
  totalOpen: number;
  totalOverdue: number;
  totalCompleted: number;
  pods: PodSlaSummary[];
}

interface PodSlaClearingStripProps {
  authToken: string | null;
}

export function PodSlaClearingStrip({ authToken }: PodSlaClearingStripProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmt = (n: number | string) => (isEn ? String(n) : toPersianDigits(n));

  const [data, setData] = useState<PodSlaPayload | null>(null);

  const load = useCallback(async () => {
    if (!authToken) return;
    try {
      const payload = await fetchApiJson<PodSlaPayload>({
        url: '/api/experience/pod-sla',
        token: authToken,
      });
      setData(payload);
    } catch {
      // Quietly omit strip if offline or unsupported in unit tests
    }
  }, [authToken]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data || data.pods.length === 0) return null;

  return (
    <section
      aria-label={t('پایش SLA اتاق‌های همکاری', 'Work-Pod SLA Clearing')}
      className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums"
    >
      <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)] shrink-0">
        <GitBranch className="w-4 h-4 text-[var(--brand-primary)]" />
        <span>{t('وضعیت SLA اتاق‌های همکاری', 'Work-Pod SLA Clearing')}</span>
        <span className="text-[11px] font-normal text-[var(--text-secondary)]">
          ({fmt(data.totalOpen)} {t('باز', 'open')} · {fmt(data.totalOverdue)} {t('عقب‌افتاده', 'overdue')})
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {data.pods.slice(0, 4).map((pod) => {
          const tone =
            pod.status === 'congested'
              ? 'text-[var(--status-danger)] border-[var(--status-danger)]/35 bg-[var(--status-danger)]/10'
              : pod.status === 'watch'
                ? 'text-[var(--status-warning)] border-[var(--status-warning)]/35 bg-[var(--brand-gold-soft)]'
                : 'text-[var(--status-success)] border-[var(--border-hairline)] bg-[var(--bg-canvas)]';
          return (
            <div key={pod.podId} className={`rounded-xl border px-2.5 py-1 inline-flex items-center gap-1.5 text-[11px] ${tone}`}>
              <span className="font-semibold text-[var(--text-primary)]">{pod.podName}</span>
              <span>
                {fmt(pod.openCount)}/{fmt(pod.overdueCount)}
              </span>
              {pod.avgCycleHours !== null && (
                <span className="inline-flex items-center gap-0.5 text-[var(--text-secondary)]">
                  <Clock className="w-3 h-3" />
                  {fmt(pod.avgCycleHours)}h
                </span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
