import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Clock,
  CreditCard,
  FileText,
  History,
  Inbox,
  Loader2,
  Package,
  RefreshCw,
  Search,
  ShoppingBag,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { toPersianDigits } from '../../engine/persian.ts';
import { fetchApiJson } from '../../lib/apiClient.ts';
import type { ShellPillarId } from '../../navigation/navigationRegistry.ts';

export type GlobalSearchCategory =
  | 'customers'
  | 'suppliers'
  | 'products'
  | 'invoices'
  | 'orders'
  | 'documents'
  | 'tasks'
  | 'payments'
  | 'checks'
  | 'employees'
  | 'activities';

export interface GlobalSearchResultItem {
  id: string;
  recordId: string;
  category: GlobalSearchCategory;
  categoryLabelFa: string;
  categoryLabelEn: string;
  title: string;
  subtitle: string;
  meta?: string;
  pillar: ShellPillarId;
  subTarget?: string;
}

interface GlobalSearchResponse {
  query: string;
  total: number;
  truncated: boolean;
  countsByCategory: Partial<Record<GlobalSearchCategory, number>>;
  results: GlobalSearchResultItem[];
  groups: Array<{
    category: GlobalSearchCategory;
    labelFa: string;
    labelEn: string;
    count: number;
    items: GlobalSearchResultItem[];
  }>;
}

export type CommandIntent = 'idle' | 'search' | 'transaction' | 'policy';

interface GlobalSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  intent?: CommandIntent;
  intentLabel?: string | null;
  commandBusy?: boolean;
  onSubmitCommand?: (text: string) => void;
  onOpenResult: (item: GlobalSearchResultItem) => void;
  onSearchQueryChange?: (q: string) => void;
  authToken?: string | null;
  businessId?: string;
  userId?: string;
  isEn?: boolean;
  placeholder?: string;
}

const RECENT_STORAGE_PREFIX = 'beris.recent.search.';
const MAX_RECENT = 5;

function loadRecentSearches(scopeKey: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${RECENT_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(scopeKey: string, query: string): string[] {
  const clean = query.trim();
  if (!clean || clean.length < 2) return loadRecentSearches(scopeKey);
  const existing = loadRecentSearches(scopeKey).filter((q) => q !== clean);
  const next = [clean, ...existing].slice(0, MAX_RECENT);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${RECENT_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

function clearRecentSearches(scopeKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${RECENT_STORAGE_PREFIX}${scopeKey}`);
  } catch {
    // Ignore storage errors
  }
}

function categoryIcon(cat: GlobalSearchCategory) {
  switch (cat) {
    case 'customers':
    case 'suppliers':
      return Users;
    case 'products':
      return Package;
    case 'invoices':
      return FileText;
    case 'orders':
      return ShoppingBag;
    case 'documents':
      return FileText;
    case 'tasks':
      return Inbox;
    case 'payments':
      return Wallet;
    case 'checks':
      return CreditCard;
    case 'employees':
      return User;
    case 'activities':
      return Activity;
    default:
      return Search;
  }
}

export function GlobalSearchBar({
  value,
  onChange,
  onOpenResult,
  onSearchQueryChange,
  authToken,
  businessId = 'default',
  userId = 'anon',
  isEn = false,
  placeholder,
}: GlobalSearchBarProps) {
  const tr = (fa: string, en: string) => (isEn ? en : fa);
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));
  const scopeKey = `${businessId}.${userId}`;

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<GlobalSearchResponse | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [recent, setRecent] = useState<string[]>(() => loadRecentSearches(scopeKey));
  const [retryNonce, setRetryNonce] = useState(0);

  // Clear result data immediately when the authenticated scope changes.
  // Search results from a previous business/user must never remain on screen.
  useEffect(() => {
    setRecent(loadRecentSearches(scopeKey));
    setData(null);
    setError(null);
    setLoading(false);
    setActiveIndex(-1);
    setOpen(false);
  }, [scopeKey, authToken]);

  // Global keyboard shortcut: '/' focuses Global Search when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        const isEditable =
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          Boolean((e.target as HTMLElement | null)?.isContentEditable);
        if (!isEditable) {
          e.preventDefault();
          inputRef.current?.focus();
          setOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  // Debounced live query to scoped server-side /api/search
  useEffect(() => {
    const trimmed = value.trim();
    if (!open || !authToken || trimmed.length < 2) {
      setData(null);
      setError(null);
      setLoading(false);
      setActiveIndex(-1);
      return;
    }

    // Never show the previous query's hits while the new request is debouncing.
    setData(null);
    setError(null);
    setActiveIndex(-1);
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const payload = await fetchApiJson<GlobalSearchResponse>({
          url: `/api/search?q=${encodeURIComponent(trimmed)}&limit=28`,
          token: authToken,
          signal: controller.signal,
        });
        setData(payload);
        setActiveIndex(-1);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setError(
          err instanceof Error
            ? err.message
            : tr('خطا در جست‌وجوی اطلاعات مجاز', 'Failed to search authorized records')
        );
        setData(null);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value, open, authToken, retryNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const flatResults = useMemo(() => data?.results ?? [], [data]);

  const handleSelectItem = useCallback(
    (item: GlobalSearchResultItem) => {
      if (value.trim().length >= 2) {
        setRecent(saveRecentSearch(scopeKey, value));
      }
      setOpen(false);
      onSearchQueryChange?.(value.trim());
      onOpenResult(item);
    },
    [onOpenResult, onSearchQueryChange, scopeKey, value]
  );

  const handleSelectRecent = (term: string) => {
    onChange(term);
    onSearchQueryChange?.(term);
    setOpen(true);
    inputRef.current?.focus();
  };

  const showDropdown = open && (value.trim().length >= 2 || recent.length > 0);

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = value.trim();
          if (!trimmed) return;
          if (activeIndex >= 0 && flatResults[activeIndex]) {
            handleSelectItem(flatResults[activeIndex]);
            return;
          }
          setRecent(saveRecentSearch(scopeKey, trimmed));
          onSearchQueryChange?.(trimmed);
          setOpen(true);
        }}
        className="flex items-center gap-2 min-w-0 w-full"
      >
        <Search className="w-4 h-4 text-[var(--text-secondary)] shrink-0 ms-1" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-autocomplete="list"
          aria-label={tr('جست‌وجوی سراسری در اطلاعات مجاز', 'Global search across authorized records')}
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              inputRef.current?.blur();
            } else if (e.key === 'ArrowDown' && flatResults.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev + 1) % flatResults.length);
            } else if (e.key === 'ArrowUp' && flatResults.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev <= 0 ? flatResults.length - 1 : prev - 1));
            }
          }}
          placeholder={
            placeholder ??
            tr(
              'جست‌وجوی مشتری، فاکتور، کالا، چک یا وظیفه… ( / )',
              'Search customers, invoices, items, checks or tasks… ( / )'
            )
          }
          className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm py-2 focus:outline-none placeholder:text-[var(--text-secondary)]/80"
        />

        {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--brand-primary)] shrink-0" />}

        {!value.trim() && (
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-[var(--bg-surface-muted)] text-[10px] font-medium text-[var(--text-secondary)] shrink-0 tabular-nums">
            /
          </kbd>
        )}

        {value.trim() && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              onSearchQueryChange?.('');
              setData(null);
              setError(null);
              inputRef.current?.focus();
            }}
            aria-label={tr('پاک کردن عبارت', 'Clear input')}
            className="w-7 h-7 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer text-[var(--text-secondary)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </form>

      {/* Live Scoped Search Dropdown */}
      {showDropdown && (
        <div
          role="listbox"
          aria-label={tr('نتایج جست‌وجوی سراسری', 'Global search results')}
          className="absolute inset-x-0 top-full mt-2 z-50 max-h-[68vh] overflow-y-auto rounded-2xl frosted-surface border border-[var(--border-hairline)] shadow-2xl p-2 space-y-2"
        >
          {/* Recent searches when query is empty/short */}
          {value.trim().length < 2 && recent.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5" />
                  <span>{tr('جست‌وجوهای اخیر', 'Recent searches')}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    clearRecentSearches(scopeKey);
                    setRecent([]);
                  }}
                  className="text-[10px] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {tr('پاک کردن', 'Clear')}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 px-2 pb-1">
                {recent.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => handleSelectRecent(term)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/40 text-xs text-[var(--text-primary)] cursor-pointer"
                  >
                    <Clock className="w-3 h-3 text-[var(--text-secondary)]" />
                    <span>{term}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Unauthenticated offline fallback notice */}
          {value.trim().length >= 2 && !authToken && (
            <div className="px-3 py-4 text-center text-xs text-[var(--text-secondary)]">
              {tr(
                'برای جست‌وجوی سراسری مجاز در سرور، وارد حساب کاربری شوید.',
                'Sign in to search authorized records from the server.'
              )}
            </div>
          )}

          {/* Loading state */}
          {value.trim().length >= 2 && authToken && loading && !data && (
            <div className="px-3 py-6 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-primary)]" />
              <span>{tr('در حال جست‌وجو در اطلاعات مجاز…', 'Searching authorized records…')}</span>
            </div>
          )}

          {/* Error state */}
          {value.trim().length >= 2 && error && (
            <div className="px-3 py-3 rounded-xl bg-[var(--status-danger)]/10 text-[var(--status-danger)] text-xs flex flex-wrap items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="min-w-0 flex-1">{error}</span>
              {authToken && (
                <button
                  type="button"
                  data-testid="global-search-retry"
                  onClick={() => {
                    setData(null);
                    setError(null);
                    setActiveIndex(-1);
                    setLoading(true);
                    setRetryNonce((current) => current + 1);
                  }}
                  className="min-h-[30px] px-2.5 rounded-full border border-[var(--status-danger)]/25 hover:bg-[var(--status-danger)]/10 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  {tr('دوباره تلاش کن', 'Retry search')}
                </button>
              )}
            </div>
          )}

          {/* Empty state */}
          {value.trim().length >= 2 && authToken && !loading && !error && data && data.total === 0 && (
            <div className="px-3 py-6 text-center space-y-1">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                {tr('نتیجه‌ای در محدوده دسترسی شما یافت نشد', 'No permitted results found')}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {tr(
                  'نام مشتری، شماره فاکتور، کد کالا، شماره چک یا عنوان وظیفه دیگری را امتحان کنید.',
                  'Try another customer name, invoice number, SKU, check serial, or task title.'
                )}
              </div>
            </div>
          )}

          {/* Categorized results */}
          {data && data.groups.length > 0 && (
            <div className="space-y-2">
              <div className="px-2.5 pt-1 text-[11px] text-[var(--text-secondary)] flex items-center justify-between tabular-nums">
                <span>
                  {tr(
                    `${fmtNum(data.total)} نتیجه مجاز پیدا شد`,
                    `${data.total} permitted result(s) found`
                  )}
                </span>
                {data.truncated && (
                  <span>{tr('نمایش موارد برتر', 'Showing top matches')}</span>
                )}
              </div>

              {data.groups.map((group) => {
                const GroupIcon = categoryIcon(group.category);
                return (
                  <div key={group.category} className="space-y-0.5">
                    <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5">
                        <GroupIcon className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                        <span>{isEn ? group.labelEn : group.labelFa}</span>
                      </span>
                      <span className="tabular-nums text-[10px]">{fmtNum(group.count)}</span>
                    </div>
                    {group.items.map((item) => {
                      const idx = flatResults.findIndex((r) => r.id === item.id);
                      const isSelected = idx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => handleSelectItem(item)}
                          className={`w-full px-3 py-2 rounded-xl text-start flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[var(--brand-primary-soft)] text-[var(--text-primary)]'
                              : 'hover:bg-[var(--bg-surface-muted)]/80 text-[var(--text-primary)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">{item.title}</div>
                            <div className="text-[11px] text-[var(--text-secondary)] truncate tabular-nums">
                              {item.subtitle}
                            </div>
                          </div>
                          {item.meta && (
                            <span className="text-[11px] font-medium text-[var(--brand-primary)] whitespace-nowrap shrink-0 tabular-nums">
                              {item.meta}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
