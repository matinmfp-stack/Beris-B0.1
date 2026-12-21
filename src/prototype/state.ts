import { persianMatch, toPersianDigits } from '../engine/persian.ts';
import {
  computeAvailableStock,
  computeDaysOfCover,
  formatDemoToman,
  ROLE_LABELS,
} from './format.ts';
import { ROLE_DEFINITIONS } from './mockData.ts';
import type {
  AiMessage,
  ContextSelection,
  KpiId,
  PriorityLevel,
  PrototypeCustomer,
  PrototypeHubId,
  PrototypeProduct,
  PrototypeRoleId,
  PrototypeState,
  PurchaseOrderDraft,
  QuickCreateKind,
  TaskStatus,
  WorkCenterTab,
} from './types.ts';

export type PrototypeAction =
  | { type: 'SET_HUB'; hub: PrototypeHubId; workTab?: WorkCenterTab }
  | { type: 'SET_WORK_TAB'; tab: WorkCenterTab }
  | { type: 'SET_ROLE'; role: PrototypeRoleId }
  | { type: 'SET_BRANCH'; branchId: string }
  | { type: 'TOGGLE_ONLINE' }
  | { type: 'TOGGLE_DARK' }
  | { type: 'TOGGLE_SIDEBAR' }
  | { type: 'SET_COMMAND_BAR'; open: boolean }
  | { type: 'OPEN_QUICK_CREATE'; kind?: QuickCreateKind }
  | { type: 'CLOSE_QUICK_CREATE' }
  | { type: 'SET_AI_DRAWER'; open: boolean }
  | { type: 'PUSH_CONTEXT'; selection: ContextSelection; replace?: boolean }
  | { type: 'POP_CONTEXT' }
  | { type: 'CLOSE_CONTEXT' }
  | { type: 'TOGGLE_CONTEXT_EXPANDED' }
  | { type: 'CLEAR_TOAST' }
  | { type: 'SHOW_TOAST'; message: string; tone?: 'success' | 'info' | 'warning' }
  | { type: 'MARK_ALL_NOTIFICATIONS_READ' }
  | {
      type: 'DECIDE_APPROVAL';
      approvalId: string;
      decision: 'approved' | 'rejected';
      note: string;
    }
  | { type: 'SET_TASK_STATUS'; taskId: string; status: TaskStatus }
  | {
      type: 'CREATE_TASK';
      title: string;
      description?: string;
      priority: PriorityLevel;
      ownerRole?: PrototypeRoleId;
      linkedEntityType?: 'customer' | 'invoice' | 'product' | 'order' | 'approval' | 'mission';
      linkedEntityId?: string;
    }
  | {
      type: 'HANDOFF_TASK';
      taskId: string;
      receiverRole: PrototypeRoleId;
      note: string;
    }
  | {
      type: 'UPDATE_HANDOFF_STATUS';
      handoffId: string;
      status: 'accepted' | 'returned' | 'completed';
      note: string;
    }
  | {
      type: 'SET_MISSION_STATUS';
      missionId: string;
      status: 'running' | 'paused' | 'completed';
    }
  | { type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK'; openContext?: boolean }
  | { type: 'UPDATE_PO_DRAFT_QTY'; draftId: string; productId: string; qty: number }
  | { type: 'UPDATE_PO_DRAFT_NOTES'; draftId: string; notes: string }
  | { type: 'SUBMIT_PO_DRAFT_FOR_APPROVAL'; draftId: string }
  | {
      type: 'QUICK_CREATE_SUBMIT';
      kind: QuickCreateKind;
      payload: Record<string, string>;
    }
  | { type: 'ASK_AI'; prompt: string; activeContext?: ContextSelection | null };

function nowTimeLabel(): string {
  const d = new Date();
  const hh = toPersianDigits(String(d.getHours()).padStart(2, '0'));
  const mm = toPersianDigits(String(d.getMinutes()).padStart(2, '0'));
  return `${hh}:${mm}`;
}

function makeId(prefix: string, currentLength: number): string {
  return `${prefix}-${currentLength + 101 + Math.floor(Math.random() * 90)}`;
}

export function getLowStockProducts(state: PrototypeState): PrototypeProduct[] {
  return state.products.filter((p) => {
    const branchOk = state.activeBranchId === 'all' || p.branchId === state.activeBranchId;
    const avail = computeAvailableStock(p.onHand, p.reserved);
    return branchOk && avail < p.reorderPoint;
  });
}

export function getUnpaidInvoices(state: PrototypeState) {
  return state.invoices.filter((inv) => {
    const branchOk = state.activeBranchId === 'all' || inv.branchId === state.activeBranchId;
    return branchOk && inv.status !== 'paid';
  });
}

export interface ComputedKpi {
  id: KpiId;
  label: string;
  valueText: string;
  subText: string;
  formula: string;
  tone: 'success' | 'warning' | 'danger' | 'brand' | 'neutral';
  details: Array<{ label: string; value: string; entity?: { kind: 'invoice' | 'product' | 'approval'; id: string } }>;
}

export function computeLiveKpis(state: PrototypeState): ComputedKpi[] {
  const branchMatch = (branchId: string) =>
    state.activeBranchId === 'all' || branchId === state.activeBranchId;

  const paidFromInvoices = state.invoices
    .filter((i) => branchMatch(i.branchId))
    .reduce((sum, i) => sum + i.paidToman, 0);
  const totalExpenses = state.expenses
    .filter((e) => branchMatch(e.branchId))
    .reduce((sum, e) => sum + e.amountToman, 0);
  const cashToman = state.baseCashToman + paidFromInvoices - totalExpenses;

  const unpaid = getUnpaidInvoices(state);
  const receivablesToman = unpaid.reduce((sum, i) => sum + Math.max(0, i.totalToman - i.paidToman), 0);
  const overdueCount = unpaid.filter((i) => i.status === 'overdue').length;

  const lowStock = getLowStockProducts(state);
  const pendingApprovals = state.approvals.filter(
    (a) => a.status === 'pending' && branchMatch(a.branchId)
  );
  const highPriorityApprovals = pendingApprovals.filter((a) => a.priority === 'high').length;

  return [
    {
      id: 'cash',
      label: 'موجودی نقد نمایشی',
      valueText: formatDemoToman(cashToman),
      subText: `پس از کسر ${toPersianDigits(state.expenses.filter((e) => branchMatch(e.branchId)).length)} هزینه ثبت‌شده`,
      formula: 'مانده پایه نمایشی + مبالغ دریافت‌شده از فاکتورها − هزینه‌های ثبت‌شده',
      tone: 'brand',
      details: [
        { label: 'مانده پایه نمایشی', value: formatDemoToman(state.baseCashToman) },
        { label: 'مجموع دریافت‌های فاکتور', value: `+${formatDemoToman(paidFromInvoices)}` },
        { label: 'مجموع هزینه‌های ثبت‌شده', value: `−${formatDemoToman(totalExpenses)}` },
      ],
    },
    {
      id: 'receivables',
      label: 'مطالبات باز مشتریان',
      valueText: formatDemoToman(receivablesToman),
      subText: `${toPersianDigits(unpaid.length)} فاکتور باز · ${toPersianDigits(overdueCount)} معوق`,
      formula: 'جمع (مبلغ کل − مبلغ پرداخت‌شده) تمام فاکتورهای تسویه‌نشده',
      tone: overdueCount > 0 ? 'danger' : 'warning',
      details: unpaid.map((inv) => {
        const cust = state.customers.find((c) => c.id === inv.customerId);
        return {
          label: `${inv.id} · ${cust?.name ?? inv.customerId}`,
          value: formatDemoToman(inv.totalToman - inv.paidToman),
          entity: { kind: 'invoice' as const, id: inv.id },
        };
      }),
    },
    {
      id: 'low_stock',
      label: 'کالاهای زیر نقطه سفارش',
      valueText: `${toPersianDigits(lowStock.length)} قلم`,
      subText: lowStock.length > 0 ? 'نیازمند بررسی تدارکات و پیش‌نویس خرید' : 'تمام موجودی‌ها در سطح ایمن',
      formula: 'کالاهایی که (موجودی فعلی − رزروشده) کمتر از نقطه سفارش آن‌هاست',
      tone: lowStock.length >= 3 ? 'warning' : 'success',
      details: lowStock.map((p) => {
        const avail = computeAvailableStock(p.onHand, p.reserved);
        const days = computeDaysOfCover(avail, p.avgDailySales);
        return {
          label: `${p.id} · ${p.name}`,
          value: `${toPersianDigits(avail)} ${p.unit} (${toPersianDigits(days)} روز)`,
          entity: { kind: 'product' as const, id: p.id },
        };
      }),
    },
    {
      id: 'pending_approvals',
      label: 'در انتظار تأیید',
      valueText: `${toPersianDigits(pendingApprovals.length)} مورد`,
      subText:
        highPriorityApprovals > 0
          ? `${toPersianDigits(highPriorityApprovals)} مورد با اولویت بالا`
          : 'مورد فوری وجود ندارد',
      formula: 'تعداد درخواست‌های خرید، پرداخت، تخفیف، سند و اقدام AI با وضعیت در انتظار تصمیم',
      tone: highPriorityApprovals > 0 ? 'warning' : 'neutral',
      details: pendingApprovals.map((a) => ({
        label: `${a.id} · ${a.title}`,
        value: a.amountToman ? formatDemoToman(a.amountToman) : 'بدون مبلغ',
        entity: { kind: 'approval' as const, id: a.id },
      })),
    },
  ];
}

export function buildLowStockPoDraft(state: PrototypeState): PurchaseOrderDraft {
  const lowProducts = getLowStockProducts(state);
  const lines = lowProducts.map((p) => {
    const avail = computeAvailableStock(p.onHand, p.reserved);
    const days = computeDaysOfCover(avail, p.avgDailySales);
    const deficit = Math.max(10, Math.ceil(p.reorderPoint * 1.4 - avail - p.inTransit));
    return {
      productId: p.id,
      sku: p.sku,
      productName: p.name,
      availableQty: avail,
      daysOfCover: days,
      reorderPoint: p.reorderPoint,
      suggestedQty: deficit,
      unitCostToman: p.unitCostToman,
      supplierName: p.supplierName,
    };
  });

  return {
    id: `POD-${state.poDrafts.length + 1}`,
    title: 'پیش‌نویس سفارش خرید کالاهای کم‌موجودی',
    reason: `${toPersianDigits(lines.length)} کالا پایین‌تر از نقطه سفارش قرار دارند (بر اساس داده‌های نمایشی).`,
    createdAt: `امروز · ${nowTimeLabel()}`,
    lines,
    notes: 'این پیش‌نویس به‌صورت خودکار ثبت نهایی نمی‌شود و نیازمند بازبینی تعداد و تأیید انسانی است.',
  };
}

export function simulateAiResponse(
  state: PrototypeState,
  prompt: string,
  activeContext?: ContextSelection | null
): { message: AiMessage; openDraft?: boolean; openUnpaidContext?: boolean } {
  const normalized = prompt.trim();
  const isUnpaidQuery =
    persianMatch(normalized, 'پرداخت نشده') ||
    persianMatch(normalized, 'معوق') ||
    persianMatch(normalized, 'فاکتور') ||
    persianMatch(normalized, 'مطالبات');

  const isDraftPoQuery =
    persianMatch(normalized, 'پیش نویس') ||
    persianMatch(normalized, 'سفارش خرید') ||
    persianMatch(normalized, 'کم موجود') ||
    persianMatch(normalized, 'خرید');

  const isDaysOfCoverQuery =
    persianMatch(normalized, 'چند روز') ||
    persianMatch(normalized, 'موجودی') ||
    persianMatch(normalized, 'کفاف') ||
    persianMatch(normalized, 'پوشش');

  const isAmbiguous = normalized.length < 10 && !isUnpaidQuery && !isDraftPoQuery && !isDaysOfCoverQuery;

  if (isAmbiguous) {
    return {
      message: {
        id: `MSG-${Date.now()}`,
        role: 'assistant',
        text: 'درخواست شما کمی کلی است. لطفاً مشخص کنید کدام مورد را بررسی کنم؟',
        timestamp: nowTimeLabel(),
        clarifyingQuestion:
          'آیا منظور شما فهرست فاکتورهای پرداخت‌نشده مشتریان است، بررسی روزهای پوشش موجودی یک کالا، یا آماده‌سازی پیش‌نویس سفارش خرید؟',
      },
    };
  }

  if (isDraftPoQuery) {
    const low = getLowStockProducts(state);
    const totalEst = low.reduce((sum, p) => {
      const avail = computeAvailableStock(p.onHand, p.reserved);
      const qty = Math.max(10, Math.ceil(p.reorderPoint * 1.4 - avail - p.inTransit));
      return sum + qty * p.unitCostToman;
    }, 0);
    return {
      openDraft: true,
      message: {
        id: `MSG-${Date.now()}`,
        role: 'assistant',
        text: `پیش‌نویس سفارش خرید برای ${toPersianDigits(low.length)} کالای زیر نقطه سفارش آماده شد. برآورد اولیه حدود ${formatDemoToman(totalEst)} است. هیچ سفارشی به‌صورت خودکار ثبت نشد؛ لطفاً مقادیر را در پنل کناری بررسی و در صورت تأیید به صف تأییدیه‌ها ارسال کنید.`,
        timestamp: nowTimeLabel(),
        sources: low.map((p) => `${p.id} · ${p.name}`),
        actionButton: {
          label: 'مشاهده و ویرایش پیش‌نویس',
          kind: 'prepare_po_draft',
        },
      },
    };
  }

  if (isDaysOfCoverQuery) {
    const productFromContext =
      activeContext?.kind === 'product'
        ? state.products.find((p) => p.id === activeContext.id)
        : undefined;
    const matched =
      productFromContext ??
      state.products.find((p) => persianMatch(p.name, normalized) || persianMatch(p.sku, normalized)) ??
      getLowStockProducts(state)[0];

    if (!matched) {
      return {
        message: {
          id: `MSG-${Date.now()}`,
          role: 'assistant',
          text: 'کالای کم‌موجودی در شعبه انتخاب‌شده یافت نشد. می‌توانید نام یا کد کالای مشخصی را بپرسید.',
          timestamp: nowTimeLabel(),
          sources: ['موجودی نمایشی انبارها'],
        },
      };
    }

    const avail = computeAvailableStock(matched.onHand, matched.reserved);
    const days = computeDaysOfCover(avail, matched.avgDailySales);
    return {
      message: {
        id: `MSG-${Date.now()}`,
        role: 'assistant',
        text: `برای «${matched.name}» (${matched.id})، از ${toPersianDigits(matched.onHand)} ${matched.unit} موجودی فیزیکی، ${toPersianDigits(matched.reserved)} ${matched.unit} رزرو سفارش‌هاست و ${toPersianDigits(avail)} ${matched.unit} قابل فروش است. با میانگین فروش روزانه ${toPersianDigits(matched.avgDailySales)} ${matched.unit}، این موجودی حدود ${toPersianDigits(days)} روز کفاف می‌دهد${matched.inTransit > 0 ? ` (همچنین ${toPersianDigits(matched.inTransit)} ${matched.unit} در راه است)` : ''}.`,
        timestamp: nowTimeLabel(),
        sources: [
          `موجودی کالا ${matched.id} (داده نمایشی)`,
          `میانگین فروش روزانه فرضی: ${toPersianDigits(matched.avgDailySales)} ${matched.unit}`,
        ],
        actionButton:
          avail < matched.reorderPoint
            ? { label: 'تهیه پیش‌نویس سفارش خرید', kind: 'prepare_po_draft' }
            : undefined,
      },
    };
  }

  if (isUnpaidQuery) {
    const unpaid = getUnpaidInvoices(state);
    const total = unpaid.reduce((sum, i) => sum + (i.totalToman - i.paidToman), 0);
    const lines = unpaid.map((inv) => {
      const cust = state.customers.find((c) => c.id === inv.customerId)?.name ?? inv.customerId;
      return `${inv.id} (${cust}): ${formatDemoToman(inv.totalToman - inv.paidToman)}`;
    });
    return {
      openUnpaidContext: true,
      message: {
        id: `MSG-${Date.now()}`,
        role: 'assistant',
        text: `در حال حاضر ${toPersianDigits(unpaid.length)} فاکتور پرداخت‌نشده یا تسویه جزئی به جمع مانده ${formatDemoToman(total)} وجود دارد:\n${lines.join('\n')}`,
        timestamp: nowTimeLabel(),
        sources: unpaid.map((i) => `${i.id} · وضعیت: ${i.status === 'overdue' ? 'معوق' : 'پرداخت‌نشده'}`),
        actionButton: {
          label: 'باز کردن لیست تأییدیه‌های وصول',
          kind: 'open_approvals',
        },
      },
    };
  }

  const pendingApprovals = state.approvals.filter((a) => a.status === 'pending').length;
  const lowCount = getLowStockProducts(state).length;
  return {
    message: {
      id: `MSG-${Date.now()}`,
      role: 'assistant',
      text: `بر اساس داده‌های نمایشی فعلی: ${toPersianDigits(pendingApprovals)} درخواست منتظر تأیید، ${toPersianDigits(lowCount)} کالای زیر نقطه سفارش، و ${toPersianDigits(getUnpaidInvoices(state).length)} فاکتور باز وجود دارد. برای پاسخ دقیق‌تر می‌توانید روی یکی از پرونده‌ها کلیک کنید یا بپرسید: «فاکتورهای پرداخت‌نشده مشتریان را نشان بده».`,
      timestamp: nowTimeLabel(),
      sources: ['وضعیت لحظه‌ای حافظه محلی Prototype'],
      clarifyingQuestion: 'آیا مایلید روی مطالبات معوق تمرکز کنیم یا سفارش خرید کالاهای کم‌موجودی؟',
    },
  };
}

function canRoleAccessPrototypeHub(role: PrototypeRoleId, hub: PrototypeHubId): boolean {
  if (hub === 'system_admin') return role === 'owner';
  if (hub === 'ai_workforce') return role === 'owner' || role === 'procurement';
  if (hub === 'intelligence') return role === 'owner' || role === 'accountant' || role === 'procurement';
  return true;
}

export function prototypeReducer(
  state: PrototypeState,
  action: PrototypeAction
): PrototypeState {
  switch (action.type) {
    case 'SET_HUB':
      if (!canRoleAccessPrototypeHub(state.activeRole, action.hub)) {
        return {
          ...state,
          activeHub: 'home',
          commandBarOpen: false,
          toast: {
            id: `T-${Date.now()}`,
            message: 'این بخش برای نقش فعال در دسترس نیست.',
            tone: 'warning',
          },
        };
      }
      return {
        ...state,
        activeHub: action.hub,
        activeWorkTab: action.workTab ?? state.activeWorkTab,
        commandBarOpen: false,
      };

    case 'SET_WORK_TAB':
      return { ...state, activeHub: 'work_center', activeWorkTab: action.tab };

    case 'SET_ROLE':
      return {
        ...state,
        activeRole: action.role,
        activeHub: canRoleAccessPrototypeHub(action.role, state.activeHub) ? state.activeHub : 'home',
        commandBarOpen: false,
        quickCreateOpen: false,
        aiDrawerOpen: false,
        toast: {
          id: `T-${Date.now()}`,
          message: `نمایش محیط با نقش «${ROLE_LABELS[action.role]}» به‌روزرسانی شد (داده نمایشی).`,
          tone: 'info',
        },
      };

    case 'SET_BRANCH':
      return { ...state, activeBranchId: action.branchId };

    case 'TOGGLE_ONLINE':
      return {
        ...state,
        isOnline: !state.isOnline,
        toast: {
          id: `T-${Date.now()}`,
          message: !state.isOnline
            ? 'حالت آنلاین نمایشی فعال شد.'
            : 'حالت آفلاین نمایشی شبیه‌سازی شد — تغییرات در حافظه محلی باقی می‌مانند.',
          tone: 'info',
        },
      };

    case 'TOGGLE_DARK':
      return { ...state, isDark: !state.isDark };

    case 'TOGGLE_SIDEBAR':
      return { ...state, sidebarCollapsed: !state.sidebarCollapsed };

    case 'SET_COMMAND_BAR':
      return { ...state, commandBarOpen: action.open };

    case 'OPEN_QUICK_CREATE': {
      const defaultKind = ROLE_DEFINITIONS[state.activeRole].primaryQuickCreates[0] ?? 'task';
      return {
        ...state,
        quickCreateOpen: true,
        quickCreateKind: action.kind ?? defaultKind,
        commandBarOpen: false,
      };
    }

    case 'CLOSE_QUICK_CREATE':
      return { ...state, quickCreateOpen: false };

    case 'SET_AI_DRAWER':
      return { ...state, aiDrawerOpen: action.open };

    case 'PUSH_CONTEXT':
      return {
        ...state,
        contextStack: action.replace
          ? [action.selection]
          : [...state.contextStack, action.selection],
      };

    case 'POP_CONTEXT':
      return {
        ...state,
        contextStack: state.contextStack.slice(0, -1),
        contextExpanded: state.contextStack.length <= 1 ? false : state.contextExpanded,
      };

    case 'CLOSE_CONTEXT':
      return { ...state, contextStack: [], contextExpanded: false };

    case 'TOGGLE_CONTEXT_EXPANDED':
      return { ...state, contextExpanded: !state.contextExpanded };

    case 'CLEAR_TOAST':
      return { ...state, toast: null };

    case 'SHOW_TOAST':
      return {
        ...state,
        toast: { id: `T-${Date.now()}`, message: action.message, tone: action.tone ?? 'info' },
      };

    case 'MARK_ALL_NOTIFICATIONS_READ':
      return {
        ...state,
        notifications: state.notifications.map((n) => ({ ...n, read: true })),
      };

    case 'DECIDE_APPROVAL': {
      const note = action.note.trim();
      if (action.decision === 'rejected' && !note) {
        return {
          ...state,
          toast: {
            id: `T-${Date.now()}`,
            message: 'برای رد کردن درخواست، ثبت دلیل الزامی است.',
            tone: 'warning',
          },
        };
      }
      const actor = ROLE_DEFINITIONS[state.activeRole].personName;
      const target = state.approvals.find((a) => a.id === action.approvalId);
      if (!target) return state;

      const updatedApprovals = state.approvals.map((a) =>
        a.id === action.approvalId
          ? {
              ...a,
              status: action.decision,
              decisionNote: note || 'تأیید بدون توضیح اضافی در نسخه نمایشی',
              decidedBy: actor,
              decidedAt: `امروز · ${nowTimeLabel()}`,
            }
          : a
      );

      // Update linked mission if APR-505 / ai_action
      const updatedMissions = state.missions.map((m) => {
        if (target.linkedEntityId && m.linkedEntityIds.includes(target.linkedEntityId) && target.category === 'ai_action') {
          return {
            ...m,
            status: action.decision === 'approved' ? ('completed' as const) : ('paused' as const),
            outputSummary:
              action.decision === 'approved'
                ? 'اقدام حساس توسط کاربر تأیید شد (شبیه‌سازی‌شده؛ پیامی به بیرون ارسال نشد).'
                : `اقدام حساس توسط ${actor} رد شد: ${note}`,
            steps: m.steps.map((s) =>
              s.status === 'waiting_approval'
                ? {
                    ...s,
                    status: action.decision === 'approved' ? ('done' as const) : ('error' as const),
                    detail: action.decision === 'approved' ? 'تأیید انسانی ثبت شد (داده نمایشی).' : `رد شد: ${note}`,
                    timestamp: nowTimeLabel(),
                  }
                : s
            ),
          };
        }
        return m;
      });

      return {
        ...state,
        approvals: updatedApprovals,
        missions: updatedMissions,
        activities: [
          {
            id: `ACT-${Date.now()}`,
            actor,
            action: action.decision === 'approved' ? 'درخواست را تأیید کرد' : 'درخواست را رد کرد',
            targetLabel: `${target.id} · ${target.title}`,
            timestamp: nowTimeLabel(),
            branchId: target.branchId,
            linkedEntityType: 'approval',
            linkedEntityId: target.id,
          },
          ...state.activities,
        ],
        toast: {
          id: `T-${Date.now()}`,
          message:
            action.decision === 'approved'
              ? `درخواست ${target.id} در محیط نمایشی تأیید شد.`
              : `درخواست ${target.id} با ذکر دلیل رد شد.`,
          tone: action.decision === 'approved' ? 'success' : 'info',
        },
      };
    }

    case 'SET_TASK_STATUS': {
      const target = state.tasks.find((t) => t.id === action.taskId);
      if (!target) return state;
      return {
        ...state,
        tasks: state.tasks.map((t) => (t.id === action.taskId ? { ...t, status: action.status } : t)),
        activities: [
          {
            id: `ACT-${Date.now()}`,
            actor: ROLE_DEFINITIONS[state.activeRole].personName,
            action: action.status === 'done' ? 'وظیفه را انجام‌شده علامت زد' : 'وضعیت وظیفه را تغییر داد',
            targetLabel: `${target.id} · ${target.title}`,
            timestamp: nowTimeLabel(),
            branchId: target.branchId,
            linkedEntityType: 'task',
            linkedEntityId: target.id,
          },
          ...state.activities,
        ],
        toast: {
          id: `T-${Date.now()}`,
          message: `وضعیت ${target.id} به‌روزرسانی شد.`,
          tone: 'success',
        },
      };
    }

    case 'CREATE_TASK': {
      const title = action.title.trim();
      if (!title) return state;
      const role = action.ownerRole ?? state.activeRole;
      const owner = ROLE_DEFINITIONS[role];
      const newTask = {
        id: makeId('TSK', state.tasks.length + 600),
        title,
        description: action.description?.trim() || 'وظیفه ثبت‌شده در نسخه نمایشی تعاملی.',
        status: 'today' as TaskStatus,
        priority: action.priority,
        dueLabel: 'امروز',
        ownerName: owner.personName,
        ownerRole: role,
        branchId: state.activeBranchId === 'all' ? 'BR-TEH' : state.activeBranchId,
        linkedEntityType: action.linkedEntityType,
        linkedEntityId: action.linkedEntityId,
        sourceLabel: 'ایجاد مستقیم کاربر',
      };
      return {
        ...state,
        tasks: [newTask, ...state.tasks],
        activities: [
          {
            id: `ACT-${Date.now()}`,
            actor: ROLE_DEFINITIONS[state.activeRole].personName,
            action: 'وظیفه جدید ایجاد کرد',
            targetLabel: `${newTask.id} · ${newTask.title}`,
            timestamp: nowTimeLabel(),
            branchId: newTask.branchId,
            linkedEntityType: 'task',
            linkedEntityId: newTask.id,
          },
          ...state.activities,
        ],
        toast: {
          id: `T-${Date.now()}`,
          message: `وظیفه ${newTask.id} در حافظه محلی ثبت شد.`,
          tone: 'success',
        },
      };
    }

    case 'HANDOFF_TASK': {
      const task = state.tasks.find((t) => t.id === action.taskId);
      if (!task) return state;
      const sender = ROLE_DEFINITIONS[state.activeRole];
      const receiver = ROLE_DEFINITIONS[action.receiverRole];
      const newHandoff = {
        id: makeId('HND', state.handoffs.length + 800),
        senderName: sender.personName,
        senderRole: state.activeRole,
        receiverName: receiver.personName,
        receiverRole: action.receiverRole,
        ownerName: receiver.personName,
        subject: `ارجاع وظیفه: ${task.title}`,
        summary: action.note.trim() || task.description,
        priority: task.priority,
        deadlineLabel: task.dueLabel,
        status: 'awaiting_acceptance' as const,
        branchId: task.branchId,
        linkedDocIds: [task.id, ...(task.linkedEntityId ? [task.linkedEntityId] : [])],
        linkedEntityType: 'task' as const,
        linkedEntityId: task.id,
        history: [
          {
            id: `HH-${Date.now()}`,
            actor: sender.personName,
            action: 'ارجاع از وظیفه',
            note: action.note.trim() || 'جهت ادامه پیگیری ارجاع شد.',
            timestamp: `امروز · ${nowTimeLabel()}`,
          },
        ],
      };
      return {
        ...state,
        handoffs: [newHandoff, ...state.handoffs],
        tasks: state.tasks.map((t) =>
          t.id === task.id
            ? { ...t, ownerName: receiver.personName, ownerRole: action.receiverRole }
            : t
        ),
        activities: [
          {
            id: `ACT-${Date.now()}`,
            actor: sender.personName,
            action: `وظیفه را به ${receiver.personName} ارجاع داد`,
            targetLabel: `${newHandoff.id} · ${task.title}`,
            timestamp: nowTimeLabel(),
            branchId: task.branchId,
            linkedEntityType: 'handoff',
            linkedEntityId: newHandoff.id,
          },
          ...state.activities,
        ],
        toast: {
          id: `T-${Date.now()}`,
          message: `ارجاع ${newHandoff.id} به «${receiver.titleFa}» ارسال شد.`,
          tone: 'success',
        },
      };
    }

    case 'UPDATE_HANDOFF_STATUS': {
      const actor = ROLE_DEFINITIONS[state.activeRole].personName;
      const target = state.handoffs.find((h) => h.id === action.handoffId);
      if (!target) return state;
      const label =
        action.status === 'accepted'
          ? 'پذیرش ارجاع'
          : action.status === 'completed'
            ? 'تکمیل ارجاع'
            : 'برگشت جهت اصلاح';
      return {
        ...state,
        handoffs: state.handoffs.map((h) =>
          h.id === action.handoffId
            ? {
                ...h,
                status: action.status,
                history: [
                  ...h.history,
                  {
                    id: `HH-${Date.now()}`,
                    actor,
                    action: label,
                    note: action.note.trim() || label,
                    timestamp: `امروز · ${nowTimeLabel()}`,
                  },
                ],
              }
            : h
        ),
        toast: {
          id: `T-${Date.now()}`,
          message: `${label} برای ${target.id} ثبت شد.`,
          tone: 'success',
        },
      };
    }

    case 'SET_MISSION_STATUS':
      return {
        ...state,
        missions: state.missions.map((m) =>
          m.id === action.missionId ? { ...m, status: action.status } : m
        ),
        toast: {
          id: `T-${Date.now()}`,
          message: `وضعیت مأموریت ${action.missionId} تغییر کرد.`,
          tone: 'info',
        },
      };

    case 'CREATE_PO_DRAFT_FOR_LOW_STOCK': {
      const draft = buildLowStockPoDraft(state);
      return {
        ...state,
        poDrafts: [draft, ...state.poDrafts],
        commandBarOpen: false,
        contextStack:
          action.openContext === false
            ? state.contextStack
            : [...state.contextStack, { kind: 'po_draft', draftId: draft.id }],
        toast: {
          id: `T-${Date.now()}`,
          message: 'پیش‌نویس سفارش خرید آماده شد — منتظر بررسی و تأیید شما.',
          tone: 'info',
        },
      };
    }

    case 'UPDATE_PO_DRAFT_QTY':
      return {
        ...state,
        poDrafts: state.poDrafts.map((d) =>
          d.id === action.draftId
            ? {
                ...d,
                lines: d.lines.map((l) =>
                  l.productId === action.productId
                    ? { ...l, suggestedQty: Math.max(0, action.qty) }
                    : l
                ),
              }
            : d
        ),
      };

    case 'UPDATE_PO_DRAFT_NOTES':
      return {
        ...state,
        poDrafts: state.poDrafts.map((d) =>
          d.id === action.draftId ? { ...d, notes: action.notes } : d
        ),
      };

    case 'SUBMIT_PO_DRAFT_FOR_APPROVAL': {
      const draft = state.poDrafts.find((d) => d.id === action.draftId);
      if (!draft || draft.submittedApprovalId) return state;
      const totalAmount = draft.lines.reduce(
        (sum, l) => sum + l.suggestedQty * l.unitCostToman,
        0
      );
      const approvalId = makeId('APR', state.approvals.length + 500);
      const actor = ROLE_DEFINITIONS[state.activeRole].personName;
      const newApproval = {
        id: approvalId,
        category: 'purchase' as const,
        title: `تأیید پیش‌نویس خرید (${toPersianDigits(draft.lines.length)} قلم کم‌موجودی)`,
        description: draft.notes || draft.reason,
        requestedBy: actor,
        requestedRole: state.activeRole,
        approverRoles: ['owner', 'procurement'] as PrototypeRoleId[],
        amountToman: totalAmount,
        priority: 'high' as const,
        status: 'pending' as const,
        createdAt: `امروز · ${nowTimeLabel()}`,
        branchId: state.activeBranchId === 'all' ? 'BR-TEH' : state.activeBranchId,
        linkedEntityType: 'product' as const,
        linkedEntityId: draft.lines[0]?.productId,
        impactSummary: `تکمیل موجودی ${draft.lines.map((l) => `${l.productName} (${toPersianDigits(l.suggestedQty)})`).join('، ')}.`,
      };
      return {
        ...state,
        poDrafts: state.poDrafts.map((d) =>
          d.id === draft.id ? { ...d, submittedApprovalId: approvalId } : d
        ),
        approvals: [newApproval, ...state.approvals],
        activities: [
          {
            id: `ACT-${Date.now()}`,
            actor,
            action: 'پیش‌نویس سفارش خرید را برای تأیید ارسال کرد',
            targetLabel: `${approvalId} · ${formatDemoToman(totalAmount)}`,
            timestamp: nowTimeLabel(),
            branchId: newApproval.branchId,
            linkedEntityType: 'approval',
            linkedEntityId: approvalId,
          },
          ...state.activities,
        ],
        toast: {
          id: `T-${Date.now()}`,
          message: `درخواست تأیید ${approvalId} ایجاد شد (ثبت نهایی انجام نشده).`,
          tone: 'success',
        },
      };
    }

    case 'QUICK_CREATE_SUBMIT': {
      const p = action.payload;
      const actor = ROLE_DEFINITIONS[state.activeRole].personName;
      const branchId = state.activeBranchId === 'all' ? 'BR-TEH' : state.activeBranchId;

      if (action.kind === 'expense') {
        const amount = Math.max(0, Number(String(p.amount || '0').replace(/[^\d]/g, '')) || 0);
        const newExp = {
          id: makeId('EXP', state.expenses.length + 100),
          title: p.title?.trim() || 'هزینه عملیاتی جدید',
          category: p.category?.trim() || 'عمومی',
          amountToman: amount,
          date: 'امروز (نمایشی)',
          branchId,
          createdByRole: state.activeRole,
          notes: p.notes?.trim() || 'ثبت‌شده از ایجاد سریع در حافظه محلی.',
        };
        return {
          ...state,
          quickCreateOpen: false,
          expenses: [newExp, ...state.expenses],
          activities: [
            {
              id: `ACT-${Date.now()}`,
              actor,
              action: 'هزینه نمایشی ثبت کرد',
              targetLabel: `${newExp.id} · ${newExp.title} (${formatDemoToman(amount)})`,
              timestamp: nowTimeLabel(),
              branchId,
            },
            ...state.activities,
          ],
          toast: {
            id: `T-${Date.now()}`,
            message: `هزینه «${newExp.title}» (${formatDemoToman(amount)}) در داده‌های نمایشی ثبت شد.`,
            tone: 'success',
          },
        };
      }

      if (action.kind === 'task') {
        const title = p.title?.trim() || 'وظیفه جدید';
        const priority = (p.priority as PriorityLevel) || 'medium';
        const next = prototypeReducer(state, {
          type: 'CREATE_TASK',
          title,
          description: p.notes,
          priority,
        });
        return { ...next, quickCreateOpen: false };
      }

      if (action.kind === 'customer') {
        const newCust: PrototypeCustomer = {
          id: makeId('CUST', state.customers.length + 100),
          name: p.title?.trim() || 'مشتری جدید نمایشی',
          contactName: p.contact?.trim() || 'رابط نامشخص',
          phone: p.phone?.trim() || '0912-000-0000',
          city: p.city?.trim() || 'تهران',
          segment: 'wholesale',
          branchId,
          creditLimitToman: 50_000_000,
          balanceToman: 0,
          lastOrderDate: 'امروز',
          notes: p.notes?.trim() || 'افزوده‌شده از ایجاد سریع (نمایشی).',
        };
        return {
          ...state,
          quickCreateOpen: false,
          customers: [newCust, ...state.customers],
          contextStack: [...state.contextStack, { kind: 'customer', id: newCust.id }],
          toast: {
            id: `T-${Date.now()}`,
            message: `مشتری ${newCust.id} (${newCust.name}) افزوده شد.`,
            tone: 'success',
          },
        };
      }

      if (action.kind === 'product') {
        const price = Math.max(0, Number(String(p.amount || '0').replace(/[^\d]/g, '')) || 0);
        const qty = Math.max(0, Number(String(p.qty || '20').replace(/[^\d]/g, '')) || 20);
        const newProd: PrototypeProduct = {
          id: makeId('PRD', state.products.length + 200),
          sku: p.sku?.trim() || `NEW-${state.products.length + 1}`,
          name: p.title?.trim() || 'کالای جدید نمایشی',
          category: p.category?.trim() || 'عمومی',
          branchId,
          unit: 'عدد',
          onHand: qty,
          reserved: 0,
          inTransit: 0,
          reorderPoint: 15,
          avgDailySales: 2,
          unitCostToman: Math.round(price * 0.8),
          salePriceToman: price,
          supplierName: p.contact?.trim() || 'تأمین‌کننده نمایشی',
        };
        return {
          ...state,
          quickCreateOpen: false,
          products: [newProd, ...state.products],
          contextStack: [...state.contextStack, { kind: 'product', id: newProd.id }],
          toast: {
            id: `T-${Date.now()}`,
            message: `کالای ${newProd.id} به فهرست نمایشی اضافه شد.`,
            tone: 'success',
          },
        };
      }

      if (action.kind === 'receipt') {
        const amount = Math.max(0, Number(String(p.amount || '0').replace(/[^\d]/g, '')) || 0);
        const invId = p.invoiceId || getUnpaidInvoices(state)[0]?.id;
        const targetInv = state.invoices.find((i) => i.id === invId);
        if (!targetInv) {
          return {
            ...state,
            quickCreateOpen: false,
            toast: { id: `T-${Date.now()}`, message: 'فاکتور بازی برای ثبت دریافت یافت نشد.', tone: 'warning' },
          };
        }
        const applied = Math.min(amount || targetInv.totalToman - targetInv.paidToman, targetInv.totalToman - targetInv.paidToman);
        const nextPaid = targetInv.paidToman + applied;
        const nextStatus = nextPaid >= targetInv.totalToman ? ('paid' as const) : ('partial' as const);
        return {
          ...state,
          quickCreateOpen: false,
          invoices: state.invoices.map((i) =>
            i.id === targetInv.id ? { ...i, paidToman: nextPaid, status: nextStatus } : i
          ),
          customers: state.customers.map((c) =>
            c.id === targetInv.customerId
              ? { ...c, balanceToman: Math.max(0, c.balanceToman - applied) }
              : c
          ),
          activities: [
            {
              id: `ACT-${Date.now()}`,
              actor,
              action: 'دریافت وجه نمایشی ثبت کرد',
              targetLabel: `${targetInv.id} · ${formatDemoToman(applied)}`,
              timestamp: nowTimeLabel(),
              branchId: targetInv.branchId,
              linkedEntityType: 'invoice',
              linkedEntityId: targetInv.id,
            },
            ...state.activities,
          ],
          toast: {
            id: `T-${Date.now()}`,
            message: `دریافت ${formatDemoToman(applied)} برای ${targetInv.id} ثبت شد (نمایشی).`,
            tone: 'success',
          },
        };
      }

      if (action.kind === 'purchase') {
        const amount = Math.max(0, Number(String(p.amount || '0').replace(/[^\d]/g, '')) || 0);
        const newApproval = {
          id: makeId('APR', state.approvals.length + 500),
          category: 'purchase' as const,
          title: p.title?.trim() || 'درخواست خرید جدید',
          description: p.notes?.trim() || 'ایجادشده از منوی ایجاد سریع (نیازمند تأیید مدیر).',
          requestedBy: actor,
          requestedRole: state.activeRole,
          approverRoles: ['owner', 'procurement'] as PrototypeRoleId[],
          amountToman: amount,
          priority: 'medium' as const,
          status: 'pending' as const,
          createdAt: `امروز · ${nowTimeLabel()}`,
          branchId,
          impactSummary: 'در صف تأییدیه‌های مرکز کار قرار گرفت.',
        };
        return {
          ...state,
          quickCreateOpen: false,
          approvals: [newApproval, ...state.approvals],
          toast: {
            id: `T-${Date.now()}`,
            message: `درخواست خرید ${newApproval.id} به صف تأییدیه‌ها اضافه شد.`,
            tone: 'success',
          },
        };
      }

      if (action.kind === 'document') {
        const newDoc = {
          id: makeId('DOC', state.documents.length + 20),
          title: p.title?.trim() || 'سند جدید نمایشی',
          docType: 'invoice_scan' as const,
          date: 'امروز',
          branchId,
          summary: p.notes?.trim() || 'سند نمایشی پیوست‌شده به پرونده محلی.',
        };
        return {
          ...state,
          quickCreateOpen: false,
          documents: [newDoc, ...state.documents],
          toast: {
            id: `T-${Date.now()}`,
            message: `سند ${newDoc.id} در حافظه نمایشی ذخیره شد.`,
            tone: 'success',
          },
        };
      }

      // sale
      const customerId = p.customerId || state.customers[0]?.id;
      const amount = Math.max(0, Number(String(p.amount || '0').replace(/[^\d]/g, '')) || 5_000_000);
      const newOrder = {
        id: makeId('ORD', state.orders.length + 300),
        customerId,
        branchId,
        date: 'امروز',
        status: 'confirmed' as const,
        totalToman: amount,
        lines: [],
      };
      const newInvoice = {
        id: makeId('INV', state.invoices.length + 400),
        orderId: newOrder.id,
        customerId,
        branchId,
        issueDate: 'امروز',
        dueDate: '۱۵ روز دیگر',
        totalToman: amount,
        paidToman: 0,
        status: 'unpaid' as const,
        notes: p.notes?.trim() || p.title?.trim() || 'فاکتور فروش نمایشی جدید.',
      };
      return {
        ...state,
        quickCreateOpen: false,
        orders: [newOrder, ...state.orders],
        invoices: [newInvoice, ...state.invoices],
        customers: state.customers.map((c) =>
          c.id === customerId ? { ...c, balanceToman: c.balanceToman + amount, lastOrderDate: 'امروز' } : c
        ),
        activities: [
          {
            id: `ACT-${Date.now()}`,
            actor,
            action: 'فروش نمایشی ثبت کرد',
            targetLabel: `${newInvoice.id} · ${formatDemoToman(amount)}`,
            timestamp: nowTimeLabel(),
            branchId,
            linkedEntityType: 'invoice',
            linkedEntityId: newInvoice.id,
          },
          ...state.activities,
        ],
        toast: {
          id: `T-${Date.now()}`,
          message: `سفارش ${newOrder.id} و فاکتور ${newInvoice.id} در داده‌های نمایشی ثبت شدند.`,
          tone: 'success',
        },
      };
    }

    case 'ASK_AI': {
      const userMsg: AiMessage = {
        id: `MSG-U-${Date.now()}`,
        role: 'user',
        text: action.prompt,
        timestamp: nowTimeLabel(),
      };
      const result = simulateAiResponse(state, action.prompt, action.activeContext);
      let nextState: PrototypeState = {
        ...state,
        aiMessages: [...state.aiMessages, userMsg, result.message],
      };
      if (result.openDraft) {
        const draft = buildLowStockPoDraft(state);
        nextState = {
          ...nextState,
          poDrafts: [draft, ...nextState.poDrafts],
          contextStack: [...nextState.contextStack, { kind: 'po_draft', draftId: draft.id }],
        };
      }
      return nextState;
    }

    default:
      return state;
  }
}
