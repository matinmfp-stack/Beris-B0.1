import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  CreditCard,
  FileText,
  GitBranch,
  Landmark,
  Package,
  ShieldCheck,
  ShoppingBag,
  Users,
  Wallet,
} from 'lucide-react';
import {
  computeLiquiditySummary,
  computePartyBalances,
  getCheckReminderStage,
  performThreeWayMatch,
} from '../../engine/accounting.ts';
import { findExpiringBatches } from '../../engine/inventory.ts';
import { jalaliDateLabel, todayIsoDate } from '../../engine/jalali.ts';
import { formatToman } from '../../engine/money.ts';
import type { RoleId } from '../../engine/osContracts.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { isWithinShiftWindow } from '../../engine/policies.ts';
import type { WorkspaceId } from '../../engine/workspaces.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import { GlassCard } from '../os/GlassPrimitives.tsx';

export type WorkspaceArchetype =
  | 'ceo'
  | 'accountant'
  | 'treasury'
  | 'sales'
  | 'buyer'
  | 'warehouse'
  | 'hr'
  | 'support';

export function resolveWorkspaceArchetype(
  activeRoleId: RoleId,
  activeWorkspaceId?: WorkspaceId | null
): WorkspaceArchetype {
  if (activeWorkspaceId) {
    if (activeWorkspaceId === 'treasury') return 'treasury';
    if (
      activeWorkspaceId === 'finance_manager' ||
      activeWorkspaceId === 'general_accountant' ||
      activeWorkspaceId === 'accounts_receivable' ||
      activeWorkspaceId === 'accounts_payable' ||
      activeWorkspaceId === 'auditor'
    ) {
      return 'accountant';
    }
    if (activeWorkspaceId === 'sales_manager' || activeWorkspaceId === 'sales_rep') return 'sales';
    if (activeWorkspaceId === 'procurement_manager' || activeWorkspaceId === 'procurement_officer') {
      return 'buyer';
    }
    if (
      activeWorkspaceId === 'warehouse_manager' ||
      activeWorkspaceId === 'warehouse_operator' ||
      activeWorkspaceId === 'quality_control' ||
      activeWorkspaceId === 'logistics_delivery'
    ) {
      return 'warehouse';
    }
    if (
      activeWorkspaceId === 'hr_manager' ||
      activeWorkspaceId === 'hr_specialist' ||
      activeWorkspaceId === 'payroll_specialist'
    ) {
      return 'hr';
    }
    if (activeWorkspaceId === 'customer_support') return 'support';
    if (
      activeWorkspaceId === 'owner_ceo' ||
      activeWorkspaceId === 'executive_mgmt' ||
      activeWorkspaceId === 'operations_mgmt' ||
      activeWorkspaceId === 'system_admin'
    ) {
      return 'ceo';
    }
  }

  switch (activeRoleId) {
    case 'accountant':
      return 'accountant';
    case 'sales':
      return 'sales';
    case 'buyer':
      return 'buyer';
    case 'warehouse':
    case 'medical_plugin':
      return 'warehouse';
    case 'hr':
      return 'hr';
    case 'restricted':
      return 'support';
    case 'admin':
    default:
      return 'ceo';
  }
}

interface WorkspaceDashboardViewProps {
  workspace: WorkspaceSnapshot;
  archetype: WorkspaceArchetype;
  activeWarehouseId: string;
  isSimple: boolean;
  isEn: boolean;
  onOpenPillar: (pillar: 'workflow' | 'finance_people' | 'command', subTarget?: string) => void;
  onOpenQuickScan: () => void;
  onOpenNewSale: () => void;
  onShowAdvanced?: () => void;
}

interface SimpleStep {
  id: string;
  titleFa: string;
  titleEn: string;
  descFa: string;
  descEn: string;
  actionLabelFa: string;
  actionLabelEn: string;
  onClick: () => void;
}

export function WorkspaceDashboardView({
  workspace,
  archetype,
  activeWarehouseId,
  isSimple,
  isEn,
  onOpenPillar,
  onOpenQuickScan,
  onOpenNewSale,
  onShowAdvanced,
}: WorkspaceDashboardViewProps) {
  const tr = (fa: string, en: string) => (isEn ? en : fa);
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));
  const ArrowIcon = isEn ? ArrowRight : ArrowLeft;
  const today = todayIsoDate();

  const scopedInvoices = useMemo(
    () =>
      activeWarehouseId && activeWarehouseId !== 'all'
        ? workspace.invoices.filter((i) => !i.warehouseId || i.warehouseId === activeWarehouseId)
        : workspace.invoices,
    [workspace.invoices, activeWarehouseId]
  );
  const scopedBatches = useMemo(
    () =>
      activeWarehouseId && activeWarehouseId !== 'all'
        ? workspace.batches.filter((b) => b.warehouseId === activeWarehouseId)
        : workspace.batches,
    [workspace.batches, activeWarehouseId]
  );

  const liquidity = useMemo(
    () => computeLiquiditySummary(workspace.journalEntries, scopedInvoices, workspace.checks, today),
    [workspace.journalEntries, scopedInvoices, workspace.checks, today]
  );
  const partyBalances = useMemo(
    () => computePartyBalances(workspace.parties, scopedInvoices, workspace.checks, workspace.journalEntries, today),
    [workspace.parties, scopedInvoices, workspace.checks, workspace.journalEntries, today]
  );
  const matchIssues = useMemo(
    () => performThreeWayMatch(scopedInvoices, workspace.products),
    [scopedInvoices, workspace.products]
  );
  const expiringBatches = useMemo(
    () => findExpiringBatches(scopedBatches, workspace.products, workspace.warehouses, today, 60),
    [scopedBatches, workspace.products, workspace.warehouses, today]
  );
  const lowStock = useMemo(
    () => workspace.products.filter((p) => p.stockQty <= (p.reorderPoint ?? p.minStockThreshold)),
    [workspace.products]
  );
  const dueChecks = useMemo(
    () =>
      workspace.checks.filter((c) => {
        if (c.status !== 'in_flow' && c.status !== 'deposited') return false;
        return getCheckReminderStage(c.dueDateIso, today) !== null;
      }),
    [workspace.checks, today]
  );
  const bouncedChecks = useMemo(
    () => workspace.checks.filter((c) => c.status === 'bounced'),
    [workspace.checks]
  );
  const openOrders = useMemo(
    () => scopedInvoices.filter((i) => i.type === 'sale' && (i.status === 'draft' || i.docKind === 'order' || i.docKind === 'proforma')),
    [scopedInvoices]
  );
  const openPurchases = useMemo(
    () => scopedInvoices.filter((i) => i.type === 'purchase' && (i.status === 'draft' || i.docKind === 'order')),
    [scopedInvoices]
  );
  const overdueParties = useMemo(
    () => partyBalances.filter((p) => p.maxOverdueDays > 0 && p.netReceivableRial > 0),
    [partyBalances]
  );
  const openHandoffs = useMemo(
    () =>
      (workspace.workPods ?? []).flatMap((pod) =>
        pod.items
          .filter((i) => i.stage !== 'posted' && i.stage !== 'reversed')
          .map((item) => ({ podName: pod.nameFa, item }))
      ),
    [workspace.workPods]
  );
  const activePolicies = workspace.userPolicies ?? [];
  const onShiftCount = useMemo(
    () => activePolicies.filter((p) => p.active && isWithinShiftWindow(p.shift)).length,
    [activePolicies]
  );

  // --- WORKSPACE-TAILORED SIMPLE MODE ---
  if (isSimple) {
    const simpleStepsByArchetype: Record<WorkspaceArchetype, { headingFa: string; headingEn: string; steps: SimpleStep[] }> = {
      warehouse: {
        headingFa: 'راهنمای سریع امروز انبار',
        headingEn: 'Simple Warehouse Guide',
        steps: [
          {
            id: 'wh_scan',
            titleFa: '۱. اسکن رسید یا حواله جدید',
            titleEn: '1. Scan incoming receipt',
            descFa: 'از برگه رسید یا فاکتور خرید عکس بگیرید تا قبل از ثبت در صف بازبینی آماده شود.',
            descEn: 'Capture receipt photo for human verification.',
            actionLabelFa: 'اسکن سند',
            actionLabelEn: 'Scan Doc',
            onClick: onOpenQuickScan,
          },
          {
            id: 'wh_stock',
            titleFa: `۲. بررسی ${fmtNum(lowStock.length)} قلم کم‌موجودی`,
            titleEn: `2. Check ${lowStock.length} low-stock SKUs`,
            descFa: 'کالاهایی را که به نقطه سفارش رسیده‌اند ببینید و درخواست تأمین بدهید.',
            descEn: 'Review low-stock items for reorder.',
            actionLabelFa: 'باز کردن انبار',
            actionLabelEn: 'Open Stock',
            onClick: () => onOpenPillar('workflow', 'inventory'),
          },
          {
            id: 'wh_handoff',
            titleFa: `۳. تکمیل ${fmtNum(openHandoffs.length)} تحویل باز`,
            titleEn: `3. Process ${openHandoffs.length} handoffs`,
            descFa: 'رسیدها و ارجاعات تیم فروش و خرید را مرحله‌به‌مرحله تأیید کنید.',
            descEn: 'Process open team handoffs.',
            actionLabelFa: 'اتاق همکاری',
            actionLabelEn: 'Work Pods',
            onClick: () => onOpenPillar('workflow', 'pods'),
          },
        ],
      },
      accountant: {
        headingFa: 'مسیر ساده امروز حسابداری',
        headingEn: 'Simple Accounting Steps',
        steps: [
          {
            id: 'acc_review',
            titleFa: '۱. بررسی پیش‌نویس‌ها و صف OCR',
            titleEn: '1. Review drafts & OCR',
            descFa: 'هیچ سندی بدون بررسی انسانی در دفتر کل ثبت نمی‌شود؛ موارد منتظر را تأیید یا اصلاح کنید.',
            descEn: 'Verify pending documents before ledger posting.',
            actionLabelFa: 'صندوق تأییدها',
            actionLabelEn: 'Approvals',
            onClick: () => onOpenPillar('workflow', 'approvals'),
          },
          {
            id: 'acc_checks',
            titleFa: `۲. چک‌های نزدیک سررسید (${fmtNum(dueChecks.length)})`,
            titleEn: `2. Checks due soon (${dueChecks.length})`,
            descFa: 'سررسید چک‌های دریافتی و پرداختی را بررسی و وضعیت وصول را ثبت کنید.',
            descEn: 'Review check maturities and status.',
            actionLabelFa: 'مدیریت چک‌ها',
            actionLabelEn: 'Checks',
            onClick: () => onOpenPillar('finance_people', 'checks'),
          },
          {
            id: 'acc_ledger',
            titleFa: '۳. کنترل تراز و دفتر کل',
            titleEn: '3. Check ledger balance',
            descFa: 'تراز حساب‌ها و مغایرت‌های خرید را قبل از پایان روز ببینید.',
            descEn: 'Inspect general ledger balances.',
            actionLabelFa: 'دفتر کل',
            actionLabelEn: 'Ledger',
            onClick: () => onOpenPillar('finance_people', 'accountant'),
          },
        ],
      },
      treasury: {
        headingFa: 'گام‌های ساده خزانه‌داری امروز',
        headingEn: 'Simple Treasury Steps',
        steps: [
          {
            id: 'tr_bounced',
            titleFa: `۱. پیگیری چک‌های برگشتی (${fmtNum(bouncedChecks.length)})`,
            titleEn: `1. Bounced checks (${bouncedChecks.length})`,
            descFa: 'مواردی که نیاز به تماس یا جایگزینی دارند را سریع بررسی کنید.',
            descEn: 'Follow up on bounced Sayad checks.',
            actionLabelFa: 'چک‌های صیادی',
            actionLabelEn: 'Checks',
            onClick: () => onOpenPillar('finance_people', 'checks'),
          },
          {
            id: 'tr_due',
            titleFa: `۲. سررسید نزدیک (${fmtNum(dueChecks.length)})`,
            titleEn: `2. Due checks (${dueChecks.length})`,
            descFa: 'موجودی بانک را با تعهدات چند روز آینده مقایسه کنید.',
            descEn: 'Match bank balance with upcoming dues.',
            actionLabelFa: 'نقدینگی و بانک',
            actionLabelEn: 'Cash & Bank',
            onClick: () => onOpenPillar('finance_people', 'accountant'),
          },
          {
            id: 'tr_rec',
            titleFa: '۳. ثبت دریافت یا پرداخت جدید',
            titleEn: '3. Record settlement',
            descFa: 'تسویه مشتریان یا تأمین‌کنندگان را به صورت حساب وصل کنید.',
            descEn: 'Record customer or supplier payment.',
            actionLabelFa: 'مطالبات و تسویه',
            actionLabelEn: 'Settlements',
            onClick: () => onOpenPillar('finance_people', 'receivables'),
          },
        ],
      },
      sales: {
        headingFa: 'مسیر ساده امروز فروش',
        headingEn: 'Simple Sales Steps',
        steps: [
          {
            id: 'sl_new',
            titleFa: '۱. ثبت فاکتور یا پیش‌فاکتور جدید',
            titleEn: '1. Create a sale invoice',
            descFa: 'مشتری و اقلام را انتخاب کنید؛ سیستم جمع کل را بدون خطا حساب می‌کند.',
            descEn: 'Select customer and items; totals auto-calculate.',
            actionLabelFa: 'فروش جدید',
            actionLabelEn: 'New Sale',
            onClick: onOpenNewSale,
          },
          {
            id: 'sl_follow',
            titleFa: `۲. پیگیری ${fmtNum(overdueParties.length)} مشتری معوق`,
            titleEn: `2. Follow up ${overdueParties.length} overdue`,
            descFa: 'مشتریانی را که زمان تسویه فاکتورشان گذشته ببینید.',
            descEn: 'Contact customers with overdue invoices.',
            actionLabelFa: 'مطالبات',
            actionLabelEn: 'Receivables',
            onClick: () => onOpenPillar('finance_people', 'receivables'),
          },
          {
            id: 'sl_orders',
            titleFa: `۳. نهایی‌سازی ${fmtNum(openOrders.length)} سفارش باز`,
            titleEn: `3. Close ${openOrders.length} open orders`,
            descFa: 'پیش‌نویس‌ها و پیش‌فاکتورهای باز را بررسی و برای تأیید بفرستید.',
            descEn: 'Review draft orders and quotes.',
            actionLabelFa: 'فروش‌ها',
            actionLabelEn: 'Sales',
            onClick: () => onOpenPillar('workflow', 'sales'),
          },
        ],
      },
      buyer: {
        headingFa: 'مسیر ساده امروز خرید و تأمین',
        headingEn: 'Simple Procurement Steps',
        steps: [
          {
            id: 'by_low',
            titleFa: `۱. کالاهای نیازمند خرید (${fmtNum(lowStock.length)})`,
            titleEn: `1. Items to reorder (${lowStock.length})`,
            descFa: 'موجودی‌هایی را که رو به اتمام هستند بررسی کنید.',
            descEn: 'Check products below reorder point.',
            actionLabelFa: 'موجودی انبار',
            actionLabelEn: 'Inventory',
            onClick: () => onOpenPillar('workflow', 'inventory'),
          },
          {
            id: 'by_scan',
            titleFa: '۲. اسکن فاکتور تأمین‌کننده',
            titleEn: '2. Scan supplier invoice',
            descFa: 'فاکتور خرید کاغذی را اسکن کنید تا در صف بررسی قرار گیرد.',
            descEn: 'Scan paper bill for verification.',
            actionLabelFa: 'اسکن فاکتور',
            actionLabelEn: 'Scan',
            onClick: onOpenQuickScan,
          },
          {
            id: 'by_match',
            titleFa: `۳. رفع مغایرت قیمت (${fmtNum(matchIssues.length)})`,
            titleEn: `3. Check price variance (${matchIssues.length})`,
            descFa: 'اختلاف قیمت با نرخ پایه را قبل از پرداخت بررسی کنید.',
            descEn: 'Inspect price variances before payment.',
            actionLabelFa: 'بخش خرید',
            actionLabelEn: 'Purchases',
            onClick: () => onOpenPillar('workflow', 'purchases'),
          },
        ],
      },
      hr: {
        headingFa: 'گام‌های ساده منابع انسانی',
        headingEn: 'Simple HR Steps',
        steps: [
          {
            id: 'hr_team',
            titleFa: `۱. بررسی ${fmtNum(workspace.employees.length)} پرونده پرسنلی`,
            titleEn: `1. Review ${workspace.employees.length} employees`,
            descFa: 'اطلاعات پایه، سمت و وضعیت فعالیت کارکنان را بررسی کنید.',
            descEn: 'Check staff records and status.',
            actionLabelFa: 'منابع انسانی',
            actionLabelEn: 'HR & Staff',
            onClick: () => onOpenPillar('finance_people', 'hr_assets'),
          },
          {
            id: 'hr_shifts',
            titleFa: `۲. وضعیت شیفت تیم (${fmtNum(onShiftCount)} فعال)`,
            titleEn: `2. Shift coverage (${onShiftCount} on shift)`,
            descFa: 'ساعت شیفت و وضعیت حضور همکاران را مرور کنید.',
            descEn: 'Review active shift schedule.',
            actionLabelFa: 'مرکز کار',
            actionLabelEn: 'Work Center',
            onClick: () => onOpenPillar('workflow', 'pods'),
          },
        ],
      },
      support: {
        headingFa: 'مسیر ساده پشتیبانی مشتریان',
        headingEn: 'Simple Support Steps',
        steps: [
          {
            id: 'sp_inbox',
            titleFa: `۱. بررسی ${fmtNum(openHandoffs.length)} مورد ارجاع‌شده`,
            titleEn: `1. Review ${openHandoffs.length} open items`,
            descFa: 'درخواست‌های باز و ارجاع‌شده به شما را ببینید و پیگیری کنید.',
            descEn: 'Handle assigned follow-ups.',
            actionLabelFa: 'مرکز کار',
            actionLabelEn: 'Work Center',
            onClick: () => onOpenPillar('workflow', 'inbox'),
          },
          {
            id: 'sp_pods',
            titleFa: '۲. هماهنگی با تیم فروش و انبار',
            titleEn: '2. Coordinate with teams',
            descFa: 'برای پیگیری سفارش‌ها پیام یا تحویل بین‌تیمی ثبت کنید.',
            descEn: 'Collaborate in work pods.',
            actionLabelFa: 'اتاق همکاری',
            actionLabelEn: 'Work Pods',
            onClick: () => onOpenPillar('workflow', 'pods'),
          },
        ],
      },
      ceo: {
        headingFa: 'خلاصه ساده مدیریتی امروز',
        headingEn: 'Simple Executive Overview',
        steps: [
          {
            id: 'ceo_app',
            titleFa: `۱. تصمیم‌گیری روی کارهای باز`,
            titleEn: '1. Review pending decisions',
            descFa: 'پیش‌نویس‌ها، چک‌های برگشتی و اسناد نیازمند تأیید را یک‌جا ببینید.',
            descEn: 'Approve drafts and review flagged items.',
            actionLabelFa: 'صندوق تأییدها',
            actionLabelEn: 'Approvals',
            onClick: () => onOpenPillar('workflow', 'approvals'),
          },
          {
            id: 'ceo_cash',
            titleFa: '۲. بررسی نقدینگی و چک‌ها',
            titleEn: '2. Check liquidity & checks',
            descFa: 'موجودی بانک و صندوق را در کنار سررسیدها مرور کنید.',
            descEn: 'Inspect cash & upcoming checks.',
            actionLabelFa: 'وضعیت مالی',
            actionLabelEn: 'Finance',
            onClick: () => onOpenPillar('finance_people', 'accountant'),
          },
          {
            id: 'ceo_sale',
            titleFa: '۳. ثبت سریع فاکتور یا اسکن',
            titleEn: '3. Quick sale or scan',
            descFa: 'از همین‌جا سریع‌ترین عملیات روزانه را شروع کنید.',
            descEn: 'Launch daily tasks directly.',
            actionLabelFa: 'اسکن فاکتور',
            actionLabelEn: 'Scan',
            onClick: onOpenQuickScan,
          },
        ],
      },
    };

    const config = simpleStepsByArchetype[archetype];

    return (
      <GlassCard
        as="section"
        data-testid={`simple-workspace-guide-${archetype}`}
        className="field-mode-guide space-y-4 border-[var(--brand-primary)]/20"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              {isEn ? config.headingEn : config.headingFa}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {tr(
                'حالت ساده فعال است: فقط کارهای اصلی روزمره شما نمایش داده می‌شود. کنترل‌های امنیتی و تأیید انسانی همچنان برقرار است.',
                'Simple mode active: showing essential daily workflows only. All security and approval controls remain enforced.'
              )}
            </p>
          </div>
          {onShowAdvanced && (
            <button
              type="button"
              onClick={onShowAdvanced}
              className="min-h-[34px] px-3 rounded-lg bg-[var(--bg-surface-muted)] hover:bg-[var(--brand-primary-soft)] text-xs font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              {tr('نمایش جزئیات پیشرفته', 'Show Advanced View')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {config.steps.map((step) => (
            <div
              key={step.id}
              className="field-mode-step rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  {isEn ? step.titleEn : step.titleFa}
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {isEn ? step.descEn : step.descFa}
                </p>
              </div>
              <button
                type="button"
                onClick={step.onClick}
                className="self-start min-h-[44px] px-4 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>{isEn ? step.actionLabelEn : step.actionLabelFa}</span>
                <ArrowIcon className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </GlassCard>
    );
  }

  // --- PRO MODE: DISTINCT WORKSPACE-SPECIFIC OPERATIONAL DECK ---
  if (archetype === 'warehouse') {
    return (
      <section
        data-testid="workspace-deck-warehouse"
        aria-label={tr('داشبورد تخصصی انبار', 'Warehouse Operations Deck')}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
      >
        <GlassCard className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Package className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>{tr('اقلام نیازمند تأمین', 'Low-Stock Items')}</span>
            </h3>
            <span className="text-xs font-semibold text-[var(--brand-gold)] tabular-nums">
              {fmtNum(lowStock.length)}
            </span>
          </div>
          {lowStock.length === 0 ? (
            <div className="text-xs text-[var(--status-success)] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>{tr('تمام کالاها بالای نقطه سفارش هستند.', 'All SKUs are above reorder point.')}</span>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {lowStock.slice(0, 5).map((p) => (
                <div key={p.id} className="py-2 flex items-center justify-between gap-2 tabular-nums">
                  <span className="font-medium truncate">{p.name}</span>
                  <span className="text-[var(--brand-gold)] whitespace-nowrap">
                    {fmtNum(p.stockQty)} / {fmtNum(p.reorderPoint ?? p.minStockThreshold)} {p.unit}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[var(--status-warning)]" />
              <span>{tr('بچ‌های نزدیک انقضا (FEFO)', 'Expiring Batches (60d)')}</span>
            </h3>
            <span className="text-xs font-semibold tabular-nums">{fmtNum(expiringBatches.length)}</span>
          </div>
          {expiringBatches.length === 0 ? (
            <div className="text-xs text-[var(--text-secondary)]">
              {tr('بچ منقضی‌شونده‌ای طی ۶۰ روز آینده ثبت نشده است.', 'No batches expiring within 60 days.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {expiringBatches.slice(0, 5).map((e) => (
                <div key={e.batch.id} className="py-2 flex items-center justify-between gap-2 tabular-nums">
                  <span className="truncate font-medium">
                    {e.productName} ({e.batch.lotNumber})
                  </span>
                  <span className="text-[var(--status-danger)] whitespace-nowrap">
                    {fmtNum(e.daysUntilExpiry)} {tr('روز', 'd')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>{tr('تحویل‌های باز انبار', 'Open Warehouse Handoffs')}</span>
            </h3>
            <span className="text-xs font-semibold tabular-nums">{fmtNum(openHandoffs.length)}</span>
          </div>
          {openHandoffs.length === 0 ? (
            <div className="text-xs text-[var(--text-secondary)]">
              {tr('صف تحویل انبار خالی است.', 'No open handoffs.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {openHandoffs.slice(0, 5).map(({ podName, item }) => (
                <div key={item.id} className="py-2 space-y-0.5">
                  <div className="font-medium truncate">{item.titleFa}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">{podName}</div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </section>
    );
  }

  if (archetype === 'treasury') {
    return (
      <section
        data-testid="workspace-deck-treasury"
        aria-label={tr('داشبورد تخصصی خزانه‌داری', 'Treasury Deck')}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
      >
        <GlassCard className="space-y-3">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Landmark className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{tr('تفکیک نقدینگی زنده', 'Liquidity Breakdown')}</span>
          </h3>
          <div className="space-y-2 text-xs tabular-nums">
            <div className="flex justify-between py-1.5 border-b border-[var(--border-hairline)]">
              <span className="text-[var(--text-secondary)]">{tr('موجودی صندوق', 'Cash Box')}</span>
              <span className="font-bold">{formatToman(liquidity.cashBalanceRial)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[var(--border-hairline)]">
              <span className="text-[var(--text-secondary)]">{tr('موجودی بانک‌ها', 'Banks')}</span>
              <span className="font-bold">{formatToman(liquidity.bankBalanceRial)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[var(--text-secondary)]">{tr('دریافتی ۷ روز آینده', '7d Receivables')}</span>
              <span className="font-semibold text-[var(--status-success)]">
                {formatToman(liquidity.receivablesDue7DaysRial)}
              </span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[var(--text-secondary)]">{tr('پرداختی ۷ روز آینده', '7d Payables')}</span>
              <span className="font-semibold text-[var(--status-danger)]">
                {formatToman(liquidity.payablesDue7DaysRial)}
              </span>
            </div>
          </div>
        </GlassCard>

        <GlassCard className="space-y-3 md:col-span-1 xl:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[var(--brand-gold)]" />
              <span>{tr('تقویم چک‌های نزدیک و برگشتی', 'Sayad Check Watchlist')}</span>
            </h3>
            <button
              type="button"
              onClick={() => onOpenPillar('finance_people', 'checks')}
              className="text-xs text-[var(--brand-primary)] hover:underline cursor-pointer"
            >
              {tr('مشاهده همه ←', 'View all →')}
            </button>
          </div>
          {bouncedChecks.length === 0 && dueChecks.length === 0 ? (
            <div className="text-xs text-[var(--status-success)]">
              {tr('هیچ چک برگشتی یا سررسید فوری ثبت نشده است.', 'No urgent or bounced checks.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
              {[...bouncedChecks, ...dueChecks].slice(0, 6).map((chk) => (
                <div key={chk.id} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {chk.partyName} · {chk.bankName}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {isEn ? chk.dueDateIso : jalaliDateLabel(chk.dueDateIso)}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="font-bold">{formatToman(chk.amountRial)}</div>
                    <div
                      className={`text-[10.5px] font-medium ${
                        chk.status === 'bounced'
                          ? 'text-[var(--status-danger)]'
                          : 'text-[var(--brand-gold)]'
                      }`}
                    >
                      {chk.status === 'bounced' ? tr('برگشتی', 'Bounced') : tr('سررسید نزدیک', 'Due soon')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </section>
    );
  }

  if (archetype === 'accountant') {
    return (
      <section
        data-testid="workspace-deck-accountant"
        aria-label={tr('داشبورد تخصصی حسابداری', 'Accounting Control Deck')}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
      >
        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{tr('کنترل دفتر کل و اسناد', 'Ledger Readiness')}</span>
          </h3>
          <div className="space-y-2 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">{tr('اسناد روزنامه ثبت‌شده', 'Journal Entries')}</span>
              <span className="font-bold">{fmtNum(workspace.journalEntries.length)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">{tr('پیش‌نویس منتظر ثبت', 'Pending Drafts')}</span>
              <span className="font-bold text-[var(--brand-gold)]">
                {fmtNum(scopedInvoices.filter((i) => i.status === 'draft').length)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">{tr('چک‌های نیازمند پیگیری', 'Flagged Checks')}</span>
              <span className="font-bold text-[var(--status-danger)]">
                {fmtNum(bouncedChecks.length + dueChecks.length)}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenPillar('finance_people', 'accountant')}
            className="text-xs font-medium text-[var(--brand-primary)] hover:underline cursor-pointer pt-1"
          >
            {tr('باز کردن دفتر کل ←', 'Open General Ledger →')}
          </button>
        </GlassCard>

        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--status-warning)]" />
            <span>{tr('مغایرت تطبیق سه‌جانبه', '3-Way Match Exceptions')}</span>
          </h3>
          {matchIssues.length === 0 ? (
            <div className="text-xs text-[var(--status-success)]">
              {tr('مغایرتی در فاکتورهای خرید یافت نشد.', 'No 3-way match variances detected.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {matchIssues.slice(0, 4).map((iss, i) => (
                <div key={`${iss.invoiceId}_${i}`} className="py-2">
                  <div className="font-semibold truncate">{iss.invoiceNumber} · {iss.partyName}</div>
                  <div className="text-[11px] text-[var(--text-secondary)] truncate">{iss.description}</div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Wallet className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{tr('خلاصه مطالبات معوق', 'Overdue Receivables')}</span>
          </h3>
          {overdueParties.length === 0 ? (
            <div className="text-xs text-[var(--status-success)]">
              {tr('مطالبه معوقی ثبت نشده است.', 'No overdue receivables.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
              {overdueParties.slice(0, 4).map((p) => (
                <div key={p.partyId} className="py-2 flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{p.partyName}</span>
                  <span className="text-[var(--status-warning)] whitespace-nowrap">
                    {formatToman(p.netReceivableRial)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </section>
    );
  }

  if (archetype === 'sales') {
    return (
      <section
        data-testid="workspace-deck-sales"
        aria-label={tr('داشبورد تخصصی فروش', 'Sales Performance Deck')}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
      >
        <GlassCard className="space-y-2.5 xl:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>{tr('سفارش‌ها و پیش‌فاکتورهای باز', 'Open Sales Orders & Quotes')}</span>
            </h3>
            <button
              type="button"
              onClick={() => onOpenPillar('workflow', 'sales')}
              className="text-xs text-[var(--brand-primary)] hover:underline cursor-pointer"
            >
              {tr('مدیریت فروش ←', 'Open Sales →')}
            </button>
          </div>
          {openOrders.length === 0 ? (
            <div className="text-xs text-[var(--text-secondary)]">
              {tr('سفارش بازی منتظر پیگیری نیست.', 'No open quotes or drafts.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
              {openOrders.slice(0, 5).map((inv) => (
                <div key={inv.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{inv.number} · {inv.partyName}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {isEn ? inv.issueDateIso : jalaliDateLabel(inv.issueDateIso)}
                    </div>
                  </div>
                  <span className="font-bold whitespace-nowrap">{formatToman(inv.grandTotalRial)}</span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--status-warning)]" />
            <span>{tr('مشتریان نیازمند پیگیری وصول', 'Customers to Follow Up')}</span>
          </h3>
          {overdueParties.length === 0 ? (
            <div className="text-xs text-[var(--status-success)]">
              {tr('همه مشتریان خوش‌حساب و به‌روز هستند.', 'All customers are current.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
              {overdueParties.slice(0, 5).map((p) => (
                <div key={p.partyId} className="py-2 flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{p.partyName}</span>
                  <span className="text-[var(--brand-gold)] whitespace-nowrap">
                    {fmtNum(p.maxOverdueDays)} {tr('روز', 'd')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </section>
    );
  }

  if (archetype === 'buyer') {
    return (
      <section
        data-testid="workspace-deck-buyer"
        aria-label={tr('داشبورد تخصصی خرید و تدارکات', 'Procurement Deck')}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
      >
        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{tr('سفارش‌های خرید باز', 'Open Purchase Orders')}</span>
          </h3>
          {openPurchases.length === 0 ? (
            <div className="text-xs text-[var(--text-secondary)]">
              {tr('سفارش خرید بازی ثبت نشده است.', 'No open purchase orders.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
              {openPurchases.slice(0, 5).map((po) => (
                <div key={po.id} className="py-2 flex justify-between gap-2">
                  <span className="truncate font-medium">{po.number} · {po.partyName}</span>
                  <span className="font-bold whitespace-nowrap">{formatToman(po.grandTotalRial)}</span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[var(--status-danger)]" />
            <span>{tr('مغایرت قیمت خرید', '3-Way Match Variances')}</span>
          </h3>
          {matchIssues.length === 0 ? (
            <div className="text-xs text-[var(--status-success)]">
              {tr('قیمت فاکتورهای خرید با نرخ پایه هم‌خوانی دارد.', 'No price variances found.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {matchIssues.slice(0, 5).map((iss, i) => (
                <div key={`${iss.invoiceId}_${i}`} className="py-2">
                  <div className="font-semibold truncate">{iss.invoiceNumber}</div>
                  <div className="text-[11px] text-[var(--text-secondary)] truncate">{iss.description}</div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Package className="w-4 h-4 text-[var(--brand-gold)]" />
            <span>{tr('کالاهای نزدیک اتمام', 'Reorder Candidates')}</span>
          </h3>
          {lowStock.length === 0 ? (
            <div className="text-xs text-[var(--status-success)]">
              {tr('نیازی به سفارش فوری نیست.', 'No urgent reorders.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs tabular-nums">
              {lowStock.slice(0, 5).map((p) => (
                <div key={p.id} className="py-2 flex justify-between gap-2">
                  <span className="truncate font-medium">{p.name}</span>
                  <span className="text-[var(--brand-gold)] whitespace-nowrap">
                    {fmtNum(p.stockQty)} {p.unit}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </section>
    );
  }

  if (archetype === 'hr') {
    return (
      <section
        data-testid="workspace-deck-hr"
        aria-label={tr('داشبورد منابع انسانی', 'HR Operations Deck')}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
      >
        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{tr('خلاصه نیروی انسانی', 'Workforce Summary')}</span>
          </h3>
          <div className="space-y-2 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">{tr('کل پرونده‌های پرسنل', 'Total Employees')}</span>
              <span className="font-bold">{fmtNum(workspace.employees.length)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">{tr('افراد حاضر در شیفت', 'Currently on Shift')}</span>
              <span className="font-bold text-[var(--status-success)]">{fmtNum(onShiftCount)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenPillar('finance_people', 'hr_assets')}
            className="text-xs text-[var(--brand-primary)] hover:underline cursor-pointer"
          >
            {tr('باز کردن پرسنل و حقوق ←', 'Open HR & Payroll →')}
          </button>
        </GlassCard>

        <GlassCard className="space-y-2.5 md:col-span-1 xl:col-span-2">
          <h3 className="text-sm font-bold">{tr('پوشش شیفت و وضعیت تیم', 'Team Shift Coverage')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs tabular-nums">
            {activePolicies.slice(0, 6).map((pol) => {
              const onShift = pol.active && isWithinShiftWindow(pol.shift);
              return (
                <div
                  key={pol.userId}
                  className="p-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center justify-between gap-2"
                >
                  <span className="font-medium truncate">{pol.fullName}</span>
                  <span
                    className={
                      !pol.active
                        ? 'text-[var(--status-danger)]'
                        : onShift
                          ? 'text-[var(--status-success)]'
                          : 'text-[var(--text-secondary)]'
                    }
                  >
                    {!pol.active ? tr('غیرفعال', 'Inactive') : onShift ? tr('در شیفت', 'On Shift') : tr('خارج شیفت', 'Off Shift')}
                  </span>
                </div>
              );
            })}
          </div>
        </GlassCard>
      </section>
    );
  }

  if (archetype === 'support') {
    return (
      <section
        data-testid="workspace-deck-support"
        aria-label={tr('داشبورد پشتیبانی مشتریان', 'Support Queue Deck')}
        className="grid grid-cols-1 md:grid-cols-2 gap-4"
      >
        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{tr('صف تحویل‌ها و پیگیری‌های باز', 'Open Support Follow-ups')}</span>
          </h3>
          {openHandoffs.length === 0 ? (
            <div className="text-xs text-[var(--text-secondary)]">
              {tr('مورد بازی در صف پشتیبانی نیست.', 'No open support items.')}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {openHandoffs.slice(0, 5).map(({ podName, item }) => (
                <div key={item.id} className="py-2">
                  <div className="font-semibold truncate">{item.titleFa}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">{podName}</div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-2.5">
          <h3 className="text-sm font-bold">{tr('دسترسی سریع مرکز کار', 'Work Center Shortcut')}</h3>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {tr(
              'تمام ارجاع‌های مجاز شما در مرکز کار یکپارچه جمع‌آوری می‌شوند.',
              'All permitted follow-ups are collected in the unified Work Center.'
            )}
          </p>
          <button
            type="button"
            onClick={() => onOpenPillar('workflow', 'inbox')}
            className="min-h-[38px] px-4 rounded-full bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
          >
            {tr('باز کردن مرکز کار', 'Open Work Center')}
          </button>
        </GlassCard>
      </section>
    );
  }

  // CEO / Executive uses the rich executive control widgets already rendered below in TodayPulseView
  return null;
}
