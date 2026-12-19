import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, RefreshCw, Sparkles } from 'lucide-react';
import { jalaliDateLabel } from '../../engine/jalali.ts';
import { useI18n } from '../../i18n/index.tsx';

interface BriefingPriorityAction {
  id: string;
  title: string;
  detail: string;
  severity: 'high' | 'medium' | 'info';
  targetSection: string;
  targetSubTab?: string;
}

interface BriefingPayload {
  dateIso: string;
  headline: string;
  summaryBullets: string[];
  priorityActions: BriefingPriorityAction[];
  generatedAtIso?: string;
  dataScope?: 'full' | 'sales' | 'warehouse';
  source?: string;
}

interface AiBriefingCardProps {
  /** Cache-busting key (e.g. businessId + roleId) so switching tenant/role refreshes cleanly. */
  scopeKey: string;
  onNavigateTarget: (section: string, subTab?: string) => void;
  onOpenAdvisor: () => void;
  compact?: boolean;
}

export function AiBriefingCard({
  scopeKey,
  onNavigateTarget,
  onOpenAdvisor,
  compact = false,
}: AiBriefingCardProps) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const ArrowIcon = isEn ? ArrowRight : ArrowLeft;

  const [briefing, setBriefing] = useState<BriefingPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadBriefing = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/ai/briefing?lang=${encodeURIComponent(lang)}`, {
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          typeof body?.error === 'string'
            ? body.error
            : t('خلاصه هوشمند موقتاً در دسترس نیست.', 'Briefing is temporarily unavailable.')
        );
      }
      const data = await res.json();
      if (!data?.briefing) {
        throw new Error(t('پاسخ معتبری از سرویس خلاصه دریافت نشد.', 'Invalid briefing response.'));
      }
      setBriefing(data.briefing as BriefingPayload);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('خطا در دریافت خلاصه هوشمند. بقیه بخش‌های خانه بدون مشکل فعال هستند.', 'Failed to load briefing.')
      );
    } finally {
      setLoading(false);
    }
  }, [lang, t]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      await loadBriefing();
    };
    void run();
    return () => {
      active = false;
    };
  }, [scopeKey, loadBriefing]);

  const timeLabel = (() => {
    const iso = briefing?.generatedAtIso;
    if (!iso) return null;
    try {
      const time = new Date(iso).toLocaleTimeString(isEn ? 'en-US' : 'fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      return isEn ? `${iso.slice(0, 10)} · ${time}` : `${jalaliDateLabel(iso.slice(0, 10))} · ${time}`;
    } catch {
      return null;
    }
  })();

  return (
    <section
      aria-label={t('خلاصه هوشمند بریس', 'Beris AI Briefing')}
      className="glass-card p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              {t('خلاصه روزانه بریس', 'Daily Briefing')}
            </h2>
          </div>
          <div className="text-xs text-[var(--text-secondary)] mt-0.5 flex flex-wrap items-center gap-1.5 tabular-nums">
            <span>{t('داده‌های قطعی سرور', 'Server deterministic data')}</span>
            {timeLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span>{timeLabel}</span>
              </>
            )}
            {briefing?.dataScope && briefing.dataScope !== 'full' && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {briefing.dataScope === 'warehouse'
                    ? t('محدوده انبار', 'Warehouse scope')
                    : t('محدوده فروش', 'Sales scope')}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadBriefing()}
            disabled={loading}
            aria-label={t('به‌روزرسانی خلاصه روزانه', 'Refresh briefing')}
            className="min-h-[36px] px-3 rounded-lg bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-[var(--text-primary)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('تازه‌سازی', 'Refresh')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenAdvisor}
            className="min-h-[36px] px-3 rounded-lg text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
          >
            <span>{t('گفت‌وگو با دستیار', 'Ask Advisor')}</span>
            <ArrowIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {loading && !briefing ? (
        <div className="space-y-2 py-2" aria-busy="true">
          <div className="h-3.5 w-3/4 rounded bg-[var(--bg-surface-muted)] animate-pulse" />
          <div className="h-3.5 w-1/2 rounded bg-[var(--bg-surface-muted)] animate-pulse" />
        </div>
      ) : error ? (
        <div
          role="status"
          className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] py-2 border-t border-[var(--border-hairline)]"
        >
          <AlertCircle className="w-4 h-4 text-[var(--status-warning)] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-[var(--text-primary)] font-medium">
              {t('خلاصه هوشمند فعلاً در دسترس نیست.', 'Briefing is currently unavailable.')}
            </p>
            <p>{error} {t('تمام بخش‌های اصلی خانه به‌صورت کامل فعال هستند.', 'All core Home sections remain fully usable.')}</p>
          </div>
        </div>
      ) : briefing ? (
        <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
          <ul className="space-y-1.5 text-xs text-[var(--text-primary)] leading-relaxed tabular-nums">
            {briefing.summaryBullets.slice(0, compact ? 2 : 4).map((line, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="text-[var(--brand-primary)] select-none" aria-hidden="true">·</span>
                <span>{line}</span>
              </li>
            ))}
          </ul>

          {briefing.priorityActions.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 border-t border-[var(--border-hairline)] text-xs">
              <span className="text-[var(--text-secondary)]">
                {t('منابع و پیشنهادهای سریع:', 'Quick source links:')}
              </span>
              {briefing.priorityActions.slice(0, 3).map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => onNavigateTarget(act.targetSection, act.targetSubTab)}
                  className="text-[var(--brand-primary)] hover:underline font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>{act.title}</span>
                  <ArrowIcon className="w-3 h-3" />
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
