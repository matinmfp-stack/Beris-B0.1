import { ArrowUpRight, BrainCircuit, FileText, Search } from 'lucide-react';
import { ContextualPanel } from './ContextualPanel.tsx';
import type { GlobalSearchResultItem } from './GlobalSearchBar.tsx';

interface UniversalContextInspectorProps {
  item: GlobalSearchResultItem | null;
  isEn: boolean;
  onClose: () => void;
  onOpenRecord: (item: GlobalSearchResultItem) => void;
  onAskAboutRecord: (item: GlobalSearchResultItem) => void;
}

/**
 * Read-only inspector for the exact, permission-scoped fields returned by global search.
 * It deliberately does not fetch or infer fields that the search endpoint did not return.
 */
export function UniversalContextInspector({
  item,
  isEn,
  onClose,
  onOpenRecord,
  onAskAboutRecord,
}: UniversalContextInspectorProps) {
  const tr = (fa: string, en: string) => (isEn ? en : fa);

  return (
    <ContextualPanel
      open={Boolean(item)}
      title={item ? (isEn ? item.categoryLabelEn : item.categoryLabelFa) : tr('بازرس رکورد', 'Record inspector')}
      subtitle={item?.title}
      onClose={onClose}
      widthClass="max-w-[520px]"
      footer={
        item ? (
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => onAskAboutRecord(item)}
              className="min-h-[44px] flex-1 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-[var(--brand-primary)]/15 transition-colors"
            >
              <BrainCircuit className="w-4 h-4" />
              {tr('تحلیل با بریس', 'Analyze with Beris')}
            </button>
            <button
              type="button"
              onClick={() => onOpenRecord(item)}
              className="min-h-[44px] flex-1 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              {tr('بازکردن در ماژول', 'Open in workspace')}
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        ) : null
      }
    >
      {item && (
        <div data-testid="universal-context-inspector" className="space-y-4">
          <div className="rounded-2xl bg-[var(--bg-surface-muted)] border border-[var(--border-hairline)] p-4">
            <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
              <FileText className="w-3.5 h-3.5" />
              <span>{tr('اطلاعات پایه رکورد', 'Record overview')}</span>
            </div>
            <h3 className="text-base font-bold text-[var(--text-primary)] mt-2 leading-relaxed">
              {item.title}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
              {item.subtitle || tr('توضیحی در نتیجه جست‌وجو ثبت نشده است.', 'No description was returned by search.')}
            </p>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-[var(--text-primary)]">{tr('مشخصات قابل مشاهده', 'Available fields')}</div>
            <div className="rounded-xl border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <span className="text-xs text-[var(--text-secondary)]">{tr('نوع رکورد', 'Record type')}</span>
                <span className="text-xs font-semibold text-[var(--text-primary)]">{isEn ? item.categoryLabelEn : item.categoryLabelFa}</span>
              </div>
              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <span className="text-xs text-[var(--text-secondary)]">{tr('شناسه', 'Record ID')}</span>
                <code className="text-[11px] text-[var(--text-primary)]" dir="ltr">{item.recordId}</code>
              </div>
              {item.meta && (
                <div className="flex items-start justify-between gap-4 px-3.5 py-3">
                  <span className="text-xs text-[var(--text-secondary)] shrink-0">{tr('اطلاعات تکمیلی', 'Additional information')}</span>
                  <span className="text-xs font-medium text-[var(--text-primary)] text-end break-words">{item.meta}</span>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] p-3.5 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Search className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              {tr('مرز اطلاعات این پیش‌نمایش', 'Preview data boundary')}
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {tr(
                'این پنل فقط فیلدهایی را نشان می‌دهد که موتور جست‌وجوی مجاز برای این کاربر برگردانده است. جزئیات مالی، اسناد مرتبط و تاریخچه فقط پس از ورود به ماژول مقصد و طبق سطح دسترسی همان کاربر قابل مشاهده‌اند.',
                'This panel shows only fields returned by the permission-scoped search for this user. Financial details, linked documents and history are available only inside the destination workspace and subject to the same user permissions.'
              )}
            </p>
          </div>
        </div>
      )}
    </ContextualPanel>
  );
}
