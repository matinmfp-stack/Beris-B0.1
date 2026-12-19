import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CreditCard,
  FileText,
  Package,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { useWorkspaceContext } from '../contexts/WorkspaceContext.tsx';
import { formatToman } from '../engine/money.ts';
import type { UserPolicy } from '../engine/osContracts.ts';
import { persianMatch, toPersianDigits } from '../engine/persian.ts';
import { useI18n } from '../i18n/index.tsx';
import {
  getQuickCreateActionsForRole,
  getVisibleNavigationItems,
} from '../navigation/navigationRegistry.ts';
import type { NavSection, WorkspaceSnapshot } from '../types/workspace.ts';
import type { DetailPanelItem, QuickModalKind } from './ModalsAndPanels.tsx';

interface CommandPaletteModalProps {
  open: boolean;
  workspace: WorkspaceSnapshot;
  onClose: () => void;
  onNavigate: (section: NavSection, subTarget?: string) => void;
  onSelectDetail: (item: DetailPanelItem) => void;
  onOpenQuickModal: (kind: QuickModalKind) => void;
  onRunAiCommand: (text: string) => void;
  onFilterSearch: (query: string) => void;
  /** Retained for backward compatibility; Phase 2A navigates to Policies view instead of executing direct mutations. */
  onApplyUserPolicy?: (userId: string, patch: Partial<UserPolicy>, summaryFa: string) => Promise<void>;
}

type PaletteGroupKey = 'pages' | 'actions' | 'records';

interface PaletteResult {
  id: string;
  groupKey: PaletteGroupKey;
  groupLabel: string;
  title: string;
  subtitle: string;
  shortcut?: string;
  icon: typeof Search;
  onSelect: () => void;
}

/**
 * Phase 2A Global Command Palette (Ctrl/Cmd + K).
 * Driven strictly by the single Navigation Registry & active role permissions.
 * Results are visually grouped into:
 *  - Pages (صفحات)
 *  - Available Actions (عملیات موجود — opens existing forms/views; no direct financial execution)
 *  - Searchable Records (رکوردهای قابل جست‌وجو — real workspace records only)
 */
export function CommandPaletteModal({
  open,
  workspace,
  onClose,
  onNavigate,
  onSelectDetail,
  onOpenQuickModal,
  onFilterSearch,
}: CommandPaletteModalProps) {
  const { t, lang, formatNum } = useI18n();
  const { activeRoleId, enabledModules } = useWorkspaceContext();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      prevFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setSelectedIndex(0);
      const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
      return () => {
        window.cancelAnimationFrame(raf);
        prevFocusRef.current?.focus?.();
      };
    }
    return undefined;
  }, [open]);

  const { pages, actions, records, flat } = useMemo(() => {
    const q = query.trim();

    // 1. Pages — strictly from single Navigation Registry, filtered by role & enabled modules
    const visibleItems = getVisibleNavigationItems(activeRoleId, enabledModules);
    const pagesList: PaletteResult[] = visibleItems
      .filter((item) => {
        if (!q) return true;
        return (
          persianMatch(item.labelFa, q) ||
          persianMatch(item.labelEn, q) ||
          persianMatch(item.descriptionFa ?? '', q) ||
          persianMatch(item.descriptionEn ?? '', q) ||
          persianMatch(item.route, q)
        );
      })
      .slice(0, q ? 8 : 6)
      .map((item) => ({
        id: `page_${item.id}`,
        groupKey: 'pages' as const,
        groupLabel: t('صفحات', 'Pages'),
        title: lang === 'en' ? item.labelEn : item.labelFa,
        subtitle:
          (lang === 'en' ? item.descriptionEn : item.descriptionFa) ?? item.route,
        shortcut: item.shortcut,
        icon: item.icon,
        onSelect: () => {
          onNavigate(item.section, item.subTarget);
          onClose();
        },
      }));

    // 2. Available Actions — real Quick Create forms permitted for role (no direct ledger posting)
    const actionsList: PaletteResult[] = getQuickCreateActionsForRole(activeRoleId)
      .filter((act) => {
        if (!q) return true;
        return (
          persianMatch(act.labelFa, q) ||
          persianMatch(act.labelEn, q) ||
          persianMatch(act.descFa, q) ||
          persianMatch(act.descEn, q)
        );
      })
      .slice(0, q ? 6 : 4)
      .map((act) => ({
        id: `act_${act.id}`,
        groupKey: 'actions' as const,
        groupLabel: t('عملیات موجود', 'Available Actions'),
        title: lang === 'en' ? act.labelEn : act.labelFa,
        subtitle: lang === 'en' ? act.descEn : act.descFa,
        shortcut: act.order === 10 ? 'Ctrl+N' : undefined,
        icon: act.icon,
        onSelect: () => {
          onClose();
          onOpenQuickModal(act.kind);
        },
      }));

    // Safe read-only handoff to Assistant (no direct financial mutation from Command Palette)
    if (q.length >= 2) {
      actionsList.push({
        id: 'act_open_assistant',
        groupKey: 'actions',
        groupLabel: t('عملیات موجود', 'Available Actions'),
        title: t('جست‌وجو و ادامه در دستیار هوشمند', 'Continue in AI Assistant'),
        subtitle: t(
          'باز کردن دستیار برای بررسی ایمن — بدون اجرای خودکار عملیات مالی',
          'Opens assistant safely without executing financial writes'
        ),
        icon: Sparkles,
        onSelect: () => {
          onClose();
          onFilterSearch(q);
          onNavigate('assistant');
        },
      });
    }

    // 3. Searchable Records — from real workspace snapshot only
    const recordsList: PaletteResult[] = [];

    for (const p of workspace.parties
      .filter((x) => !q || persianMatch(x.name, q) || persianMatch(x.phone, q))
      .slice(0, q ? 5 : 2)) {
      recordsList.push({
        id: `pty_${p.id}`,
        groupKey: 'records',
        groupLabel: t('رکوردهای قابل جست‌وجو', 'Searchable Records'),
        title: p.name,
        subtitle: `${p.type === 'supplier' ? t('تأمین‌کننده', 'Supplier') : t('مشتری', 'Customer')} · ${toPersianDigits(p.phone || '—')}`,
        icon: User,
        onSelect: () => {
          onFilterSearch(p.name);
          onNavigate('business', 'parties');
          onClose();
        },
      });
    }

    for (const inv of workspace.invoices
      .filter((x) => !q || persianMatch(x.number, q) || persianMatch(x.partyName, q))
      .slice(0, q ? 5 : 2)) {
      recordsList.push({
        id: `inv_${inv.id}`,
        groupKey: 'records',
        groupLabel: t('رکوردهای قابل جست‌وجو', 'Searchable Records'),
        title: `${inv.number} — ${inv.partyName}`,
        subtitle: `${formatToman(inv.grandTotalRial)} · ${
          inv.status === 'confirmed'
            ? t('قطعی', 'Confirmed')
            : inv.status === 'draft'
              ? t('پیش‌نویس', 'Draft')
              : t('برگردان', 'Reversed')
        }`,
        icon: FileText,
        onSelect: () => {
          onSelectDetail({ kind: 'invoice', invoice: inv });
          onClose();
        },
      });
    }

    for (const chk of workspace.checks
      .filter(
        (x) =>
          !q ||
          persianMatch(x.partyName, q) ||
          persianMatch(x.serialNumber, q) ||
          persianMatch(x.sayadId, q) ||
          persianMatch(x.bankName, q)
      )
      .slice(0, q ? 4 : 1)) {
      recordsList.push({
        id: `chk_${chk.id}`,
        groupKey: 'records',
        groupLabel: t('رکوردهای قابل جست‌وجو', 'Searchable Records'),
        title: `${t('چک', 'Check')} ${toPersianDigits(chk.serialNumber)} — ${chk.partyName}`,
        subtitle: `${chk.bankName} · ${formatToman(chk.amountRial)}`,
        icon: CreditCard,
        onSelect: () => {
          onSelectDetail({ kind: 'check', check: chk });
          onClose();
        },
      });
    }

    for (const pr of workspace.products
      .filter((x) => !q || persianMatch(x.name, q) || persianMatch(x.sku, q))
      .slice(0, q ? 4 : 2)) {
      recordsList.push({
        id: `prd_${pr.id}`,
        groupKey: 'records',
        groupLabel: t('رکوردهای قابل جست‌وجو', 'Searchable Records'),
        title: pr.name,
        subtitle: `${t('موجودی:', 'Stock:')} ${formatNum(pr.stockQty)} ${pr.unit} · ${formatToman(pr.unitPriceRial)}`,
        icon: Package,
        onSelect: () => {
          onFilterSearch(pr.name);
          onNavigate('business', 'inventory');
          onClose();
        },
      });
    }

    return {
      pages: pagesList,
      actions: actionsList,
      records: recordsList,
      flat: [...pagesList, ...actionsList, ...recordsList],
    };
  }, [
    query,
    activeRoleId,
    enabledModules,
    workspace,
    onClose,
    onFilterSearch,
    onNavigate,
    onOpenQuickModal,
    onSelectDetail,
    t,
    lang,
    formatNum,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  let runningIndex = -1;
  const renderSection = (title: string, items: PaletteResult[]) => {
    if (items.length === 0) return null;
    return (
      <div className="py-2">
        <div className="px-4 pb-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
          {title}
        </div>
        <div className="space-y-0.5 px-2">
          {items.map((item) => {
            runningIndex += 1;
            const currentIdx = runningIndex;
            const Icon = item.icon;
            const isSelected = currentIdx === selectedIndex;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setSelectedIndex(currentIdx)}
                onClick={item.onSelect}
                className={`w-full text-start px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--brand-primary-soft)] text-[var(--text-primary)]'
                    : 'hover:bg-[var(--bg-canvas)]/70'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface-muted)]/80 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-[var(--brand-primary)]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{item.title}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate tabular-nums">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {item.shortcut && (
                    <span className="hidden sm:inline text-[10px] text-[var(--text-secondary)] tabular-nums">
                      {item.shortcut}
                    </span>
                  )}
                  <ArrowLeft className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-start justify-center pt-[10vh] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('نوار فرمان سراسری بریس', 'Beris Global Command Palette')}
        onClick={(e) => e.stopPropagation()}
        className="frosted-surface rounded-[24px] w-full max-w-2xl overflow-hidden shadow-2xl border border-[var(--border-hairline)]"
      >
        <div className="flex items-center gap-2.5 px-4 h-14 border-b border-[var(--border-hairline)]">
          <Search className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => (flat.length ? (i + 1) % flat.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) => (flat.length ? (i - 1 + flat.length) % flat.length : 0));
              } else if (e.key === 'Enter' && flat[selectedIndex]) {
                e.preventDefault();
                flat[selectedIndex].onSelect();
              }
            }}
            placeholder={t(
              'جست‌وجو در صفحات، عملیات مجاز، مشتری، فاکتور، چک یا کالا…',
              'Search pages, available actions, parties, invoices, checks, or products…'
            )}
            className="flex-1 bg-transparent text-sm focus:outline-none min-w-0"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('بستن', 'Close')}
            className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto divide-y divide-[var(--border-hairline)]">
          {flat.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
              {t('نتیجه‌ای با این عبارت یافت نشد.', 'No matching pages, actions, or records found.')}
            </div>
          ) : (
            <>
              {renderSection(t('صفحات', 'Pages'), pages)}
              {renderSection(t('عملیات موجود', 'Available Actions'), actions)}
              {renderSection(t('رکوردهای قابل جست‌وجو', 'Searchable Records'), records)}
            </>
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
          <span>
            {t(
              'Ctrl+K فرمان · Ctrl+N ایجاد سریع · ↑↓ حرکت · Enter انتخاب · Esc بستن',
              'Ctrl+K Palette · Ctrl+N Quick Create · ↑↓ Navigate · Enter Select · Esc Close'
            )}
          </span>
          <span>
            {t('بدون اجرای مستقیم فرمان‌های مالی', 'No direct financial execution')}
          </span>
        </div>
      </div>
    </div>
  );
}
