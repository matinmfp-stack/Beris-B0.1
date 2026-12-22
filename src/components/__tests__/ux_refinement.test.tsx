// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../contexts/WorkspaceContext.tsx';
import type { EffectivePermissionContext } from '../../engine/authorization.ts';
import { isPdfFile, prepareUploadDocumentDataUrl } from '../../lib/imageUpload.ts';
import {
  canUserCreateTasks,
  getVisibleNavigationGroupsForContext,
  mapEffectiveAuthToNavPermissions,
} from '../../navigation/navigationRegistry.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import {
  resolveWorkspaceArchetype,
  WorkspaceDashboardView,
} from '../home/WorkspaceDashboardView.tsx';
import { WorkspaceSwitcher } from '../os/WorkspaceSwitcher.tsx';
import { OsShellLayout } from '../OsShellLayout.tsx';

function makeMinimalSnapshot(): WorkspaceSnapshot {
  return {
    business: {
      id: 'biz_test',
      name: 'آزمایشگاه بریس',
      tradeSegment: 'medical',
      createdAt: '2025-01-01T00:00:00.000Z',
      settings: {
        vatEnabled: true,
        vatRatePct: 10,
        currency: 'IRR',
        displayUnit: 'toman',
        uiMode: 'pro',
        language: 'fa',
        enabledModules: ['medical_distribution', 'hr_payroll'],
      },
    },
    businesses: [],
    warehouses: [{ id: 'wh_1', businessId: 'biz_test', name: 'انبار مرکزی', isDefault: true }],
    users: [
      { id: 'u1', businessId: 'biz_test', name: 'مدیر', phoneOrEmail: '0912', role: 'owner', createdAt: '2025-01-01' },
    ],
    userPolicies: [
      {
        userId: 'u1',
        businessId: 'biz_test',
        fullName: 'مدیر آزمایشی',
        role: 'admin',
        active: true,
        allowedWarehouseIds: ['wh_1'],
        approvalLimitRial: 100_000_000,
        shift: { startTime: '00:00', endTime: '23:59', timezone: 'Asia/Tehran' },
      },
    ],
    activeUserPolicy: null,
    parties: [
      {
        id: 'p1',
        businessId: 'biz_test',
        name: 'داروخانه سینا',
        type: 'customer',
        phone: '09120000000',
        creditLimitRial: 0,
        openingBalanceRial: 0,
        nationalOrEconomicId: '',
        address: 'تهران',
        notes: '',
        contractDiscountBps: 0,
      },
    ],
    products: [
      {
        id: 'pr1',
        businessId: 'biz_test',
        name: 'سرم نرمال سالین',
        sku: 'SKU-101',
        unit: 'کارتن',
        category: 'تجهیزات',
        stockQty: 2,
        minStockThreshold: 10,
        reorderPoint: 10,
        unitPriceRial: 500_000,
        costPriceRial: 300_000,
      },
    ],
    batches: [],
    invoices: [
      {
        id: 'inv1',
        businessId: 'biz_test',
        number: 'INV-1001',
        type: 'sale',
        docKind: 'invoice',
        status: 'draft',
        partyId: 'p1',
        partyName: 'داروخانه سینا',
        issueDateIso: '2025-03-21',
        dueDateIso: '2025-04-21',
        lines: [{ description: 'سرم نرمال سالین', qty: 2, unit: 'کارتن', unitPriceRial: 500_000, lineTotalRial: 1_000_000 }],
        subtotalRial: 1_000_000,
        discountRial: 0,
        vatRial: 0,
        grandTotalRial: 1_000_000,
        paidCashRial: 0,
        paidBankRial: 0,
        paidCheckRial: 0,
        remainingCreditRial: 1_000_000,
        createdAt: '2025-03-21T00:00:00.000Z',
        createdBy: 'u1',
      },
    ],
    checks: [],
    expenses: [],
    paymentPromises: [],
    journalEntries: [],
    reviewQueue: [],
    auditLogs: [],
    employees: [
      {
        id: 'emp1',
        businessId: 'biz_test',
        fullName: 'علی رضایی',
        roleTitle: 'انباردار',
        phone: '09120000001',
        baseSalaryRial: 100_000_000,
        advancesRial: 0,
        hireDateIso: '2024-01-01',
        status: 'active',
        createdAt: '2024-01-01T00:00:00.000Z',
      },
    ],
    payrollRuns: [],
    fixedAssets: [],
    workPods: [],
    periodLocks: [],
  } as unknown as WorkspaceSnapshot;
}

describe('BERIS UX & Functionality Refinement UI', () => {
  afterEach(() => {
    cleanup();
  });

  it('removes narrow max-w-5xl clamp from OsShellLayout and moves AI controls into bottom AI Dock', () => {
    const shellSource = readFileSync(join(process.cwd(), 'src/components/OsShellLayout.tsx'), 'utf8');
    expect(shellSource).not.toContain('max-w-5xl');
    expect(shellSource).toContain('max-w-[1920px]');

    render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="تست بریس"
        businesses={[{ id: 'b1', name: 'تست بریس', tradeSegment: 'medical' }]}
        activeBusinessId="b1"
        onSwitchBusiness={vi.fn()}
        userName="مدیر"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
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
        onTriggerUploadFile={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        onOpenContextualAi={vi.fn()}
        primaryActionLabel="ثبت سریع"
      >
        <div>Workspace Content</div>
      </OsShellLayout>
    );

    const header = screen.getByRole('banner');
    const aiDock = screen.getByTestId('beris-ai-dock');
    expect(header.contains(screen.getByRole('button', { name: 'اسکن فوری با دوربین' }))).toBe(false);
    expect(header.contains(screen.getByRole('button', { name: 'دستور صوتی' }))).toBe(false);
    expect(header.contains(screen.getByRole('button', { name: 'همکار هوشمند زمینه‌ای' }))).toBe(false);

    expect(aiDock.contains(screen.getByRole('button', { name: 'اسکن فوری با دوربین' }))).toBe(true);
    expect(aiDock.contains(screen.getByRole('button', { name: 'دستور صوتی' }))).toBe(true);
    expect(aiDock.contains(screen.getByRole('button', { name: 'همکار هوشمند زمینه‌ای' }))).toBe(true);
    expect(aiDock.contains(screen.getByRole('button', { name: 'آپلود تصویر یا فایل PDF' }))).toBe(true);
    expect(aiDock.contains(screen.getByRole('textbox', { name: 'کنسول فرمان هوش مصنوعی' }))).toBe(true);
    expect(header.contains(screen.getByRole('combobox', { name: 'جست‌وجوی سراسری در اطلاعات مجاز' }))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'جمع کردن نوار هوشمند' }));
    expect(screen.getByRole('button', { name: 'باز کردن نوار هوشمند' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'باز کردن نوار هوشمند' }));
    expect(screen.getByRole('button', { name: 'همکار هوشمند زمینه‌ای' })).toBeTruthy();
  });

  it('hides Quick Create button completely for restricted read-only users', () => {
    render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="تست"
        businesses={[{ id: 'b1', name: 'تست', tradeSegment: 'general' }]}
        activeBusinessId="b1"
        onSwitchBusiness={vi.fn()}
        userName="کاربر محدود"
        activeRoleId="restricted"
        onSwitchRole={vi.fn()}
        allowRoleSwitch={false}
        shiftLabelFa="در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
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
        primaryActionLabel="ثبت سریع"
      >
        <div>Restricted View</div>
      </OsShellLayout>
    );

    expect(screen.queryByRole('button', { name: 'ثبت سریع' })).toBeNull();
    expect(canUserCreateTasks('restricted')).toBe(false);
  });

  it('supports search and collapsible department groups inside WorkspaceSwitcher', () => {
    const ownerAuth: EffectivePermissionContext = {
      userId: 'u_owner',
      businessId: 'biz_1',
      baseUserRole: 'owner',
      effectiveRoleId: 'admin',
      activeRoles: ['admin'],
      isOwnerOrAdmin: true,
      active: true,
      permissions: ['system.permissions.manage', 'finance.reports.read'],
      scopes: {
        warehouseScope: 'all',
        allowedWarehouseIds: [],
        customerScope: 'all',
        allowedCustomerGroupIds: [],
        payrollAllowed: true,
        costPriceAllowed: true,
      },
      limits: {
        approvalLimitRial: 1_000_000_000,
        requiresSecondApproverAboveRial: null,
        canOverrideAfterHours: true,
      },
      moduleEntitlements: ['hr_payroll'],
      resolvedAtIso: '2025-03-21T00:00:00.000Z',
    };

    render(
      <WorkspaceProvider
        activeUser={{ id: 'u_owner', name: 'مالک', role: 'owner' }}
        activeRoleId="admin"
        canSwitchDemoRole={false}
        activeOrganization={{ id: 'biz_1', name: 'شرکت نمونه' }}
        warehouses={[]}
        enabledModules={['hr_payroll']}
        authContext={ownerAuth}
      >
        <WorkspaceSwitcher />
      </WorkspaceProvider>
    );

    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const search = screen.getByRole('textbox', { name: 'جست‌وجوی فضاهای کاری مجاز' });
    fireEvent.change(search, { target: { value: 'خزان' } });
    expect(screen.getByRole('menuitem', { name: 'خزانه‌داری' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'مدیر منابع انسانی' })).toBeNull();
  });

  it('filters sidebar dynamically by server permissions and active workspace allowedPillars', () => {
    const warehouseAuth: EffectivePermissionContext = {
      userId: 'u_wh',
      businessId: 'biz_1',
      baseUserRole: 'warehouse',
      effectiveRoleId: 'warehouse',
      activeRoles: ['warehouse'],
      isOwnerOrAdmin: false,
      active: true,
      permissions: ['inventory.item.read', 'inventory.receipt.confirm'],
      scopes: {
        warehouseScope: 'explicit_only',
        allowedWarehouseIds: ['wh_1'],
        customerScope: 'none',
        allowedCustomerGroupIds: [],
        payrollAllowed: false,
        costPriceAllowed: false,
      },
      limits: {
        approvalLimitRial: 0,
        requiresSecondApproverAboveRial: 0,
        canOverrideAfterHours: false,
      },
      moduleEntitlements: [],
      resolvedAtIso: '2025-03-21T00:00:00.000Z',
    };

    const perms = mapEffectiveAuthToNavPermissions(warehouseAuth);
    const groups = getVisibleNavigationGroupsForContext('warehouse', perms, [], [
      'home',
      'work_center',
      'business_space',
    ]);
    const itemIds = groups.flatMap((g) => g.items.map((i) => i.id));
    expect(itemIds).toContain('biz_inventory');
    expect(itemIds).not.toContain('biz_accountant');
    expect(itemIds).not.toContain('sys_policies');
    expect(itemIds).not.toContain('biz_hr_assets');
  });

  it('renders distinct dashboards per workspace archetype and tailored Simple Mode guides', () => {
    const snap = makeMinimalSnapshot();
    expect(resolveWorkspaceArchetype('warehouse')).toBe('warehouse');
    expect(resolveWorkspaceArchetype('accountant', 'treasury')).toBe('treasury');
    expect(resolveWorkspaceArchetype('sales', 'sales_manager')).toBe('sales');
    expect(resolveWorkspaceArchetype('hr', 'payroll_specialist')).toBe('hr');

    const { rerender } = render(
      <WorkspaceDashboardView
        workspace={snap}
        archetype="warehouse"
        activeWarehouseId="all"
        isSimple={false}
        isEn={false}
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
      />
    );
    expect(screen.getByTestId('workspace-deck-warehouse')).toBeTruthy();

    rerender(
      <WorkspaceDashboardView
        workspace={snap}
        archetype="treasury"
        activeWarehouseId="all"
        isSimple={false}
        isEn={false}
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
      />
    );
    expect(screen.getByTestId('workspace-deck-treasury')).toBeTruthy();

    rerender(
      <WorkspaceDashboardView
        workspace={snap}
        archetype="warehouse"
        activeWarehouseId="all"
        isSimple={true}
        isEn={false}
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
      />
    );
    expect(screen.getByTestId('simple-workspace-guide-warehouse')).toBeTruthy();

    rerender(
      <WorkspaceDashboardView
        workspace={snap}
        archetype="accountant"
        activeWarehouseId="all"
        isSimple={true}
        isEn={false}
        onOpenPillar={vi.fn()}
        onOpenQuickScan={vi.fn()}
        onOpenNewSale={vi.fn()}
      />
    );
    expect(screen.getByTestId('simple-workspace-guide-accountant')).toBeTruthy();
  });

  it('accepts PDF documents through prepareUploadDocumentDataUrl without faking extraction', async () => {
    const fakePdf = new File(['%PDF-1.4 test'], 'invoice.pdf', { type: 'application/pdf' });
    expect(isPdfFile(fakePdf)).toBe(true);
    const dataUrl = await prepareUploadDocumentDataUrl(fakePdf);
    expect(dataUrl.startsWith('data:application/pdf;base64,')).toBe(true);
  });

  it('decouples centered top Global Search from bottom AI Command Console and runs commands with waveform & AI FX', () => {
    const onSubmitCommand = vi.fn();
    const onCommandInputChange = vi.fn();
    const onSearchQueryChange = vi.fn();

    const { rerender } = render(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="تست بریس"
        businesses={[{ id: 'b1', name: 'تست بریس', tradeSegment: 'medical' }]}
        activeBusinessId="b1"
        onSwitchBusiness={vi.fn()}
        userName="مدیر"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
        financeBadgeCount={0}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        onToggleLanguage={vi.fn()}
        commandInput="به آقای رضایی ۱۰ جعبه دستکش نسیه بفروش"
        onCommandInputChange={onCommandInputChange}
        onSubmitCommand={onSubmitCommand}
        onSearchQueryChange={onSearchQueryChange}
        commandBusy={false}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onTriggerUploadFile={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        onOpenContextualAi={vi.fn()}
        primaryActionLabel="ثبت سریع"
      >
        <div>Workspace Content</div>
      </OsShellLayout>
    );

    const header = screen.getByRole('banner');
    const aiDock = screen.getByTestId('beris-ai-dock');

    // Top search stays independent & empty when bottom AI command has text
    const searchInput = screen.getByRole('combobox', { name: 'جست‌وجوی سراسری در اطلاعات مجاز' }) as HTMLInputElement;
    expect(header.contains(searchInput)).toBe(true);
    expect(searchInput.value).toBe('');

    // Top bar includes suggested right-side controls (Simple/Pro toggle + Quick Create)
    expect(header.contains(screen.getByRole('button', { name: 'تغییر به نمای ساده' }))).toBe(true);
    expect(header.querySelectorAll('[aria-label="ثبت سریع"]').length).toBeGreaterThanOrEqual(1);

    // Bottom AI console holds the command and executes via 'اجرا'
    const consoleInput = screen.getByRole('textbox', { name: 'کنسول فرمان هوش مصنوعی' }) as HTMLInputElement;
    expect(aiDock.contains(consoleInput)).toBe(true);
    expect(consoleInput.value).toBe('به آقای رضایی ۱۰ جعبه دستکش نسیه بفروش');

    fireEvent.click(screen.getByRole('button', { name: 'اجرای دستور هوش مصنوعی' }));
    expect(onSubmitCommand).toHaveBeenCalledWith('به آقای رضایی ۱۰ جعبه دستکش نسیه بفروش');

    // Expand AI capabilities tray
    fireEvent.click(screen.getByRole('button', { name: 'قابلیت‌ها و فرمان‌های آماده هوشمند' }));
    expect(screen.getByTestId('ai-capabilities-tray')).toBeTruthy();

    // Recording voice shows animated waveform visualizer
    rerender(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="تست بریس"
        businesses={[{ id: 'b1', name: 'تست بریس', tradeSegment: 'medical' }]}
        activeBusinessId="b1"
        onSwitchBusiness={vi.fn()}
        userName="مدیر"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
        financeBadgeCount={0}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        commandInput=""
        onCommandInputChange={onCommandInputChange}
        onSubmitCommand={onSubmitCommand}
        commandBusy={false}
        isRecordingVoice={true}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        onOpenContextualAi={vi.fn()}
        primaryActionLabel="ثبت سریع"
      >
        <div>Workspace Content</div>
      </OsShellLayout>
    );
    expect(screen.getByTestId('ai-voice-waveform')).toBeTruthy();

    // Busy AI execution shows luminous processing effects
    rerender(
      <OsShellLayout
        activePillar="home"
        onSelectPillar={vi.fn()}
        businessName="تست بریس"
        businesses={[{ id: 'b1', name: 'تست بریس', tradeSegment: 'medical' }]}
        activeBusinessId="b1"
        onSwitchBusiness={vi.fn()}
        userName="مدیر"
        activeRoleId="admin"
        onSwitchRole={vi.fn()}
        shiftLabelFa="در شیفت"
        isInShift={true}
        isOffline={false}
        pendingQueueCount={0}
        workflowBadgeCount={0}
        financeBadgeCount={0}
        darkMode={false}
        onToggleDarkMode={vi.fn()}
        commandInput="چک‌های سررسید"
        onCommandInputChange={onCommandInputChange}
        onSubmitCommand={onSubmitCommand}
        commandBusy={true}
        isRecordingVoice={false}
        onToggleVoice={vi.fn()}
        onTriggerScanCamera={vi.fn()}
        onOpenCommandPalette={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        onOpenContextualAi={vi.fn()}
        primaryActionLabel="ثبت سریع"
      >
        <div>Workspace Content</div>
      </OsShellLayout>
    );
    expect(screen.getByTestId('ai-processing-fx')).toBeTruthy();
  });
});
