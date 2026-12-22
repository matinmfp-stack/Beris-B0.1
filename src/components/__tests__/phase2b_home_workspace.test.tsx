// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  buildHomeDataBundle,
  buildPersonalWorkspaceBundle,
  filterWorkspaceTasks,
} from '../../services/homeAggregation.ts';
import { WorkspaceProvider } from '../../contexts/WorkspaceContext.tsx';
import { TodayPulseView } from '../TodayPulseView.tsx';
import { MyDeskView } from '../MyDeskView.tsx';
import { AiBriefingCard } from '../home/AiBriefingCard.tsx';
import { tomanToRial } from '../../engine/money.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';

function createFixture(): WorkspaceSnapshot {
  return {
    business: {
      id: 'biz_2b',
      name: 'تجهیزات پزشکی آریا',
      ownerName: 'مدیر آریا',
      tradeSegment: 'medical',
      createdAt: '2026-01-01',
      demoUnlocked: false,
      settings: {
        enableMoadianPrep: false,
        defaultTaxRateBps: 1000,
        lockedUntilIso: null,
        currencyDisplay: 'toman',
        language: 'fa',
        uiMode: 'pro',
        enabledModules: ['medical_supplies'],
      },
    },
    businesses: [],
    users: [
      { id: 'u_owner', businessId: 'biz_2b', name: 'مدیر آریا', phoneOrEmail: '09120000001', role: 'owner', createdAt: '2026-01-01' },
      { id: 'u_acc', businessId: 'biz_2b', name: 'حسابدار مریم', phoneOrEmail: '09120000002', role: 'accountant', createdAt: '2026-01-01' },
      { id: 'u_wh', businessId: 'biz_2b', name: 'انباردار رضا', phoneOrEmail: '09120000003', role: 'warehouse', createdAt: '2026-01-01' },
      { id: 'u_sales', businessId: 'biz_2b', name: 'فروشنده سارا', phoneOrEmail: '09120000004', role: 'salesperson', createdAt: '2026-01-01' },
      { id: 'u_buyer', businessId: 'biz_2b', name: 'تأمین‌کننده علی', phoneOrEmail: '09120000005', role: 'buyer', createdAt: '2026-01-01' },
    ],
    parties: [
      {
        id: 'p_1',
        businessId: 'biz_2b',
        name: 'کلینیک نور',
        type: 'customer',
        phone: '09121111111',
        creditLimitRial: tomanToRial(50_000_000),
        assignedSalespersonId: 'u_sales',
        createdAt: '2026-01-01',
      },
    ],
    products: [
      {
        id: 'prd_1',
        businessId: 'biz_2b',
        sku: 'SKU-1',
        name: 'سرنگ ۵ سی‌سی',
        unit: 'بسته',
        unitPriceRial: tomanToRial(200_000),
        costPriceRial: tomanToRial(120_000),
        stockQty: 0,
        minStockThreshold: 10,
      },
    ],
    warehouses: [
      { id: 'wh_1', businessId: 'biz_2b', name: 'انبار مرکزی', code: 'MAIN', location: 'تهران', isDefault: true, createdAt: '2026-01-01' },
    ],
    batches: [],
    inventoryMovements: [],
    contracts: [],
    invoices: [
      {
        id: 'inv_draft_1',
        businessId: 'biz_2b',
        number: 'INV-101',
        type: 'sale',
        status: 'draft',
        partyId: 'p_1',
        partyName: 'کلینیک نور',
        issueDateIso: '2026-12-19',
        dueDateIso: '2026-12-25',
        lines: [{ description: 'سرنگ ۵ سی‌سی', qty: 10, unit: 'بسته', unitPriceRial: tomanToRial(200_000), discountRial: 0, grossRial: tomanToRial(2_000_000), netRial: tomanToRial(2_000_000) }],
        grossTotalRial: tomanToRial(2_000_000),
        lineDiscountTotalRial: 0,
        invoiceDiscountRial: 0,
        taxableBaseRial: tomanToRial(2_000_000),
        taxRateBps: 0,
        taxTotalRial: 0,
        grandTotalRial: tomanToRial(2_000_000),
        paidCashRial: 0,
        paidBankRial: 0,
        paidCheckRial: 0,
        paidTotalRial: 0,
        remainingCreditRial: tomanToRial(2_000_000),
        paymentType: 'credit',
        createdBy: 'u_sales',
        createdAt: '2026-12-19T08:00:00.000Z',
        trace: { label: 'INV-101', formula: 'سند فروش', documentIds: ['INV-101'], details: [] },
      },
    ],
    checks: [
      {
        id: 'chk_b1',
        businessId: 'biz_2b',
        direction: 'receivable',
        partyId: 'p_1',
        partyName: 'کلینیک نور',
        sayadId: '1234567890123456',
        serialNumber: 'S-778',
        bankName: 'ملت',
        amountRial: tomanToRial(5_000_000),
        issueDateIso: '2026-11-01',
        dueDateIso: '2026-12-10',
        status: 'bounced',
        createdAt: '2026-11-01',
        updatedAt: '2026-12-11',
      },
    ],
    expenses: [],
    journalEntries: [
      {
        id: 'j_1',
        businessId: 'biz_2b',
        dateIso: '2026-12-10',
        referenceType: 'opening',
        referenceId: 'OPEN-1',
        description: 'موجودی افتتاحیه بانک',
        lines: [{ accountCode: '1020', accountName: 'بانک', debitRial: tomanToRial(20_000_000), creditRial: 0 }],
        createdBy: 'u_owner',
        createdAt: '2026-12-10T08:00:00.000Z',
      },
    ],
    reviewQueue: [
      {
        id: 'rev_1',
        businessId: 'biz_2b',
        kind: 'invoice_photo',
        title: 'فاکتور خرید ۴۵',
        invoiceType: 'purchase',
        partyName: 'پخش مهر',
        issueDateIso: '2026-12-18',
        dueDateIso: '2026-12-28',
        lines: [],
        fields: [{ key: 'total', label: 'مبلغ کل', value: 1000, confidence: 0.72, needsReview: true }],
        status: 'pending',
        createdAt: '2026-12-18T10:00:00.000Z',
        providerName: 'local',
      },
    ],
    auditLogs: [
      {
        id: 'log_1',
        businessId: 'biz_2b',
        userId: 'u_owner',
        userName: 'مدیر آریا',
        userRole: 'owner',
        action: 'تغییر سیاست حقوق و دستمزد',
        targetType: 'payroll',
        targetId: 'pay_1',
        summary: 'به‌روزرسانی تنظیمات محرمانه',
        timestampIso: '2026-12-18T09:00:00.000Z',
      },
      {
        id: 'log_2',
        businessId: 'biz_2b',
        userId: 'u_wh',
        userName: 'انباردار رضا',
        userRole: 'warehouse',
        action: 'به‌روزرسانی موجودی کالا',
        targetType: 'product',
        targetId: 'prd_1',
        summary: 'ثبت شمارش انبار مرکزی',
        timestampIso: '2026-12-18T11:00:00.000Z',
      },
    ],
    messages: [],
    aiMemories: [],
    automations: [
      {
        id: 'auto_1',
        businessId: 'biz_2b',
        title: 'پایش کمبود موجودی',
        promptText: 'گزارش کالاهای زیر نقطه سفارش',
        triggerType: 'low_stock',
        actionSummary: 'ارسال هشدار کمبود کالا بدون ثبت خرید مستقیم',
        enabled: true,
        createdAt: '2026-12-01',
      },
    ],
    paymentPromises: [
      {
        id: 'prom_1',
        businessId: 'biz_2b',
        partyId: 'p_1',
        partyName: 'کلینیک نور',
        promisedDateIso: '2026-12-12',
        amountRial: tomanToRial(1_000_000),
        status: 'open',
        createdAt: '2026-12-05',
      },
    ],
    employees: [],
    fixedAssets: [],
    loans: [],
    userPolicies: [
      {
        userId: 'u_sales',
        fullName: 'فروشنده سارا',
        role: 'sales',
        active: true,
        shift: { daysOfWeek: [0, 1, 2, 3, 4], startTime: '08:00', endTime: '17:00', timezone: 'Asia/Tehran' },
        approvalLimitRial: tomanToRial(1_000_000),
        allowedWarehouseIds: ['wh_1'],
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: false,
        monthlyTargetRial: tomanToRial(10_000_000),
        commissionRatePct: 4,
      },
      {
        userId: 'u_wh',
        fullName: 'انباردار رضا',
        role: 'warehouse',
        active: true,
        shift: { daysOfWeek: [0, 1, 2, 3, 4], startTime: '08:00', endTime: '17:00', timezone: 'Asia/Tehran' },
        approvalLimitRial: 0,
        allowedWarehouseIds: ['wh_1'],
        allowedCustomerGroupIds: [],
        canOverrideAfterHours: false,
      },
    ],
    workPods: [
      {
        id: 'pod_1',
        nameFa: 'تأمین ↔ انبار',
        memberUserIds: ['u_owner', 'u_wh', 'u_buyer'],
        allowedKinds: ['task', 'warehouse_receipt'],
        autoDraftForTargetRole: true,
        pinnedNotes: [],
        items: [
          {
            id: 'hf_1',
            podId: 'pod_1',
            kind: 'warehouse_receipt',
            titleFa: 'تأیید رسید بار پارت ۳',
            stage: 'handed_off',
            createdByUserId: 'u_buyer',
            assignedToUserId: 'u_wh',
            trace: { sourceType: 'manual', sourceId: 'src_hf1', extractedAtJalali: '۱۴۰۵/۰۹/۲۸' },
            lowConfidenceFields: [],
            createdAtJalali: '۱۴۰۵/۰۹/۲۸',
            updatedAtJalali: '۱۴۰۵/۰۹/۲۸',
          },
        ],
      },
    ],
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('Phase 2B: Intelligent Home & Role-Aware Personal Workspace', () => {
  it('returns null (never fake zero) for KPIs when underlying data does not exist', () => {
    const emptyWs = createFixture();
    emptyWs.journalEntries = [];
    emptyWs.invoices = [];
    emptyWs.checks = [];
    emptyWs.products = [];

    const bundle = buildHomeDataBundle(emptyWs, 'admin', 'all', '2026-12-19');
    const liq = bundle.kpis.find((k) => k.id === 'kpi_liquidity');
    const rec = bundle.kpis.find((k) => k.id === 'kpi_receivables');
    expect(liq?.value).toBeNull();
    expect(liq?.formattedFa).toBe('بدون داده');
    expect(rec?.value).toBeNull();
  });

  it('scopes KPIs, alerts, and audit activities strictly across all 5 roles', () => {
    const ws = createFixture();

    const ownerBundle = buildHomeDataBundle(ws, 'admin', 'all', '2026-12-19');
    expect(ownerBundle.kpis.some((k) => k.id === 'kpi_liquidity')).toBe(true);
    expect(ownerBundle.alerts.some((a) => a.category === 'bounced_check')).toBe(true);

    const accBundle = buildHomeDataBundle(ws, 'accountant', 'all', '2026-12-19');
    expect(accBundle.kpis.some((k) => k.id === 'kpi_payables')).toBe(true);

    const whBundle = buildHomeDataBundle(ws, 'warehouse', 'all', '2026-12-19');
    expect(whBundle.kpis.some((k) => k.id === 'kpi_available_stock')).toBe(true);
    expect(whBundle.kpis.some((k) => k.id === 'kpi_liquidity')).toBe(false);
    expect(whBundle.alerts.some((a) => a.category === 'bounced_check')).toBe(false);
    expect(whBundle.alerts.some((a) => a.category === 'stockout')).toBe(true);
    expect(whBundle.activities.some((a) => a.titleFa.includes('حقوق'))).toBe(false);
    expect(whBundle.activities.some((a) => a.titleFa.includes('موجودی'))).toBe(true);

    const salesBundle = buildHomeDataBundle(ws, 'sales', 'all', '2026-12-19');
    expect(salesBundle.kpis.some((k) => k.id === 'kpi_sales_total')).toBe(true);
    expect(salesBundle.kpis.some((k) => k.id === 'kpi_unpaid_sales')).toBe(true);

    const buyerBundle = buildHomeDataBundle(ws, 'buyer', 'all', '2026-12-19');
    expect(buyerBundle.kpis.some((k) => k.id === 'kpi_open_purchases')).toBe(true);
    expect(buyerBundle.kpis.some((k) => k.id === 'kpi_match_issues')).toBe(true);
  });

  it('uses the compact role-based field home on mobile even when desktop mode is Pro', async () => {
    const ws = createFixture();
    window.localStorage.clear();
    const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === '(max-width: 767px)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      render(
        <WorkspaceProvider
          activeUser={{ id: 'u_owner', name: 'مدیر آریا', role: 'owner' }}
          activeRoleId="admin"
          canSwitchDemoRole={false}
          activeOrganization={{ id: 'biz_2b', name: ws.business.name }}
          warehouses={ws.warehouses}
          enabledModules={['medical_supplies']}
        >
          <TodayPulseView
            workspace={ws}
            userName="مدیر آریا"
            activeRoleId="admin"
            uiMode="pro"
            onOpenPillar={vi.fn()}
            onOpenQuickScan={vi.fn()}
            onOpenNewSale={vi.fn()}
            onOpenAdvisor={vi.fn()}
            onConfirmDraft={vi.fn()}
            onDiscardDraft={vi.fn()}
            onReverseInvoice={vi.fn()}
            onInspectTrace={vi.fn()}
            onSelectInvoice={vi.fn()}
            showBriefing={false}
          />
        </WorkspaceProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId('beris-field-mode-home').getAttribute('data-experience-mode')).toBe('mobile-field');
      });
      expect(screen.getByTestId('simple-workspace-guide-ceo')).toBeTruthy();
      expect(screen.getByRole('region', { name: 'عملیات سریع' })).toBeTruthy();
      expect(screen.queryByLabelText('نبض کسب‌وکار')).toBeNull();
      expect(screen.queryByText('نمای حرفه‌ای')).toBeNull();
    } finally {
      if (previousDescriptor) Object.defineProperty(window, 'matchMedia', previousDescriptor);
      else delete (window as Window & { matchMedia?: typeof window.matchMedia }).matchMedia;
    }
  });

  it('opens ContextualPanel with formula and source trace when clicking a Home KPI', () => {
    const ws = createFixture();
    render(
      <WorkspaceProvider
        activeUser={{ id: 'u_owner', name: 'مدیر آریا', role: 'owner' }}
        activeRoleId="admin"
        canSwitchDemoRole={false}
        activeOrganization={{ id: 'biz_2b', name: ws.business.name }}
        warehouses={ws.warehouses}
        enabledModules={['medical_supplies']}
      >
        <TodayPulseView
          workspace={ws}
          userName="مدیر آریا"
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
          showBriefing={false}
        />
      </WorkspaceProvider>
    );

    fireEvent.click(screen.getByText('نقدینگی آزاد'));
    expect(screen.getByRole('complementary', { name: 'نقدینگی آزاد' })).toBeTruthy();
    expect(screen.getByText('تعریف و فرمول محاسبه قطعی')).toBeTruthy();
    expect(screen.getByText(/مانده صندوق \(۱۰۱۰\) \+ مانده بانک‌ها \(۱۰۲۰\)/)).toBeTruthy();
  });

  it('degrades gracefully when /api/ai/briefing fails without breaking the UI', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'سرویس خلاصه موقتاً قطع است' }), { status: 500 })
    );

    render(
      <AiBriefingCard
        scopeKey="biz_2b-admin-fa"
        onNavigateTarget={vi.fn()}
        onOpenAdvisor={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('خلاصه هوشمند فعلاً در دسترس نیست.')).toBeTruthy();
    });
    expect(screen.getByText(/تمام بخش‌های اصلی خانه به‌صورت کامل فعال هستند/)).toBeTruthy();
  });

  it('enforces approval authority limits and filters tasks accurately in Personal Workspace', () => {
    const ws = createFixture();
    const salesBundle = buildPersonalWorkspaceBundle({
      workspace: ws,
      currentUserId: 'u_sales',
      currentUserName: 'فروشنده سارا',
      activeRoleId: 'sales',
      asOfIso: '2026-12-19',
    });

    // Sales approval limit is 1M Toman, draft is 2M Toman -> must block approval with explanation
    const draftApproval = salesBundle.approvals.find((a) => a.kind === 'draft_invoice');
    expect(draftApproval?.canApprove).toBe(false);
    expect(draftApproval?.blockedReasonFa).toContain('سقف تأیید فردی');

    // Overdue task filter must pick up overdue payment promise
    const overdue = filterWorkspaceTasks(salesBundle.tasks, 'overdue', '2026-12-19');
    expect(overdue.some((t) => t.source === 'payment_promise')).toBe(true);

    // Warehouse role gets incoming handoff from buyer & real AI missions
    const whBundle = buildPersonalWorkspaceBundle({
      workspace: ws,
      currentUserId: 'u_wh',
      currentUserName: 'انباردار رضا',
      activeRoleId: 'warehouse',
      asOfIso: '2026-12-19',
    });
    expect(whBundle.incomingHandoffs.length).toBe(1);
    expect(whBundle.incomingHandoffs[0].item.id).toBe('hf_1');
    expect(whBundle.aiMissions.length).toBeGreaterThanOrEqual(1);
  });

  it('renders MyDeskView with Preferences, Simple/Pro toggle, and persists choices in localStorage', () => {
    const ws = createFixture();
    const onToggleUiMode = vi.fn();

    render(
      <WorkspaceProvider
        activeUser={{ id: 'u_owner', name: 'مدیر آریا', role: 'owner' }}
        activeRoleId="admin"
        canSwitchDemoRole={false}
        activeOrganization={{ id: 'biz_2b', name: ws.business.name }}
        warehouses={ws.warehouses}
        enabledModules={['medical_supplies']}
      >
        <MyDeskView
          workspace={ws}
          currentUserId="u_owner"
          currentUserName="مدیر آریا"
          activeRoleId="admin"
          onTransitionHandoff={vi.fn().mockResolvedValue(undefined)}
          onOpenApprovals={vi.fn()}
          onOpenPods={vi.fn()}
          onOpenOcrReview={vi.fn()}
          onOpenQuickScan={vi.fn()}
          onOpenNewSale={vi.fn()}
          onInspectTrace={vi.fn()}
          onToggleUiMode={onToggleUiMode}
        />
      </WorkspaceProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'ترجیحات' }));
    fireEvent.click(screen.getByRole('button', { name: 'ساده' }));
    expect(onToggleUiMode).toHaveBeenCalledWith('simple');

    fireEvent.click(screen.getByRole('button', { name: 'فشرده' }));
    const saved = JSON.parse(window.localStorage.getItem('beris.shell.prefs.biz_2b.u_owner.admin') ?? '{}');
    expect(saved.uiModeOverride).toBe('simple');
    expect(saved.workspaceDensity).toBe('compact');
  });

  it('keeps the personal work feed and policy tied to the exact user, not merely their role', () => {
    const ws = createFixture();
    ws.activeUserPolicy = undefined;
    const task = (id: string, creatorId: string, assigneeId: string) => ({
      id,
      businessId: ws.business.id,
      title: id,
      description: '',
      creatorId,
      creatorName: creatorId,
      assigneeId,
      assigneeName: assigneeId,
      priority: 'high' as const,
      sensitive: false,
      status: 'open' as const,
      dependencyIds: [],
      attachmentRefs: [],
      comments: [],
      history: [],
      createdAtIso: '2026-12-19T08:00:00.000Z',
      updatedAtIso: '2026-12-19T08:00:00.000Z',
    });
    ws.workTasks = [
      task('assigned_to_sales', 'u_buyer', 'u_sales'),
      task('created_by_sales', 'u_sales', 'u_owner'),
      task('assigned_to_warehouse', 'u_buyer', 'u_wh'),
    ];

    const salesDesk = buildPersonalWorkspaceBundle({
      workspace: ws,
      currentUserId: 'u_sales',
      currentUserName: 'فروشنده سارا',
      activeRoleId: 'sales',
      asOfIso: '2026-12-19',
    });
    expect(salesDesk.tasks.filter((item) => item.source === 'work_task').map((item) => item.id).sort())
      .toEqual(['assigned_to_sales', 'created_by_sales']);

    const ownerDesk = buildPersonalWorkspaceBundle({
      workspace: ws,
      currentUserId: 'u_owner',
      currentUserName: 'مدیر آریا',
      activeRoleId: 'admin',
      asOfIso: '2026-12-19',
    });
    expect(ownerDesk.tasks.filter((item) => item.source === 'work_task').map((item) => item.id))
      .toEqual(['created_by_sales']);

    const unassignedSameRoleDesk = buildPersonalWorkspaceBundle({
      workspace: ws,
      currentUserId: 'u_sales_without_policy',
      currentUserName: 'فروشنده جدید',
      activeRoleId: 'sales',
      asOfIso: '2026-12-19',
    });
    expect(unassignedSameRoleDesk.approvalLimitRial).toBe(0);
    expect(unassignedSameRoleDesk.tasks.filter((item) => item.source === 'work_task')).toHaveLength(0);
  });
});
