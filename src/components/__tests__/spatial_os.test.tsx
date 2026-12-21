// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { computeInvoiceTotals, generateJournalForInvoice } from '../../engine/accounting.ts';
import {
  computeAiAuthorityMetrics,
  computeAnomalyAndCollusionRadar,
  computeTaxDryRun,
  computeTimeMachineSnapshots,
  computeTrustHandshakeSummary,
} from '../../engine/governance.ts';
import { computeFourBucketStock } from '../../engine/inventory.ts';
import { tomanToRial } from '../../engine/money.ts';
import type { UserPolicy, WorkPod } from '../../engine/osContracts.ts';
import type { CheckRecord, InvoiceRecord, OcrReviewItem, Party, Product, SourceTrace } from '../../engine/types.ts';
import { buildI18nValue, I18nContext } from '../../i18n/index.tsx';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import { ApprovalInboxView } from '../ApprovalInboxView.tsx';
import { CommandModulesBrowser } from '../CommandModulesBrowser.tsx';
import { ContextualAiPanel } from '../ContextualAiPanel.tsx';
import { GovernanceIntelligencePanel } from '../GovernanceIntelligencePanel.tsx';
import { MyDeskView } from '../MyDeskView.tsx';
import { OperationsStockAndMatchPanel } from '../OperationsStockAndMatchPanel.tsx';
import { SourceTraceTimelineSheet } from '../os/GlassPrimitives.tsx';
import { detectCommandIntent, OsShellLayout } from '../OsShellLayout.tsx';
import { PolicyManagerView } from '../PolicyManagerView.tsx';
import { TodayPulseView } from '../TodayPulseView.tsx';
import { WorkPodBoardView } from '../WorkPodBoardView.tsx';

beforeAll(() => {
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
});

afterEach(() => {
  cleanup();
});

function createSpatialFixture(): WorkspaceSnapshot {
  const party: Party = {
    id: 'pty_1',
    businessId: 'biz_med',
    name: 'درمانگاه مهر',
    type: 'customer',
    phone: '09120001122',
    creditLimitRial: tomanToRial(80_000_000),
    createdAt: '2026-12-01',
  };

  const product: Product = {
    id: 'prd_1',
    businessId: 'biz_med',
    sku: 'MED-100',
    name: 'دستکش نیتریل سایز L',
    unit: 'بسته',
    unitPriceRial: tomanToRial(400_000),
    costPriceRial: tomanToRial(280_000),
    stockQty: 30,
    minStockThreshold: 10,
  };

  const draftTotals = computeInvoiceTotals(
    {
      type: 'sale',
      partyId: party.id,
      issueDateIso: '2026-12-16',
      dueDateIso: '2026-12-30',
      lines: [
        {
          productId: product.id,
          description: product.name,
          qty: 5,
          unit: product.unit,
          unitPriceRial: product.unitPriceRial,
        },
      ],
    },
    'inv_draft_1'
  );

  const draftInvoice: InvoiceRecord = {
    id: 'inv_draft_1',
    businessId: 'biz_med',
    number: 'DRF-201',
    type: 'sale',
    status: 'draft',
    partyId: party.id,
    partyName: party.name,
    issueDateIso: '2026-12-16',
    dueDateIso: '2026-12-30',
    createdBy: 'usr_admin',
    createdAt: '2026-12-16T08:00:00.000Z',
    ...draftTotals,
  };

  const confirmedTotals = computeInvoiceTotals(
    {
      type: 'sale',
      partyId: party.id,
      issueDateIso: '2026-12-10',
      dueDateIso: '2026-12-10',
      lines: [
        {
          productId: product.id,
          description: product.name,
          qty: 10,
          unit: product.unit,
          unitPriceRial: product.unitPriceRial,
        },
      ],
    },
    'inv_conf_1'
  );

  const confirmedInvoice: InvoiceRecord = {
    id: 'inv_conf_1',
    businessId: 'biz_med',
    number: 'SAL-101',
    type: 'sale',
    status: 'confirmed',
    partyId: party.id,
    partyName: party.name,
    issueDateIso: '2026-12-10',
    dueDateIso: '2026-12-10',
    createdBy: 'usr_admin',
    createdAt: '2026-12-10T09:00:00.000Z',
    ...confirmedTotals,
  };

  const lowConfidenceOcr: OcrReviewItem = {
    id: 'rev_1',
    businessId: 'biz_med',
    kind: 'invoice_photo',
    title: 'فاکتور خرید تامین‌پخش',
    imageDataUrl: '',
    invoiceType: 'purchase',
    partyName: 'تامین‌پخش ایران',
    issueDateIso: '2026-12-16',
    dueDateIso: '2026-12-30',
    lines: [
      {
        description: 'سرنگ ۵ سی‌سی',
        qty: 20,
        unit: 'بسته',
        unitPriceRial: tomanToRial(120_000),
        confidence: 0.72,
      },
    ],
    fields: [
      {
        key: 'totalAmountRial',
        label: 'مبلغ کل',
        value: tomanToRial(2_400_000),
        confidence: 0.68,
        needsReview: true,
      },
    ],
    extractedTotalRial: tomanToRial(2_400_000),
    status: 'pending',
    createdAt: '2026-12-16T10:00:00.000Z',
    providerName: 'local',
  };

  const workPod: WorkPod = {
    id: 'pod_1',
    nameFa: 'غرفه خرید و انبار',
    memberUserIds: ['usr_buyer', 'usr_wh'],
    allowedKinds: ['purchase_invoice', 'warehouse_receipt'],
    autoDraftForTargetRole: true,
    pinnedNotes: [],
    items: [],
  };

  const userPolicies: UserPolicy[] = [
    {
      userId: 'usr_sales',
      fullName: 'سارا فروشنده',
      role: 'sales',
      active: true,
      shift: {
        daysOfWeek: [0, 1, 2, 3, 4],
        startTime: '08:30',
        endTime: '17:00',
        timezone: 'Asia/Tehran',
      },
      approvalLimitRial: tomanToRial(10_000_000),
      allowedWarehouseIds: ['wh_1'],
      allowedCustomerGroupIds: ['all'],
      canOverrideAfterHours: false,
    },
  ];

  return {
    business: {
      id: 'biz_med',
      name: 'پخش پزشکی مهر',
      ownerName: 'مدیر سیستم',
      tradeSegment: 'medical',
      createdAt: '2026-12-01',
      settings: {
        enableMoadianPrep: false,
        defaultTaxRateBps: 1000,
        lockedUntilIso: null,
        currencyDisplay: 'toman',
        language: 'fa',
        uiMode: 'pro',
        enabledModules: ['medical_supplies'],
      },
      demoUnlocked: true,
    },
    businesses: [
      {
        id: 'biz_med',
        name: 'پخش پزشکی مهر',
        ownerName: 'مدیر سیستم',
        tradeSegment: 'medical',
        createdAt: '2026-12-01',
        settings: {
          enableMoadianPrep: false,
          defaultTaxRateBps: 1000,
          lockedUntilIso: null,
          currencyDisplay: 'toman',
          language: 'fa',
        },
        demoUnlocked: true,
      },
    ],
    users: [
      { id: 'usr_admin', businessId: 'biz_med', name: 'مدیر سیستم', phoneOrEmail: '09121110000', role: 'owner', createdAt: '2026-12-01' },
      { id: 'usr_wh', businessId: 'biz_med', name: 'علی انباردار', phoneOrEmail: '09122220000', role: 'warehouse', createdAt: '2026-12-01' },
    ],
    parties: [party],
    products: [product],
    warehouses: [
      {
        id: 'wh_1',
        businessId: 'biz_med',
        name: 'انبار مرکزی',
        code: 'MAIN',
        location: 'تهران',
        isDefault: true,
        createdAt: '2026-12-01',
      },
    ],
    batches: [],
    inventoryMovements: [],
    contracts: [],
    invoices: [draftInvoice, confirmedInvoice],
    checks: [],
    expenses: [],
    journalEntries: [generateJournalForInvoice(confirmedInvoice, 'usr_admin')],
    reviewQueue: [lowConfidenceOcr],
    auditLogs: [],
    messages: [],
    aiMemories: [],
    automations: [],
    paymentPromises: [],
    employees: [],
    fixedAssets: [],
    loans: [],
    userPolicies,
    activeUserPolicy: userPolicies[0],
    workPods: [workPod],
  };
}

describe('Spatial Future OS UX Components', () => {
  it('OsShellLayout renders the 6 Hybrid Business OS root hubs and Dynamic Command Pill controls', () => {
    const onSelectPillar = vi.fn();
    render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={onSelectPillar}
        businessName="پخش پزشکی مهر"
        businesses={[{ id: 'biz_med', name: 'پخش پزشکی مهر', tradeSegment: 'medical' }]}
        activeBusinessId="biz_med"
        onSwitchBusiness={vi.fn()}
        userName="مدیر"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="08:30 تا 17:00 · در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={1}
        approvalBadgeCount={3}
        financeBadgeCount={2}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        commandInput=""
        onCommandInputChange={vi.fn()}
        onSubmitCommand={vi.fn()}
        commandBusy={false}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        primaryActionLabel="سند جدید"
      >
        <div>محتوای تستی</div>
      </OsShellLayout>
    );

    expect(screen.getAllByRole('button', { name: /خانه/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /مرکز کار/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /فضای کسب‌وکار/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /هوشمندی/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /نیروی کار هوشمند/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /مدیریت سیستم/ }).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getAllByRole('button', { name: /مرکز کار/ })[0]);
    expect(onSelectPillar).toHaveBeenCalledWith('work_center');
  });

  it('TodayPulseView shows Opportunity/Risk card and confirms draft via Inline Decision Twin GlassSheet', () => {
    const ws = createSpatialFixture();
    const onConfirmDraft = vi.fn();
    const onInspectTrace = vi.fn();

    render(
      <TodayPulseView
        workspace={ws}
        userName="مدیر"
        activeRoleId="admin"
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
        onOpenAdvisor={vi.fn()}
        onConfirmDraft={onConfirmDraft}
        onDiscardDraft={vi.fn()}
        onReverseInvoice={vi.fn()}
        onInspectTrace={onInspectTrace}
        onSelectInvoice={vi.fn()}
      />
    );

    expect(screen.getByText('فرصت')).toBeTruthy();
    expect(screen.getByText('ریسک')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: /تأیید و ثبت/ })[0]);
    expect(screen.getByText('اثر زنده این اقدام پیش از تأیید نهایی')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /تأیید و ثبت قطعی/ }));
    expect(onConfirmDraft).toHaveBeenCalledWith('inv_draft_1');
  });

  it('WorkPodBoardView shows a single Persian disambiguation question and locks handoff when manual verification is required', () => {
    const ws = createSpatialFixture();
    render(
      <WorkPodBoardView
        workspace={ws}
        activeRoleId="buyer"
        onUploadPhoto={vi.fn()}
        onVerifyOcrFields={vi.fn()}
        onHandoffOcrToPod={vi.fn()}
        onCreatePod={vi.fn()}
        onCreateHandoff={vi.fn()}
        onTransitionHandoff={vi.fn()}
        onAddPodNote={vi.fn()}
        onOpenDetailedOcr={vi.fn()}
        onInspectTrace={vi.fn()}
      />
    );

    expect(screen.getByText('یک پرسش کوتاه پیش از ارسال:')).toBeTruthy();
    expect(screen.getByText(/آیا مقدار «مبلغ کل»/)).toBeTruthy();

    const handoffBtn = screen.getByRole('button', { name: /ارسال به انبار \(Work Pod\)/ });
    expect((handoffBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it('PolicyManagerView translates Persian instructions into a structured UserPolicy preview before applying', async () => {
    const ws = createSpatialFixture();
    const onSavePolicy = vi.fn().mockResolvedValue(undefined);

    render(
      <PolicyManagerView
        policies={ws.userPolicies ?? []}
        warehouses={ws.warehouses}
        onSavePolicy={onSavePolicy}
      />
    );

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, {
      target: { value: 'سقف تایید فروشنده را ۵ میلیون تومان کن' },
    });

    expect(screen.getByText('پیش‌نمایش سیاست قابل تأیید')).toBeTruthy();
    expect(onSavePolicy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /تأیید و اعمال سیاست/ }));
    await waitFor(() => {
      expect(onSavePolicy).toHaveBeenCalledTimes(1);
    });
    expect(onSavePolicy.mock.calls[0][0]).toBe('usr_sales');
    expect(onSavePolicy.mock.calls[0][1]).toMatchObject({ approvalLimitRial: 50_000_000 });
  });

  it('SourceTraceTimelineSheet renders all 4 vertical auditable chain stages', () => {
    const trace: SourceTrace = {
      label: 'نقدینگی امروز',
      formula: 'مجموع مانده حساب‌های صندوق و بانک',
      documentIds: ['JRN-101'],
      actorName: 'مدیر سیستم',
      timestampIso: '2026-12-16T09:00:00.000Z',
      details: ['بانک ملت: ۱۰,۰۰۰,۰۰۰ تومان'],
    };

    render(<SourceTraceTimelineSheet trace={trace} onClose={vi.fn()} />);

    expect(screen.getByText('ثبت یا استخراج منشأ')).toBeTruthy();
    expect(screen.getByText('بازبینی و کنترل انسانی')).toBeTruthy();
    expect(screen.getByText('تأیید مدیر و کنترل سیاست دسترسی')).toBeTruthy();
    expect(screen.getByText('ثبت قطعی در دفتر کل و ردپای حسابرسی')).toBeTruthy();
  });

  it('detectCommandIntent cleanly separates idle, search, transaction, and policy intents', () => {
    expect(detectCommandIntent('')).toBe('idle');
    expect(detectCommandIntent('   ')).toBe('idle');
    expect(detectCommandIntent('درمانگاه مهر')).toBe('search');
    expect(detectCommandIntent('به آقای رضایی ۱۰ بسته بفروش')).toBe('transaction');
    expect(detectCommandIntent('سقف تایید فروشنده را ۵ میلیون کن')).toBe('policy');
  });

  it('OsShellLayout renders independent Notification Bell with count and calls onOpenNotifications', () => {
    const onOpenNotifications = vi.fn();
    render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="پخش پزشکی مهر"
        businesses={[{ id: 'biz_med', name: 'پخش پزشکی مهر', tradeSegment: 'medical' }]}
        activeBusinessId="biz_med"
        onSwitchBusiness={vi.fn()}
        userName="مدیر"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="08:30 تا 17:00 · در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
        financeBadgeCount={0}
        notificationCount={4}
        onOpenNotifications={onOpenNotifications}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        commandInput=""
        onCommandInputChange={vi.fn()}
        onSubmitCommand={vi.fn()}
        commandBusy={false}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        primaryActionLabel="سند جدید"
      >
        <div>محتوا</div>
      </OsShellLayout>
    );

    const bellBtn = screen.getByRole('button', { name: 'اعلان‌ها و هشدارها' });
    expect(bellBtn.textContent).toContain('۴');
    fireEvent.click(bellBtn);
    expect(onOpenNotifications).toHaveBeenCalledTimes(1);
  });

  it('OsShellLayout adapts mobile bottom tabs per active role', () => {
    const { rerender } = render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="پخش پزشکی مهر"
        businesses={[{ id: 'biz_med', name: 'پخش پزشکی مهر', tradeSegment: 'medical' }]}
        activeBusinessId="biz_med"
        onSwitchBusiness={vi.fn()}
        userName="علی"
        activeRoleId="warehouse"
        onSwitchRole={vi.fn()}
        shiftLabelFa="08:30 تا 17:00 · در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={1}
        financeBadgeCount={0}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        commandInput=""
        onCommandInputChange={vi.fn()}
        onSubmitCommand={vi.fn()}
        commandBusy={false}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        primaryActionLabel="ثبت رسید"
      >
        <div>محتوا</div>
      </OsShellLayout>
    );

    let mobileNav = screen.getByRole('navigation', { name: 'ناوبری پایین موبایل' });
    expect(within(mobileNav).getByRole('button', { name: /رسیدها/ })).toBeTruthy();
    expect(within(mobileNav).getByRole('button', { name: /اسکن/ })).toBeTruthy();
    expect(within(mobileNav).getByRole('button', { name: /انبار/ })).toBeTruthy();

    rerender(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="پخش پزشکی مهر"
        businesses={[{ id: 'biz_med', name: 'پخش پزشکی مهر', tradeSegment: 'medical' }]}
        activeBusinessId="biz_med"
        onSwitchBusiness={vi.fn()}
        userName="مریم"
        activeRoleId="accountant"
        onSwitchRole={vi.fn()}
        shiftLabelFa="08:30 تا 17:00 · در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
        financeBadgeCount={2}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        commandInput=""
        onCommandInputChange={vi.fn()}
        onSubmitCommand={vi.fn()}
        commandBusy={false}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        primaryActionLabel="سند جدید"
      >
        <div>محتوا</div>
      </OsShellLayout>
    );

    mobileNav = screen.getByRole('navigation', { name: 'ناوبری پایین موبایل' });
    expect(within(mobileNav).getByRole('button', { name: /چک‌ها/ })).toBeTruthy();
    expect(within(mobileNav).getByRole('button', { name: /دفتر کل/ })).toBeTruthy();
  });

  it('OsShellLayout mobile profile GlassSheet toggles dark mode and language', () => {
    const onToggleDarkMode = vi.fn();
    const onToggleLanguage = vi.fn();

    render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="پخش پزشکی مهر"
        businesses={[
          { id: 'biz_med', name: 'پخش پزشکی مهر', tradeSegment: 'medical' },
          { id: 'biz_gen', name: 'فروشگاه بهار', tradeSegment: 'general' },
        ]}
        activeBusinessId="biz_med"
        onSwitchBusiness={vi.fn()}
        userName="مدیر"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="08:30 تا 17:00 · در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
        financeBadgeCount={0}
        darkMode={false}
        onToggleDarkMode={onToggleDarkMode}
        language="fa"
        onToggleLanguage={onToggleLanguage}
        commandInput=""
        onCommandInputChange={vi.fn()}
        onSubmitCommand={vi.fn()}
        commandBusy={false}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        primaryActionLabel="سند جدید"
      >
        <div>محتوا</div>
      </OsShellLayout>
    );

    fireEvent.click(screen.getByRole('button', { name: 'پروفایل، نقش و تنظیمات سریع' }));
    const darkButtons = screen.getAllByRole('button', { name: /حالت تیره/ });
    fireEvent.click(darkButtons[darkButtons.length - 1]);
    expect(onToggleDarkMode).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /English/ }));
    expect(onToggleLanguage).toHaveBeenCalledTimes(1);
  });

  it('CommandModulesBrowser displays honest active extension count and toggles medical_supplies', async () => {
    const onToggleModule = vi.fn().mockResolvedValue(undefined);
    render(
      <CommandModulesBrowser
        enabledModules={['medical_supplies']}
        onToggleModule={onToggleModule}
        onNavigateModule={vi.fn()}
      />
    );

    expect(screen.queryByText(/۲۴ ماژول فعال/)).toBeNull();
    expect(screen.getByText(/۱ افزونه فعال/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /افزونه لوازم پزشکی.*قرارداد بیمارستانی/ }));
    await waitFor(() => {
      expect(onToggleModule).toHaveBeenCalledWith('medical_supplies');
    });
  });

  it('TodayPulseView shows Director Exceptions Feed and delegates quick tasks to the active Work Pod', async () => {
    const ws = createSpatialFixture();
    const onCreatePodHandoff = vi.fn().mockResolvedValue(undefined);

    render(
      <TodayPulseView
        workspace={ws}
        userName="مدیر"
        activeRoleId="admin"
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
        onOpenAdvisor={vi.fn()}
        onConfirmDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
        onReverseInvoice={vi.fn()}
        onInspectTrace={vi.fn()}
        onSelectInvoice={vi.fn()}
        onCreatePodHandoff={onCreatePodHandoff}
      />
    );

    expect(screen.getByText('فید انحراف‌ها و وضعیت شیفت تیم')).toBeTruthy();
    expect(screen.getByText('سارا فروشنده')).toBeTruthy();

    const input = screen.getByPlaceholderText('واگذاری تسک سریع به یکی از همکاران…');
    fireEvent.change(input, { target: { value: 'پیگیری فاکتور تامین‌پخش' } });
    fireEvent.click(screen.getByRole('button', { name: 'واگذاری تسک' }));

    await waitFor(() => {
      expect(onCreatePodHandoff).toHaveBeenCalledTimes(1);
    });
    expect(onCreatePodHandoff.mock.calls[0][0]).toBe('pod_1');
    expect(onCreatePodHandoff.mock.calls[0][1]).toMatchObject({
      kind: 'task',
      titleFa: 'پیگیری فاکتور تامین‌پخش',
    });
  });

  it('TodayPulseView displays Sales target & commission progress for sales role with monthlyTargetRial', () => {
    const ws = createSpatialFixture();
    ws.activeUserPolicy = {
      ...ws.userPolicies![0],
      monthlyTargetRial: tomanToRial(10_000_000),
      commissionRatePct: 5,
    };

    render(
      <TodayPulseView
        workspace={ws}
        currentUserId="usr_sales"
        userName="سارا"
        activeRoleId="sales"
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
        onOpenAdvisor={vi.fn()}
        onConfirmDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
        onReverseInvoice={vi.fn()}
        onInspectTrace={vi.fn()}
        onSelectInvoice={vi.fn()}
      />
    );

    expect(screen.getByText('پیشرفت هدف فروش ماهانه و برآورد پورسانت')).toBeTruthy();
    expect(screen.getByText(/نرخ پورسانت فردی: ۵٪/)).toBeTruthy();
  });

  it('TodayPulseView shows 10-minute onboarding checklist for a brand-new empty business', () => {
    const ws = createSpatialFixture();
    ws.invoices = [];
    ws.checks = [];
    ws.expenses = [];
    const onOpenOnboardingImport = vi.fn();

    render(
      <TodayPulseView
        workspace={ws}
        userName="مدیر"
        activeRoleId="admin"
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
        onOpenAdvisor={vi.fn()}
        onConfirmDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
        onReverseInvoice={vi.fn()}
        onInspectTrace={vi.fn()}
        onSelectInvoice={vi.fn()}
        onOpenOnboardingImport={onOpenOnboardingImport}
      />
    );

    expect(screen.getByText('راه‌اندازی در ۱۰ دقیقه')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /ورود از فایل اکسل/ }));
    expect(onOpenOnboardingImport).toHaveBeenCalledWith('excel');
  });

  it('TodayPulseView surfaces FEFO expiring batch alerts only for medical/warehouse roles', () => {
    const ws = createSpatialFixture();
    ws.batches = [
      {
        id: 'bat_1',
        businessId: 'biz_med',
        productId: 'prd_1',
        warehouseId: 'wh_1',
        lotNumber: 'LOT-2026-A',
        mfgDateIso: '2026-01-10',
        expiryDateIso: '2027-01-10',
        qtyOnHand: 12,
        costPriceRial: tomanToRial(280_000),
        recallStatus: 'active',
        createdAt: '2026-01-10T00:00:00.000Z',
      },
    ];

    const { rerender } = render(
      <TodayPulseView
        workspace={ws}
        userName="اپراتور کلینیک"
        activeRoleId="medical_plugin"
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
        onOpenAdvisor={vi.fn()}
        onConfirmDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
        onReverseInvoice={vi.fn()}
        onInspectTrace={vi.fn()}
        onSelectInvoice={vi.fn()}
      />
    );

    expect(screen.getByText(/بچ نزدیک به انقضا/)).toBeTruthy();

    rerender(
      <TodayPulseView
        workspace={ws}
        userName="سارا"
        activeRoleId="sales"
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
        onOpenAdvisor={vi.fn()}
        onConfirmDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
        onReverseInvoice={vi.fn()}
        onInspectTrace={vi.fn()}
        onSelectInvoice={vi.fn()}
      />
    );

    expect(screen.queryByText(/بچ نزدیک به انقضا/)).toBeNull();
  });

  it('OsShellLayout switches the 6 root hubs, AI contract, mobile nav, and ARIA labels cleanly to English in LTR mode', () => {
    render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="Mehr Medical"
        businesses={[{ id: 'biz_med', name: 'Mehr Medical', tradeSegment: 'medical' }]}
        activeBusinessId="biz_med"
        onSwitchBusiness={vi.fn()}
        userName="Sara"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="08:30 - 17:00"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={2}
        approvalBadgeCount={2}
        financeBadgeCount={1}
        notificationCount={3}
        onOpenNotifications={vi.fn()}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        language="en"
        isLtr={true}
        commandInput=""
        onCommandInputChange={vi.fn()}
        onSubmitCommand={vi.fn()}
        commandBusy={false}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        primaryActionLabel="New Document"
      >
        <div>Body</div>
      </OsShellLayout>
    );

    expect(screen.getAllByRole('button', { name: /Home/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /Work Center/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /Business Space/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /Intelligence/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /AI Workforce/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /System Admin/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/AI Authority Contract: drafts and analysis only/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Notifications and alerts' })).toBeTruthy();
  });

  it('TodayPulseView renders English greeting, hero CTAs, and Available Liquidity when language is en', () => {
    const ws = createSpatialFixture();
    render(
      <I18nContext.Provider value={buildI18nValue('en', 'toman')}>
        <TodayPulseView
          workspace={ws}
          userName="Sara"
          activeRoleId="admin"
          onOpenPillar={vi.fn()}
          onOpenQuickScan={vi.fn()}
          onOpenNewSale={vi.fn()}
          onOpenAdvisor={vi.fn()}
          onConfirmDraft={vi.fn()}
          onDiscardDraft={vi.fn()}
          onReverseInvoice={vi.fn()}
          onInspectTrace={vi.fn()}
          onSelectInvoice={vi.fn()}
        />
      </I18nContext.Provider>
    );

    expect(screen.getByText('Welcome back, Sara')).toBeTruthy();
    expect(screen.getByText('Available Liquidity')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Quick Scan Invoice/ })).toBeTruthy();
  });

  it('WorkPodBoardView surfaces accessible alert when manual OCR verification fails', async () => {
    const ws = createSpatialFixture();
    const onVerifyOcrFields = vi.fn().mockRejectedValue(new Error('خطای موقت در ثبت تأیید'));

    render(
      <WorkPodBoardView
        workspace={ws}
        activeRoleId="buyer"
        onUploadPhoto={vi.fn()}
        onVerifyOcrFields={onVerifyOcrFields}
        onHandoffOcrToPod={vi.fn()}
        onCreatePod={vi.fn()}
        onCreateHandoff={vi.fn()}
        onTransitionHandoff={vi.fn()}
        onAddPodNote={vi.fn()}
        onOpenDetailedOcr={vi.fn()}
        onInspectTrace={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'بررسی و تأیید همین مورد' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('خطای موقت در ثبت تأیید');
  });

  it('ApprovalInboxView consolidates drafts, locked OCR, pod handoffs, and bounced checks with working filters', () => {
    const ws = createSpatialFixture();
    const bouncedCheck: CheckRecord = {
      id: 'chk_bounced_1',
      businessId: 'biz_med',
      direction: 'receivable',
      partyId: 'pty_1',
      partyName: 'درمانگاه مهر',
      sayadId: '1234567890123456',
      serialNumber: 'S-8841',
      bankName: 'ملت',
      amountRial: tomanToRial(5_000_000),
      issueDateIso: '2026-12-01',
      dueDateIso: '2026-12-10',
      status: 'bounced',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    };
    ws.checks = [bouncedCheck];
    ws.workPods![0].items = [
      {
        id: 'handoff_1',
        podId: 'pod_1',
        kind: 'purchase_invoice',
        titleFa: 'تحویل فاکتور تامین‌پخش به انبار',
        stage: 'handed_off',
        createdByUserId: 'usr_buyer',
        amountRial: tomanToRial(2_400_000),
        trace: {
          sourceType: 'photo',
          sourceId: 'rev_1',
          extractedAtJalali: '۱۴۰۵/۰۹/۲۵',
        },
        lowConfidenceFields: [],
        createdAtJalali: '۱۴۰۵/۰۹/۲۵',
        updatedAtJalali: '۱۴۰۵/۰۹/۲۵',
      },
    ];

    const onOpenOcrReview = vi.fn();
    const onTransitionHandoff = vi.fn().mockResolvedValue(undefined);

    render(
      <ApprovalInboxView
        workspace={ws}
        activeRoleId="admin"
        recentApprovalTimestampsMs={[]}
        onConfirmDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
        onTransitionHandoff={onTransitionHandoff}
        onOpenOcrReview={onOpenOcrReview}
        onOpenPods={vi.fn()}
        onOpenChecks={vi.fn()}
        onInspectTrace={vi.fn()}
      />
    );

    expect(screen.getByText(/درمانگاه مهر · DRF-201/)).toBeTruthy();
    expect(screen.getByText(/فاکتور خرید تامین‌پخش/)).toBeTruthy();
    expect(screen.getByText('فیلد کم‌اطمینان قفل‌شده است')).toBeTruthy();
    expect(screen.getByText('تحویل فاکتور تامین‌پخش به انبار')).toBeTruthy();
    expect(screen.getByText(/چک برگشتی/)).toBeTruthy();

    // Filter to OCR only and ensure manual lock routes to review instead of auto-posting
    fireEvent.click(screen.getByRole('tab', { name: /اسناد OCR/ }));
    expect(screen.queryByText(/درمانگاه مهر · DRF-201/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /بازبینی و بازگشایی قفل دستی/ }));
    expect(onOpenOcrReview).toHaveBeenCalledTimes(1);

    // Filter to team handoffs and advance stage
    fireEvent.click(screen.getByRole('tab', { name: /تحویل‌های تیم/ }));
    fireEvent.click(screen.getByRole('button', { name: /تأیید بررسی/ }));
    expect(onTransitionHandoff).toHaveBeenCalledWith('handoff_1', 'approved');
  });

  it('ApprovalInboxView shows InlineDecisionTwin, Dual-Voice, and Approval Fatigue alert before confirming a high-risk draft', async () => {
    const ws = createSpatialFixture();
    const onConfirmDraft = vi.fn().mockResolvedValue(undefined);
    const now = Date.now();

    render(
      <ApprovalInboxView
        workspace={ws}
        activeRoleId="admin"
        recentApprovalTimestampsMs={[now - 10_000, now - 20_000, now - 30_000]}
        onConfirmDraft={onConfirmDraft}
        onDiscardDraft={vi.fn()}
        onTransitionHandoff={vi.fn()}
        onOpenOcrReview={vi.fn()}
        onOpenPods={vi.fn()}
        onOpenChecks={vi.fn()}
        onInspectTrace={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /تأیید و ثبت/ }));
    expect(screen.getByText('اثر زنده این اقدام پیش از تأیید نهایی')).toBeTruthy();
    expect(screen.getByText('فرصت')).toBeTruthy();
    expect(screen.getByText('ریسک')).toBeTruthy();

    const fatigueAlert = screen.getByRole('alert');
    expect(fatigueAlert.textContent).toContain('Approval Fatigue');

    fireEvent.click(screen.getByRole('button', { name: /تأیید و ثبت قطعی/ }));
    await waitFor(() => {
      expect(onConfirmDraft).toHaveBeenCalledWith('inv_draft_1');
    });
  });

  it('MyDeskView shows shift window, approval limit, assigned task handoff, and advances stage', async () => {
    const ws = createSpatialFixture();
    ws.workPods![0].items = [
      {
        id: 'task_1',
        podId: 'pod_1',
        kind: 'task',
        titleFa: 'شمارش نهایی سرنگ‌ها',
        stage: 'handed_off',
        createdByUserId: 'usr_admin',
        assignedToUserId: 'usr_sales',
        trace: {
          sourceType: 'manual',
          sourceId: 'src_1',
          extractedAtJalali: '۱۴۰۵/۰۹/۲۵',
        },
        lowConfidenceFields: [],
        createdAtJalali: '۱۴۰۵/۰۹/۲۵',
        updatedAtJalali: '۱۴۰۵/۰۹/۲۵',
      },
    ];
    ws.activeUserPolicy = {
      ...ws.userPolicies![0],
      monthlyTargetRial: tomanToRial(10_000_000),
      commissionRatePct: 5,
    };
    const onTransitionHandoff = vi.fn().mockResolvedValue(undefined);

    render(
      <MyDeskView
        workspace={ws}
        currentUserId="usr_sales"
        currentUserName="سارا فروشنده"
        activeRoleId="sales"
        onTransitionHandoff={onTransitionHandoff}
        onOpenApprovals={vi.fn()}
        onOpenPods={vi.fn()}
        onOpenOcrReview={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
        onInspectTrace={vi.fn()}
      />
    );

    expect(screen.getByText(/میز کار من — سارا فروشنده/)).toBeTruthy();
    expect(screen.getByText(/08:30 – 17:00/)).toBeTruthy();
    expect(screen.getByText('شمارش نهایی سرنگ‌ها')).toBeTruthy();
    expect(screen.getByText('هدف فروش ماهانه و پورسانت فردی')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'تأیید و تکمیل بررسی' }));
    await waitFor(() => {
      expect(onTransitionHandoff).toHaveBeenCalledWith('task_1', 'approved');
    });
  });

  it('ContextualAiPanel displays live context insights for OCR and submits contextual commands', () => {
    const ws = createSpatialFixture();
    const onSubmitCommand = vi.fn();
    const onClose = vi.fn();

    render(
      <ContextualAiPanel
        open={true}
        onClose={onClose}
        workspace={ws}
        activePillar="work_center"
        activeSubTarget="ocr"
        activeRoleId="buyer"
        commandBusy={false}
        onSubmitCommand={onSubmitCommand}
        onTriggerScan={vi.fn()}
        onNavigateHub={vi.fn()}
      />
    );

    expect(screen.getByText('همکار هوشمند زمینه‌ای')).toBeTruthy();
    expect(screen.getByText(/مرکز اسناد و OCR/)).toBeTruthy();
    expect(screen.getByText(/۱ سند اسکن‌شده در انتظار بازبینی انسانی است/)).toBeTruthy();
    expect(screen.getByText(/قرارداد اختیار فعال/)).toBeTruthy();

    const input = screen.getByPlaceholderText(/تحلیل چک‌های معوق/);
    fireEvent.change(input, { target: { value: 'خلاصه این فاکتور را بده' } });
    fireEvent.click(screen.getByRole('button', { name: 'ارسال دستور زمینه‌ای' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSubmitCommand).toHaveBeenCalledWith('خلاصه این فاکتور را بده');
  });

  it('OsShellLayout renders Contextual AI trigger button when onOpenContextualAi is provided', () => {
    const onOpenContextualAi = vi.fn();
    render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="پخش پزشکی مهر"
        businesses={[{ id: 'biz_med', name: 'پخش پزشکی مهر', tradeSegment: 'medical' }]}
        activeBusinessId="biz_med"
        onSwitchBusiness={vi.fn()}
        userName="مدیر"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="08:30 تا 17:00 · در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
        approvalBadgeCount={0}
        financeBadgeCount={0}
        onOpenContextualAi={onOpenContextualAi}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        commandInput=""
        onCommandInputChange={vi.fn()}
        onSubmitCommand={vi.fn()}
        commandBusy={false}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        primaryActionLabel="سند جدید"
      >
        <div>محتوا</div>
      </OsShellLayout>
    );

    fireEvent.click(screen.getByRole('button', { name: 'همکار هوشمند زمینه‌ای' }));
    expect(onOpenContextualAi).toHaveBeenCalledTimes(1);
  });

  it('computeFourBucketStock computes exact physical, reserved, quarantined, in-transit, and available-to-sell quantities', () => {
    const ws = createSpatialFixture();
    ws.batches = [
      {
        id: 'bat_q1',
        businessId: 'biz_med',
        productId: 'prd_1',
        warehouseId: 'wh_1',
        lotNumber: 'LOT-Q1',
        mfgDateIso: '2026-01-01',
        expiryDateIso: '2027-01-01',
        qtyOnHand: 4,
        costPriceRial: tomanToRial(280_000),
        recallStatus: 'quarantined',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const poTotals = computeInvoiceTotals(
      {
        type: 'purchase',
        partyId: 'pty_1',
        issueDateIso: '2026-12-17',
        dueDateIso: '2026-12-30',
        lines: [
          {
            productId: 'prd_1',
            description: 'دستکش نیتریل سایز L',
            qty: 12,
            unit: 'بسته',
            unitPriceRial: tomanToRial(280_000),
          },
        ],
      },
      'inv_po_1'
    );
    ws.invoices.push({
      id: 'inv_po_1',
      businessId: 'biz_med',
      number: 'PO-10',
      type: 'purchase',
      docKind: 'order',
      status: 'draft',
      partyId: 'pty_1',
      partyName: 'تامین‌پخش',
      issueDateIso: '2026-12-17',
      dueDateIso: '2026-12-30',
      createdBy: 'usr_admin',
      createdAt: '2026-12-17T00:00:00.000Z',
      ...poTotals,
    });

    const summary = computeFourBucketStock(ws.products, ws.invoices, ws.batches);
    // onHand = 30, reserved (draft sale) = 5, quarantined = 4, inTransit (draft PO) = 12 => available = 21
    expect(summary.totalOnHandQty).toBe(30);
    expect(summary.totalReservedQty).toBe(5);
    expect(summary.totalQuarantinedQty).toBe(4);
    expect(summary.totalInTransitQty).toBe(12);
    expect(summary.totalAvailableToSellQty).toBe(21);
  });

  it('OperationsStockAndMatchPanel renders 4-bucket table in inventory mode and 3-way match alerts in purchases mode', () => {
    const ws = createSpatialFixture();
    // Add a purchase invoice with >10% price variance vs product.costPriceRial (280k vs 400k)
    const varianceTotals = computeInvoiceTotals(
      {
        type: 'purchase',
        partyId: 'pty_1',
        issueDateIso: '2026-12-15',
        dueDateIso: '2026-12-30',
        lines: [
          {
            productId: 'prd_1',
            description: 'دستکش نیتریل سایز L',
            qty: 10,
            unit: 'بسته',
            unitPriceRial: tomanToRial(400_000),
          },
        ],
      },
      'inv_pur_var'
    );
    ws.invoices.push({
      id: 'inv_pur_var',
      businessId: 'biz_med',
      number: 'PUR-901',
      type: 'purchase',
      status: 'confirmed',
      partyId: 'pty_1',
      partyName: 'تامین‌پخش',
      issueDateIso: '2026-12-15',
      dueDateIso: '2026-12-30',
      createdBy: 'usr_admin',
      createdAt: '2026-12-15T00:00:00.000Z',
      ...varianceTotals,
    });

    const { rerender } = render(
      <OperationsStockAndMatchPanel mode="inventory" workspace={ws} />
    );
    expect(screen.getByText('تفکیک چهارگانه موجودی انبار')).toBeTruthy();
    expect(screen.getByText('دستکش نیتریل سایز L')).toBeTruthy();

    rerender(<OperationsStockAndMatchPanel mode="purchases" workspace={ws} onOpenApprovals={vi.fn()} />);
    expect(screen.getByText(/هشدار تطبیق سه‌جانبه شناسایی شد/)).toBeTruthy();
    expect(screen.getByText(/PUR-901/)).toBeTruthy();
  });

  it('governance engines compute deterministic VAT dry-run, Trust-Ledger fingerprint, anomaly radar, replay snapshots, and AI authority metrics', () => {
    const ws = createSpatialFixture();
    const tax = computeTaxDryRun(ws.invoices, [
      {
        id: 'exp_1',
        businessId: 'biz_med',
        title: 'اجاره دفتر',
        category: 'rent',
        amountRial: tomanToRial(1_000_000),
        paymentSource: 'bank',
        dateIso: '2026-12-10',
        status: 'confirmed',
        createdAt: '2026-12-10T00:00:00.000Z',
      },
    ]);
    expect(tax.confirmedSalesCount).toBe(1);
    expect(tax.deductibleExpensesRial).toBe(tomanToRial(1_000_000));
    expect(tax.disclaimerFa).toContain('Dry-Run');

    const hs1 = computeTrustHandshakeSummary(ws.parties[0], ws.invoices, ws.checks);
    const hs2 = computeTrustHandshakeSummary(ws.parties[0], ws.invoices, ws.checks);
    expect(hs1.verificationCode).toMatch(/^BRS-[0-9A-F]{8}$/);
    expect(hs1.verificationCode).toBe(hs2.verificationCode);

    const snaps = computeTimeMachineSnapshots(ws.journalEntries);
    expect(snaps.length).toBeGreaterThanOrEqual(1);
    expect(snaps[snaps.length - 1].cumulativeEntriesCount).toBe(ws.journalEntries.length);

    const alerts = computeAnomalyAndCollusionRadar(ws.invoices, ws.products, [
      {
        id: 'log_ai_1',
        businessId: 'biz_med',
        userId: 'usr_ai',
        userName: 'AI',
        userRole: 'owner',
        action: 'invoice.post',
        targetType: 'invoice',
        targetId: 'inv_x',
        summary: 'test',
        actorType: 'ai',
        timestampIso: '2026-12-16T09:00:00.000Z',
      },
    ]);
    expect(alerts.some((a) => a.id === 'ai_direct_write')).toBe(true);

    const metrics = computeAiAuthorityMetrics(
      ws.reviewQueue,
      ws.invoices,
      ws.workPods ?? [],
      ws.auditLogs
    );
    expect(metrics.aiDirectPostsCount).toBe(0);
    expect(metrics.humanApprovalCompliancePct).toBe(100);
    expect(metrics.lockedOcrCount).toBe(1);
  });

  it('GovernanceIntelligencePanel renders Time-Machine Replay, Anomaly Radar, VAT Dry-Run, AI Authority Telemetry, and Trust-Ledger Handshake', () => {
    const ws = createSpatialFixture();
    const { rerender } = render(
      <GovernanceIntelligencePanel mode="intelligence" workspace={ws} />
    );

    expect(screen.getByText(/Time-Machine Replay/)).toBeTruthy();
    expect(screen.getByText('رادار انحراف و تبانی')).toBeTruthy();
    expect(screen.getByText(/Tax Dry-Run/)).toBeTruthy();

    rerender(<GovernanceIntelligencePanel mode="ai_workforce" workspace={ws} />);
    expect(screen.getByText(/قرارداد پویای اختیار هوش مصنوعی/)).toBeTruthy();
    expect(screen.getByText(/Trust-Ledger/)).toBeTruthy();
    expect(screen.getByText(/^BRS-[0-9A-F]{8}$/)).toBeTruthy();
  });
});
