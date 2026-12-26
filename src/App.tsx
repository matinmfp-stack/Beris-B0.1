import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  CreditCard,
  FileText,
  HelpCircle,
  Home,
  Inbox,
  Languages,
  Menu,
  Mic,
  Moon,
  Package,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Send,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Square,
  Sun,
  User,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { computeLiquiditySummary, computePartyBalances } from './engine/accounting.ts';
import { todayIsoDate } from './engine/jalali.ts';
import { formatToman } from './engine/money.ts';
import {
  checkApprovalFatigue,
  isWithinShiftWindow,
  parseNaturalPolicyCommand,
  ROLE_WORKSPACES,
  roleIdToUserRole,
  userRoleToRoleId,
  type RoleId,
  type UserPolicy,
} from './engine/policies.ts';
import type {
  EnabledModule,
  Party,
  Product,
  SourceTrace,
  UiExperienceMode,
  UserAccount,
  UserRole,
} from './engine/types.ts';
import type { WorkNotification } from './types/workCenter.ts';
import { buildI18nValue, I18nContext } from './i18n/index.tsx';
import { OfflineGrnConflictCard } from './components/OfflineGrnConflictCard.tsx';
import { OfflinePurchaseRequisitionConflictCard } from './components/OfflinePurchaseRequisitionConflictCard.tsx';
import {
  type AssistantDraftPreview,
  type CheckPrefill,
  CommandDraftSheet,
  DetailPanel,
  type DetailPanelItem,
  QuickActionModal,
  type QuickModalKind,
} from './components/ModalsAndPanels.tsx';
import type {
  AdvisorConversationTurn,
  AdvisorPersonalMemory,
  AdvisorSuggestedAction,
  PersistedAdvisorConversation,
} from './components/AiAdvisorDrawer.tsx';
import type { AgentDraftPreview } from './components/AssistantWorkspaceView.tsx';
import { OsShellLayout, type OsPillarId } from './components/OsShellLayout.tsx';
import { QuickCreateMenu } from './components/QuickCreateMenu.tsx';
import { SourceTraceTimelineSheet } from './components/os/GlassPrimitives.tsx';
import { WorkspaceProvider } from './contexts/WorkspaceContext.tsx';
import { TodayPulseView } from './components/TodayPulseView.tsx';
import type {
  ImportBatchHistoryItem,
  ImportCommitResult,
  ImportStageResult,
} from './components/ImportWizardModal.tsx';

const AccountantView = lazy(() =>
  import('./components/AccountantView.tsx').then((m) => ({ default: m.AccountantView }))
);
const ApprovalInboxView = lazy(() =>
  import('./components/ApprovalInboxView.tsx').then((m) => ({ default: m.ApprovalInboxView }))
);
const AiAdvisorDrawer = lazy(() =>
  import('./components/AiAdvisorDrawer.tsx').then((m) => ({ default: m.AiAdvisorDrawer }))
);
const AnalyticsCenterView = lazy(() =>
  import('./components/AnalyticsCenterView.tsx').then((m) => ({ default: m.AnalyticsCenterView }))
);
const AssistantWorkspaceView = lazy(() =>
  import('./components/AssistantWorkspaceView.tsx').then((m) => ({ default: m.AssistantWorkspaceView }))
);
const ChecksView = lazy(() =>
  import('./components/ChecksView.tsx').then((m) => ({ default: m.ChecksView }))
);
const CommandModulesBrowser = lazy(() =>
  import('./components/CommandModulesBrowser.tsx').then((m) => ({ default: m.CommandModulesBrowser }))
);
const EnterpriseOpsView = lazy(() =>
  import('./components/enterprise/EnterpriseOpsView.tsx').then((m) => ({ default: m.EnterpriseOpsView }))
);
const CommandPaletteModal = lazy(() =>
  import('./components/CommandPaletteModal.tsx').then((m) => ({ default: m.CommandPaletteModal }))
);
const AiInlineConversationPanel = lazy(() =>
  import('./components/os/AiInlineConversationPanel.tsx').then((m) => ({ default: m.AiInlineConversationPanel }))
);
const MyDeskView = lazy(() =>
  import('./components/MyDeskView.tsx').then((m) => ({ default: m.MyDeskView }))
);
const OperationsStockAndMatchPanel = lazy(() =>
  import('./components/OperationsStockAndMatchPanel.tsx').then((m) => ({ default: m.OperationsStockAndMatchPanel }))
);
const GovernanceIntelligencePanel = lazy(() =>
  import('./components/GovernanceIntelligencePanel.tsx').then((m) => ({ default: m.GovernanceIntelligencePanel }))
);
const HrAndAssetsView = lazy(() =>
  import('./components/HrAndAssetsView.tsx').then((m) => ({ default: m.HrAndAssetsView }))
);
const ImportWizardModal = lazy(() =>
  import('./components/ImportWizardModal.tsx').then((m) => ({ default: m.ImportWizardModal }))
);
const HistoricalDocumentIntakeModal = lazy(() =>
  import('./components/HistoricalDocumentIntakeModal.tsx').then((m) => ({ default: m.HistoricalDocumentIntakeModal }))
);
const WorkbookIntelligenceModal = lazy(() =>
  import('./components/WorkbookIntelligenceModal.tsx').then((m) => ({ default: m.WorkbookIntelligenceModal }))
);
const InvoicesListView = lazy(() =>
  import('./components/InvoicesAndInventoryView.tsx').then((m) => ({ default: m.InvoicesListView }))
);
const PartiesView = lazy(() =>
  import('./components/PartiesView.tsx').then((m) => ({ default: m.PartiesView }))
);
const PhotoReviewView = lazy(() =>
  import('./components/PhotoReviewView.tsx').then((m) => ({ default: m.PhotoReviewView }))
);
const PolicyManagerView = lazy(() =>
  import('./components/PolicyManagerView.tsx').then((m) => ({ default: m.PolicyManagerView }))
);
const PartyFormModal = lazy(() =>
  import('./components/PartyFormModal.tsx').then((m) => ({ default: m.PartyFormModal }))
);
const ProductFormModal = lazy(() =>
  import('./components/ProductFormModal.tsx').then((m) => ({ default: m.ProductFormModal }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView.tsx').then((m) => ({ default: m.SettingsView }))
);
const SharedAccountantView = lazy(() =>
  import('./components/SharedAccountantView.tsx').then((m) => ({ default: m.SharedAccountantView }))
);
const WarehouseAndMedicalView = lazy(() =>
  import('./components/WarehouseAndMedicalView.tsx').then((m) => ({ default: m.WarehouseAndMedicalView }))
);
const WorkPodBoardView = lazy(() =>
  import('./components/WorkPodBoardView.tsx').then((m) => ({ default: m.WorkPodBoardView }))
);
const WorkCenterView = lazy(() =>
  import('./components/workcenter/WorkCenterView.tsx').then((m) => ({ default: m.WorkCenterView }))
);
const DailyClosingSheet = lazy(() =>
  import('./components/experience/DailyClosingSheet.tsx').then((m) => ({ default: m.DailyClosingSheet }))
);

function ViewFallbackSkeleton() {
  return (
    <div className="space-y-4 py-2" aria-busy="true">
      <div className="h-9 w-52 rounded-2xl bg-black/5 dark:bg-white/5 animate-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-2xl bg-black/5 dark:bg-white/5 animate-pulse" />
        ))}
      </div>
      <div className="h-56 rounded-2xl bg-black/5 dark:bg-white/5 animate-pulse" />
    </div>
  );
}
import { HttpJsonError, safeReadJson } from './lib/http.ts';
import {
  createIdempotencyKey,
  flushOfflineMutationQueue,
  mutateApiJson,
} from './lib/apiClient.ts';
import { prepareUploadDocumentDataUrl } from './lib/imageUpload.ts';
import {
  dismissSyncConflict,
  enqueueOfflineMutation,
  getOfflineQueue,
  getSyncConflicts,
  loadWorkspaceCache,
  type OfflineScope,
  saveWorkspaceCache,
  resolveCachedOfflineUser,
  type SyncConflictItem,
} from './lib/offline.ts';
import {
  type BrowserSpeechHandle,
  describeVoiceError,
  pickSupportedAudioMimeType,
  startBrowserSpeechRecognition,
} from './lib/voiceInput.ts';
import type {
  AnalyticsSubTab,
  BusinessSubTab,
  FinanceSubTab,
  NavSection,
  WorkspaceSnapshot,
} from './types/workspace.ts';

export default function App() {
  // In-memory session token (never persisted to localStorage per security guidelines)
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loginRequiredBiz, setLoginRequiredBiz] = useState<{ id: string; name: string } | null>(null);
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  // Unified 5-Destination Navigation + Contextual Sub-Tabs
  const [section, setSection] = useState<NavSection>('home');
  const [businessSubTab, setBusinessSubTab] = useState<BusinessSubTab>('sales');
  const [workflowTab, setWorkflowTab] = useState<'inbox' | 'my_desk' | 'approvals' | 'pods' | 'ocr' | 'sales' | 'purchases' | 'inventory' | 'parties' | 'assistant'>('approvals');
  const [commandTab, setCommandTab] = useState<'analytics' | 'policies' | 'enterprise' | 'modules' | 'settings'>('settings');
  const [pendingPolicyPrompt, setPendingPolicyPrompt] = useState<string>('');
  const [financeSubTab, setFinanceSubTab] = useState<FinanceSubTab>('checks');
  const [analyticsSubTab, setAnalyticsSubTab] = useState<AnalyticsSubTab>('overview');
  const [navHistory, setNavHistory] = useState<
    Array<{
      section: NavSection;
      workflowTab: typeof workflowTab;
      businessSubTab: BusinessSubTab;
      financeSubTab: FinanceSubTab;
      analyticsSubTab: AnalyticsSubTab;
      commandTab: typeof commandTab;
    }>
  >([]);
  const [detailItem, setDetailItem] = useState<DetailPanelItem>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [commandInput, setCommandInput] = useState('');
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [workNotifications, setWorkNotifications] = useState<WorkNotification[]>([]);
  const [notificationError, setNotificationError] = useState<string | null>(null);
  const [inlineAiOpen, setInlineAiOpen] = useState(false);
  const [pendingInlineQuestion, setPendingInlineQuestion] = useState<{ id: string; text: string } | null>(null);
  const inlineAssistantScopeRef = useRef(`${workspace?.business.id ?? ''}:${currentUser?.id ?? ''}`);
  useEffect(() => {
    if (!workspace || !currentUser) return;
    const nextScope = `${workspace.business.id}:${currentUser.id}`;
    if (inlineAssistantScopeRef.current !== nextScope) {
      inlineAssistantScopeRef.current = nextScope;
      setPendingInlineQuestion(null);
      setInlineAiOpen(false);
    }
  }, [workspace?.business.id, currentUser?.id]);
  const [dailyClosingOpen, setDailyClosingOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [activeRoleView, setActiveRoleView] = useState<RoleId | null>(null);
  const [fatigueConfirm, setFatigueConfirm] = useState<{
    messageFa: string;
    onProceed: () => Promise<void>;
  } | null>(null);

  // Offline-first & Conflict State (scoped per active business + user)
  const offlineScope = useMemo<OfflineScope | undefined>(
    () => (currentUser ? { businessId: currentUser.businessId, userId: currentUser.id } : undefined),
    [currentUser]
  );
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineSession, setOfflineSession] = useState(false);
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [pendingQueueCount, setPendingQueueCount] = useState(() => getOfflineQueue().length);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictItem[]>(() => getSyncConflicts());
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const isOffline = !browserOnline || simulateOffline || offlineSession;

  useEffect(() => {
    setPendingQueueCount(getOfflineQueue(offlineScope).length);
    setSyncConflicts(getSyncConflicts(offlineScope));
  }, [offlineScope]);

  // AI & Modals
  const [aiProviderMode, setAiProviderMode] = useState<'gemini' | 'local'>('gemini');
  const [aiStatus, setAiStatus] = useState<{
    mode: 'online' | 'local';
    model: string;
    attemptedModel?: string;
    fallbackUsed: boolean;
    reason?: string;
  }>({ mode: 'online', model: 'gemini-helium', fallbackUsed: false });
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [advisorOpen, setAdvisorOpen] = useState(false);
  const [draftSheetOpen, setDraftSheetOpen] = useState(false);
  const [draftPreview, setDraftPreview] = useState<AssistantDraftPreview | null>(null);
  const [clarifyingQ, setClarifyingQ] = useState<string | null>(null);
  const [queryMsg, setQueryMsg] = useState<string | null>(null);
  const [quickModal, setQuickModal] = useState<QuickModalKind>(null);
  const [initialModalPartyId, setInitialModalPartyId] = useState<string | undefined>(undefined);
  const [checkPrefill, setCheckPrefill] = useState<CheckPrefill | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [importWizardOpen, setImportWizardOpen] = useState(false);
  const [historicalDocumentOpen, setHistoricalDocumentOpen] = useState(false);
  const [workbookIntelligenceOpen, setWorkbookIntelligenceOpen] = useState(false);
  const [productModalState, setProductModalState] = useState<{ open: boolean; product: Product | null }>({
    open: false,
    product: null,
  });
  const [partyModalState, setPartyModalState] = useState<{ open: boolean; party: Party | null }>({
    open: false,
    party: null,
  });
  const [selectedProductIdForCatalog, setSelectedProductIdForCatalog] = useState<string | null>(null);
  const [selectedPartyIdForParties, setSelectedPartyIdForParties] = useState<string | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('share');
  });

  // Undo Toast
  const [toast, setToast] = useState<{
    message: string;
    undoInvoiceId?: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docUploadInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechHandleRef = useRef<BrowserSpeechHandle | null>(null);
  const recentRiskyApprovalsRef = useRef<number[]>([]);

  const activeLang = workspace?.business.settings.language ?? 'fa';
  const activeCurrency = workspace?.business.settings.currencyDisplay ?? 'toman';
  const i18n = useMemo(() => buildI18nValue(activeLang, activeCurrency), [activeLang, activeCurrency]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.lang = i18n.lang;
    document.documentElement.dir = i18n.dir;
  }, [i18n.lang, i18n.dir]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setNewMenuOpen(false);
        setCommandPaletteOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && !isEditable) {
        e.preventDefault();
        setCommandPaletteOpen(false);
        setNewMenuOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setNotifOpen(false);
        setNewMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const showToast = useCallback((message: string, undoInvoiceId?: string) => {
    setToast({ message, undoInvoiceId });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 6000);
  }, []);

  const fetchWorkspace = useCallback(async (authToken: string) => {
    const res = await fetch('/api/workspace', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const snap = await safeReadJson<WorkspaceSnapshot>(res, 'خطا در بارگذاری اطلاعات کسب‌وکار');
    setWorkspace(snap);
    saveWorkspaceCache(snap.business.id, snap);
    return snap;
  }, []);

  const fetchUserNotifications = useCallback(async (authToken: string): Promise<WorkNotification[]> => {
    const res = await fetch('/api/work-center/notifications', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const payload = await safeReadJson<{ notifications: WorkNotification[] }>(
      res,
      'خطا در دریافت اعلان‌های شخصی'
    );
    return Array.isArray(payload.notifications) ? payload.notifications : [];
  }, []);

  const refreshUserNotifications = useCallback(async () => {
    if (!token) {
      setWorkNotifications([]);
      setNotificationError(null);
      return [];
    }
    const next = await fetchUserNotifications(token);
    setWorkNotifications(next);
    setNotificationError(null);
    return next;
  }, [token, fetchUserNotifications]);

  const markUserNotificationRead = useCallback(async (notificationId?: string) => {
    if (!token) return;
    const idempotencyKey = createIdempotencyKey();
    const url = notificationId
      ? `/api/work-center/notifications/${encodeURIComponent(notificationId)}/read`
      : '/api/work-center/notifications/read-all';
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ idempotencyKey }),
      });
      await safeReadJson<{ ok: boolean }>(res, 'خطا در به‌روزرسانی وضعیت اعلان');
      await refreshUserNotifications();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در به‌روزرسانی اعلان';
      setNotificationError(message);
      showToast(message);
    }
  }, [token, refreshUserNotifications, showToast]);

  useEffect(() => {
    if (!token) {
      setWorkNotifications([]);
      setNotificationError(null);
      return;
    }
    let active = true;
    void fetchUserNotifications(token)
      .then((next) => {
        if (!active) return;
        setWorkNotifications(next);
        setNotificationError(null);
      })
      .catch((err) => {
        if (!active) return;
        setNotificationError(err instanceof Error ? err.message : 'خطا در دریافت اعلان‌ها');
      });
    return () => {
      active = false;
    };
  }, [token, currentUser?.id, fetchUserNotifications]);

  useEffect(() => {
    if (!notifOpen || !token) return;
    let active = true;
    void fetchUserNotifications(token)
      .then((next) => {
        if (!active) return;
        setWorkNotifications(next);
        setNotificationError(null);
      })
      .catch((err) => {
        if (!active) return;
        setNotificationError(err instanceof Error ? err.message : 'خطا در دریافت اعلان‌ها');
      });
    return () => {
      active = false;
    };
  }, [notifOpen, token, currentUser?.id, fetchUserNotifications]);

  const enterDemoSession = useCallback(
    async (businessId = 'biz_bahar', role: UserRole = 'owner') => {
      setLoading(true);
      setLoginError(null);
      try {
        const res = await fetch('/api/auth/demo-enter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ businessId, role }),
        });
        if (res.status === 403) {
          setLoginRequiredBiz({ id: businessId, name: businessId });
          return;
        }
        const data = await safeReadJson<{ token: string; user: UserAccount }>(res, 'ورود ناموفق');
        setOfflineSession(false);
        setToken(data.token);
        setCurrentUser(data.user);
        setLoginRequiredBiz(null);
        await fetchWorkspace(data.token);
      } catch (err) {
        const networkUnavailable =
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          err instanceof TypeError;
        const cached = networkUnavailable ? loadWorkspaceCache<WorkspaceSnapshot>(businessId) : null;
        const cachedUser = cached ? resolveCachedOfflineUser(cached, businessId) : null;
        if (cached && cachedUser) {
          setToken(null);
          setCurrentUser(cachedUser);
          setWorkspace(cached);
          setOfflineSession(true);
          setLoginRequiredBiz(null);
          setLoginError(null);
        } else {
          setLoginError(
            networkUnavailable
              ? 'برای حالت آفلاین، آخرین نشست معتبر و داده‌های ذخیره‌شده این کسب‌وکار در دسترس نیست.'
              : err instanceof Error ? err.message : 'خطا در اتصال'
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [fetchWorkspace]
  );

  useEffect(() => {
    if (shareToken) return;
    enterDemoSession('biz_bahar', 'owner');
  }, [enterDemoSession, shareToken]);

  useEffect(() => {
    if (!token) return;
    const refreshParam = aiProviderMode === 'gemini' ? '&refresh=1' : '';
    fetch(`/api/ai/status?providerMode=${aiProviderMode}${refreshParam}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.aiStatus) setAiStatus(d.aiStatus);
      })
      .catch(() => {});
  }, [token, aiProviderMode]);

  // Flush queued offline mutations automatically when online with conflict capture (409)
  useEffect(() => {
    if (isOffline || !token) return;
    if (getOfflineQueue(offlineScope).length === 0) return;

    (async () => {
      let authExpired = false;
      const syncedCount = await flushOfflineMutationQueue({
        token,
        scope: offlineScope,
        onSyncedItem: (_item, remaining) => setPendingQueueCount(remaining),
        onConflictItem: (conflicts, remaining) => {
          setSyncConflicts(conflicts);
          setPendingQueueCount(remaining);
          setConflictModalOpen(true);
        },
        onAuthExpired: () => {
          authExpired = true;
          setLoginPassword('');
          setLoginError(i18n.t('نشست شما منقضی شده است؛ برای همگام‌سازی تغییرات آفلاین دوباره وارد شوید.', 'Your session has expired. Sign in again to sync offline changes.'));
          const business = workspace?.business ?? (currentUser
            ? { id: currentUser.businessId, name: currentUser.name }
            : null);
          if (business) setLoginRequiredBiz({ id: business.id, name: business.name });
        },
      });
      if (token && !authExpired) await fetchWorkspace(token);
      if (syncedCount > 0) {
        showToast(i18n.t('تغییرات آفلاین همگام‌سازی شد ✓', 'Offline changes synced ✓'));
      }
    })();
  }, [isOffline, token, offlineScope, fetchWorkspace, showToast, i18n]);

  const navigateTo = useCallback(
    (next: NavSection, subTab?: string) => {
      let nextWorkflowTab = workflowTab;
      let nextBusinessSubTab = businessSubTab;
      let nextFinanceSubTab = financeSubTab;
      let nextAnalyticsSubTab = analyticsSubTab;
      let nextCommandTab = commandTab;

      if (next === 'business') {
        if (subTab === 'review' || subTab === 'ocr') {
          nextBusinessSubTab = 'review';
          nextWorkflowTab = 'ocr';
        } else if (subTab === 'inbox') {
          nextWorkflowTab = 'inbox';
        } else if (subTab === 'my_desk') {
          nextWorkflowTab = 'my_desk';
        } else if (subTab === 'approvals') {
          nextWorkflowTab = 'approvals';
        } else if (subTab === 'pods') {
          nextWorkflowTab = 'pods';
        } else if (subTab) {
          nextBusinessSubTab = subTab as BusinessSubTab;
          nextWorkflowTab = subTab as 'sales' | 'purchases' | 'inventory' | 'parties';
        } else {
          nextWorkflowTab = 'approvals';
        }
      } else if (next === 'assistant') {
        nextWorkflowTab = 'assistant';
      } else if (next === 'finance' && subTab) {
        nextFinanceSubTab = subTab as FinanceSubTab;
      } else if (next === 'analytics') {
        nextCommandTab = 'analytics';
        if (subTab) nextAnalyticsSubTab = subTab as AnalyticsSubTab;
      } else if (next === 'settings') {
        nextCommandTab =
          subTab === 'policies' ? 'policies' : subTab === 'modules' ? 'modules' : 'settings';
      }

      const routeChanged =
        next !== section ||
        nextWorkflowTab !== workflowTab ||
        nextBusinessSubTab !== businessSubTab ||
        nextFinanceSubTab !== financeSubTab ||
        nextAnalyticsSubTab !== analyticsSubTab ||
        nextCommandTab !== commandTab;

      if (routeChanged) {
        setNavHistory((h) => [
          ...h.slice(-19),
          {
            section,
            workflowTab,
            businessSubTab,
            financeSubTab,
            analyticsSubTab,
            commandTab,
          },
        ]);
      }

      setSection(next);
      setWorkflowTab(nextWorkflowTab);
      setBusinessSubTab(nextBusinessSubTab);
      setFinanceSubTab(nextFinanceSubTab);
      setAnalyticsSubTab(nextAnalyticsSubTab);
      setCommandTab(nextCommandTab);
      setNewMenuOpen(false);
    },
    [section, workflowTab, businessSubTab, financeSubTab, analyticsSubTab, commandTab]
  );

  const goBack = useCallback(() => {
    if (navHistory.length === 0) {
      if (section !== 'home') {
        setSection('home');
      }
      return;
    }
    const prev = navHistory[navHistory.length - 1];
    setNavHistory((h) => h.slice(0, -1));
    setSection(prev.section);
    setWorkflowTab(prev.workflowTab);
    setBusinessSubTab(prev.businessSubTab);
    setFinanceSubTab(prev.financeSubTab);
    setAnalyticsSubTab(prev.analyticsSubTab);
    setCommandTab(prev.commandTab);
  }, [navHistory, section]);

  // Safe API helper with offline queue fallback + optimistic version + Idempotency-Key support
  const apiMutate = async (
    url: string,
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    body: unknown,
    offlineLabel: string,
    expectedVersion?: number
  ) => {
    const idempotencyKey = createIdempotencyKey();
    if (offlineSession && url !== '/api/enterprise/procurement/grns') {
      throw new Error(i18n.t('در نشست آفلاین فقط ثبت رسید انبار در صف مجاز است؛ برای سایر عملیات دوباره وارد شوید.', 'In an offline session, only warehouse receipts can be queued. Sign in again for other operations.'));
    }
    if (isOffline) {
      const nextQueue = enqueueOfflineMutation(
        {
          idempotencyKey,
          url,
          method,
          body,
          expectedVersion,
          description: offlineLabel,
        },
        offlineScope
      );
      setPendingQueueCount(nextQueue.length);
      showToast(i18n.t('آفلاین، ذخیره شد و بعداً ارسال می‌شود', 'Saved offline — will sync automatically'));
      return null;
    }
    const data = await mutateApiJson<{ invoice?: { id?: string }; [key: string]: unknown }>({
      url,
      method,
      token,
      body,
      expectedVersion,
      idempotencyKey,
    });
    if (token) {
      if (token) await fetchWorkspace(token);
    }
    return data;
  };

  const runWithFatigueGuard = async (isHighRisk: boolean, onProceed: () => Promise<void>) => {
    const check = checkApprovalFatigue({
      recentTimestampsMs: recentRiskyApprovalsRef.current,
      isHighRisk,
    });
    if (check.triggered && check.reasonFa) {
      setFatigueConfirm({
        messageFa: check.reasonFa,
        onProceed: async () => {
          recentRiskyApprovalsRef.current = [...recentRiskyApprovalsRef.current.slice(-10), Date.now()];
          await onProceed();
        },
      });
      return;
    }
    if (isHighRisk) {
      recentRiskyApprovalsRef.current = [...recentRiskyApprovalsRef.current.slice(-10), Date.now()];
    }
    await onProceed();
  };

  const handleApplyUserPolicy = async (userId: string, patch: Partial<UserPolicy>, summaryFa: string) => {
    try {
      await apiMutate(`/api/os/policies/${userId}`, 'PUT', patch, 'اعمال سیاست دسترسی');
      showToast(`${summaryFa} ✓`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در به‌روزرسانی سیاست دسترسی');
    }
  };

  const handleCreatePod = async (payload: {
    nameFa: string;
    memberUserIds: string[];
    allowedKinds: Array<'purchase_invoice' | 'warehouse_receipt' | 'check_notice' | 'price_alert' | 'task'>;
    autoDraftForTargetRole: boolean;
  }) => {
    await apiMutate('/api/os/pods', 'POST', payload, 'ساخت غرفه همکاری');
    showToast(`غرفه «${payload.nameFa}» ایجاد شد ✓`);
  };

  const handleConfirmDraft = async (invoiceId: string) => {
    const targetInv = workspace?.invoices.find((i) => i.id === invoiceId);
    const isHighRisk = Boolean(targetInv && targetInv.grandTotalRial >= 10_000_000);
    await runWithFatigueGuard(isHighRisk, async () => {
      try {
        await apiMutate(`/api/invoices/${invoiceId}/confirm`, 'POST', {}, 'تأیید پیش‌نویس فاکتور');
        setDetailItem(null);
        showToast(i18n.t('سند با موفقیت ثبت قطعی شد ✓', 'Document confirmed & posted ✓'), invoiceId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'خطا در تأیید');
      }
    });
  };

  const handleConvertToInvoice = async (invoiceId: string) => {
    try {
      const res = await apiMutate(`/api/invoices/${invoiceId}/convert`, 'POST', {}, 'تبدیل به فاکتور قطعی');
      showToast(i18n.t('پیش‌فاکتور به فاکتور قطعی تبدیل شد ✓', 'Converted to confirmed invoice ✓'), res?.invoice?.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در تبدیل');
    }
  };

  const handleDiscardDraft = async (invoiceId: string) => {
    try {
      await apiMutate(`/api/invoices/${invoiceId}`, 'DELETE', undefined, 'لغو پیش‌نویس');
      showToast(i18n.t('پیش‌نویس لغو شد.', 'Draft discarded.'));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا');
    }
  };

  const handleReverseInvoice = async (invoiceId: string) => {
    try {
      await apiMutate(`/api/invoices/${invoiceId}/reverse`, 'POST', { reason: 'برگردان کاربر' }, 'برگردان سند');
      setDetailItem(null);
      showToast(i18n.t('سند معکوس در دفتر روزنامه ثبت و فاکتور برگردان شد.', 'Invoice reversed with compensating journal entry.'));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در برگردان');
    }
  };

  const applyCommandPayload = async (
    rawText: string,
    data: {
      aiStatus?: typeof aiStatus;
      parsed?: {
        action?: string;
        clarifyingQuestion?: string;
        partyId?: string;
        expenseAmountRial?: number;
        expenseTitle?: string;
        paymentMode?: string;
        providerName?: string;
      };
      draftPreview?: Omit<AssistantDraftPreview, 'providerName'> | null;
    }
  ) => {
    if (!workspace) return;
    if (data.aiStatus) {
      setAiStatus(data.aiStatus);
    }

    const parsed = data.parsed as
      | {
          action?: string;
          clarifyingQuestion?: string;
          partyId?: string;
          expenseAmountRial?: number;
          expenseTitle?: string;
          paymentMode?: string;
          providerName?: string;
          reply?: string;
          suggestedActions?: Array<{ label: string; targetSection: string }>;
        }
      | undefined;

    if (!parsed || parsed.action === 'clarify') {
      setClarifyingQ(parsed?.clarifyingQuestion || 'لطفاً جزئیات بیشتری بنویسید.');
      setDraftSheetOpen(true);
    } else if (parsed.action === 'business_answer' && parsed.reply) {
      setQueryMsg(parsed.reply);
      setDraftSheetOpen(true);
    } else if (parsed.action === 'query_customer' && parsed.partyId) {
      const balances = computePartyBalances(
        workspace.parties,
        workspace.invoices,
        workspace.checks,
        workspace.journalEntries,
        todayIsoDate()
      );
      const target = balances.find((b) => b.partyId === parsed.partyId);
      setQueryMsg(
        target
          ? `تراز حساب «${target.partyName}»: ${formatToman(Math.abs(target.netReceivableRial))} (${
              target.netReceivableRial >= 0 ? 'بدهکار به شما' : 'طلبکار از شما'
            })`
          : 'اطلاعات حساب یافت نشد.'
      );
      setDraftSheetOpen(true);
    } else if (parsed.action === 'create_expense_draft' && parsed.expenseAmountRial) {
      await apiMutate(
        '/api/expenses',
        'POST',
        {
          title: parsed.expenseTitle || rawText,
          amountRial: parsed.expenseAmountRial,
          paymentSource: parsed.paymentMode === 'bank' ? 'bank' : 'cash',
          dateIso: todayIsoDate(),
        },
        'ثبت هزینه از دستور دستیار'
      );
      showToast(`هزینه «${parsed.expenseTitle}» ثبت شد ✓`);
    } else if (data.draftPreview) {
      setDraftPreview({
        ...data.draftPreview,
        providerName: parsed.providerName ?? '',
      });
      setDraftSheetOpen(true);
    } else {
      setClarifyingQ(parsed.clarifyingQuestion || 'لطفاً نام مشتری، کالا و تعداد را دقیق‌تر بنویسید.');
      setDraftSheetOpen(true);
    }
  };

  const handleRunCommand = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || !token || !workspace) return;
    setAssistantBusy(true);
    setDraftPreview(null);
    setClarifyingQ(null);
    setQueryMsg(null);

    try {
      const res = await fetch('/api/ai/command', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: trimmed, providerMode: aiProviderMode }),
      });
      const data = await safeReadJson<Parameters<typeof applyCommandPayload>[1]>(res, 'خطا در تحلیل دستور');
      await applyCommandPayload(trimmed, data);
      setCommandInput('');
    } catch (err) {
      if (err instanceof HttpJsonError && err.payload && typeof err.payload === 'object' && 'aiStatus' in err.payload) {
        setAiStatus((err.payload as { aiStatus: typeof aiStatus }).aiStatus);
      }
      showToast(err instanceof Error ? err.message : 'خطا در اجرای دستور');
    } finally {
      setAssistantBusy(false);
    }
  };

  const handlePhotoUploadDirect = async (imageDataUrl: string, title: string) => {
    if (!token) return;
    if (isOffline) {
      const nextQueue = enqueueOfflineMutation(
        {
          url: '/api/ai/ocr-invoice',
          method: 'POST',
          body: { imageDataUrl, title, providerMode: aiProviderMode },
          description: `اسکن عکس فاکتور: ${title || 'فاکتور'}`,
        },
        offlineScope
      );
      setPendingQueueCount(nextQueue.length);
      showToast(
        i18n.t(
          'آفلاین هستید؛ عکس فاکتور در صف ذخیره شد و پس از اتصال خودکار ارسال می‌شود.',
          'Offline — invoice photo queued for automatic upload.'
        )
      );
      return;
    }

    try {
      const res = await fetch('/api/ai/ocr-invoice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ imageDataUrl, title, providerMode: aiProviderMode }),
      });
      const data = await safeReadJson<{ aiStatus?: typeof aiStatus }>(res, 'خطا در استخراج تصویر');
      if (data.aiStatus) {
        setAiStatus(data.aiStatus);
      }
      if (token) await fetchWorkspace(token);
      navigateTo('business', 'review');
      showToast(i18n.t('تصویر فاکتور به صف بررسی اضافه شد.', 'Invoice photo added to review queue.'));
    } catch (err) {
      if (err instanceof HttpJsonError && err.payload && typeof err.payload === 'object' && 'aiStatus' in err.payload) {
        setAiStatus((err.payload as { aiStatus: typeof aiStatus }).aiStatus);
      }
      throw err;
    }
  };

  const handleScanCheckPhoto = async (imageDataUrl: string) => {
    if (!token) return;
    if (isOffline) {
      showToast(
        i18n.t(
          'آفلاین هستید؛ اسکن خودکار چک نیازمند اینترنت است. می‌توانید مشخصات چک را دستی ثبت کنید.',
          'Offline — check scanning requires internet; you can enter check details manually.'
        )
      );
      return;
    }
    try {
      const res = await fetch('/api/ai/ocr-check', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ imageDataUrl, providerMode: aiProviderMode }),
      });
      const data = await safeReadJson<{ extracted: CheckPrefill & { partyId?: string }; aiStatus?: typeof aiStatus }>(
        res,
        'خطا در خواندن تصویر چک'
      );
      if (data.aiStatus) {
        setAiStatus(data.aiStatus);
      }
      setCheckPrefill(data.extracted);
      setInitialModalPartyId(data.extracted.partyId || undefined);
      setQuickModal('check');
      showToast(i18n.t('اطلاعات چک استخراج شد — لطفاً بررسی و تأیید کنید.', 'Check extracted — please verify.'));
    } catch (err) {
      if (err instanceof HttpJsonError && err.payload && typeof err.payload === 'object' && 'aiStatus' in err.payload) {
        setAiStatus((err.payload as { aiStatus: typeof aiStatus }).aiStatus);
      }
      showToast(err instanceof Error ? err.message : 'خطا در خواندن تصویر چک');
    }
  };

  const handleLoadLatestAdvisorConversation = async (): Promise<PersistedAdvisorConversation | null> => {
    if (!token) return null;
    const res = await fetch('/api/ai/advisor/conversation/latest', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await safeReadJson<{ conversation: PersistedAdvisorConversation | null }>(
      res,
      'بازیابی گفتگوی قبلی ناموفق بود'
    );
    return data.conversation;
  };

  const handleLoadPersonalMemories = async (): Promise<AdvisorPersonalMemory[]> => {
    if (!token) return [];
    const res = await fetch('/api/ai/advisor/memories', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await safeReadJson<{ memories: AdvisorPersonalMemory[] }>(
      res,
      'بارگذاری حافظه شخصی ناموفق بود'
    );
    return data.memories ?? [];
  };

  const handleDeletePersonalMemory = async (memoryId: string): Promise<void> => {
    if (!token) throw new Error('لطفاً ابتدا وارد شوید.');
    const res = await fetch(`/api/ai/advisor/memories/${encodeURIComponent(memoryId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    await safeReadJson<{ deleted: boolean }>(res, 'حذف حافظه ناموفق بود');
  };

  const handleSaveDraftFromAgent = async (draft: AgentDraftPreview, confirmNow: boolean) => {
    const res = await apiMutate(
      '/api/invoices',
      'POST',
      {
        type: draft.invoiceType,
        docKind: draft.docKind,
        partyId: draft.partyId,
        issueDateIso: draft.issueDateIso,
        dueDateIso: draft.dueDateIso,
        lines: draft.lines,
        notes: draft.notes,
        // Quotes, proformas and orders always remain drafts; final confirmation is invoice-only.
        confirmNow: draft.docKind === 'invoice' ? confirmNow : false,
      },
      'ثبت سند از دستیار هوشمند'
    );
    showToast(
      confirmNow && draft.docKind === 'invoice'
        ? i18n.t('سند با موفقیت ثبت قطعی شد ✓', 'Invoice confirmed ✓')
        : i18n.t('پیش‌نویس ذخیره شد ✓', 'Draft saved ✓'),
      confirmNow && draft.docKind === 'invoice' ? res?.invoice?.id : undefined
    );
  };

  const handleAskAdvisor = async (
    question: string,
    history: AdvisorConversationTurn[] = [],
    request: { conversationId?: string; requestId: string } = { requestId: `req_${Date.now()}` }
  ) => {
    if (!token) {
      throw new Error('لطفاً ابتدا وارد شوید.');
    }
    const res = await fetch('/api/ai/advisor', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        question,
        history: history.slice(-8),
        conversationId: request.conversationId,
        requestId: request.requestId,
        uiContext: {
          activeWorkspace: activePillar,
          activeSubTab: activeSubTarget,
        },
        providerMode: aiProviderMode,
      }),
    });
    const data = await safeReadJson<{
      conversationId: string;
      answer: {
        providerName: string;
        reply: string;
        suggestedActions: AdvisorSuggestedAction[];
      };
      aiStatus?: typeof aiStatus;
    }>(res, 'خطا در دریافت پاسخ دستیار');
    if (data.aiStatus) {
      setAiStatus(data.aiStatus);
    }
    return { ...data.answer, conversationId: data.conversationId };
  };

  const startBrowserSpeechFallback = () => {
    setIsRecordingVoice(true);
    const handle = startBrowserSpeechRecognition({
      lang: i18n.lang,
      onTranscript: (transcript) => {
        setIsRecordingVoice(false);
        speechHandleRef.current = null;
        setCommandInput('');
        handleDynamicCommandSubmit(transcript);
      },
      onError: (msg) => {
        setIsRecordingVoice(false);
        speechHandleRef.current = null;
        showToast(msg);
      },
      onEnd: () => {
        setIsRecordingVoice(false);
        speechHandleRef.current = null;
      },
    });
    if (!handle) {
      setIsRecordingVoice(false);
    } else {
      speechHandleRef.current = handle;
      showToast(i18n.t('در حال گوش دادن… فرمان خود را بگویید.', 'Listening… speak your command.'));
    }
  };

  const handleVoiceMic = async () => {
    if (isRecordingVoice) {
      if (mediaRecorderRef.current) {
        mediaRecorderRef.current.stop();
      } else if (speechHandleRef.current) {
        speechHandleRef.current.stop();
        speechHandleRef.current = null;
      }
      setIsRecordingVoice(false);
      return;
    }

    if (
      !isOffline &&
      aiProviderMode !== 'local' &&
      token &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== 'undefined'
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const mime = pickSupportedAudioMimeType();
        const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        const resolvedMime = mime || recorder.mimeType || 'audio/webm';
        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = async () => {
          mediaStreamRef.current?.getTracks().forEach((tr) => tr.stop());
          mediaStreamRef.current = null;
          mediaRecorderRef.current = null;
          const blob = new Blob(chunks, { type: resolvedMime });
          if (blob.size < 200) {
            showToast(i18n.t('صدایی ضبط نشد؛ لطفاً هنگام صحبت کمی بیشتر صبر کنید.', 'No audio captured; please speak slightly longer.'));
            return;
          }

          setAssistantBusy(true);
          setDraftPreview(null);
          setClarifyingQ(null);
          setQueryMsg(null);
          try {
            const audioDataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(new Error('خواندن فایل صوتی ناموفق بود.'));
              reader.readAsDataURL(blob);
            });
            const res = await fetch('/api/ai/transcribe-command', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ audioDataUrl, providerMode: aiProviderMode, lang: i18n.lang, transcribeOnly: true }),
            });
            const data = await safeReadJson<{
              transcript?: string;
              aiStatus?: typeof aiStatus;
            }>(res, 'تبدیل صدا انجام نشد');
            if (data.aiStatus) {
              setAiStatus(data.aiStatus);
            }
            if (!data.transcript?.trim()) {
              throw new Error(i18n.t('متن قابل تشخیصی از صدا دریافت نشد.', 'No speech transcript was detected.'));
            }
            setCommandInput('');
            handleDynamicCommandSubmit(data.transcript);
          } catch (err) {
            if (err instanceof HttpJsonError && err.payload && typeof err.payload === 'object' && 'aiStatus' in err.payload) {
              setAiStatus((err.payload as { aiStatus: typeof aiStatus }).aiStatus);
            }
            showToast(err instanceof Error ? err.message : 'خطا در تبدیل صوت');
          } finally {
            setAssistantBusy(false);
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start();
        setIsRecordingVoice(true);
        showToast(i18n.t('در حال ضبط صدا… برای ارسال دوباره دکمه میکروفون را بزنید.', 'Recording… tap mic again to send.'));
        return;
      } catch (err) {
        mediaStreamRef.current?.getTracks().forEach((tr) => tr.stop());
        mediaStreamRef.current = null;
        const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          showToast(describeVoiceError(err, i18n.lang));
          return;
        }
        // Fallback to browser SpeechRecognition if microphone MediaRecorder initialization fails
      }
    }

    startBrowserSpeechFallback();
  };

  // External Read-Only Accountant Share Link view
  if (shareToken) {
    return (
      <I18nContext.Provider value={i18n}>
        <Suspense fallback={<ViewFallbackSkeleton />}>
          <SharedAccountantView
            shareToken={shareToken}
            onExitToApp={() => {
              window.history.replaceState({}, '', window.location.pathname);
              setShareToken(null);
            }}
          />
        </Suspense>
      </I18nContext.Provider>
    );
  }

  // Password login gate
  if (loginRequiredBiz) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
        <div className="soft-card w-full max-w-md p-6 space-y-4">
          <h1 className="text-xl font-bold">{i18n.t('ورود به', 'Sign in to')} {loginRequiredBiz.name}</h1>
          {loginError && <div className="text-xs text-[var(--status-danger)]">{loginError}</div>}
          <input
            type="text"
            value={loginPhone}
            onChange={(e) => setLoginPhone(e.target.value)}
            placeholder={i18n.t('شماره موبایل یا ایمیل', 'Phone or email')}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
          />
          <input
            type="password"
            value={loginPassword}
            onChange={(e) => setLoginPassword(e.target.value)}
            placeholder={i18n.t('رمز عبور', 'Password')}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setLoginError(null);
                try {
                  const res = await fetch('/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      businessId: loginRequiredBiz.id,
                      phoneOrEmail: loginPhone,
                      password: loginPassword,
                    }),
                  });
                  const d = await safeReadJson<{ token: string; user: UserAccount }>(res, 'ورود ناموفق');
                  setOfflineSession(false);
                  setToken(d.token);
                  setCurrentUser(d.user);
                  setLoginRequiredBiz(null);
                  await fetchWorkspace(d.token);
                } catch (err) {
                  setLoginError(err instanceof Error ? err.message : 'ورود ناموفق');
                }
              }}
              className="flex-1 min-h-[44px] rounded-full bg-[var(--brand-primary)] text-white text-sm font-semibold cursor-pointer"
            >
              {i18n.t('ورود', 'Sign In')}
            </button>
            <button
              type="button"
              onClick={() => enterDemoSession('biz_bahar', 'owner')}
              className="min-h-[44px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
            >
              {i18n.t('بازگشت به نمونه', 'Back to Demo')}
            </button>
            {offlineSession && workspace && currentUser && (
              <button
                type="button"
                onClick={() => {
                  setLoginRequiredBiz(null);
                  setLoginError(null);
                }}
                className="min-h-[44px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-semibold cursor-pointer"
              >
                {i18n.t('ادامه آفلاین', 'Continue offline')}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (loading || !workspace || !currentUser || (!token && !offlineSession)) {
    return (
      <div className="min-h-screen p-6 max-w-6xl mx-auto space-y-4">
        <div className="h-12 w-64 rounded-2xl bg-black/5 dark:bg-white/5 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-black/5 dark:bg-white/5 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const pendingReviewsCount = workspace.reviewQueue.filter((r) => r.status === 'pending').length;
  const dueSoonChecksCount = workspace.checks.filter(
    (c) => c.status === 'in_flow' || c.status === 'deposited'
  ).length;

  const isLtr = i18n.dir === 'ltr';

  const effectiveRoleId: RoleId =
    activeRoleView ?? workspace.activeUserPolicy?.role ?? userRoleToRoleId(currentUser.role);
  const roleWorkspace = ROLE_WORKSPACES[effectiveRoleId];
  const primaryActionLabel = roleWorkspace.navItems[0]?.primaryActionLabelFa ?? i18n.t('جدید', 'New');
  const currentLiquidRial = computeLiquiditySummary(
    workspace.journalEntries,
    workspace.invoices,
    workspace.checks,
    todayIsoDate()
  ).totalLiquidRial;

  const uiMode: UiExperienceMode = workspace.business.settings.uiMode ?? 'pro';
  const enabledModules = workspace.business.settings.enabledModules ?? [];
  const hrOrAssetsEnabled =
    enabledModules.includes('hr_payroll') || enabledModules.includes('fixed_assets') || effectiveRoleId === 'hr';

  const activePolicyForShift =
    workspace.activeUserPolicy ?? workspace.userPolicies?.find((p) => p.role === effectiveRoleId);
  const isInShift = activePolicyForShift ? isWithinShiftWindow(activePolicyForShift.shift) : true;
  const shiftLabelFa = activePolicyForShift
    ? `${activePolicyForShift.shift.startTime} تا ${activePolicyForShift.shift.endTime} · ${isInShift ? 'در شیفت' : 'خارج از شیفت'}`
    : 'شیفت آزاد';

  const draftInvoicesCount = workspace.invoices.filter((i) => i.status === 'draft').length;
  const openApprovalHandoffsCount = (workspace.workPods ?? []).reduce(
    (sum, pod) =>
      sum +
      pod.items.filter(
        (item) =>
          item.stage === 'needs_review' ||
          item.stage === 'handed_off' ||
          item.stage === 'approved' ||
          item.stage === 'disputed'
      ).length,
    0
  );
  const bouncedChecksCount = workspace.checks.filter((c) => c.status === 'bounced').length;
  const approvalBadgeCount =
    draftInvoicesCount + pendingReviewsCount + openApprovalHandoffsCount + bouncedChecksCount;
  const unreadNotificationCount = workNotifications.filter((notification) => !notification.isRead).length;

  const activePillar: OsPillarId =
    section === 'home'
      ? 'home'
      : section === 'assistant'
        ? 'ai_workforce'
        : section === 'analytics'
          ? 'intelligence'
          : section === 'settings'
            ? 'system_admin'
            : section === 'finance'
              ? 'business_space'
              : workflowTab === 'inbox' || workflowTab === 'my_desk' || workflowTab === 'approvals' || workflowTab === 'pods' || workflowTab === 'ocr'
                ? 'work_center'
                : 'business_space';

  const activeSubTarget =
    activePillar === 'work_center'
      ? workflowTab
      : activePillar === 'business_space'
        ? section === 'finance'
          ? financeSubTab
          : workflowTab
        : activePillar === 'system_admin'
          ? commandTab
          : undefined;

  const handleSelectPillar = (pillar: OsPillarId, subTarget?: string) => {
    if (pillar === 'home') {
      navigateTo('home');
    } else if (pillar === 'work_center') {
      const target =
        subTarget === 'inbox' || subTarget === 'my_desk' || subTarget === 'pods' || subTarget === 'ocr' || subTarget === 'approvals'
          ? subTarget
          : workflowTab === 'inbox' || workflowTab === 'my_desk' || workflowTab === 'pods' || workflowTab === 'ocr' || workflowTab === 'approvals'
            ? workflowTab
            : 'inbox';
      navigateTo('business', target === 'ocr' ? 'review' : target);
    } else if (pillar === 'business_space') {
      const target = subTarget ?? (section === 'finance' ? financeSubTab : workflowTab);
      if (
        target === 'checks' ||
        target === 'receivables' ||
        target === 'accountant' ||
        target === 'hr_assets'
      ) {
        navigateTo('finance', target);
      } else if (
        target === 'sales' ||
        target === 'purchases' ||
        target === 'inventory' ||
        target === 'parties'
      ) {
        navigateTo('business', target);
      } else {
        navigateTo('business', 'sales');
      }
    } else if (pillar === 'intelligence') {
      navigateTo('analytics', subTarget ?? analyticsSubTab);
    } else if (pillar === 'ai_workforce') {
      navigateTo('assistant');
    } else {
      const target =
        subTarget === 'policies' || subTarget === 'enterprise' || subTarget === 'modules' || subTarget === 'settings'
          ? subTarget
          : commandTab === 'policies' || commandTab === 'enterprise' || commandTab === 'modules' || commandTab === 'settings'
            ? commandTab
            : 'settings';
      navigateTo('settings', target);
    }
  };

  const handleToggleEnabledModule = async (mod: EnabledModule) => {
    const next = enabledModules.includes(mod)
      ? enabledModules.filter((m) => m !== mod)
      : [...enabledModules, mod];
    await apiMutate('/api/settings', 'POST', { enabledModules: next }, 'تغییر پروفایل افزونه‌ها');
    showToast(
      next.includes(mod)
        ? 'افزونه فعال شد ✓'
        : 'افزونه غیرفعال شد و هسته سبک‌تر گردید'
    );
  };

  const handleSwitchWorkspaceRole = async (nextRole: RoleId) => {
    // Security guard: client-side role switching is strictly limited to demo-unlocked sandboxes
    if (!workspace.business.demoUnlocked) {
      showToast('تغییر نقش فقط در محیط دمو مجاز است و از سطح دسترسی سرور کنترل می‌شود.');
      return;
    }
    setActiveRoleView(nextRole);
    if (nextRole === 'hr') {
      navigateTo('finance', 'hr_assets');
    } else if (nextRole === 'medical_plugin') {
      navigateTo('business', 'inventory');
    } else {
      const backendRole = roleIdToUserRole(nextRole);
      if (backendRole !== currentUser.role) {
        await enterDemoSession(workspace.business.id, backendRole);
      }
      navigateTo('home');
    }
    showToast(`میز کار فعال: ${ROLE_WORKSPACES[nextRole].titleFa}`);
  };

  const handleDynamicCommandSubmit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const expanded = trimmed
      .replace(/شیفت صبح/g, 'شیفت 8 تا 14')
      .replace(/شیفت عصر/g, 'شیفت 14 تا 20')
      .replace(/شیفت کامل/g, 'شیفت 8 تا 17');
    const policyMatch = parseNaturalPolicyCommand(
      expanded,
      workspace.userPolicies ?? [],
      workspace.warehouses
    );
    if (policyMatch) {
      setPendingPolicyPrompt(trimmed);
      setCommandInput('');
      setCommandTab('policies');
      setSection('settings');
      showToast('پیش‌نمایش سیاست دسترسی آماده است — لطفاً بررسی و تأیید کنید');
      return;
    }
    setCommandInput('');
    setPendingInlineQuestion({
      id: `dock_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      text: trimmed,
    });
    setInlineAiOpen(true);
  };

  return (
    <I18nContext.Provider value={i18n}>
      <MotionConfig reducedMotion="user">
        <WorkspaceProvider
          activeUser={{ id: currentUser.id, name: currentUser.name, role: currentUser.role }}
          activeRoleId={effectiveRoleId}
          canSwitchDemoRole={Boolean(workspace.business.demoUnlocked)}
          activeOrganization={{
            id: workspace.business.id,
            name: workspace.business.name,
            tradeSegment: workspace.business.tradeSegment,
            demoUnlocked: workspace.business.demoUnlocked,
          }}
          warehouses={workspace.warehouses}
          enabledModules={enabledModules}
          authContext={workspace.authContext}
        >
        <OsShellLayout
          activePillar={activePillar}
          activeSubTarget={activeSubTarget}
          onSelectPillar={handleSelectPillar}
          businessName={workspace.business.name}
          businesses={offlineSession
            ? [{ id: workspace.business.id, name: workspace.business.name, tradeSegment: workspace.business.tradeSegment }]
            : workspace.businesses}
          activeBusinessId={workspace.business.id}
          onSwitchBusiness={offlineSession ? () => undefined : (bizId) => enterDemoSession(bizId, 'owner')}
          userName={currentUser.name}
          activeRoleId={effectiveRoleId}
          onSwitchRole={handleSwitchWorkspaceRole}
          allowRoleSwitch={!offlineSession && Boolean(workspace.business.demoUnlocked)}
          shiftLabelFa={shiftLabelFa}
          isInShift={isInShift}
          isOffline={isOffline}
          offlineSession={offlineSession}
          canReconnect={browserOnline}
          onReconnect={() => setLoginRequiredBiz({ id: workspace.business.id, name: workspace.business.name })}
          pendingQueueCount={pendingQueueCount}
          workflowBadgeCount={pendingReviewsCount}
          approvalBadgeCount={approvalBadgeCount}
          financeBadgeCount={dueSoonChecksCount}
          notificationCount={unreadNotificationCount + syncConflicts.length}
          onOpenNotifications={() => setNotifOpen(true)}
          onOpenAiConversation={() => setInlineAiOpen(true)}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          language={i18n.lang}
          onToggleLanguage={() =>
            apiMutate('/api/settings', 'POST', { language: i18n.lang === 'fa' ? 'en' : 'fa' }, 'تغییر زبان')
          }
          commandInput={commandInput}
          onCommandInputChange={setCommandInput}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          onSubmitCommand={handleDynamicCommandSubmit}
          commandBusy={assistantBusy}
          isRecordingVoice={isRecordingVoice}
          onToggleVoice={handleVoiceMic}
          onTriggerScanCamera={() => fileInputRef.current?.click()}
          onTriggerUploadFile={() => docUploadInputRef.current?.click()}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenQuickAdd={() => setNewMenuOpen(true)}
          primaryActionLabel={primaryActionLabel}
          canGoBack={navHistory.length > 0 || activePillar !== 'home'}
          onGoBack={goBack}
          authToken={token}
          onOpenSearchResult={(item) => {
            setSearchQuery(item.title.split('·')[0]?.trim() || item.title);
            handleSelectPillar(item.pillar, item.subTarget);
          }}
          isLtr={isLtr}
        >
          {/* Shared Hidden Camera File Input for instant OCR capture from any screen */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif"
            capture="environment"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const dataUrl = await prepareUploadDocumentDataUrl(file, { maxDimension: 1600, quality: 0.85 });
                await handlePhotoUploadDirect(dataUrl, file.name.replace(/\.[^.]+$/, ''));
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'خطا در خواندن تصویر');
              } finally {
                e.target.value = '';
              }
            }}
          />

          {/* Shared Hidden Document Upload Input (Images & PDF) triggered from Bottom AI Dock */}
          <input
            ref={docUploadInputRef}
            type="file"
            accept="image/*,.heic,.heif,application/pdf"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const dataUrl = await prepareUploadDocumentDataUrl(file, { maxDimension: 1600, quality: 0.85 });
                await handlePhotoUploadDirect(dataUrl, file.name.replace(/\.[^.]+$/, ''));
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'خطا در خواندن فایل سند');
              } finally {
                e.target.value = '';
              }
            }}
          />

          <Suspense fallback={<ViewFallbackSkeleton />}>
            <AnimatePresence mode="wait">
              <motion.div
                key={`${activePillar}-${workflowTab}-${commandTab}-${financeSubTab}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
              >
                {/* 1. HUB: HOME (Today Pulse) */}
                {activePillar === 'home' && (
                  <TodayPulseView
                    workspace={workspace}
                    currentUserId={currentUser.id}
                    userName={currentUser.name}
                    activeRoleId={effectiveRoleId}
                    onOpenPillar={(pillar, subTarget) => {
                      if (pillar === 'workflow') {
                        if (subTarget === 'assistant') navigateTo('assistant');
                        else if (subTarget === 'ocr') navigateTo('business', 'review');
                        else if (subTarget === 'pods') navigateTo('business', 'pods');
                        else if (subTarget === 'approvals') navigateTo('business', 'approvals');
                        else navigateTo('business', subTarget ?? 'sales');
                      } else if (pillar === 'finance_people') {
                        navigateTo('finance', subTarget ?? 'checks');
                      } else {
                        if (subTarget === 'policies' || subTarget === 'modules' || subTarget === 'settings') {
                          navigateTo('settings', subTarget);
                        } else {
                          navigateTo('analytics', subTarget ?? 'overview');
                        }
                      }
                    }}
                    onOpenQuickScan={() => fileInputRef.current?.click()}
                    onOpenNewSale={() => setQuickModal('sale')}
                    onOpenAdvisor={() => navigateTo('assistant')}
                    onConfirmDraft={handleConfirmDraft}
                    onDiscardDraft={handleDiscardDraft}
                    onReverseInvoice={handleReverseInvoice}
                    onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                    onSelectInvoice={(invoice) => setDetailItem({ kind: 'invoice', invoice })}
                    onCreatePodHandoff={async (podId, payload) => {
                      await apiMutate(`/api/os/pods/${podId}/handoffs`, 'POST', payload, 'واگذاری تسک در غرفه همکاری');
                      showToast(i18n.t('تسک به همکار واگذار شد ✓', 'Task assigned ✓'));
                    }}
                    onOpenOnboardingImport={(mode) => {
                      if (mode === 'photos') fileInputRef.current?.click();
                      else if (mode === 'excel') setImportWizardOpen(true);
                      else setQuickModal('sale');
                    }}
                    onQuickAction={(kind) => {
                      if (kind === 'scan') fileInputRef.current?.click();
                      else if (kind === 'task') navigateTo('business', 'pods');
                      else setQuickModal(kind);
                    }}
                    onOpenPersonalWorkspace={() => navigateTo('business', 'my_desk')}
                    onOpenDailyClosing={() => setDailyClosingOpen(true)}
                    authToken={token}
                    uiMode={uiMode}
                    onToggleUiMode={(nextMode) => {
                      if (currentUser.role === 'owner' || currentUser.role === 'accountant') {
                        void apiMutate('/api/settings', 'POST', { uiMode: nextMode }, 'تغییر حالت نمایش');
                      }
                    }}
                  />
                )}

                {/* 2. HUB: WORK CENTER (My Desk, Unified Approvals, Work Pods, OCR) */}
                {activePillar === 'work_center' && (
                  <div className="space-y-5">
                    <div className="flex sm:inline-flex items-center gap-1 p-1.5 rounded-2xl glass-pill overflow-x-auto max-w-full">
                      {[
                        { id: 'inbox' as const, label: i18n.t('صندوق یکپارچه', 'Unified Inbox'), icon: Inbox },
                        { id: 'my_desk' as const, label: i18n.t('میز کار من', 'My Desk'), icon: User },
                        {
                          id: 'approvals' as const,
                          label: `${i18n.t('صف تأییدها', 'Approvals')}${approvalBadgeCount > 0 ? ` (${i18n.formatNum(approvalBadgeCount)})` : ''}`,
                          icon: ShieldCheck,
                        },
                        { id: 'pods' as const, label: i18n.t('غرفه‌های همکاری', 'Work Pods'), icon: Users },
                        {
                          id: 'ocr' as const,
                          label: `${i18n.t('مرکز اسناد و OCR', 'Documents & OCR')}${pendingReviewsCount > 0 ? ` (${i18n.formatNum(pendingReviewsCount)})` : ''}`,
                          icon: Camera,
                        },
                      ].map((tab) => {
                        const Icon = tab.icon;
                        const active = workflowTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => {
                              setWorkflowTab(tab.id);
                              setSection('business');
                              if (tab.id === 'ocr') setBusinessSubTab('review');
                            }}
                            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                              active
                                ? 'bg-[var(--brand-primary)] text-white shadow-sm'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {workflowTab === 'inbox' && (
                      <WorkCenterView
                        authToken={token}
                        onNavigateToModule={(target) => {
                          if (target === 'hr_assets') navigateTo('finance', 'hr_assets');
                          else if (target === 'ocr') navigateTo('business', 'review');
                          else navigateTo('business', target);
                        }}
                        onRefreshWorkspace={async () => {
                          if (token) if (token) await fetchWorkspace(token);
                        }}
                        onToast={(msg) => showToast(msg)}
                      />
                    )}

                    {workflowTab === 'my_desk' && (
                      <MyDeskView
                        workspace={workspace}
                        currentUserId={currentUser.id}
                        currentUserName={currentUser.name}
                        activeRoleId={effectiveRoleId}
                        onOpenDailyClosing={() => setDailyClosingOpen(true)}
                        onTransitionHandoff={async (itemId, nextStage) => {
                          const op =
                            nextStage === 'approved'
                              ? 'accept'
                              : nextStage === 'posted'
                                ? 'complete'
                                : nextStage === 'disputed'
                                  ? 'reject'
                                  : nextStage === 'needs_review'
                                    ? 'return'
                                    : nextStage === 'reversed'
                                      ? 'cancel'
                                      : 'start';
                          const payload =
                            op === 'reject'
                              ? { reason: 'اعلام مغایرت از میز کار' }
                              : op === 'return'
                                ? { reason: 'برگشت برای بازبینی مجدد' }
                                : op === 'cancel'
                                  ? { reason: 'لغو تحویل کار' }
                                  : {};
                          await apiMutate(
                            `/api/work-center/handoffs/${itemId}/${op}`,
                            'POST',
                            payload,
                            'اجرای دستور تحویل کار'
                          );
                          showToast(i18n.t('وضعیت ارجاع به‌روز شد ✓', 'Handoff updated ✓'));
                        }}
                        onTransitionTask={async (taskId, nextStatus, reason) => {
                          await apiMutate(
                            `/api/work-center/tasks/${taskId}/status`,
                            'PATCH',
                            { nextStatus, reason },
                            'تغییر وضعیت وظیفه'
                          );
                          showToast(i18n.t('وضعیت وظیفه به‌روز شد ✓', 'Task status updated ✓'));
                        }}
                        onOpenApprovals={() => navigateTo('business', 'approvals')}
                        onOpenPods={() => navigateTo('business', 'pods')}
                        onOpenOcrReview={() => navigateTo('business', 'review')}
                        onOpenQuickScan={() => fileInputRef.current?.click()}
                        onOpenNewSale={() => setQuickModal('sale')}
                        onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                        onOpenHome={() => navigateTo('home')}
                        onQuickAction={(kind) => {
                          if (kind === 'scan') fileInputRef.current?.click();
                          else if (kind === 'task') navigateTo('business', 'pods');
                          else setQuickModal(kind);
                        }}
                        onNavigatePillar={(pillar, subTarget) => {
                          if (pillar === 'workflow') {
                            navigateTo('business', subTarget === 'ocr' ? 'review' : subTarget);
                          } else if (pillar === 'finance_people') {
                            navigateTo('finance', subTarget);
                          } else {
                            navigateTo(subTarget === 'policies' || subTarget === 'settings' || subTarget === 'modules' ? 'settings' : 'analytics', subTarget);
                          }
                        }}
                        uiMode={uiMode}
                        onToggleUiMode={(nextMode) => {
                          if (currentUser.role === 'owner' || currentUser.role === 'accountant') {
                            void apiMutate('/api/settings', 'POST', { uiMode: nextMode }, 'تغییر حالت نمایش');
                          }
                        }}
                      />
                    )}

                    {workflowTab === 'approvals' && (
                      <ApprovalInboxView
                        workspace={workspace}
                        activeRoleId={effectiveRoleId}
                        recentApprovalTimestampsMs={recentRiskyApprovalsRef.current}
                        onConfirmDraft={handleConfirmDraft}
                        onDiscardDraft={handleDiscardDraft}
                        onTransitionHandoff={async (itemId, nextStage) => {
                          const op =
                            nextStage === 'approved'
                              ? 'accept'
                              : nextStage === 'posted'
                                ? 'complete'
                                : nextStage === 'disputed'
                                  ? 'reject'
                                  : nextStage === 'needs_review'
                                    ? 'return'
                                    : nextStage === 'reversed'
                                      ? 'cancel'
                                      : 'start';
                          const payload =
                            op === 'reject'
                              ? { reason: 'رد شده در صندوق تأییدها' }
                              : op === 'return'
                                ? { reason: 'برگشت برای اصلاح' }
                                : op === 'cancel'
                                  ? { reason: 'لغو تحویل کار' }
                                  : {};
                          await apiMutate(
                            `/api/work-center/handoffs/${itemId}/${op}`,
                            'POST',
                            payload,
                            'اجرای دستور تحویل کار'
                          );
                          showToast(i18n.t('وضعیت ارجاع به‌روز شد ✓', 'Handoff updated ✓'));
                        }}
                        onOpenOcrReview={() => navigateTo('business', 'review')}
                        onOpenPods={() => navigateTo('business', 'pods')}
                        onOpenChecks={() => navigateTo('finance', 'checks')}
                        onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                      />
                    )}

                    {workflowTab === 'pods' && (
                      <WorkPodBoardView
                        workspace={workspace}
                        activeRoleId={effectiveRoleId}
                        onUploadPhoto={handlePhotoUploadDirect}
                        onVerifyOcrFields={async (reviewId, fieldKeys) => {
                          await apiMutate(`/api/os/review-queue/${reviewId}/verify-fields`, 'POST', { fieldKeys }, 'تأیید دستی فیلد OCR');
                          showToast('مقدار استخراج‌شده تأیید شد ✓');
                        }}
                        onHandoffOcrToPod={async (reviewId, podId, targetWarehouseUserId) => {
                          await apiMutate(
                            `/api/os/review-queue/${reviewId}/handoff-to-pod`,
                            'POST',
                            { podId, targetWarehouseUserId },
                            'ارجاع فاکتور OCR به غرفه همکاری'
                          );
                          showToast('فاکتور اسکن‌شده به‌عنوان پیش‌نویس تحویل انبار شد ✓');
                        }}
                        onCreatePod={handleCreatePod}
                        onCreateHandoff={async (podId, payload) => {
                          await apiMutate(`/api/os/pods/${podId}/handoffs`, 'POST', payload, 'ثبت ارجاع غرفه همکاری');
                          showToast('ارجاع جدید در غرفه ثبت شد ✓');
                        }}
                        onTransitionHandoff={async (itemId, nextStage) => {
                          const op =
                            nextStage === 'approved'
                              ? 'accept'
                              : nextStage === 'posted'
                                ? 'complete'
                                : nextStage === 'disputed'
                                  ? 'reject'
                                  : nextStage === 'needs_review'
                                    ? 'return'
                                    : nextStage === 'reversed'
                                      ? 'cancel'
                                      : 'start';
                          const payload =
                            op === 'reject'
                              ? { reason: 'اعلام مغایرت در برد همکاری' }
                              : op === 'return'
                                ? { reason: 'برگشت برای بررسی مجدد' }
                                : op === 'cancel'
                                  ? { reason: 'لغو تحویل کار' }
                                  : {};
                          await apiMutate(
                            `/api/work-center/handoffs/${itemId}/${op}`,
                            'POST',
                            payload,
                            'اجرای دستور تحویل کار'
                          );
                          showToast('وضعیت ارجاع به‌روز شد ✓');
                        }}
                        onAddPodNote={async (podId, noteFa) => {
                          await apiMutate(`/api/os/pods/${podId}/notes`, 'POST', { noteFa }, 'سنجاق یادداشت غرفه');
                          showToast('یادداشت در غرفه سنجاق شد ✓');
                        }}
                        onOpenDetailedOcr={() => {
                          setWorkflowTab('ocr');
                          setBusinessSubTab('review');
                          setSection('business');
                        }}
                        onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                      />
                    )}

                    {workflowTab === 'ocr' && (
                      <PhotoReviewView
                        items={workspace.reviewQueue}
                        parties={workspace.parties}
                        products={workspace.products}
                        workPods={workspace.workPods}
                        users={workspace.users}
                        onUploadPhoto={handlePhotoUploadDirect}
                        onVerifyFields={async (id, fieldKeys) => {
                          await apiMutate(`/api/os/review-queue/${id}/verify-fields`, 'POST', { fieldKeys }, 'تأیید دستی فیلد OCR');
                        }}
                        onHandoffToPod={async (reviewId, podId, targetWarehouseUserId) => {
                          await apiMutate(
                            `/api/os/review-queue/${reviewId}/handoff-to-pod`,
                            'POST',
                            { podId, targetWarehouseUserId },
                            'ارجاع فاکتور OCR به غرفه همکاری'
                          );
                          showToast(i18n.t('فاکتور اسکن‌شده به غرفه همکاری ارجاع شد ✓', 'Scanned invoice handed off to pod ✓'));
                        }}
                        onResolveItem={async (id, decision, edited) => {
                          const runResolve = async () => {
                            await apiMutate(
                              `/api/review-queue/${id}/resolve`,
                              'POST',
                              { decision, ...edited },
                              'تأیید فاکتور تصویر'
                            );
                            const resolvedItem = workspace.reviewQueue.find((item) => item.id === id);
                            showToast(
                              decision === 'approve'
                                ? resolvedItem?.invoiceType === 'purchase'
                                  ? i18n.t('پیش‌نویس فاکتور خرید ساخته شد؛ موجودی تغییر نکرد.', 'Purchase invoice draft created; stock was not changed.')
                                  : i18n.t('فاکتور از روی عکس ثبت قطعی شد ✓', 'Scanned invoice posted ✓')
                                : i18n.t('آیتم رد شد.', 'Item rejected.')
                            );
                          };
                          if (decision === 'approve') {
                            await runWithFatigueGuard(true, runResolve);
                          } else {
                            await runResolve();
                          }
                        }}
                        onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                      />
                    )}
                  </div>
                )}

                {/* 3. HUB: BUSINESS SPACE (Sales, Purchases, Inventory, Parties, Checks, Receivables, Ledger, HR & Assets) */}
                {activePillar === 'business_space' && (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex sm:inline-flex items-center gap-1 p-1.5 rounded-2xl glass-pill overflow-x-auto max-w-full">
                        {[
                          { id: 'sales', label: i18n.t('فروش', 'Sales'), icon: FileText, targetSection: 'business' as const },
                          { id: 'purchases', label: i18n.t('خرید', 'Purchases'), icon: ShoppingBag, targetSection: 'business' as const },
                          { id: 'inventory', label: i18n.t('انبار و بچ', 'Inventory'), icon: Package, targetSection: 'business' as const },
                          { id: 'parties', label: i18n.t('طرف‌حساب‌ها', 'Parties'), icon: Briefcase, targetSection: 'business' as const },
                          { id: 'checks', label: i18n.t('چک‌ها', 'Checks'), icon: CreditCard, targetSection: 'finance' as const },
                          { id: 'receivables', label: i18n.t('دریافتنی و تسویه', 'Receivables'), icon: Users, targetSection: 'finance' as const },
                          ...(uiMode === 'pro' || (section === 'finance' && financeSubTab === 'accountant')
                            ? [{ id: 'accountant', label: i18n.t('دفتر کل', 'Ledger'), icon: BookOpen, targetSection: 'finance' as const }]
                            : []),
                          ...(hrOrAssetsEnabled
                            ? [{ id: 'hr_assets', label: i18n.t('پرسنل و دارایی‌ها', 'HR & Assets'), icon: Building2, targetSection: 'finance' as const }]
                            : []),
                        ].map((tab) => {
                          const Icon = tab.icon;
                          const active =
                            tab.targetSection === 'business'
                              ? section === 'business' && workflowTab === tab.id
                              : section === 'finance' && financeSubTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => {
                                if (tab.targetSection === 'business') {
                                  navigateTo('business', tab.id);
                                } else {
                                  navigateTo('finance', tab.id);
                                }
                              }}
                              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                                active
                                  ? 'bg-[var(--brand-primary)] text-white shadow-sm'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5 shrink-0" />
                              <span>{tab.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {uiMode === 'simple' && section === 'finance' && (
                        <button
                          type="button"
                          onClick={() => {
                            setFinanceSubTab('accountant');
                            apiMutate('/api/settings', 'POST', { uiMode: 'pro' }, 'ورود به حالت حرفه‌ای');
                          }}
                          className="text-xs font-medium text-[var(--brand-primary)] hover:underline cursor-pointer"
                        >
                          {i18n.t('باز کردن دفتر روزنامه و سند دستی ←', 'Open Full Accounting →')}
                        </button>
                      )}
                    </div>

                    {section === 'business' && (workflowTab === 'sales' || workflowTab === 'purchases') && (
                      <div className="space-y-4">
                        <OperationsStockAndMatchPanel
                          mode={workflowTab}
                          workspace={workspace}
                          onOpenApprovals={() => navigateTo('business', 'approvals')}
                          onOpenInventory={() => navigateTo('business', 'inventory')}
                        />
                        <InvoicesListView
                          mode={workflowTab}
                          workspace={workspace}
                          searchQuery={searchQuery}
                          onCreateInvoice={() => setQuickModal(workflowTab === 'sales' ? 'sale' : 'purchase')}
                          onCreateReturn={() => setQuickModal(workflowTab === 'sales' ? 'sale_return' : 'purchase_return')}
                          onCreateExpense={() => setQuickModal('expense')}
                          onConfirmDraft={handleConfirmDraft}
                          onConvertToInvoice={handleConvertToInvoice}
                          onReverseInvoice={handleReverseInvoice}
                          onSelectInvoice={(invoice) => setDetailItem({ kind: 'invoice', invoice })}
                          onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                        />
                      </div>
                    )}

                    {section === 'business' && workflowTab === 'inventory' && (
                      <div className="space-y-4">
                        <OperationsStockAndMatchPanel
                          mode="inventory"
                          workspace={workspace}
                          onOpenApprovals={() => navigateTo('business', 'approvals')}
                        />
                        <WarehouseAndMedicalView
                        workspace={workspace}
                        token={token ?? ''}
                        activeRoleId={effectiveRoleId}
                        searchQuery={searchQuery}
                        initialSelectedProductId={selectedProductIdForCatalog}
                        onClearInitialProduct={() => setSelectedProductIdForCatalog(null)}
                        onOrderRestock={() => setQuickModal('purchase')}
                        onAddProduct={() => setProductModalState({ open: true, product: null })}
                        onEditProduct={(product) => setProductModalState({ open: true, product })}
                        onSaveSupplierLink={async (productId, payload) => {
                          await apiMutate(`/api/products/${productId}/suppliers`, 'POST', payload, 'ثبت تأمین‌کننده کالا');
                          showToast(i18n.t('تأمین‌کننده به کالا متصل شد ✓', 'Supplier linked to product ✓'));
                        }}
                        onDeleteSupplierLink={async (productId, linkId) => {
                          await apiMutate(`/api/products/${productId}/suppliers/${linkId}`, 'DELETE', undefined, 'حذف اتصال تأمین‌کننده');
                          showToast(i18n.t('ارتباط تأمین‌کننده حذف شد.', 'Supplier link removed.'));
                        }}
                        onOpenSupplierDossier={(supplierId) => {
                          setSelectedPartyIdForParties(supplierId);
                          navigateTo('business', 'parties');
                        }}
                        onAdjustStock={async (productId, mode, qty, reason) => {
                          await apiMutate(
                            `/api/products/${productId}/adjust`,
                            'POST',
                            { mode, qty, reason },
                            'اصلاح موجودی انبار'
                          );
                          showToast(i18n.t('موجودی انبار به‌روز شد ✓', 'Stock updated ✓'));
                        }}
                        onGenerateLowStockDraft={async () => {
                          const lowItems = workspace.products.filter(
                            (p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold)
                          );
                          const supplier =
                            workspace.parties.find((p) => p.type === 'supplier') ?? workspace.parties[0];
                          if (!supplier || lowItems.length === 0) {
                            showToast('تأمین‌کننده یا کالای کم‌موجودی یافت نشد.');
                            return;
                          }
                          await apiMutate(
                            '/api/invoices',
                            'POST',
                            {
                              type: 'purchase',
                              docKind: 'order',
                              partyId: supplier.id,
                              issueDateIso: todayIsoDate(),
                              dueDateIso: todayIsoDate(),
                              lines: lowItems.map((p) => ({
                                productId: p.id,
                                description: p.name,
                                qty: Math.max(1, (p.reorderPoint ?? p.minStockThreshold) * 2 - p.stockQty),
                                unit: p.unit,
                                unitPriceRial: p.costPriceRial,
                              })),
                              notes: 'سفارش خرید خودکار بر اساس نقطه سفارش انبار',
                              confirmNow: false,
                            },
                            'ساخت پیش‌نویس سفارش خرید'
                          );
                          navigateTo('business', 'purchases');
                          showToast(i18n.t('سفارش خرید آماده و منتظر تأیید شماست ✓', 'Purchase order draft created ✓'));
                        }}
                        onRefreshWorkspace={async () => {
                          if (token) await fetchWorkspace(token);
                        }}
                      />
                      </div>
                    )}

                    {section === 'business' && workflowTab === 'parties' && (
                      <PartiesView
                        parties={workspace.parties}
                        invoices={workspace.invoices}
                        checks={workspace.checks}
                        journalEntries={workspace.journalEntries}
                        messages={workspace.messages}
                        paymentPromises={workspace.paymentPromises}
                        products={workspace.products}
                        productSuppliers={workspace.productSuppliers}
                        partyActivities={workspace.partyActivities}
                        initialSelectedPartyId={selectedPartyIdForParties}
                        onClearInitialParty={() => setSelectedPartyIdForParties(null)}
                        searchQuery={searchQuery}
                        onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                        onOpenNewParty={() => setPartyModalState({ open: true, party: null })}
                        onEditParty={(party) => setPartyModalState({ open: true, party })}
                        onOpenProductDetail={(productId) => {
                          setSelectedProductIdForCatalog(productId);
                          navigateTo('business', 'inventory');
                        }}
                        onOpenSettlement={(pid) => {
                          setInitialModalPartyId(pid);
                          setQuickModal('settlement');
                        }}
                        onSendMessage={async (partyId, channel, tone, body) => {
                          await apiMutate('/api/messages', 'POST', { partyId, channel, tone, body }, 'ارسال یادآوری');
                          showToast(i18n.t('پیام یادآوری با موفقیت ثبت شد ✓', 'Reminder logged ✓'));
                        }}
                        onMergeDuplicate={async (primaryId, duplicateId) => {
                          await apiMutate('/api/parties/merge', 'POST', { primaryId, duplicateId }, 'ادغام طرف‌حساب تکراری');
                          showToast(i18n.t('پرونده‌های تکراری ادغام شدند ✓', 'Duplicate party merged ✓'));
                        }}
                        onCreatePromise={async (payload) => {
                          await apiMutate('/api/checks/promises', 'POST', payload, 'ثبت قول پرداخت');
                          showToast(i18n.t('قول پرداخت ثبت شد ✓', 'Payment promise recorded ✓'));
                        }}
                        onUpdatePromiseStatus={async (id, status) => {
                          await apiMutate(`/api/checks/promises/${id}/status`, 'POST', { status }, 'تغییر وضعیت قول پرداخت');
                          showToast(i18n.t('وضعیت قول پرداخت به‌روز شد ✓', 'Promise updated ✓'));
                        }}
                        onLogActivity={async (partyId, payload) => {
                          await apiMutate(`/api/parties/${partyId}/activities`, 'POST', payload, 'ثبت تعامل پرونده');
                          showToast(i18n.t('تعامل در پرونده طرف‌حساب ثبت شد ✓', 'Activity logged ✓'));
                        }}
                      />
                    )}

                    {section === 'finance' && (
                      <>

                    {financeSubTab === 'checks' && (
                      <ChecksView
                        checks={workspace.checks}
                        parties={workspace.parties}
                        searchQuery={searchQuery}
                        onSelectCheck={(check) => setDetailItem({ kind: 'check', check })}
                        onChangeStatus={async (checkId, nextStatus, endorsedToPartyId) => {
                          const existing = workspace.checks.find((c) => c.id === checkId);
                          await apiMutate(
                            `/api/checks/${checkId}/status`,
                            'POST',
                            { nextStatus, endorsedToPartyId },
                            'تغییر وضعیت چک',
                            existing?.version
                          );
                          setDetailItem(null);
                          showToast(i18n.t('وضعیت چک و سند حسابداری آن به‌روز شد ✓', 'Check status & journal updated ✓'));
                        }}
                        onSendReminder={async (partyId, channel, tone, body) => {
                          await apiMutate('/api/messages', 'POST', { partyId, channel, tone, body }, 'ثبت یادآوری');
                          showToast('یادآوری سررسید آماده و در پرونده ثبت شد ✓');
                        }}
                        onOpenNewCheck={() => {
                          setCheckPrefill(null);
                          setQuickModal('check');
                        }}
                        onScanCheckPhoto={handleScanCheckPhoto}
                      />
                    )}

                    {financeSubTab === 'receivables' && (
                      <PartiesView
                        parties={workspace.parties}
                        invoices={workspace.invoices}
                        checks={workspace.checks}
                        journalEntries={workspace.journalEntries}
                        messages={workspace.messages}
                        paymentPromises={workspace.paymentPromises}
                        products={workspace.products}
                        productSuppliers={workspace.productSuppliers}
                        partyActivities={workspace.partyActivities}
                        initialSelectedPartyId={selectedPartyIdForParties}
                        onClearInitialParty={() => setSelectedPartyIdForParties(null)}
                        searchQuery={searchQuery}
                        onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                        onOpenNewParty={() => setPartyModalState({ open: true, party: null })}
                        onEditParty={(party) => setPartyModalState({ open: true, party })}
                        onOpenProductDetail={(productId) => {
                          setSelectedProductIdForCatalog(productId);
                          navigateTo('business', 'inventory');
                        }}
                        onOpenSettlement={(pid) => {
                          setInitialModalPartyId(pid);
                          setQuickModal('settlement');
                        }}
                        onSendMessage={async (partyId, channel, tone, body) => {
                          await apiMutate('/api/messages', 'POST', { partyId, channel, tone, body }, 'ارسال یادآوری');
                          showToast('پیام یادآوری با موفقیت ثبت شد ✓');
                        }}
                        onMergeDuplicate={async (primaryId, duplicateId) => {
                          await apiMutate('/api/parties/merge', 'POST', { primaryId, duplicateId }, 'ادغام طرف‌حساب تکراری');
                          showToast(i18n.t('پرونده‌های تکراری ادغام شدند ✓', 'Duplicate party merged ✓'));
                        }}
                        onCreatePromise={async (payload) => {
                          await apiMutate('/api/checks/promises', 'POST', payload, 'ثبت قول پرداخت');
                          showToast(i18n.t('قول پرداخت ثبت شد ✓', 'Payment promise recorded ✓'));
                        }}
                        onUpdatePromiseStatus={async (id, status) => {
                          await apiMutate(`/api/checks/promises/${id}/status`, 'POST', { status }, 'تغییر وضعیت قول پرداخت');
                          showToast(i18n.t('وضعیت قول پرداخت به‌روز شد ✓', 'Promise updated ✓'));
                        }}
                        onLogActivity={async (partyId, payload) => {
                          await apiMutate(`/api/parties/${partyId}/activities`, 'POST', payload, 'ثبت تعامل پرونده');
                          showToast(i18n.t('تعامل در پرونده طرف‌حساب ثبت شد ✓', 'Activity logged ✓'));
                        }}
                      />
                    )}

                    {financeSubTab === 'accountant' && (
                      <AccountantView
                        workspace={workspace}
                        token={token ?? ''}
                        onUpdatePeriodLock={async (lockedUntilIso) => {
                          await apiMutate('/api/settings', 'POST', { lockedUntilIso }, 'تغییر قفل دوره مالی');
                          showToast(lockedUntilIso ? 'دوره مالی قفل شد ✓' : 'قفل دوره باز شد ✓');
                        }}
                        onCreateManualJournal={async (payload) => {
                          await apiMutate('/api/journal/manual', 'POST', payload, 'ثبت سند دستی حسابداری');
                          showToast(i18n.t('سند دستی تراز با موفقیت ثبت شد ✓', 'Balanced manual journal posted ✓'));
                        }}
                      />
                    )}

                    {financeSubTab === 'hr_assets' && hrOrAssetsEnabled && (
                      <HrAndAssetsView
                        workspace={workspace}
                        token={token ?? ''}
                        onRefreshWorkspace={async () => {
                          if (token) await fetchWorkspace(token);
                        }}
                        onToast={(msg) => showToast(msg)}
                        onCreatePayrollRun={async (periodJalali, adjustmentsByEmployee) => {
                          await apiMutate(
                            '/api/hr/payroll-runs',
                            'POST',
                            { periodJalali, adjustmentsByEmployee },
                            'ایجاد لیست حقوق'
                          );
                          showToast(i18n.t('لیست حقوق ماه محاسبه و ذخیره شد ✓', 'Payroll run created ✓'));
                        }}
                        onTransitionPayrollRun={async (runId, nextStatus) => {
                          await apiMutate(`/api/hr/payroll-runs/${runId}/transition`, 'POST', { nextStatus }, 'تغییر وضعیت لیست حقوق');
                          showToast(
                            nextStatus === 'posted'
                              ? i18n.t('پرداخت گروهی و سند حسابداری حقوق ثبت شد ✓', 'Payroll posted to ledger ✓')
                              : i18n.t('وضعیت لیست حقوق به‌روز شد ✓', 'Payroll status updated ✓')
                          );
                        }}
                      />
                    )}
                      </>
                    )}
                  </div>
                )}

                {/* 4. HUB: INTELLIGENCE (Analytics, Time-Machine Replay, Anomaly Radar, VAT Dry-Run) */}
                {activePillar === 'intelligence' && (
                  <div className="space-y-5">
                    <GovernanceIntelligencePanel mode="intelligence" workspace={workspace} />
                    <AnalyticsCenterView
                      workspace={workspace}
                      token={token ?? ''}
                      activeSubTab={analyticsSubTab}
                      onChangeSubTab={setAnalyticsSubTab}
                      onInspectTrace={(trace) => setDetailItem({ kind: 'trace', trace })}
                      onRefreshWorkspace={async () => {
                        if (token) await fetchWorkspace(token);
                      }}
                      onDownloadBackup={() => {
                        if (!token) {
                          showToast(i18n.t('برای دریافت نسخه پشتیبان دوباره متصل شوید.', 'Reconnect to download a backup.'));
                          return;
                        }
                        fetch('/api/backup/export', { headers: { Authorization: `Bearer ${token}` } })
                          .then((r) => r.blob())
                          .then((blob) => {
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `backup-${workspace.business.id}.json`;
                            a.click();
                            URL.revokeObjectURL(url);
                          });
                      }}
                    />
                  </div>
                )}

                {/* 5. HUB: AI WORKFORCE (Authority Telemetry, Trust-Ledger Handshake & Assistant Workspace) */}
                {activePillar === 'ai_workforce' && (
                  <div className="space-y-5">
                    <GovernanceIntelligencePanel mode="ai_workforce" workspace={workspace} />
                    <AssistantWorkspaceView
                      workspace={workspace}
                      token={token ?? ''}
                      aiProviderMode={aiProviderMode}
                      aiStatus={aiStatus}
                      activeWorkspace={activePillar}
                      activeSubTab={activeSubTarget}
                    onRefreshWorkspace={async () => {
                      if (token) await fetchWorkspace(token);
                    }}
                    onNavigate={navigateTo}
                    onAiStatusChange={setAiStatus}
                    onSaveDraftFromAgent={handleSaveDraftFromAgent}
                  />
                  </div>
                )}

                {/* 6. HUB: SYSTEM ADMIN (Access Policies, Modules & Extensions, Settings) */}
                {activePillar === 'system_admin' && (
                  <div className="space-y-5">
                    <div className="flex sm:inline-flex items-center gap-1 p-1.5 rounded-2xl glass-pill overflow-x-auto max-w-full">
                      {[
                        { id: 'policies' as const, label: i18n.t('سیاست‌های دسترسی', 'Access Policies'), icon: User },
                        { id: 'enterprise' as const, label: i18n.t('تدارکات و کنترل سازمانی', 'Enterprise & Procurement'), icon: Scale },
                        { id: 'modules' as const, label: i18n.t('ماژول‌ها و افزونه‌ها', 'Modules & Extensions'), icon: Cpu },
                        { id: 'settings' as const, label: i18n.t('تنظیمات', 'Settings'), icon: Settings },
                      ].map((tab) => {
                        const Icon = tab.icon;
                        const active = commandTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => {
                              setCommandTab(tab.id);
                              setSection('settings');
                            }}
                            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                              active
                                ? 'bg-[var(--brand-primary)] text-white shadow-sm'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {commandTab === 'policies' && (
                      <PolicyManagerView
                        policies={workspace.userPolicies ?? []}
                        warehouses={workspace.warehouses}
                        initialPrompt={pendingPolicyPrompt}
                        onClearInitialPrompt={() => setPendingPolicyPrompt('')}
                        onSavePolicy={async (userId, patch) => {
                          await apiMutate(`/api/os/policies/${userId}`, 'PUT', patch, 'ذخیره سیاست دسترسی');
                          showToast('سیاست دسترسی و شیفت کاربر ذخیره شد ✓');
                        }}
                      />
                    )}

                    {commandTab === 'enterprise' && (
                      <EnterpriseOpsView
                        workspace={workspace}
                        authToken={token}
                        isOffline={isOffline}
                        offlineScope={offlineScope}
                        pendingQueueCount={pendingQueueCount}
                        onQueueOfflineMutation={(mutation) => {
                          enqueueOfflineMutation(mutation, offlineScope);
                          const persistedQueue = getOfflineQueue(offlineScope);
                          const persisted = persistedQueue.some((item) => item.idempotencyKey === mutation.idempotencyKey);
                          if (!persisted) {
                            showToast(i18n.t(
                              'ذخیره در صف آفلاین ناموفق بود؛ فضای ذخیره‌سازی دستگاه را بررسی کنید.',
                              'Could not persist the offline operation; check this device’s storage.'
                            ));
                            return -1;
                          }
                          setPendingQueueCount(persistedQueue.length);
                          const isGrn = mutation.url === '/api/enterprise/procurement/grns';
                          const message = isGrn
                            ? i18n.t(
                                'رسید کالا به صف امن آفلاین اضافه شد؛ تا همگام‌سازی، موجودی تغییر نمی‌کند.',
                                'Goods receipt saved to the secure offline queue; stock will not change until sync.'
                              )
                            : i18n.t(
                                mutation.description + ' به صف امن آفلاین اضافه شد؛ تا تأیید سرور سندی ثبت نمی‌شود.',
                                mutation.description + ' was added to the secure offline queue; no document is posted until the server accepts it.'
                              );
                          showToast(message);
                          return persistedQueue.length;
                        }}
                        onRefreshWorkspace={async () => {
                          if (token) if (token) await fetchWorkspace(token);
                        }}
                        onToast={showToast}
                      />
                    )}

                    {commandTab === 'modules' && (
                      <CommandModulesBrowser
                        enabledModules={enabledModules}
                        onToggleModule={handleToggleEnabledModule}
                        onNavigateModule={(target) => {
                          if (target.pillar === 'today') {
                            navigateTo('home');
                          } else if (target.pillar === 'workflow') {
                            if (target.tab === 'assistant') navigateTo('assistant');
                            else navigateTo('business', target.tab === 'ocr' ? 'review' : target.tab);
                          } else if (target.pillar === 'finance_people') {
                            navigateTo('finance', target.tab);
                          } else {
                            if (target.tab === 'analytics') {
                              navigateTo('analytics', target.analyticsSub ?? 'overview');
                            } else {
                              navigateTo('settings', target.tab);
                            }
                          }
                        }}
                      />
                    )}

                    {commandTab === 'settings' && (
                      <SettingsView
                        workspace={workspace}
                        currentRole={currentUser.role}
                        aiProviderMode={aiProviderMode}
                        darkMode={darkMode}
                        simulateOffline={simulateOffline}
                        onToggleDarkMode={() => setDarkMode((d) => !d)}
                        onChangeAiProvider={setAiProviderMode}
                        onToggleSimulateOffline={() => setSimulateOffline((s) => !s)}
                        onUpdateSettings={async (patch) => {
                          await apiMutate('/api/settings', 'POST', patch, 'به‌روزرسانی تنظیمات');
                          showToast(i18n.t('تنظیمات ذخیره شد ✓', 'Settings saved ✓'));
                        }}
                        onSwitchRoleDemo={async (role) => {
                          await enterDemoSession(workspace.business.id, role);
                          showToast(`نقش کاربری به ${role} تغییر یافت`);
                        }}
                        onClaimOwnerPassword={async (newPassword) => {
                          await apiMutate('/api/auth/set-owner-password', 'POST', { newPassword }, 'تنظیم رمز');
                        }}
                        onCreateBusiness={async (payload) => {
                          try {
                            const res = await fetch('/api/auth/register-business', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify(payload),
                            });
                            const d = await safeReadJson<{ token: string; user: UserAccount }>(res, 'خطا در ایجاد کسب‌وکار');
                            setToken(d.token);
                            setCurrentUser(d.user);
                            await fetchWorkspace(d.token);
                            navigateTo('home');
                            showToast('کسب‌وکار جدید آماده است ✓');
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : 'خطا در ایجاد کسب‌وکار');
                          }
                        }}
                        onImportCsvRows={async (kind, rows) => {
                          if (isOffline) {
                            throw new Error('برای ورود گروهی داده باید اتصال آنلاین فعال باشد تا پیش‌نمایش و ثبت قطعی هر دو انجام شوند.');
                          }
                          const staged = await apiMutate(
                            '/api/onboarding/import/prepare',
                            'POST',
                            { kind, rows, sourceName: 'onboarding-import-ui', sourceFormat: 'normalized-json' },
                            'آماده‌سازی ورود گروهی فایل'
                          ) as { batchId?: string; totalRows?: number; readyRows?: number; duplicateRows?: number; invalidRows?: number } | null;
                          if (!staged?.batchId) {
                            throw new Error('مرحله آماده‌سازی ورود داده انجام نشد؛ اتصال آنلاین و مجوز حساب را بررسی کنید.');
                          }
                          const committed = await apiMutate(
                            `/api/onboarding/import/${encodeURIComponent(staged.batchId)}/commit`,
                            'POST',
                            {},
                            'ثبت قطعی بسته ورود داده'
                          ) as { importedCount?: number; duplicatesSkipped?: number; invalidSkipped?: number; reviewRequiredCount?: number } | null;
                          if (!committed) {
                            throw new Error('بسته در مرحله آماده‌سازی ذخیره شد، اما ثبت قطعی انجام نشد. همان بسته را از تاریخچه ورود داده ادامه دهید.');
                          }
                          const count = Number(committed.importedCount ?? 0);
                          const review = Number(committed.reviewRequiredCount ?? 0);
                          showToast(
                            `${count.toLocaleString('fa-IR')} ردیف ثبت شد؛ ${Number(committed.duplicatesSkipped ?? 0).toLocaleString('fa-IR')} تکراری رد شد${review > 0 ? `؛ ${review.toLocaleString('fa-IR')} کالا نیازمند بررسی موجودی/بهای اولیه است` : ''} ✓`
                          );
                        }}
                        onOpenImportWizard={() => setImportWizardOpen(true)}
                        onSaveUserPolicy={async (userId, patch) => {
                          await apiMutate(`/api/os/policies/${userId}`, 'PUT', patch, 'ذخیره سیاست دسترسی');
                          showToast(i18n.t('سیاست دسترسی و شیفت کاربر ذخیره شد ✓', 'User policy saved ✓'));
                        }}
                        onOpenPolicies={() => {
                          setCommandTab('policies');
                          setSection('settings');
                        }}
                        onOpenExtensions={() => {
                          setCommandTab('modules');
                          setSection('settings');
                        }}
                      />
                    )}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </Suspense>
        </OsShellLayout>

        <Suspense fallback={null}>
          <AiInlineConversationPanel
            open={inlineAiOpen}
            queuedQuestion={pendingInlineQuestion}
            onQuestionConsumed={(id) =>
              setPendingInlineQuestion((current) => current?.id === id ? null : current)
            }
            token={token ?? ''}
            businessId={`${workspace.business.id}:${currentUser.id}`}
            aiProviderMode={aiProviderMode}
            lang={i18n.lang}
            activeWorkspace={activePillar}
            activeSubTab={activeSubTarget}
            onAiStatusChange={setAiStatus}
            onAssistantBusyChange={setAssistantBusy}
            onSaveDraftFromAgent={handleSaveDraftFromAgent}
            onNavigate={navigateTo}
            onNavigateHub={handleSelectPillar}
            onTriggerScan={() => fileInputRef.current?.click()}
            onOpenHistoricalDocuments={
              currentUser?.role === 'owner' || currentUser?.role === 'accountant'
                ? () => setHistoricalDocumentOpen(true)
                : undefined
            }
            onRefreshWorkspace={async () => {
              if (token) if (token) await fetchWorkspace(token);
            }}
            onOpenFullAssistant={() => {
              setInlineAiOpen(false);
              navigateTo('assistant');
            }}
            onClose={() => setInlineAiOpen(false)}
          />
        </Suspense>

                {/* ONE-TAP VERTICAL SOURCE-TRACE TIMELINE SHEET */}
        <SourceTraceTimelineSheet
          trace={detailItem?.kind === 'trace' ? detailItem.trace : null}
          onClose={() => setDetailItem(null)}
        />

        {/* DETAIL PANEL (Checks & Invoices only; traces use SourceTraceTimelineSheet) */}
        <DetailPanel
          item={detailItem?.kind === 'trace' ? null : detailItem}
          parties={workspace.parties}
          checks={workspace.checks}
          onClose={() => setDetailItem(null)}
          onChangeCheckStatus={async (checkId, nextStatus, endorsedToPartyId) => {
            const existing = workspace.checks.find((c) => c.id === checkId);
            await apiMutate(
              `/api/checks/${checkId}/status`,
              'POST',
              { nextStatus, endorsedToPartyId },
              'تغییر وضعیت چک',
              existing?.version
            );
            setDetailItem(null);
            showToast('وضعیت چک به‌روز شد ✓');
          }}
          onSendReminder={async (partyId, channel, tone, body) => {
            await apiMutate('/api/messages', 'POST', { partyId, channel, tone, body }, 'ثبت یادآوری');
            showToast('یادآوری ثبت شد ✓');
          }}
          onConfirmDraft={handleConfirmDraft}
          onReverseInvoice={handleReverseInvoice}
        />

        {/* QUICK CREATE & ROLE-AWARE SESSION TASKS MENU (Ctrl/Cmd + N) */}
        <QuickCreateMenu
          open={newMenuOpen}
          onClose={() => setNewMenuOpen(false)}
          onSelectAction={(kind) => {
            if (kind === 'party') {
              setPartyModalState({ open: true, party: null });
            } else if (kind === 'product') {
              setProductModalState({ open: true, product: null });
            } else {
              if (kind === 'check') setCheckPrefill(null);
              if (kind === 'settlement') setInitialModalPartyId(undefined);
              setQuickModal(kind);
            }
          }}
          onRunAiPrompt={(prompt) => handleRunCommand(prompt)}
          onTriggerScan={() => handleSelectPillar('work_center', 'ocr')}
          onQuickNavigate={(target) => {
            if (target === 'home') handleSelectPillar('home');
            else if (target === 'work_center') handleSelectPillar('work_center');
            else if (target === 'review') handleSelectPillar('work_center', 'review');
            else if (target === 'settings') handleSelectPillar('system_admin');
            else handleSelectPillar('business_space', target);
          }}
          notificationCount={pendingReviewsCount + dueSoonChecksCount + syncConflicts.length}
          syncConflictCount={syncConflicts.length}
          onOpenNotifications={() => setNotifOpen(true)}
          onOpenSyncConflicts={() => setConflictModalOpen(true)}
          onToggleLanguage={() =>
            apiMutate('/api/settings', 'POST', { language: i18n.lang === 'fa' ? 'en' : 'fa' }, 'تغییر زبان')
          }
        />

          {/* SLIDE-OVER NOTIFICATION DRAWER */}
          <AnimatePresence>
            {notifOpen && (
              <div className="fixed inset-0 z-50 flex justify-end">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setNotifOpen(false)}
                  className="fixed inset-0 bg-black/35 backdrop-blur-xs"
                />
                <motion.aside
                  initial={{ x: isLtr ? 360 : -360 }}
                  animate={{ x: 0 }}
                  exit={{ x: isLtr ? 360 : -360 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                  aria-label={i18n.t('پنل اعلان‌ها', 'Notifications drawer')}
                  className={`relative z-10 w-full max-w-[360px] h-full frosted-surface ${
                    isLtr ? 'border-l' : 'border-r'
                  } border-[var(--border-hairline)] p-5 overflow-y-auto shadow-2xl space-y-4`}
                >
                  <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
                    <div className="flex items-center gap-2 font-bold text-sm">
                      <Bell className="w-4 h-4 text-[var(--brand-primary)]" />
                      <span>{i18n.t('اعلان‌های شخصی', 'Your Notifications')}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {unreadNotificationCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void markUserNotificationRead()}
                          className="text-[11px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer whitespace-nowrap"
                        >
                          {i18n.t('خواندن همه', 'Mark all read')}
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      aria-label={i18n.t('بستن اعلان‌ها', 'Close notifications')}
                      className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface-muted)] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-3 text-xs">
                    {notificationError && (
                      <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-[var(--status-danger)]">
                        {notificationError}
                      </p>
                    )}
                    {workNotifications.length === 0 ? (
                      <p className="rounded-xl bg-[var(--bg-canvas)] p-4 text-[var(--text-secondary)] text-center">
                        {i18n.t('اعلان مستقیمی برای حساب شما ثبت نشده است.', 'There are no notifications for your account.')}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {workNotifications.map((notification) => (
                          <button
                            key={notification.id}
                            type="button"
                            disabled={notification.isRead}
                            onClick={() => void markUserNotificationRead(notification.id)}
                            className="w-full text-start p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] disabled:opacity-70 disabled:cursor-default transition-colors"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-semibold text-[var(--text-primary)]">{notification.title}</span>
                              {!notification.isRead && (
                                <span className="w-2 h-2 rounded-full bg-[var(--brand-primary)] shrink-0 mt-1.5" />
                              )}
                            </div>
                            <p className="mt-1 leading-relaxed text-[var(--text-secondary)]">{notification.body}</p>
                            <span className="block mt-2 text-[10px] text-[var(--text-tertiary)] tabular-nums">
                              {new Date(notification.createdAtIso).toLocaleString(i18n.lang === 'fa' ? 'fa-IR' : 'en-US')}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="pt-2 border-t border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-secondary)]">
                      {i18n.t('دسترسی سریع به صف‌های کاری', 'Quick access to work queues')}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        navigateTo('business', 'review');
                      }}
                      className="w-full text-start p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold">{i18n.t('صف بررسی عکس فاکتور', 'Photo OCR Queue')}</div>
                        <div className="text-[var(--text-secondary)] mt-0.5">
                          {i18n.formatNum(pendingReviewsCount)} {i18n.t('مورد منتظر تأیید شماست', 'pending review')}
                        </div>
                      </div>
                      <Camera className="w-4 h-4 text-[var(--brand-gold)] shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        navigateTo('finance', 'checks');
                      }}
                      className="w-full text-start p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] hover:border-[var(--brand-primary)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold">{i18n.t('چک‌های صیادی', 'Sayad Checks')}</div>
                        <div className="text-[var(--text-secondary)] mt-0.5">
                          {i18n.formatNum(dueSoonChecksCount)} {i18n.t('چک در جریان و خوابانده', 'active checks in flow')}
                        </div>
                      </div>
                      <CreditCard className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                    </button>

                    {syncConflicts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          setConflictModalOpen(true);
                        }}
                        className="w-full text-start p-3.5 rounded-2xl bg-red-500/10 border border-[var(--status-danger)]/30 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div>
                          <div className="font-semibold text-[var(--status-danger)]">
                            {i18n.t('تضاد همگام‌سازی آفلاین', 'Offline Sync Conflicts')}
                          </div>
                          <div className="text-[var(--text-secondary)] mt-0.5">
                            {i18n.formatNum(syncConflicts.length)} {i18n.t('مورد نیازمند تصمیم', 'conflicts to resolve')}
                          </div>
                        </div>
                        <AlertTriangle className="w-4 h-4 text-[var(--status-danger)] shrink-0" />
                      </button>
                    )}
                  </div>
                </motion.aside>
              </div>
            )}
          </AnimatePresence>

          {/* Sync Conflict Resolution Modal */}
          {conflictModalOpen && syncConflicts.length > 0 && (
            <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
              <div className="soft-card w-full max-w-lg p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[var(--status-danger)] font-bold text-sm">
                    <AlertTriangle className="w-5 h-5" />
                    <span>{i18n.t('تضاد همگام‌سازی آفلاین (Sync Conflict)', 'Offline Sync Conflict Detected')}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConflictModalOpen(false)}
                    className="text-xs text-[var(--text-secondary)] cursor-pointer"
                  >
                    {i18n.t('بستن', 'Close')}
                  </button>
                </div>
                <div className="space-y-3 max-h-80 overflow-y-auto">
                  {syncConflicts.map((c) => (
                    c.mutation.url === '/api/enterprise/procurement/requisitions' ? (
                      <OfflinePurchaseRequisitionConflictCard
                        key={c.mutation.id}
                        conflict={c}
                        products={workspace.products.map((product) => ({ id: product.id, name: product.name }))}
                        canRetry={Boolean(
                          !isOffline &&
                          workspace.authContext?.active === true &&
                          workspace.authContext.businessId === offlineScope?.businessId &&
                          workspace.authContext.userId === offlineScope?.userId &&
                          workspace.authContext.permissions.includes('procurement.request.create')
                        )}
                        onRetry={async (body) => {
                          try {
                            // Re-submit a user-reviewed requisition with a fresh idempotency key.
                            // Server-side permissions and validation remain authoritative.
                            await apiMutate(c.mutation.url, c.mutation.method, body, c.mutation.description);
                            const next = dismissSyncConflict(c.mutation.id, offlineScope);
                            setSyncConflicts(next);
                            if (next.length === 0) setConflictModalOpen(false);
                            showToast(i18n.t('درخواست خرید اصلاح‌شده با موفقیت ارسال شد ✓', 'Revised purchase requisition submitted ✓'));
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : i18n.t('خطا در ارسال درخواست خرید اصلاح‌شده.', 'Could not submit the revised purchase requisition.'));
                          }
                        }}
                        onDiscard={() => {
                          const next = dismissSyncConflict(c.mutation.id, offlineScope);
                          setSyncConflicts(next);
                          if (next.length === 0) setConflictModalOpen(false);
                        }}
                      />
                    ) : c.mutation.url === '/api/enterprise/procurement/grns' ? (
                      <OfflineGrnConflictCard
                        key={c.mutation.id}
                        conflict={c}
                        products={workspace.products}
                        canRetry={Boolean(
                          !isOffline &&
                          workspace.authContext?.active === true &&
                          workspace.authContext.businessId === offlineScope?.businessId &&
                          workspace.authContext.userId === offlineScope?.userId &&
                          workspace.authContext.permissions.includes('inventory.receipt.confirm')
                        )}
                        onRetry={async (body) => {
                          try {
                            // A revised receipt is a new user-confirmed request with a fresh idempotency key.
                            // The old payload is never replayed blindly after a stock/order conflict.
                            await apiMutate(c.mutation.url, c.mutation.method, body, c.mutation.description);
                            const next = dismissSyncConflict(c.mutation.id, offlineScope);
                            setSyncConflicts(next);
                            if (next.length === 0) setConflictModalOpen(false);
                            showToast(i18n.t('رسید اصلاح‌شده با موفقیت ارسال شد ✓', 'Revised goods receipt submitted ✓'));
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : 'خطا در ارسال رسید اصلاح‌شده');
                          }
                        }}
                        onDiscard={() => {
                          const next = dismissSyncConflict(c.mutation.id, offlineScope);
                          setSyncConflicts(next);
                          if (next.length === 0) setConflictModalOpen(false);
                        }}
                      />
                    ) : (
                      <div
                        key={c.mutation.id}
                        className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2 text-xs"
                      >
                        <div className="font-bold">{c.mutation.description}</div>
                        <div className="text-[var(--status-danger)]">{c.errorMessage}</div>
                        <div className="text-[var(--text-secondary)]">
                          {i18n.t('نسخه جدید سرور:', 'Latest server version:')} v{c.serverVersion ?? '?'}
                          {c.statusCode ? ' · HTTP ' + c.statusCode : ''}
                        </div>
                        {c.statusCode && c.statusCode !== 409 && (
                          <p className="text-[10px] leading-relaxed text-[var(--text-secondary)]">
                            {i18n.t('این درخواست با خطای اعتبارسنجی یا دسترسی رد شده است؛ payload قدیمی خودکار تکرار نمی‌شود. از فرم اصلی اصلاح کنید یا تغییر محلی را کنار بگذارید.', 'The server rejected this request for validation or permission reasons. The old payload will not be replayed automatically. Correct it in the original form or discard the local change.')}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            disabled={Boolean(c.statusCode && c.statusCode !== 409)}
                            onClick={async () => {
                              try {
                                await apiMutate(
                                  c.mutation.url,
                                  c.mutation.method,
                                  c.mutation.body,
                                  c.mutation.description,
                                  c.serverVersion
                                );
                                const next = dismissSyncConflict(c.mutation.id, offlineScope);
                                setSyncConflicts(next);
                                if (next.length === 0) setConflictModalOpen(false);
                                showToast(i18n.t('تغییر با نسخه جدید سرور اعمال شد ✓', 'Change applied on latest server version ✓'));
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'خطا');
                              }
                            }}
                            className="px-3 py-1.5 rounded-xl bg-[var(--brand-primary)] text-white font-medium cursor-pointer"
                          >
                            {i18n.t('اعمال روی آخرین نسخه سرور', 'Apply on Latest Server Version')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = dismissSyncConflict(c.mutation.id, offlineScope);
                              setSyncConflicts(next);
                              if (next.length === 0) setConflictModalOpen(false);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] cursor-pointer"
                          >
                            {i18n.t('صرف‌نظر (حفظ نسخه سرور)', 'Discard Local Change')}
                          </button>
                        </div>
                      </div>
                    )
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Quick Advisor Drawer (legacy trigger compatibility) */}
          <Suspense fallback={null}>
            <AiAdvisorDrawer
              open={advisorOpen}
              workspace={workspace}
              onClose={() => setAdvisorOpen(false)}
              onAskAdvisor={handleAskAdvisor}
              onLoadLatestConversation={handleLoadLatestAdvisorConversation}
              onLoadPersonalMemories={handleLoadPersonalMemories}
              onDeletePersonalMemory={handleDeletePersonalMemory}
              onRunCommand={handleRunCommand}
              onNavigate={(targetSection, targetSubTab) => {
                if (targetSection === 'business') navigateTo('business', targetSubTab ?? 'sales');
                else if (targetSection === 'finance') navigateTo('finance', targetSubTab ?? 'checks');
                else if (targetSection === 'analytics') navigateTo('analytics', targetSubTab ?? 'overview');
                else if (targetSection === 'assistant') navigateTo('assistant');
                else if (targetSection === 'settings') navigateTo('settings', targetSubTab);
                else navigateTo('home');
              }}
              onOpenQuickAction={(type) => {
                if (type === 'party') {
                  setPartyModalState({ open: true, party: null });
                } else if (type === 'product') {
                  setProductModalState({ open: true, product: null });
                } else {
                  setCheckPrefill(null);
                  setInitialModalPartyId(undefined);
                  setQuickModal(type);
                }
              }}
              onApplyUserPolicy={handleApplyUserPolicy}
            />
          </Suspense>

          {/* AI Command Draft Bottom Sheet */}
          <CommandDraftSheet
            open={draftSheetOpen}
            draft={draftPreview}
            clarifyingQuestion={clarifyingQ}
            queryMessage={queryMsg}
            onClose={() => setDraftSheetOpen(false)}
            onInspectTrace={(trace: SourceTrace) => setDetailItem({ kind: 'trace', trace })}
            onConfirm={async (draft, asDraftOnly) => {
              const total = draft.computed.grandTotalRial;
              const res = await apiMutate(
                '/api/invoices',
                'POST',
                {
                  type: draft.type,
                  partyId: draft.partyId,
                  issueDateIso: draft.issueDateIso,
                  dueDateIso: draft.dueDateIso,
                  lines: draft.computed.lines.map((l) => ({
                    productId: l.productId,
                    description: l.description,
                    qty: l.qty,
                    unit: l.unit,
                    unitPriceRial: l.unitPriceRial,
                  })),
                  paidCashRial: draft.paymentMode === 'cash' ? total : 0,
                  paidBankRial: draft.paymentMode === 'bank' ? total : 0,
                  confirmNow: !asDraftOnly,
                },
                'ثبت پیش‌نویس دستیار'
              );
              setDraftSheetOpen(false);
              showToast(
                asDraftOnly ? 'به‌عنوان پیش‌نویس ذخیره شد ✓' : 'فاکتور با موفقیت ثبت قطعی شد ✓',
                !asDraftOnly ? res?.invoice?.id : undefined
              );
            }}
          />

          {/* Moment 7: Daily Closing Brief Sheet */}
          <Suspense fallback={null}>
            <DailyClosingSheet
              open={dailyClosingOpen}
              onClose={() => setDailyClosingOpen(false)}
              authToken={token}
              onNavigate={(pillar, subTarget) => {
                if (pillar === 'workflow') navigateTo('business', subTarget ?? 'sales');
                else if (pillar === 'finance_people') navigateTo('finance', subTarget ?? 'checks');
                else navigateTo('settings', subTarget ?? 'settings');
              }}
              onRefreshWorkspace={async () => {
                if (token) if (token) await fetchWorkspace(token);
              }}
              onToast={(msg) => showToast(msg)}
            />
          </Suspense>

          {/* Quick Action Modals */}
          <QuickActionModal
            modalType={quickModal}
            parties={workspace.parties}
            products={workspace.products}
            initialPartyId={initialModalPartyId}
            prefillCheck={checkPrefill}
            currentLiquidRial={currentLiquidRial}
            onClose={() => {
              setQuickModal(null);
              setCheckPrefill(null);
              setInitialModalPartyId(undefined);
            }}
            onRestartOnboarding={() => {
              navigateTo('home');
              setImportWizardOpen(true);
            }}
            onSubmitInvoice={async (payload) => {
              const res = await apiMutate('/api/invoices', 'POST', payload, 'ثبت فاکتور');
              showToast('فاکتور ثبت قطعی شد ✓', res?.invoice?.id);
            }}
            onSubmitCheck={async (payload) => {
              await apiMutate('/api/checks', 'POST', payload, 'ثبت چک');
              showToast('چک صیادی ثبت شد ✓');
            }}
            onSubmitExpense={async (payload) => {
              await apiMutate('/api/expenses', 'POST', payload, 'ثبت هزینه');
              showToast('هزینه ثبت شد ✓');
            }}
            onSubmitParty={async (payload) => {
              await apiMutate('/api/parties', 'POST', payload, 'ثبت طرف‌حساب');
              showToast('طرف‌حساب جدید اضافه شد ✓');
            }}
            onSubmitSettlement={async (payload) => {
              await apiMutate('/api/settlements', 'POST', payload, 'ثبت دریافت یا پرداخت وجه');
              showToast('سند تسویه حساب با موفقیت ثبت شد ✓');
            }}
            onSubmitProduct={async (payload) => {
              await apiMutate('/api/products', 'POST', payload, 'تعریف کالای جدید');
              showToast('کالای جدید به انبار اضافه شد ✓');
            }}
          />

          {/* Global Command Palette (Ctrl+K) */}
          <Suspense fallback={null}>
            <CommandPaletteModal
              open={commandPaletteOpen}
              workspace={workspace}
              onClose={() => setCommandPaletteOpen(false)}
              onNavigate={navigateTo}
              onSelectDetail={(item) => setDetailItem(item)}
              onOpenQuickModal={(kind) => {
                if (kind === 'party') {
                  setPartyModalState({ open: true, party: null });
                } else if (kind === 'product') {
                  setProductModalState({ open: true, product: null });
                } else {
                  setCheckPrefill(null);
                  setInitialModalPartyId(undefined);
                  setQuickModal(kind);
                }
              }}
              onRunAiCommand={(text) => handleRunCommand(text)}
              onFilterSearch={(q) => setSearchQuery(q)}
              onApplyUserPolicy={handleApplyUserPolicy}
            />
          </Suspense>

          {/* Approval Fatigue Guardrail Confirmation Modal */}
          {fatigueConfirm && (
            <div className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="soft-card w-full max-w-md p-5 space-y-4 border border-[var(--status-warning)]/40">
                <div className="flex items-center gap-2 text-[var(--status-warning)] font-bold text-sm">
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                  <span>هشدار تأیید سریع — توقف کوتاه برای کنترل</span>
                </div>
                <p className="text-xs text-[var(--text-primary)] leading-relaxed">{fatigueConfirm.messageFa}</p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setFatigueConfirm(null)}
                    className="min-h-[38px] px-4 rounded-full bg-[var(--bg-surface-muted)] text-xs font-medium cursor-pointer"
                  >
                    انصراف و بررسی دوباره
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const fn = fatigueConfirm.onProceed;
                      setFatigueConfirm(null);
                      await fn();
                    }}
                    className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                  >
                    بررسی کردم، تأیید و ثبت
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Full Product Catalog Modal (Create / Edit) */}
          <Suspense fallback={null}>
            <ProductFormModal
              open={productModalState.open}
              product={productModalState.product}
              allProducts={workspace.products}
              onClose={() => setProductModalState({ open: false, product: null })}
              onSave={async (payload, existing) => {
                if (existing) {
                  await apiMutate(
                    `/api/products/${existing.id}`,
                    'PUT',
                    payload,
                    'ویرایش اطلاعات کالا',
                    existing.version
                  );
                  showToast(i18n.t('اطلاعات کالا در کاتالوگ به‌روز شد ✓', 'Product catalog updated ✓'));
                } else {
                  await apiMutate('/api/products', 'POST', payload, 'تعریف کالای جدید');
                  showToast(i18n.t('کالای جدید به کاتالوگ و انبار اضافه شد ✓', 'New product added ✓'));
                }
              }}
            />
          </Suspense>

          {/* Full Customer / Supplier Dossier Modal (Create / Edit) */}
          <Suspense fallback={null}>
            <PartyFormModal
              open={partyModalState.open}
              party={partyModalState.party}
              users={workspace.users}
              onClose={() => setPartyModalState({ open: false, party: null })}
              onSave={async (payload, existing) => {
                if (existing) {
                  await apiMutate(
                    `/api/parties/${existing.id}`,
                    'PUT',
                    payload,
                    'ویرایش پرونده طرف‌حساب',
                    existing.version
                  );
                  showToast(i18n.t('پرونده طرف‌حساب به‌روز شد ✓', 'Party dossier updated ✓'));
                } else {
                  await apiMutate('/api/parties', 'POST', payload, 'ثبت پرونده طرف‌حساب');
                  showToast(i18n.t('پرونده طرف‌حساب جدید اضافه شد ✓', 'New party added ✓'));
                }
              }}
            />
          </Suspense>

          {/* Smart CSV / Excel Import Wizard */}
          <Suspense fallback={null}>
            <ImportWizardModal
              open={importWizardOpen}
              existingParties={workspace.parties}
              existingProducts={workspace.products}
              onClose={() => setImportWizardOpen(false)}
              onOpenHistoricalDocument={
                currentUser?.role === 'owner' || currentUser?.role === 'accountant'
                  ? () => {
                      setImportWizardOpen(false);
                      setHistoricalDocumentOpen(true);
                    }
                  : undefined
              }
              onOpenWorkbookIntelligence={
                currentUser?.role === 'owner' || currentUser?.role === 'accountant'
                  ? () => {
                      setImportWizardOpen(false);
                      setWorkbookIntelligenceOpen(true);
                    }
                  : undefined
              }
              onImportRows={async (kind, rows, sourceName) => {
                if (isOffline) {
                  throw new Error('برای اعتبارسنجی نهایی و ثبت قطعی ورود فایل باید آنلاین باشید.');
                }
                const staged = await apiMutate(
                  '/api/onboarding/import/prepare',
                  'POST',
                  {
                    kind,
                    rows,
                    sourceName,
                    sourceFormat: sourceName.split('.').pop()?.toLowerCase() || 'csv',
                  },
                  'آماده‌سازی بسته ورود فایل'
                ) as ImportStageResult | null;
                if (!staged?.batchId) {
                  throw new Error('بسته ورود داده در سرور ساخته نشد.');
                }
                return staged;
              }}
              onCommitImport={async (batchId) => {
                if (isOffline) {
                  throw new Error('برای ثبت قطعی بسته ورود باید آنلاین باشید.');
                }
                const committed = await apiMutate(
                  `/api/onboarding/import/${encodeURIComponent(batchId)}/commit`,
                  'POST',
                  {},
                  'ثبت قطعی بسته ورود فایل'
                ) as ImportCommitResult | null;
                if (!committed) throw new Error('پاسخی برای ثبت قطعی بسته دریافت نشد.');
                const review = committed.reviewRequiredCount ?? 0;
                showToast(
                  `${i18n.formatNum(committed.importedCount)} ردیف ثبت شد؛ ${i18n.formatNum(committed.duplicatesSkipped)} تکراری و ${i18n.formatNum(committed.invalidSkipped)} نامعتبر رد شد${review ? `؛ ${i18n.formatNum(review)} کالا نیازمند بررسی موجودی/بهای اولیه است` : ''} ✓`
                );
                return committed;
              }}
              onListBatches={async () => {
                if (isOffline || !token) throw new Error('برای مشاهده تاریخچه ورود داده باید آنلاین و وارد حساب باشید.');
                const response = await fetch('/api/onboarding/import/batches', {
                  headers: { Authorization: `Bearer ${token}` },
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(data.error || 'دریافت تاریخچه ورود ناموفق بود.');
                return (Array.isArray(data.batches) ? data.batches : []) as ImportBatchHistoryItem[];
              }}
              onGetBatch={async (batchId) => {
                if (isOffline || !token) throw new Error('برای بازیابی بسته ورود باید آنلاین و وارد حساب باشید.');
                const response = await fetch(`/api/onboarding/import/batches/${encodeURIComponent(batchId)}`, {
                  headers: { Authorization: `Bearer ${token}` },
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(data.error || 'بازیابی بسته ورود ناموفق بود.');
                return data as ImportStageResult;
              }}
            />
          </Suspense>

          <Suspense fallback={null}>
            <HistoricalDocumentIntakeModal
              open={historicalDocumentOpen}
              token={token ?? ''}
              isOffline={isOffline}
              onClose={() => setHistoricalDocumentOpen(false)}
              onSuccess={async (message) => {
                showToast(message);
                await fetchWorkspace(token ?? '');
              }}
              onError={(message) => showToast(message)}
              onQueueInvoiceReview={handlePhotoUploadDirect}
            />
          </Suspense>
          <Suspense fallback={null}>
            <WorkbookIntelligenceModal
              open={workbookIntelligenceOpen}
              token={token ?? ''}
              isOffline={isOffline}
              onClose={() => setWorkbookIntelligenceOpen(false)}
              onImportComplete={async () => {
                if (token) await fetchWorkspace(token);
              }}
            />
          </Suspense>

          {/* Undo / Success Toast */}
          <AnimatePresence>
            {toast && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 20 }}
                className="no-print fixed top-20 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-full bg-[#111827] text-white text-xs font-medium shadow-xl flex flex-wrap items-center justify-center gap-3 text-center"
              >
                <span className="break-words">{toast.message}</span>
                {toast.undoInvoiceId && (
                  <button
                    type="button"
                    onClick={() => handleReverseInvoice(toast.undoInvoiceId!)}
                    className="text-sky-400 font-semibold flex items-center gap-1 hover:underline shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{i18n.t('برگردان', 'Undo')}</span>
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </WorkspaceProvider>
      </MotionConfig>
    </I18nContext.Provider>
  );
}

