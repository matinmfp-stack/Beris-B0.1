import { useEffect, useReducer, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Briefcase,
  Building2,
  Cpu,
  HelpCircle,
  Home,
  Inbox,
  LayoutDashboard,
  LineChart,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { toPersianDigits } from '../engine/persian.ts';
import { ROLE_LABELS } from './format.ts';
import { createInitialPrototypeState, PROTOTYPE_BRANCHES, ROLE_DEFINITIONS } from './mockData.ts';
import { PrototypeAiPanel } from './PrototypeAiPanel.tsx';
import { PrototypeCommandBar } from './PrototypeCommandBar.tsx';
import { PrototypeContextPanel } from './PrototypeContextPanel.tsx';
import { PrototypeHomeView } from './PrototypeHomeView.tsx';
import { PrototypeQuickCreate } from './PrototypeQuickCreate.tsx';
import { PrototypeDock } from './PrototypeDock.tsx';
import {
  PrototypeAdminView,
  PrototypeAiWorkforceView,
  PrototypeBusinessSpaceView,
  PrototypeIntelligenceView,
} from './PrototypeSecondaryHubs.tsx';
import { PrototypeWorkCenterView } from './PrototypeWorkCenterView.tsx';
import { PrototypeWorkspaceView } from './PrototypeWorkspaceView.tsx';
import { prototypeReducer } from './state.ts';
import type { PrototypeHubId, PrototypeRoleId } from './types.ts';

interface PrototypeAppProps {
  onExitPrototype?: () => void;
}

const SIDEBAR_ITEMS: Array<{
  id: PrototypeHubId;
  label: string;
  icon: typeof Home;
  primary?: boolean;
  roles?: PrototypeRoleId[];
}> = [
  { id: 'home', label: 'خانه', icon: Home, primary: true },
  { id: 'work_center', label: 'مرکز کار', icon: Inbox, primary: true },
  { id: 'workspace', label: 'فضای کار شخصی', icon: LayoutDashboard, primary: true },
  { id: 'business_space', label: 'فضای کسب‌وکار', icon: Briefcase, roles: ['owner', 'accountant', 'warehouse', 'sales', 'procurement'] },
  { id: 'intelligence', label: 'هوشمندی', icon: LineChart, roles: ['owner', 'accountant', 'procurement'] },
  { id: 'ai_workforce', label: 'نیروی کار هوشمند', icon: Cpu, roles: ['owner', 'procurement'] },
  { id: 'system_admin', label: 'مدیریت سیستم', icon: Settings, roles: ['owner'] },
];

export default function PrototypeApp({ onExitPrototype }: PrototypeAppProps) {
  const [state, dispatch] = useReducer(prototypeReducer, undefined, createInitialPrototypeState);
  const [notifOpen, setNotifOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [simpleModes, setSimpleModes] = useState<Partial<Record<PrototypeRoleId, boolean>>>(() => {
    const roles: PrototypeRoleId[] = ['owner', 'accountant', 'warehouse', 'sales', 'procurement'];
    return roles.reduce((acc, role) => {
      try {
        acc[role] = window.localStorage.getItem(`beris.prototype.simple.${role}`) === '1';
      } catch {
        acc[role] = false;
      }
      return acc;
    }, {} as Partial<Record<PrototypeRoleId, boolean>>);
  });
  const simpleMode = Boolean(simpleModes[state.activeRole]);
  const toggleSimpleMode = () => {
    const next = !simpleMode;
    setSimpleModes((current) => ({ ...current, [state.activeRole]: next }));
    try {
      window.localStorage.setItem(`beris.prototype.simple.${state.activeRole}`, next ? '1' : '0');
    } catch {
      // Keep the prototype usable when browser storage is disabled.
    }
  };

  const exitToProd =
    onExitPrototype ??
    (() => {
      const url = new URL(window.location.href);
      url.searchParams.delete('prototype');
      url.hash = '';
      window.location.href = url.pathname + url.search;
    });

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', state.isDark);
  }, [state.isDark]);

  // Global keyboard shortcuts: Ctrl/Cmd+K and Ctrl/Cmd+N
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isMod = e.metaKey || e.ctrlKey;
      if (isMod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        dispatch({ type: 'SET_COMMAND_BAR', open: !state.commandBarOpen });
      } else if (isMod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        dispatch({ type: 'OPEN_QUICK_CREATE' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.commandBarOpen]);

  // Auto-dismiss toast
  useEffect(() => {
    if (!state.toast) return;
    const timer = window.setTimeout(() => dispatch({ type: 'CLEAR_TOAST' }), 4200);
    return () => window.clearTimeout(timer);
  }, [state.toast]);

  const roleDef = ROLE_DEFINITIONS[state.activeRole];
  const visibleSidebarItems = SIDEBAR_ITEMS.filter(
    (item) =>
      (!item.roles || item.roles.includes(state.activeRole)) &&
      (!simpleMode || ['home', 'work_center', 'workspace', roleDef.shortcuts[0]?.hub].includes(item.id))
  );
  const unreadCount = state.notifications.filter((n) => !n.read).length;
  const pendingApprovalCount = state.approvals.filter((a) => a.status === 'pending').length;

  return (
    <div dir="rtl" className="min-h-screen spatial-backdrop text-[var(--text-primary)] flex flex-col">
      {/* Persistent clear Prototype / Demo Data banner */}
      <div className="bg-[var(--bg-surface-solid)] border-b border-[var(--border-hairline)] px-4 py-1.5 flex items-center justify-between gap-3 text-[11px] text-[var(--text-secondary)]">
        <div className="truncate">
          <span className="font-bold text-[var(--brand-primary)]">Prototype / داده‌های نمایشی</span>
          <span className="hidden sm:inline"> · هیچ تغییری در پایگاه داده واقعی یا عملیات مالی ثبت نمی‌شود</span>
        </div>
        <button
          type="button"
          onClick={exitToProd}
          className="text-[var(--text-primary)] hover:text-[var(--brand-primary)] font-medium whitespace-nowrap shrink-0 cursor-pointer"
        >
          بازگشت به نسخه اصلی
        </button>
      </div>

      <div className="flex-1 flex min-w-0">
        {/* Desktop Collapsible Sidebar (Progressive Disclosure) */}
        <aside
          aria-label="منوی اصلی Prototype"
          className={`hidden md:flex flex-col shrink-0 border-e border-[var(--border-hairline)] bg-[var(--bg-surface)]/85 backdrop-blur-xl transition-[width] duration-200 ${
            state.sidebarCollapsed ? 'w-[76px]' : 'w-[248px]'
          }`}
        >
          <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-[var(--border-hairline)]">
            {!state.sidebarCollapsed && (
              <span className="text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0">
                بریس
              </span>
            )}
            <button
              type="button"
              onClick={() => dispatch({ type: 'TOGGLE_SIDEBAR' })}
              aria-label={state.sidebarCollapsed ? 'باز کردن منو' : 'جمع کردن منو'}
              className="w-9 h-9 rounded-xl hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer shrink-0 mx-auto"
            >
              <Menu className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex-1 p-3 space-y-1">
            {visibleSidebarItems.map((item) => {
              const Icon = item.icon;
              const active = state.activeHub === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={state.sidebarCollapsed ? item.label : undefined}
                  onClick={() => dispatch({ type: 'SET_HUB', hub: item.id })}
                  className={`w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!state.sidebarCollapsed && (
                    <span className="flex-1 text-start truncate">{item.label}</span>
                  )}
                  {!state.sidebarCollapsed && item.id === 'work_center' && pendingApprovalCount > 0 && (
                    <span className="text-xs tabular-nums text-[var(--status-warning)] font-semibold">
                      {toPersianDigits(pendingApprovalCount)}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {!state.sidebarCollapsed && (
            <div className="p-3 border-t border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_AI_DRAWER', open: true })}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--brand-primary-soft)] text-xs font-semibold text-[var(--brand-primary)] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>دستیار هوشمند</span>
              </button>
            </div>
          )}
        </aside>

        {/* Main Column */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Top Bar */}
          <header className="sticky top-0 z-30 min-h-16 h-auto px-3 sm:px-5 xl:px-8 py-2 frosted-surface border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
            {/* Start zone: Branch Switcher + Command Bar Trigger */}
            <div className="flex items-center gap-2.5 min-w-0 flex-1 basis-[min(100%,620px)]">
              <span className="md:hidden text-base font-bold text-[var(--text-primary)] whitespace-nowrap shrink-0">
                بریس
              </span>

              <div className="hidden sm:flex items-center gap-1.5 min-w-0">
                <Building2 className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                <select
                  aria-label="انتخاب شعبه"
                  value={state.activeBranchId}
                  onChange={(e) => dispatch({ type: 'SET_BRANCH', branchId: e.target.value })}
                  className="min-h-[38px] bg-transparent text-xs font-semibold text-[var(--text-primary)] focus:outline-none cursor-pointer max-w-[165px] truncate"
                >
                  <option value="all">همه شعب (تهران و غرب)</option>
                  {PROTOTYPE_BRANCHES.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_COMMAND_BAR', open: true })}
                aria-label="باز کردن جستجو و نوار فرمان"
                className="flex-1 min-w-[150px] max-w-none 2xl:max-w-[680px] min-h-[40px] px-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/40 flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] transition-colors cursor-pointer min-w-0"
              >
                <span className="flex items-center gap-2 truncate">
                  <Search className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">جستجو یا فرمان...</span>
                </span>
                <span className="hidden lg:inline tabular-nums text-[11px] shrink-0">Ctrl+K</span>
              </button>
            </div>

            {/* End zone: working top bar controls */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 ms-auto">
              <button
                type="button"
                onClick={() => dispatch({ type: 'OPEN_QUICK_CREATE' })}
                className="hidden sm:flex min-h-[40px] px-3 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold items-center gap-1.5 hover:bg-[var(--brand-primary-hover)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>ایجاد سریع</span>
              </button>

              <button
                type="button"
                onClick={() => dispatch({ type: 'TOGGLE_ONLINE' })}
                title={state.isOnline ? 'وضعیت نمایشی: آنلاین (کلیک برای شبیه‌سازی آفلاین)' : 'وضعیت نمایشی: آفلاین'}
                aria-label="تغییر وضعیت آنلاین و آفلاین نمایشی"
                className="w-10 h-10 rounded-xl hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
              >
                {state.isOnline ? (
                  <Wifi className="w-4 h-4 text-[var(--status-success)]" />
                ) : (
                  <WifiOff className="w-4 h-4 text-[var(--status-warning)]" />
                )}
              </button>

              {/* Notifications */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((v) => !v);
                    setHelpOpen(false);
                    setProfileOpen(false);
                  }}
                  aria-label="اعلان‌ها"
                  className="w-10 h-10 rounded-xl hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer relative"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute top-1.5 end-1.5 text-[10px] font-bold leading-none text-[var(--status-danger)] tabular-nums">
                      {toPersianDigits(unreadCount)}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute end-0 mt-2 w-80 max-w-[90vw] rounded-2xl frosted-surface border border-[var(--border-hairline)] shadow-2xl p-3 space-y-2 z-50">
                    <div className="flex items-center justify-between text-xs px-1">
                      <span className="font-bold">اعلان‌های نمایشی</span>
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'MARK_ALL_NOTIFICATIONS_READ' })}
                        className="text-[var(--brand-primary)] cursor-pointer"
                      >
                        خوانده شد
                      </button>
                    </div>
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {state.notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            if (n.linkedEntityType && n.linkedEntityId) {
                              dispatch({
                                type: 'PUSH_CONTEXT',
                                selection: { kind: n.linkedEntityType, id: n.linkedEntityId },
                              });
                            }
                          }}
                          className={`w-full py-2.5 px-2 text-start text-xs hover:bg-[var(--bg-surface-muted)]/60 rounded-lg cursor-pointer ${
                            n.read ? 'opacity-70' : ''
                          }`}
                        >
                          <div className="font-semibold text-[var(--text-primary)]">{n.title}</div>
                          <div className="text-[var(--text-secondary)] mt-0.5">{n.detail}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Help */}
              <div className="relative hidden sm:block">
                <button
                  type="button"
                  onClick={() => {
                    setHelpOpen((v) => !v);
                    setNotifOpen(false);
                    setProfileOpen(false);
                  }}
                  aria-label="راهنما"
                  className="w-10 h-10 rounded-xl hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
                >
                  <HelpCircle className="w-4 h-4" />
                </button>
                {helpOpen && (
                  <div className="absolute end-0 mt-2 w-72 rounded-2xl frosted-surface border border-[var(--border-hairline)] shadow-2xl p-4 text-xs space-y-2 z-50">
                    <div className="font-bold text-[var(--text-primary)]">راهنمای میانبرهای نمونه</div>
                    <div className="text-[var(--text-secondary)] leading-relaxed space-y-1">
                      <div>Ctrl+K: نوار فرمان و جستجوی سراسری</div>
                      <div>Ctrl+N: ایجاد سریع فرم‌های کوتاه</div>
                      <div>Esc: بستن پنل کناری و پنجره‌ها</div>
                    </div>
                    <div className="pt-2 border-t border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)]">
                      تمام داده‌های این بخش نمایشی و مستقل از سرور هستند.
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={toggleSimpleMode}
                aria-label={simpleMode ? 'فعال‌کردن حالت حرفه‌ای' : 'فعال‌کردن حالت ساده'}
                aria-pressed={simpleMode}
                className={`min-h-[40px] px-2.5 rounded-xl border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                  simpleMode
                    ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] border-[var(--brand-primary)]/30'
                    : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
                }`}
              >
                {simpleMode ? 'حالت ساده' : 'حالت حرفه‌ای'}
              </button>

              {/* Theme toggle */}
              <button
                type="button"
                onClick={() => dispatch({ type: 'TOGGLE_DARK' })}
                aria-label="تغییر تم روشن و تیره"
                className="w-10 h-10 rounded-xl hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
              >
                {state.isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {/* Profile & Role Switcher */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen((v) => !v);
                    setNotifOpen(false);
                    setHelpOpen(false);
                  }}
                  aria-label="پروفایل و تغییر نقش"
                  className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/40 flex items-center gap-2 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span className="text-[var(--brand-primary)]">{roleDef.avatarInitials}</span>
                  <span className="hidden lg:inline">{roleDef.titleFa}</span>
                </button>

                {profileOpen && (
                  <div className="absolute end-0 mt-2 w-64 rounded-2xl frosted-surface border border-[var(--border-hairline)] shadow-2xl p-2 space-y-1 z-50">
                    <div className="px-3 py-2 border-b border-[var(--border-hairline)] text-xs">
                      <div className="font-bold text-[var(--text-primary)]">{roleDef.personName}</div>
                      <div className="text-[var(--text-secondary)]">تغییر سریع نقش نمایشی</div>
                    </div>
                    {([
                      { label: 'مدیریت', roles: ['owner'] as PrototypeRoleId[] },
                      { label: 'مالی و حسابداری', roles: ['accountant'] as PrototypeRoleId[] },
                      { label: 'فروش و مشتریان', roles: ['sales'] as PrototypeRoleId[] },
                      { label: 'عملیات و زنجیره تأمین', roles: ['warehouse', 'procurement'] as PrototypeRoleId[] },
                    ]).map((group) => (
                      <div key={group.label} className="space-y-1">
                        <div className="px-3 pt-2 text-[10px] font-semibold text-[var(--text-secondary)]">{group.label}</div>
                        {group.roles.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          dispatch({ type: 'SET_ROLE', role: r });
                          setProfileOpen(false);
                        }}
                        className={`w-full px-3 py-2 rounded-xl text-xs text-start flex items-center justify-between cursor-pointer ${
                          state.activeRole === r
                            ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]'
                        }`}
                      >
                        <span>{ROLE_LABELS[r]}</span>
                        <span className="text-[11px] opacity-75">{ROLE_DEFINITIONS[r].personName}</span>
                      </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* Main Content Area */}
          <main className="flex-1 w-full max-w-[1840px] mx-auto px-4 sm:px-6 lg:px-8 2xl:px-12 py-5 sm:py-6 pb-40 md:pb-36 min-w-0">
            {state.activeHub === 'home' && <PrototypeHomeView state={state} dispatch={dispatch} simpleMode={simpleMode} />}
            {state.activeHub === 'workspace' && <PrototypeWorkspaceView state={state} dispatch={dispatch} />}
            {state.activeHub === 'work_center' && <PrototypeWorkCenterView state={state} dispatch={dispatch} />}
            {state.activeHub === 'business_space' && <PrototypeBusinessSpaceView state={state} dispatch={dispatch} />}
            {state.activeHub === 'intelligence' && <PrototypeIntelligenceView state={state} dispatch={dispatch} />}
            {state.activeHub === 'ai_workforce' && <PrototypeAiWorkforceView state={state} dispatch={dispatch} />}
            {state.activeHub === 'system_admin' && (
              <PrototypeAdminView state={state} onExitPrototype={exitToProd} />
            )}
          </main>
        </div>
      </div>

      {/* Mobile Bottom Navigation (5 items: خانه, مرکز کار, ایجاد سریع, دستیار, فضای کار) */}
      <nav
        aria-label="ناوبری موبایل"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 frosted-surface border-t border-[var(--border-hairline)] pb-safe"
      >
        <div className="grid grid-cols-5 items-center h-16 px-1">
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_HUB', hub: 'home' })}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] cursor-pointer ${
              state.activeHub === 'home' ? 'text-[var(--brand-primary)] font-semibold' : 'text-[var(--text-secondary)]'
            }`}
          >
            <Home className="w-5 h-5" />
            <span>خانه</span>
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_HUB', hub: 'work_center' })}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] cursor-pointer ${
              state.activeHub === 'work_center' ? 'text-[var(--brand-primary)] font-semibold' : 'text-[var(--text-secondary)]'
            }`}
          >
            <Inbox className="w-5 h-5" />
            <span>مرکز کار</span>
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: 'OPEN_QUICK_CREATE' })}
            aria-label="ایجاد سریع"
            className="min-h-[48px] mx-auto w-12 h-12 rounded-2xl bg-[var(--brand-primary)] text-white flex items-center justify-center shadow-md cursor-pointer"
          >
            <Plus className="w-6 h-6" />
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_AI_DRAWER', open: true })}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] text-[var(--text-secondary)] cursor-pointer"
          >
            <Sparkles className="w-5 h-5" />
            <span>دستیار</span>
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_HUB', hub: 'workspace' })}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] cursor-pointer ${
              state.activeHub === 'workspace' ? 'text-[var(--brand-primary)] font-semibold' : 'text-[var(--text-secondary)]'
            }`}
          >
            <LayoutDashboard className="w-5 h-5" />
            <span>فضای کار</span>
          </button>
        </div>
      </nav>

      {/* Toast Feedback */}
      <AnimatePresence>
        {state.toast && (
          <div className="fixed bottom-20 md:bottom-6 inset-x-0 z-[60] flex justify-center px-4 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              className="pointer-events-auto max-w-[92vw] px-4 py-2.5 rounded-2xl bg-[var(--bg-surface-solid)] border border-[var(--border-hairline)] shadow-xl text-xs font-medium text-[var(--text-primary)] flex items-center gap-3"
            >
              <span>{state.toast.message}</span>
              <button
                type="button"
                onClick={() => dispatch({ type: 'CLEAR_TOAST' })}
                aria-label="بستن پیام"
                className="text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Overlays (single-layer, no nested modals) */}
      <PrototypeDock state={state} dispatch={dispatch} sidebarCollapsed={state.sidebarCollapsed} onOpenCommand={() => dispatch({ type: 'SET_COMMAND_BAR', open: true })} />
      <PrototypeCommandBar state={state} dispatch={dispatch} />
      <PrototypeQuickCreate state={state} dispatch={dispatch} />
      <PrototypeContextPanel state={state} dispatch={dispatch} />
      <PrototypeAiPanel state={state} dispatch={dispatch} />
    </div>
  );
}
