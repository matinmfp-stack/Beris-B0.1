import { formatNumberFa, toPersianDigits } from '../engine/persian.ts';
import type {
  AiMissionStatus,
  ApprovalCategory,
  ApprovalStatus,
  HandoffStatus,
  InvoiceStatus,
  PriorityLevel,
  PrototypeRoleId,
  QuickCreateKind,
  TaskStatus,
} from './types.ts';

export function formatDemoToman(value: number): string {
  return `${formatNumberFa(Math.round(value))} تومان`;
}

export function formatDemoTomanShort(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}${toPersianDigits((abs / 1_000_000_000).toFixed(1).replace(/\.0$/, ''))} میلیارد`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${toPersianDigits((abs / 1_000_000).toFixed(1).replace(/\.0$/, ''))} میلیون`;
  }
  return formatDemoToman(value);
}

export function formatCountFa(value: number): string {
  return formatNumberFa(value);
}

export function computeAvailableStock(onHand: number, reserved: number): number {
  return Math.max(0, onHand - reserved);
}

export function computeDaysOfCover(available: number, avgDailySales: number): number {
  if (avgDailySales <= 0) return 999;
  return Math.round((available / avgDailySales) * 10) / 10;
}

export const ROLE_LABELS: Record<PrototypeRoleId, string> = {
  owner: 'مالک کسب‌وکار',
  accountant: 'حسابدار',
  warehouse: 'اپراتور انبار',
  sales: 'فروشنده',
  procurement: 'مدیر تدارکات',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  urgent: 'فوری',
  today: 'امروز',
  pending: 'در انتظار',
  overdue: 'سررسید گذشته',
  done: 'انجام‌شده',
};

export const PRIORITY_LABELS: Record<PriorityLevel, string> = {
  high: 'اولویت بالا',
  medium: 'اولویت متوسط',
  low: 'اولویت عادی',
};

export const APPROVAL_CATEGORY_LABELS: Record<ApprovalCategory, string> = {
  purchase: 'درخواست خرید',
  payment: 'پرداخت وجه',
  discount: 'تخفیف فروش',
  journal: 'سند حسابداری',
  hr: 'منابع انسانی',
  ai_action: 'اقدام حساس هوش مصنوعی',
};

export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  pending: 'در انتظار تصمیم',
  approved: 'تأییدشده',
  rejected: 'ردشده',
};

export const MISSION_STATUS_LABELS: Record<AiMissionStatus, string> = {
  running: 'در حال اجرا',
  completed: 'تکمیل‌شده',
  paused: 'متوقف‌شده',
  needs_approval: 'نیازمند تأیید انسانی',
  error: 'خطای اجرا',
};

export const HANDOFF_STATUS_LABELS: Record<HandoffStatus, string> = {
  awaiting_acceptance: 'در انتظار پذیرش',
  accepted: 'پذیرفته‌شده',
  returned: 'برگشت‌خورده',
  completed: 'تکمیل‌شده',
};

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  paid: 'تسویه‌شده',
  partial: 'تسویه جزئی',
  unpaid: 'پرداخت‌نشده',
  overdue: 'معوق',
};

export const QUICK_CREATE_LABELS: Record<QuickCreateKind, string> = {
  sale: 'ثبت فروش جدید',
  purchase: 'درخواست خرید',
  expense: 'ثبت هزینه',
  receipt: 'ثبت دریافت وجه',
  document: 'آپلود / ثبت سند',
  task: 'ایجاد وظیفه',
  customer: 'افزودن مشتری',
  product: 'افزودن کالا',
};

export function statusTextToneClass(
  kind: 'success' | 'warning' | 'danger' | 'neutral' | 'brand'
): string {
  switch (kind) {
    case 'success':
      return 'text-[var(--status-success)]';
    case 'warning':
      return 'text-[var(--status-warning)]';
    case 'danger':
      return 'text-[var(--status-danger)]';
    case 'brand':
      return 'text-[var(--brand-primary)]';
    default:
      return 'text-[var(--text-secondary)]';
  }
}
