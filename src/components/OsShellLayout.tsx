import { type ReactNode, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bell,
  Briefcase,
  Camera,
  Check,
  ChevronDown,
  Clock,
  Command,
  CreditCard,
  FileText,
  GitBranch,
  HelpCircle,
  Inbox,
  Languages,
  Menu,
  Moon,
  Package,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Settings,
  ShoppingBag,
  Sparkles,
  Sun,
  User,
  Users,
  Warehouse,
  Wifi,
  WifiOff,
  X,
  Bot,
} from 'lucide-react';
import { useWorkspaceContext } from '../contexts/WorkspaceContext.tsx';
import type { RoleId } from '../engine/osContracts.ts';
import { toPersianDigits } from '../engine/persian.ts';
import { ROLE_WORKSPACES } from '../engine/policies.ts';
import {
  getAuthorizedQuickCreateActions,
  getPermissionsForRole,
  getPillarMeta,
  getVisibleNavigationGroupsForContext,
  resolveActiveNavItem,
  type ShellPillarId,
} from '../navigation/navigationRegistry.ts';
import {
  getAccentSwatch,
  getRoleAccent,
  resolveEffectiveAccent,
} from '../lib/workspaceTheme.ts';
import { AiDock } from './os/AiDock.tsx';
import { UniversalContextInspector } from './os/UniversalContextInspector.tsx';
import { GlassSheet } from './os/GlassPrimitives.tsx';
import {
  GlobalSearchBar,
  type GlobalSearchResultItem,
} from './os/GlobalSearchBar.tsx';
import { IdentityAvatar } from './os/IdentityAvatar.tsx';
import { WorkspaceSwitcher } from './os/WorkspaceSwitcher.tsx';
import { PersonalizeSheet } from './PersonalizeSheet.tsx';

export type OsPillarId = ShellPillarId;
export type CommandIntent = 'idle' | 'search' | 'transaction' | 'policy';

const ROLE_SELECTOR_GROUPS: Array<{
  id: string;
  labelFa: string;
  labelEn: string;
  roles: RoleId[];
}> = [
  { id: 'leadership', labelFa: 'مدیریت', labelEn: 'Management', roles: ['admin'] },
  { id: 'finance', labelFa: 'مالی و حسابداری', labelEn: 'Finance', roles: ['accountant'] },
  { id: 'commercial', labelFa: 'فروش و مشتریان', labelEn: 'Sales & Customers', roles: ['sales'] },
  { id: 'operations', labelFa: 'عملیات و زنجیره تأمین', labelEn: 'Operations & Supply', roles: ['buyer', 'warehouse'] },
  { id: 'people', labelFa: 'منابع انسانی', labelEn: 'People', roles: ['hr'] },
  { id: 'other', labelFa: 'سایر دسترسی‌ها', labelEn: 'Other Access', roles: ['medical_plugin', 'restricted'] },
];

/**
 * Deterministic lightweight classifier so the Command Pill visually separates
 * table/data search from transactional AI drafts and access policy rules.
 */
export function detectCommandIntent(raw: string): CommandIntent {
  const t = raw.trim();
  if (!t) return 'idle';
  if (/(سقف|شیفت|پورسانت|تارگت|هدف|غیرفعال|خارج از شیفت|محدود|دسترسی|تایید.*را)/.test(t)) {
    return 'policy';
  }
  if (
    /(بفروش|فروش به|بخر|خرید از|پیش.?فاکتور|سفارش|ثبت چک|چک صیادی|تسویه|دریافت از|پرداخت به|هزینه|مرجوع)/.test(
      t
    )
  ) {
    return 'transaction';
  }
  return 'search';
}

interface MobileNavTab {
  id: string;
  label: string;
  icon: typeof Sparkles;
  pillar: OsPillarId;
  subTarget?: string;
  badge?: number;
}

function getMobileTabsForRole(
  role: RoleId,
  approvalBadge: number,
  financeBadge: number,
  isEn: boolean
): MobileNavTab[] {
  const L = (fa: string, en: string) => (isEn ? en : fa);
  if (role === 'warehouse' || role === 'medical_plugin') {
    return [
      { id: 'home', label: L('خانه', 'Home'), icon: Sparkles, pillar: 'home' },
      { id: 'pods', label: L('رسیدها', 'Receipts'), icon: GitBranch, pillar: 'work_center', subTarget: 'pods', badge: approvalBadge },
      { id: 'ocr', label: L('اسکن', 'Scan'), icon: Camera, pillar: 'work_center', subTarget: 'ocr' },
      { id: 'inventory', label: L('انبار', 'Stock'), icon: Package, pillar: 'business_space', subTarget: 'inventory' },
    ];
  }
  if (role === 'sales') {
    return [
      { id: 'home', label: L('خانه', 'Home'), icon: Sparkles, pillar: 'home' },
      { id: 'sales', label: L('فروش', 'Sales'), icon: FileText, pillar: 'business_space', subTarget: 'sales' },
      { id: 'parties', label: L('مشتریان', 'Clients'), icon: Users, pillar: 'business_space', subTarget: 'parties' },
      { id: 'approvals', label: L('مرکز کار', 'Work'), icon: Inbox, pillar: 'work_center', subTarget: 'approvals', badge: approvalBadge },
    ];
  }
  if (role === 'buyer') {
    return [
      { id: 'home', label: L('خانه', 'Home'), icon: Sparkles, pillar: 'home' },
      { id: 'ocr', label: L('اسکن', 'Scan'), icon: Camera, pillar: 'work_center', subTarget: 'ocr' },
      { id: 'purchases', label: L('خرید', 'Buy'), icon: ShoppingBag, pillar: 'business_space', subTarget: 'purchases' },
      { id: 'pods', label: L('مرکز کار', 'Work'), icon: GitBranch, pillar: 'work_center', subTarget: 'pods', badge: approvalBadge },
    ];
  }
  if (role === 'admin') {
    return [
      { id: 'home', label: L('خانه', 'Home'), icon: Sparkles, pillar: 'home' },
      { id: 'approvals', label: L('تأییدها', 'Approvals'), icon: Inbox, pillar: 'work_center', subTarget: 'approvals', badge: approvalBadge },
      { id: 'scan', label: L('اسکن', 'Scan'), icon: Camera, pillar: 'work_center', subTarget: 'ocr' },
      { id: 'sales', label: L('فروش', 'Sales'), icon: FileText, pillar: 'business_space', subTarget: 'sales' },
    ];
  }
  if (role === 'hr') {
    return [
      { id: 'home', label: L('خانه', 'Home'), icon: Sparkles, pillar: 'home' },
      { id: 'staff', label: L('پرسنل', 'Staff'), icon: Users, pillar: 'business_space', subTarget: 'hr_assets' },
      { id: 'tasks', label: L('وظایف', 'Tasks'), icon: GitBranch, pillar: 'work_center', subTarget: 'pods', badge: approvalBadge },
      { id: 'inbox', label: L('درخواست‌ها', 'Requests'), icon: Inbox, pillar: 'work_center', subTarget: 'inbox' },
    ];
  }
  if (role === 'restricted') {
    return [
      { id: 'home', label: L('خانه', 'Home'), icon: Sparkles, pillar: 'home' },
      { id: 'inbox', label: L('درخواست‌ها', 'Requests'), icon: Inbox, pillar: 'work_center', subTarget: 'inbox' },
    ];
  }
  if (role === 'accountant') {
    return [
      { id: 'home', label: L('خانه', 'Home'), icon: Sparkles, pillar: 'home' },
      { id: 'approvals', label: L('تأییدها', 'Approvals'), icon: Inbox, pillar: 'work_center', subTarget: 'approvals', badge: approvalBadge },
      { id: 'checks', label: L('چک‌ها', 'Checks'), icon: CreditCard, pillar: 'business_space', subTarget: 'checks', badge: financeBadge },
      { id: 'accountant', label: L('دفتر کل', 'Ledger'), icon: BookOpen, pillar: 'business_space', subTarget: 'accountant' },
    ];
  }
  return [
    { id: 'home', label: L('خانه', 'Home'), icon: Sparkles, pillar: 'home' },
    { id: 'work_center', label: L('مرکز کار', 'Work'), icon: Inbox, pillar: 'work_center', badge: approvalBadge },
    { id: 'business_space', label: L('کسب‌وکار', 'Business'), icon: Briefcase, pillar: 'business_space', badge: financeBadge },
    { id: 'ai_workforce', label: L('هوشمند', 'AI Team'), icon: Bot, pillar: 'ai_workforce' },
  ];
}

interface OsShellLayoutProps {
  activePillar: OsPillarId;
  activeSubTarget?: string;
  onSelectPillar: (pillar: OsPillarId, subTarget?: string) => void;
  businessName: string;
  businesses: Array<{ id: string; name: string; tradeSegment: string }>;
  activeBusinessId: string;
  onSwitchBusiness: (businessId: string) => void;
  userName: string;
  activeRoleId: RoleId;
  onSwitchRole: (role: RoleId) => void;
  /** Optional explicit override; otherwise reads from WorkspaceContext.demoUnlocked. */
  allowRoleSwitch?: boolean;
  shiftLabelFa: string;
  isInShift: boolean;
  isOffline: boolean;
  /** Read-only session restored from the last authenticated local workspace snapshot. */
  offlineSession?: boolean;
  canReconnect?: boolean;
  onReconnect?: () => void;
  pendingQueueCount: number;
  workflowBadgeCount: number;
  approvalBadgeCount?: number;
  financeBadgeCount: number;
  notificationCount?: number;
  onOpenNotifications?: () => void;
  onOpenAiConversation?: () => void;
  /** Backward-compatible alias for older callers; now opens the unified conversation. */
  onOpenContextualAi?: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  language?: 'fa' | 'en';
  onToggleLanguage?: () => void;
  commandInput: string;
  onCommandInputChange: (val: string) => void;
  onSubmitCommand: (text: string) => void;
  searchQuery?: string;
  onSearchQueryChange?: (val: string) => void;
  commandBusy: boolean;
  isRecordingVoice: boolean;
  onToggleVoice: () => void;
  onTriggerScanCamera: () => void;
  onTriggerUploadFile?: () => void;
  onOpenCommandPalette: () => void;
  onOpenQuickAdd: () => void;
  primaryActionLabel: string;
  canGoBack?: boolean;
  onGoBack?: () => void;
  authToken?: string | null;
  onOpenSearchResult?: (item: GlobalSearchResultItem) => void;
  isLtr?: boolean;
  children: ReactNode;
}

export function OsShellLayout({
  activePillar,
  activeSubTarget,
  onSelectPillar,
  businessName,
  businesses,
  activeBusinessId,
  onSwitchBusiness,
  userName,
  activeRoleId,
  onSwitchRole,
  allowRoleSwitch,
  shiftLabelFa,
  isInShift,
  isOffline,
  offlineSession = false,
  canReconnect = false,
  onReconnect,
  pendingQueueCount,
  workflowBadgeCount,
  approvalBadgeCount,
  financeBadgeCount,
  notificationCount = 0,
  onOpenNotifications,
  onOpenAiConversation,
  onOpenContextualAi,
  darkMode,
  onToggleDarkMode,
  language = 'fa',
  onToggleLanguage,
  commandInput,
  onCommandInputChange,
  onSubmitCommand,
  onSearchQueryChange,
  commandBusy,
  isRecordingVoice,
  onToggleVoice,
  onTriggerScanCamera,
  onTriggerUploadFile,
  onOpenCommandPalette,
  onOpenQuickAdd,
  primaryActionLabel,
  canGoBack = false,
  onGoBack,
  authToken = null,
  onOpenSearchResult,
  isLtr = false,
  children,
}: OsShellLayoutProps) {
  const ctx = useWorkspaceContext();
  const hasProvider = Boolean(ctx.activeOrganization);

  // Fallback local UI state when OsShellLayout is rendered standalone outside WorkspaceProvider (e.g. unit tests)
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const [localExpandedGroups, setLocalExpandedGroups] = useState<Record<string, boolean>>({
    home: true,
    work_center: true,
    business_space: true,
    intelligence: false,
    ai_workforce: false,
    system_admin: false,
  });

  const railCollapsed = hasProvider ? ctx.uiPrefs.sidebarCollapsed : localCollapsed;
  const expandedGroups = hasProvider ? ctx.uiPrefs.expandedGroups : localExpandedGroups;
  const toggleRail = () => {
    if (hasProvider) {
      ctx.toggleSidebarCollapsed();
    } else {
      setLocalCollapsed((v) => !v);
    }
  };
  const toggleGroup = (groupId: string) => {
    if (hasProvider) {
      ctx.toggleGroupExpanded(groupId);
    } else {
      setLocalExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
    }
  };

  // Security rule: never allow client-side role switching to escalate real non-demo accounts
  const canSwitchRole = allowRoleSwitch ?? (hasProvider ? ctx.canSwitchDemoRole : true);

  const [bizMenuOpen, setBizMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [mobileProfileOpen, setMobileProfileOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [personalizeOpen, setPersonalizeOpen] = useState(false);
  const [selectedSearchResult, setSelectedSearchResult] = useState<GlobalSearchResultItem | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [localUiMode, setLocalUiMode] = useState<'simple' | 'pro'>('pro');

  const activeUiMode: 'simple' | 'pro' = hasProvider
    ? ctx.uiPrefs.uiModeOverride ?? 'pro'
    : localUiMode;
  const handleToggleUiMode = () => {
    const next: 'simple' | 'pro' = activeUiMode === 'simple' ? 'pro' : 'simple';
    if (hasProvider) {
      ctx.setUiModeOverride(next);
    } else {
      setLocalUiMode(next);
    }
  };

  const identityKey = (hasProvider && ctx.activeUser?.id) || userName;
  const activeRoleSwatch = useMemo(
    () => getAccentSwatch(getRoleAccent(activeRoleId), darkMode),
    [activeRoleId, darkMode]
  );

  const effectiveAccent = useMemo(
    () =>
      resolveEffectiveAccent(
        hasProvider ? ctx.uiPrefs.accentTheme : 'role',
        activePillar,
        activeRoleId,
        identityKey
      ),
    [hasProvider, ctx.uiPrefs.accentTheme, activePillar, activeRoleId, identityKey]
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-accent', effectiveAccent);
      document.documentElement.setAttribute('data-workspace', activePillar);
      document.documentElement.setAttribute('data-role', activeRoleId);
    }
  }, [effectiveAccent, activePillar, activeRoleId]);

  const isEn = language === 'en' || isLtr;
  const tr = (fa: string, en: string) => (isEn ? en : fa);
  const fmtNum = (val: number) => (isEn ? String(val) : toPersianDigits(val));

  const effectiveWorkBadge = approvalBadgeCount ?? workflowBadgeCount;
  const intent = useMemo(() => detectCommandIntent(commandInput), [commandInput]);
  const mobileTabs = useMemo(
    () => getMobileTabsForRole(activeRoleId, effectiveWorkBadge, financeBadgeCount, isEn),
    [activeRoleId, effectiveWorkBadge, financeBadgeCount, isEn]
  );

  // Single Source of Truth navigation groups filtered by server-derived permissions,
  // active Workspace scope, enabled modules, and user personalization
  const navGroups = useMemo(() => {
    const allowedPillars = hasProvider ? ctx.activeWorkspaceDef?.allowedPillars : undefined;
    const permitted = getVisibleNavigationGroupsForContext(
      activeRoleId,
      hasProvider ? ctx.permissions : getPermissionsForRole(activeRoleId),
      ctx.enabledModules,
      allowedPillars
    );
    if (!hasProvider) return permitted;
    const hidden = new Set(
      ctx.uiPrefs.hiddenNavGroups.filter((id) => id !== 'home' && id !== 'system_admin')
    );
    const orderMap = new Map(ctx.uiPrefs.navGroupOrder.map((id, idx) => [id, idx]));
    const personalized = permitted
      .filter((g) => !hidden.has(g.id))
      .sort((a, b) => {
        const ai = orderMap.has(a.id) ? orderMap.get(a.id)! : 100 + a.order;
        const bi = orderMap.has(b.id) ? orderMap.get(b.id)! : 100 + b.order;
        return ai - bi;
      });

    // Simple mode is a focused workspace lens, not a permission change:
    // keep only Home, Work Center, the active section, and this role's default workspace.
    if (activeUiMode !== 'simple') return personalized;
    const simpleGroupIds = new Set<string>([
      'home',
      'work_center',
      activePillar,
      ctx.activeWorkspaceDef?.defaultPillar ?? '',
    ]);
    return personalized.filter((group) => simpleGroupIds.has(group.id));
  }, [
    activeRoleId,
    activePillar,
    activeUiMode,
    ctx.enabledModules,
    ctx.permissions,
    ctx.activeWorkspaceDef?.allowedPillars,
    ctx.activeWorkspaceDef?.defaultPillar,
    hasProvider,
    ctx.uiPrefs.hiddenNavGroups,
    ctx.uiPrefs.navGroupOrder,
  ]);

  // On mobile, the drawer mirrors only the role's essential tabs and verifies each route
  // against the same effective, permission-scoped navigation registry as desktop.
  const visibleMobileTabs = useMemo(
    () =>
      mobileTabs.filter((tab) => {
        if (tab.pillar === 'home') return true;
        const subTarget = tab.subTarget === 'ocr' ? 'review' : tab.subTarget;
        return navGroups.some(
          (group) =>
            group.id === tab.pillar &&
            group.items.some((item) => !subTarget || item.subTarget === subTarget)
        );
      }),
    [mobileTabs, navGroups]
  );

  // Gate Quick Create strictly by real authorized permissions (never show blindly for restricted users)
  const canCreateAny = useMemo(() => {
    if (!hasProvider) return activeRoleId !== 'restricted';
    return getAuthorizedQuickCreateActions(ctx.permissions).length > 0;
  }, [hasProvider, ctx.permissions, activeRoleId]);

  // Normalize legacy 'ocr' alias to 'review' for active sub-route resolution
  const normalizedSubTarget = activeSubTarget === 'ocr' ? 'review' : activeSubTarget;
  const activeNavItem = useMemo(
    () => resolveActiveNavItem(activePillar, normalizedSubTarget),
    [activePillar, normalizedSubTarget]
  );
  const activePillarMeta = getPillarMeta(activePillar);

  const badgeForPillar = (id: OsPillarId) => {
    if (id === 'work_center') return effectiveWorkBadge;
    if (id === 'business_space') return financeBadgeCount;
    return 0;
  };

  const badgeForKey = (key?: 'approvals' | 'finance' | 'ocr' | 'conflicts') => {
    if (key === 'approvals') return effectiveWorkBadge;
    if (key === 'finance') return financeBadgeCount;
    if (key === 'ocr') return workflowBadgeCount;
    return 0;
  };

  const intentLabel =
    intent === 'policy'
      ? tr('سیاست دسترسی', 'Policy Rule')
      : intent === 'transaction'
        ? tr('پیش‌نویس هوشمند', 'Smart Draft')
        : intent === 'search'
          ? tr('جست‌وجو', 'Search')
          : null;

  const handleSearchInputChange = (val: string) => {
    setSearchInput(val);
    onSearchQueryChange?.(val);
  };

  const handleNavClick = (pillar: OsPillarId, subTarget?: string) => {
    // Map registry 'review' back to legacy App.tsx subTarget alias 'ocr' when in work_center
    const mappedSub =
      pillar === 'work_center' && subTarget === 'review' ? 'ocr' : subTarget;
    if (mappedSub !== undefined) {
      onSelectPillar(pillar, mappedSub);
    } else {
      onSelectPillar(pillar);
    }
    setMobileDrawerOpen(false);
  };

  const pageTitle = activeNavItem
    ? isEn
      ? activeNavItem.labelEn
      : activeNavItem.labelFa
    : activePillarMeta
      ? isEn
        ? activePillarMeta.labelEn
        : activePillarMeta.labelFa
      : tr('بریس', 'Beris');

  const pillarTitle = activePillarMeta
    ? isEn
      ? activePillarMeta.labelEn
      : activePillarMeta.labelFa
    : '';

  return (
    <div
      data-accent={effectiveAccent}
      data-workspace={activePillar}
      data-role={activeRoleId}
      data-ui-mode={activeUiMode}
      className="min-h-screen spatial-backdrop text-[var(--text-primary)] flex"
    >
      {/* Desktop Collapsible Minimal Vision Sidebar Rail */}
      <aside
        aria-label={tr('ناوبری اصلی', 'Main navigation')}
        className={`no-print hidden md:flex flex-col justify-between shrink-0 sticky top-0 z-30 h-screen sidebar-rail transition-[width] duration-200 ${
          railCollapsed ? 'w-[74px]' : 'w-[248px]'
        }`}
      >
        <div className="px-2.5 py-3.5 flex flex-col justify-between h-full gap-3 overflow-hidden">
          {/* Top: Brand, Collapse Toggle & Business Switcher */}
          <div className="space-y-3 min-h-0 flex-1 flex flex-col">
            <div className="relative shrink-0">
              <div className={`flex items-center gap-1.5 ${railCollapsed ? 'flex-col' : 'justify-between'}`}>
                <button
                  type="button"
                  onClick={() => businesses.length > 1 && setBizMenuOpen((v) => !v)}
                  className={`${railCollapsed ? 'justify-center' : 'flex-1 min-w-0'} flex items-center gap-2.5 text-start p-1.5 rounded-2xl hover:bg-[var(--bg-surface-muted)]/60 transition-colors cursor-pointer`}
                >
                  <div className="w-8 h-8 rounded-xl bg-[var(--brand-primary)] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-sm">
                    {isLtr ? 'B' : 'ب'}
                  </div>
                  {!railCollapsed && (
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-bold leading-tight truncate tracking-tight">
                        {isLtr ? 'Beris' : 'بریس'}
                      </div>
                      <div className="text-[10.5px] text-[var(--text-secondary)] truncate">{businessName}</div>
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={toggleRail}
                  title={
                    railCollapsed
                      ? tr('باز کردن منو', 'Expand sidebar')
                      : tr('جمع کردن منو', 'Collapse sidebar')
                  }
                  aria-label={
                    railCollapsed
                      ? tr('باز کردن منو', 'Expand sidebar')
                      : tr('جمع کردن منو', 'Collapse sidebar')
                  }
                  aria-expanded={!railCollapsed}
                  className="w-7 h-7 rounded-lg hover:bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  {isEn ? (
                    railCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />
                  ) : railCollapsed ? (
                    <PanelRightOpen className="w-4 h-4" />
                  ) : (
                    <PanelRightClose className="w-4 h-4" />
                  )}
                </button>
              </div>

              {bizMenuOpen && !railCollapsed && businesses.length > 1 && (
                <div className="absolute inset-x-0 top-14 z-50 glass-card p-1.5 space-y-1 shadow-xl">
                  {businesses.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => {
                        setBizMenuOpen(false);
                        onSwitchBusiness(b.id);
                      }}
                      className={`w-full text-start px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        b.id === activeBusinessId
                          ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold'
                          : 'hover:bg-[var(--bg-surface-muted)]'
                      }`}
                    >
                      <span className="truncate">{b.name}</span>
                      {b.id === activeBusinessId && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* BERIS 3.0 Authorized Responsibility Workspace Switcher */}
            {hasProvider && (
              <WorkspaceSwitcher
                collapsed={railCollapsed}
                darkMode={darkMode}
                isEn={isEn}
                onSelectWorkspace={handleNavClick}
              />
            )}

            {/* Grouped Navigation from Single Registry */}
            <nav
              className="flex-1 overflow-y-auto space-y-1 pe-0.5"
              aria-label={tr('بخش‌های اصلی سیستم', 'Core system hubs')}
            >
              {navGroups.map((group) => {
                const GroupIcon = group.icon;
                const isGroupActive = activePillar === group.pillar;
                const groupBadge = badgeForPillar(group.pillar);
                const groupLabel = isEn ? group.labelEn : group.labelFa;
                const hasMultipleItems = group.items.length > 1;
                const isExpanded = Boolean(expandedGroups[group.id] ?? group.defaultExpanded);

                return (
                  <div key={group.id} className="space-y-0.5">
                    {/* Group Header / Root Pillar Button */}
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        title={railCollapsed ? groupLabel : undefined}
                        aria-current={isGroupActive && !hasMultipleItems ? 'page' : undefined}
                        onClick={() => {
                          if (!hasMultipleItems) {
                            handleNavClick(group.items[0].pillar, group.items[0].subTarget);
                          } else {
                            handleNavClick(group.pillar);
                          }
                        }}
                        className={`flex-1 min-w-0 min-h-[42px] ${
                          railCollapsed ? 'px-0 justify-center' : 'px-3 justify-between'
                        } rounded-xl flex items-center gap-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          isGroupActive
                            ? 'bg-[var(--brand-primary)] text-white shadow-sm'
                            : 'hover:bg-[var(--bg-surface-muted)]/70 text-[var(--text-primary)]'
                        }`}
                      >
                        <span
                          className={`flex items-center gap-2.5 min-w-0 ${
                            isGroupActive ? '' : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          <GroupIcon className="w-4 h-4 shrink-0" />
                          {!railCollapsed && <span className="truncate">{groupLabel}</span>}
                        </span>
                        {!railCollapsed && groupBadge > 0 && (
                          <span
                            className={`text-[11px] font-bold tabular-nums shrink-0 ${
                              isGroupActive ? 'text-white/90' : 'text-[var(--brand-gold)]'
                            }`}
                          >
                            {fmtNum(groupBadge)}
                          </span>
                        )}
                      </button>

                      {!railCollapsed && hasMultipleItems && (
                        <button
                          type="button"
                          onClick={() => toggleGroup(group.id)}
                          aria-expanded={isExpanded}
                          aria-label={
                            isExpanded
                              ? tr(`جمع کردن گروه ${groupLabel}`, `Collapse ${groupLabel}`)
                              : tr(`باز کردن گروه ${groupLabel}`, `Expand ${groupLabel}`)
                          }
                          className="w-7 h-7 rounded-lg hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer text-[var(--text-secondary)]"
                        >
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform duration-150 ${
                              isExpanded ? 'rotate-0' : isEn ? '-rotate-90' : 'rotate-90'
                            }`}
                          />
                        </button>
                      )}
                    </div>

                    {/* Sub-pages (single-level only — zero deep nesting) */}
                    {!railCollapsed && hasMultipleItems && isExpanded && (
                      <div className="ps-4 space-y-0.5 pt-0.5 pb-1">
                        {group.items.map((item) => {
                          const ItemIcon = item.icon;
                          const itemActive =
                            activeNavItem?.id === item.id ||
                            (activePillar === item.pillar && normalizedSubTarget === item.subTarget);
                          const itemBadge = badgeForKey(item.badgeKey);
                          const itemLabel = isEn ? item.labelEn : item.labelFa;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              aria-current={itemActive ? 'page' : undefined}
                              onClick={() => handleNavClick(item.pillar, item.subTarget)}
                              className={`w-full min-h-[36px] px-2.5 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer whitespace-nowrap ${
                                itemActive
                                  ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold'
                                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]/60 hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <ItemIcon className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{itemLabel}</span>
                              </span>
                              {itemBadge > 0 && (
                                <span className="text-[10px] font-bold tabular-nums text-[var(--brand-gold)] shrink-0">
                                  {fmtNum(itemBadge)}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>

            {/* Permission-Gated Quick Create Action (hidden when user has zero create permissions) */}
            {canCreateAny && (
              <button
                type="button"
                onClick={onOpenQuickAdd}
                title={railCollapsed ? primaryActionLabel : undefined}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                {!railCollapsed && <span className="truncate">{primaryActionLabel}</span>}
              </button>
            )}
          </div>

          {/* Bottom: User + Demo-Only Role Preview + Theme & Personalize */}
          <div className="space-y-2.5 pt-3 border-t border-[var(--border-hairline)] shrink-0">
            {!railCollapsed && canSwitchRole && (
              <label className="block space-y-1">
                <span className="text-[10px] text-[var(--text-secondary)] px-1 inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: activeRoleSwatch }}
                  />
                  <span>{tr('پیش‌نمایش نقش (دمو)', 'Demo Role Preview')}</span>
                </span>
                <select
                  aria-label={tr('تغییر میز کار نقش', 'Switch active role workspace')}
                  value={activeRoleId}
                  onChange={(e) => onSwitchRole(e.target.value as RoleId)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[11px] font-medium cursor-pointer focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/20"
                >
                  {ROLE_SELECTOR_GROUPS.map((group) => (
                    <optgroup key={group.id} label={isEn ? group.labelEn : group.labelFa}>
                      {group.roles.map((rid) => (
                        <option key={rid} value={rid}>
                          {ROLE_WORKSPACES[rid].titleFa}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            )}

            <div
              className={`px-1 flex items-center ${
                railCollapsed ? 'flex-col gap-1.5' : 'justify-between gap-2'
              } text-xs`}
            >
              <div className={`flex items-center gap-2 min-w-0 ${railCollapsed ? 'justify-center' : ''}`}>
                <IdentityAvatar
                  name={userName}
                  userId={hasProvider ? ctx.activeUser?.id : userName}
                  roleId={activeRoleId}
                  colorBy={hasProvider && ctx.uiPrefs.accentTheme === 'role' ? 'role' : 'person'}
                  size="sm"
                  darkMode={darkMode}
                />
                {!railCollapsed && (
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{userName}</div>
                    <div
                      className="text-[11px] truncate font-medium"
                      style={{ color: activeRoleSwatch }}
                    >
                      {ROLE_WORKSPACES[activeRoleId]?.titleFa ?? shiftLabelFa}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setPersonalizeOpen(true)}
                  title={tr('شخصی‌سازی رنگ و بخش‌ها', 'Personalize colors & sections')}
                  aria-label={tr('شخصی‌سازی رنگ و بخش‌ها', 'Personalize colors & sections')}
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] text-[var(--brand-primary)] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <Palette className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onToggleDarkMode}
                  aria-label={darkMode ? tr('حالت روشن', 'Light mode') : tr('حالت تیره', 'Dark mode')}
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
                >
                  {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Global Top Bar — Collision-Free Fluid Flex -> Centered 3-Zone Grid on XL+ */}
        <header className="no-print sticky top-0 z-40 px-3 sm:px-5 lg:px-7 xl:px-8 pt-2.5 pb-2 header-frosted">
          <div className="w-full max-w-[1920px] mx-auto space-y-1.5">
            <div className="flex items-center gap-2 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_minmax(420px,600px)_minmax(0,1fr)] 2xl:items-center 2xl:gap-3 min-w-0">
              {/* RIGHT (RTL start): Suggested Quick Actions Cluster */}
              <div className="flex items-center gap-1.5 shrink-0 2xl:justify-self-start">
                {/* Mobile Navigation Drawer Trigger */}
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(true)}
                  aria-label={tr('باز کردن منوی ناوبری', 'Open navigation menu')}
                  className="md:hidden w-10 h-10 rounded-full glass-pill hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer text-[var(--text-primary)]"
                >
                  <Menu className="w-4 h-4" />
                </button>

                {/* Back Button (mobile + desktop) */}
                {canGoBack && onGoBack && (
                  <button
                    type="button"
                    onClick={onGoBack}
                    aria-label={tr('برگشت', 'Back')}
                    className="h-10 px-2.5 xl:px-3.5 rounded-full glass-pill hover:bg-[var(--bg-surface-muted)] flex items-center justify-center gap-1.5 shrink-0 cursor-pointer text-xs font-semibold text-[var(--text-primary)] transition-colors"
                  >
                    {isEn ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
                    <span className="hidden xl:inline">{tr('برگشت', 'Back')}</span>
                  </button>
                )}

                {/* Desktop Quick Create Pill (strictly permission-gated; hidden for restricted users) */}
                {canCreateAny && (
                  <button
                    type="button"
                    onClick={onOpenQuickAdd}
                    aria-label={primaryActionLabel}
                    className="hidden md:inline-flex h-10 px-3 xl:px-3.5 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white shadow-md items-center gap-1.5 text-xs font-semibold shrink-0 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    <span className="hidden xl:inline">{primaryActionLabel}</span>
                  </button>
                )}

                {/* Simple / Pro Experience Mode Toggle (shown from XL+ so medium/narrow headers never crowd) */}
                <button
                  type="button"
                  onClick={handleToggleUiMode}
                  aria-label={
                    activeUiMode === 'simple'
                      ? tr('تغییر به نمای حرفه‌ای', 'Switch to Pro view')
                      : tr('تغییر به نمای ساده', 'Switch to Simple view')
                  }
                  title={
                    activeUiMode === 'simple'
                      ? tr('حالت ساده فعال است — کلیک برای حرفه‌ای', 'Simple mode active — click for Pro')
                      : tr('حالت حرفه‌ای فعال است — کلیک برای ساده', 'Pro mode active — click for Simple')
                  }
                  className="hidden lg:inline-flex h-10 px-2 rounded-full glass-pill items-center gap-1 text-[11px] font-semibold shrink-0 cursor-pointer hover:border-[var(--brand-primary)]/40 transition-colors"
                >
                  <span
                    className={`px-2 py-1 rounded-full transition-colors ${
                      activeUiMode === 'simple'
                        ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {tr('ساده', 'Simple')}
                  </span>
                  <span
                    className={`px-2 py-1 rounded-full transition-colors ${
                      activeUiMode === 'pro'
                        ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {tr('حرفه‌ای', 'Pro')}
                  </span>
                </button>
              </div>

              {/* CENTER: Dedicated Standalone Global Search Console (decoupled from bottom AI console) */}
              <div className="flex-1 min-w-0 w-full max-w-[540px] mx-auto">
                <div className="glass-pill rounded-full h-[46px] sm:h-[48px] px-3 sm:px-4 flex items-center w-full">
                  <GlobalSearchBar
                    value={searchInput}
                    onChange={handleSearchInputChange}
                    onSearchQueryChange={onSearchQueryChange}
                    onOpenResult={(item) => setSelectedSearchResult(item)}
                    authToken={authToken}
                    businessId={activeBusinessId}
                    userId={hasProvider ? ctx.activeUser?.id : userName}
                    isEn={isEn}
                  />
                </div>
              </div>

              {/* LEFT (RTL end): Upgraded Status & Utility Controls Cluster */}
              <div className="flex items-center gap-1.5 shrink-0 2xl:justify-self-end">
                {/* Desktop Upgraded Utility Glass Pill */}
                <div className="hidden md:flex items-center gap-0.5 glass-pill rounded-full h-10 px-1.5">
                  {/* Live Shift & Connection Indicator */}
                  <div
                    title={
                      isOffline
                        ? tr('آفلاین — در صف همگام‌سازی', 'Offline — queued for sync')
                        : `${shiftLabelFa} · ${tr('متصل و آنلاین', 'Connected online')}`
                    }
                    className="hidden lg:inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full text-[11px] font-medium text-[var(--text-secondary)] tabular-nums whitespace-nowrap"
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isOffline
                          ? 'bg-[var(--status-warning)] animate-pulse'
                          : isInShift
                            ? 'bg-[var(--status-success)]'
                            : 'bg-[var(--status-warning)]'
                      }`}
                    />
                    <span className="hidden 2xl:inline text-[var(--text-primary)]">
                      {shiftLabelFa}
                    </span>
                    {isOffline ? (
                      <WifiOff className="w-3.5 h-3.5 text-[var(--status-warning)]" />
                    ) : (
                      <Wifi className="w-3.5 h-3.5 text-[var(--status-success)]" />
                    )}
                    {isOffline && pendingQueueCount > 0 && (
                      <span className="text-[10px] font-bold text-[var(--status-warning)]">
                        {fmtNum(pendingQueueCount)}
                      </span>
                    )}
                  </div>

                  <span
                    aria-hidden="true"
                    className="hidden lg:block w-px h-4 bg-[var(--border-hairline)] mx-0.5"
                  />

                  {/* Command Palette Trigger */}
                  <button
                    type="button"
                    onClick={onOpenCommandPalette}
                    aria-label={tr('پالت فرمان سریع', 'Command palette')}
                    title={tr('پالت فرمان سریع (Ctrl+K)', 'Command palette (Ctrl+K)')}
                    className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <Command className="w-4 h-4" />
                  </button>

                  {/* Language Switch (FA/EN) */}
                  {onToggleLanguage && (
                    <button
                      type="button"
                      onClick={onToggleLanguage}
                      aria-label={tr('تغییر زبان رابط کاربری', 'Toggle interface language')}
                      title={isEn ? 'فارسی' : 'English'}
                      className="h-8 px-2 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center gap-1 shrink-0 cursor-pointer text-[10.5px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                    >
                      <Languages className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">{isEn ? 'FA' : 'EN'}</span>
                    </button>
                  )}

                  {/* Quick Theme / Personalization Button */}
                  <button
                    type="button"
                    onClick={() => setPersonalizeOpen(true)}
                    aria-label={tr('تنظیم ظاهر و رنگ‌بندی', 'Theme & appearance')}
                    title={tr('تنظیم ظاهر و رنگ‌بندی', 'Theme & appearance')}
                    className="w-8 h-8 rounded-full hover:bg-[var(--brand-primary-soft)] flex items-center justify-center shrink-0 cursor-pointer text-[var(--brand-primary)] transition-colors"
                  >
                    <Palette className="w-4 h-4" />
                  </button>

                  {/* Help & Shortcuts Popover */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setHelpOpen((v) => !v)}
                      aria-label={tr('راهنما و کلیدهای میانبر', 'Help & keyboard shortcuts')}
                      title={tr('راهنما و کلیدهای میانبر', 'Help & keyboard shortcuts')}
                      className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                    >
                      <HelpCircle className="w-4 h-4" />
                    </button>
                    {helpOpen && (
                      <div className="absolute end-0 mt-2.5 w-72 rounded-2xl frosted-surface border border-[var(--border-hairline)] shadow-2xl p-4 text-xs space-y-2.5 z-50">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[var(--text-primary)]">
                            {tr('کلیدهای میانبر', 'Keyboard Shortcuts')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setHelpOpen(false)}
                            aria-label={tr('بستن راهنما', 'Close help')}
                            className="text-[var(--text-secondary)] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="space-y-1.5 text-[var(--text-secondary)] tabular-nums">
                          <div className="flex justify-between">
                            <span>{tr('جست‌وجوی سراسری بالا', 'Top Global Search')}</span>
                            <kbd className="font-semibold text-[var(--text-primary)] px-1.5 py-0.5 rounded bg-[var(--bg-surface-muted)]">/</kbd>
                          </div>
                          <div className="flex justify-between">
                            <span>{tr('کنسول فرمان هوشمند پایین', 'Bottom AI Console')}</span>
                            <kbd className="font-semibold text-[var(--text-primary)] px-1.5 py-0.5 rounded bg-[var(--bg-surface-muted)]">Ctrl + J</kbd>
                          </div>
                          <div className="flex justify-between">
                            <span>{tr('پالت فرمان سریع', 'Command Palette')}</span>
                            <kbd className="font-semibold text-[var(--text-primary)] px-1.5 py-0.5 rounded bg-[var(--bg-surface-muted)]">Ctrl + K</kbd>
                          </div>
                          <div className="flex justify-between">
                            <span>{tr('ایجاد سریع', 'Quick Create')}</span>
                            <kbd className="font-semibold text-[var(--text-primary)] px-1.5 py-0.5 rounded bg-[var(--bg-surface-muted)]">Ctrl + N</kbd>
                          </div>
                          <div className="flex justify-between">
                            <span>{tr('بستن پنل‌ها', 'Close overlays')}</span>
                            <kbd className="font-semibold text-[var(--text-primary)] px-1.5 py-0.5 rounded bg-[var(--bg-surface-muted)]">Esc</kbd>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Independent Notifications / SLA Bell */}
                {onOpenNotifications && (
                  <button
                    type="button"
                    onClick={onOpenNotifications}
                    aria-label={tr('اعلان‌ها و هشدارها', 'Notifications and alerts')}
                    className="w-10 h-10 rounded-full glass-pill hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)] relative transition-colors"
                  >
                    <Bell className="w-4 h-4" />
                    {notificationCount > 0 && (
                      <span className="absolute -top-0.5 -end-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--status-warning)] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-sm">
                        {fmtNum(Math.min(notificationCount, 99))}
                      </span>
                    )}
                  </button>
                )}

                {/* Mobile Profile & Context Sheet Trigger */}
                <button
                  type="button"
                  onClick={() => setMobileProfileOpen(true)}
                  aria-label={tr('پروفایل، نقش و تنظیمات سریع', 'Profile, role & quick settings')}
                  className="md:hidden w-10 h-10 rounded-full glass-pill hover:bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer text-[var(--text-primary)]"
                >
                  <User className="w-4 h-4" />
                </button>

                {/* Mobile Quick Add (permission-gated) */}
                {canCreateAny && (
                  <button
                    type="button"
                    onClick={onOpenQuickAdd}
                    aria-label={primaryActionLabel}
                    className="md:hidden w-10 h-10 rounded-full bg-[var(--brand-primary)] text-white flex items-center justify-center shrink-0 cursor-pointer shadow-md"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Quiet desktop context bar: active breadcrumb + warehouse selector + AI Authority Contract */}
            <div className="hidden md:flex items-center justify-between gap-4 px-2 text-[10.5px] text-[var(--text-secondary)]">
              <div className="flex items-center gap-2 min-w-0 truncate">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)] truncate">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: activeRoleSwatch }}
                  />
                  <span className="truncate">
                    {pillarTitle && pillarTitle !== pageTitle ? `${pillarTitle} / ${pageTitle}` : pageTitle}
                  </span>
                </span>
                {hasProvider && ctx.warehouses.length > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <label className="inline-flex items-center gap-1 shrink-0">
                      <Warehouse className="w-3 h-3" />
                      <select
                        aria-label={tr('انتخاب انبار فعال', 'Select active warehouse')}
                        value={ctx.activeWarehouseId}
                        onChange={(e) => ctx.setActiveWarehouseId(e.target.value)}
                        className="bg-transparent text-[10.5px] text-[var(--text-primary)] focus:outline-none cursor-pointer"
                      >
                        <option value="all">{tr('همه انبارها', 'All warehouses')}</option>
                        {ctx.warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
              </div>
              <span className="truncate shrink-0">
                {tr(
                  'قرارداد اختیار هوش مصنوعی: فقط پیش‌نویس و تحلیل می‌سازد · ثبت قطعی و پرداخت فقط با تأیید انسانی',
                  'AI Authority Contract: drafts and analysis only · ledger posting and payments require human approval'
                )}
              </span>
            </div>
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-full h-6 header-soft-fade"
          />
        </header>

        {/* Scrollable Fluid Workspace Content (adapts cleanly from 1280px up to ultrawide 21:9) */}
        <main className="relative z-0 flex-1 px-3.5 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 pt-3 sm:pt-4 max-w-[1920px] w-full mx-auto min-w-0 pb-36 md:pb-32">
          {offlineSession && (
            <section
              role="status"
              aria-label={tr('نشست آفلاین فقط برای مشاهده', 'Read-only offline session')}
              className="mb-3 rounded-2xl border border-[var(--status-warning)]/30 bg-[var(--status-warning)]/10 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <WifiOff className="w-4 h-4 mt-0.5 shrink-0 text-[var(--status-warning)]" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--text-primary)]">
                    {tr('حالت آفلاین · فقط مشاهده و ثبت رسید در صف', 'Offline · read-only with queued goods receipts')}
                  </div>
                  <p className="mt-0.5 text-[10px] leading-relaxed text-[var(--text-secondary)]">
                    {tr('این داده‌ها آخرین نسخه ذخیره‌شده‌اند و ممکن است قدیمی باشند. تأیید مالی، تغییر تنظیمات و تغییر نقش غیرفعال است؛ رسیدها پس از ورود مجدد در سرور بررسی می‌شوند.', 'This is the last saved snapshot and may be stale. Financial posting, settings and role changes are disabled; queued receipts are validated by the server after you sign in again.')}
                  </p>
                </div>
              </div>
              {canReconnect && onReconnect && (
                <button
                  type="button"
                  onClick={onReconnect}
                  className="min-h-[36px] shrink-0 px-3 rounded-full bg-[var(--brand-primary)] text-white text-[10px] font-semibold cursor-pointer"
                >
                  {tr('اتصال و ورود مجدد', 'Reconnect & sign in')}
                </button>
              )}
            </section>
          )}
          {children}
        </main>

        {/* Always-Centered Floating Bottom AI Command Console inside the main content column */}
        <AiDock
          workspaceContextLabel={
            hasProvider && ctx.activeWorkspaceDef
              ? isEn
                ? ctx.activeWorkspaceDef.labelEn
                : ctx.activeWorkspaceDef.labelFa
              : ROLE_WORKSPACES[activeRoleId]?.titleFa
          }
          commandInput={commandInput}
          onCommandInputChange={onCommandInputChange}
          onSubmitCommand={onSubmitCommand}
          commandBusy={commandBusy}
          intent={intent}
          intentLabel={intentLabel}
          isRecordingVoice={isRecordingVoice}
          onToggleVoice={onToggleVoice}
          onTriggerScanCamera={onTriggerScanCamera}
          onTriggerUploadFile={onTriggerUploadFile}
          onOpenAiConversation={onOpenAiConversation ?? onOpenContextualAi}
          onOpenAiWorkspace={() => handleNavClick('ai_workforce')}
          isEn={isEn}
          sidebarCollapsed={railCollapsed}
        />
      </div>

      {/* Role-Adaptive Mobile Floating Glass Tab Bar */}
      <nav
        aria-label={tr('ناوبری پایین موبایل', 'Mobile bottom navigation')}
        className="no-print md:hidden fixed bottom-2.5 left-3 right-3 z-40 glass-pill rounded-[26px] h-[60px] px-1.5 grid grid-cols-4 items-center"
      >
        {visibleMobileTabs.map((tab) => {
          const Icon = tab.icon;
          const active = tab.subTarget
            ? activePillar === tab.pillar && activeSubTarget === tab.subTarget
            : activePillar === tab.pillar;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleNavClick(tab.pillar, tab.subTarget)}
              className={`min-h-[46px] rounded-[20px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors relative cursor-pointer ${
                active
                  ? 'bg-[var(--brand-primary)] text-white font-semibold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Icon className="w-[18px] h-[18px]" />
              <span className="truncate max-w-full px-1">{tab.label}</span>
              {(tab.badge ?? 0) > 0 && !active && (
                <span className="absolute top-1.5 end-4 text-[10px] font-bold text-[var(--brand-gold)] tabular-nums">
                  {fmtNum(tab.badge!)}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Mobile Field Drawer: only the role's essential, permission-checked destinations. */}
      <GlassSheet
        open={mobileDrawerOpen}
        title={isLtr ? 'Quick actions' : 'عملیات سریع'}
        subtitle={businessName}
        onClose={() => setMobileDrawerOpen(false)}
        maxWidthClass="max-w-[360px]"
      >
        <nav className="space-y-3" aria-label={tr('منوی عملیات سریع', 'Quick operations menu')}>
          <p className="px-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {tr('فقط مسیرهای اصلی و مجاز نقش شما در موبایل نمایش داده می‌شود.', 'Only essential, permitted destinations for your role are shown on mobile.')}
          </p>
          <div className="grid grid-cols-1 gap-2">
            {visibleMobileTabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleNavClick(tab.pillar, tab.subTarget)}
                  className="w-full min-h-[56px] px-3.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-between gap-3 text-start cursor-pointer"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="w-9 h-9 rounded-xl bg-[var(--bg-surface-muted)] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </span>
                    <span className="text-sm font-semibold truncate">{tab.label}</span>
                  </span>
                  {(tab.badge ?? 0) > 0 && (
                    <span className="text-xs font-bold tabular-nums text-[var(--brand-gold)]">{fmtNum(tab.badge!)}</span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </GlassSheet>

      {/* Mobile Profile, Business & Role Context Sheet */}
      <GlassSheet
        open={mobileProfileOpen}
        title={userName}
        subtitle={`${businessName} · ${shiftLabelFa}`}
        onClose={() => setMobileProfileOpen(false)}
        maxWidthClass="max-w-[420px]"
      >
        <div className="space-y-4">
          <div className="rounded-2xl border border-[var(--brand-primary)]/20 bg-[var(--brand-primary-soft)]/55 p-3.5">
            <div className="text-xs font-bold text-[var(--brand-primary)]">
              {tr('محیط میدانی موبایل', 'Mobile field workspace')}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {tr('در موبایل، بریس روی عملیات اصلی نقش شما تمرکز می‌کند. امکانات حرفه‌ای و مدیریتی از نسخه دسکتاپ در دسترس‌اند.', 'On mobile, Beris focuses on your role’s essential actions. Full professional and management tools remain available on desktop.')}
            </p>
          </div>
          {/* Connection status */}
          <div className="flex items-center justify-between text-xs p-3 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
            <span className="text-[var(--text-secondary)]">{tr('وضعیت اتصال', 'Connection')}</span>
            <span className="inline-flex items-center gap-1.5 font-semibold">
              {isOffline ? (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-[var(--status-warning)]" />
                  <span>
                    {tr('آفلاین', 'Offline')}
                    {pendingQueueCount > 0 ? ` (${fmtNum(pendingQueueCount)} ${tr('در صف', 'queued')})` : ''}
                  </span>
                </>
              ) : (
                <>
                  <Wifi className="w-3.5 h-3.5 text-[var(--status-success)]" />
                  <span>{tr('آنلاین و همگام', 'Online & Synced')}</span>
                </>
              )}
            </span>
          </div>

          {/* Role Switcher (only enabled when allowed by demoUnlocked guard) */}
          {canSwitchRole && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[var(--text-secondary)]">
                {tr('میز کار نقش فعال', 'Active Role Workspace')}
              </div>
              <div className="space-y-3">
                {ROLE_SELECTOR_GROUPS.map((group) => (
                  <section key={group.id} className="space-y-1.5">
                    <h3 className="px-1 text-[10px] font-semibold text-[var(--text-secondary)]">
                      {isEn ? group.labelEn : group.labelFa}
                    </h3>
                    <div className="grid grid-cols-1 gap-1.5">
                      {group.roles.map((rid) => {
                        const selected = rid === activeRoleId;
                        return (
                          <button
                            key={rid}
                            type="button"
                            onClick={() => {
                              setMobileProfileOpen(false);
                              onSwitchRole(rid);
                            }}
                            className={`min-h-[44px] px-3.5 rounded-2xl text-xs font-medium flex items-center justify-between border cursor-pointer ${
                              selected
                                ? 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/40 text-[var(--brand-primary)] font-semibold'
                                : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-primary)]'
                            }`}
                          >
                            <span>{ROLE_WORKSPACES[rid].titleFa}</span>
                            {selected && <Check className="w-4 h-4 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          )}

          {/* Business Switcher */}
          {businesses.length > 1 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[var(--text-secondary)]">
                {tr('کسب‌وکار فعال', 'Active Business')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {businesses.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setMobileProfileOpen(false);
                      onSwitchBusiness(b.id);
                    }}
                    className={`min-h-[38px] px-3 rounded-full text-xs border cursor-pointer ${
                      b.id === activeBusinessId
                        ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)] font-semibold'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {b.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Theme, Language & Full Directory */}
          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="min-h-[44px] rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{darkMode ? tr('حالت روشن', 'Light Mode') : tr('حالت تیره', 'Dark Mode')}</span>
            </button>
            {onToggleLanguage && (
              <button
                type="button"
                onClick={() => {
                  setMobileProfileOpen(false);
                  onToggleLanguage();
                }}
                className="min-h-[44px] rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Languages className="w-4 h-4" />
                <span>{language === 'fa' ? 'English' : 'فارسی'}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setMobileProfileOpen(false);
              setPersonalizeOpen(true);
            }}
            className="w-full min-h-[44px] rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Palette className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{tr('شخصی‌سازی رنگ محیط و بخش‌های منو', 'Personalize colors & sections')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileProfileOpen(false);
              onSelectPillar('system_admin', 'settings');
            }}
            className="w-full min-h-[44px] rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-4 h-4" />
            <span>{tr('مدیریت سیستم، افزونه‌ها و تنظیمات', 'System Admin, Extensions & Settings')}</span>
          </button>
        </div>
      </GlassSheet>

      {/* Appearance & Navigation Personalization Sheet */}
      <PersonalizeSheet
        open={personalizeOpen}
        onClose={() => setPersonalizeOpen(false)}
        darkMode={darkMode}
        isEn={isEn}
      />

      <UniversalContextInspector
        item={selectedSearchResult}
        isEn={isEn}
        onClose={() => setSelectedSearchResult(null)}
        onOpenRecord={(item) => {
          setSelectedSearchResult(null);
          if (onOpenSearchResult) onOpenSearchResult(item);
          else handleNavClick(item.pillar, item.subTarget);
        }}
        onAskAboutRecord={(item) => {
          const prompt = [
            'فقط تحلیل و توضیح انجام بده؛ هیچ تغییری در اطلاعات ثبت نکن.',
            'بر اساس اطلاعات مجاز موجود، این رکورد را بررسی کن و هر داده ناموجود را صریح اعلام کن.',
            `نوع رکورد: ${item.categoryLabelFa}`,
            `عنوان: ${item.title}`,
            `شناسه رکورد: ${item.recordId}`,
            `توضیح: ${item.subtitle}`,
            `اطلاعات تکمیلی: ${item.meta ?? 'در نتیجه جست‌وجو موجود نیست'}`,
          ].join('\\n');
          setSelectedSearchResult(null);
          onSubmitCommand(prompt);
        }}
      />
    </div>
  );
}
