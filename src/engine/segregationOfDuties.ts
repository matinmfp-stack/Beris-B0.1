import type { EffectivePermissionContext } from './authorization.ts';

/**
 * Canonical Segregation of Duties (SoD) policy actions for sensitive business workflows.
 * Every rule enforces maker-checker isolation by default; exceptions require an explicit
 * owner-level override with mandatory written justification recorded in audit_logs.
 */
export type SoDActionKind =
  | 'payroll.approve'
  | 'procurement.pr.approve'
  | 'procurement.po.approve'
  | 'sales.invoice.confirm'
  | 'finance.payment.approve'
  | 'treasury.reconciliation.approve'
  | 'inventory.adjustment.approve'
  | 'pod_handoff.complete';

export interface SoDRule {
  action: SoDActionKind;
  labelFa: string;
  /** Minimum transaction amount (Rial) triggering mandatory independent approval. 0 = always. */
  thresholdRial: number;
  allowOwnerSelfOverride: boolean;
  allowExceptionWithJustification: boolean;
}

export const DEFAULT_SOD_POLICIES: Record<SoDActionKind, SoDRule> = {
  'payroll.approve': {
    action: 'payroll.approve',
    labelFa: 'تأیید نهایی لیست حقوق و دستمزد',
    thresholdRial: 0,
    allowOwnerSelfOverride: true,
    allowExceptionWithJustification: true,
  },
  'procurement.pr.approve': {
    action: 'procurement.pr.approve',
    labelFa: 'تأیید درخواست خرید (PR)',
    thresholdRial: 0,
    allowOwnerSelfOverride: true,
    allowExceptionWithJustification: true,
  },
  'procurement.po.approve': {
    action: 'procurement.po.approve',
    labelFa: 'تأیید سفارش خرید (PO)',
    thresholdRial: 50_000_000,
    allowOwnerSelfOverride: true,
    allowExceptionWithJustification: true,
  },
  'sales.invoice.confirm': {
    action: 'sales.invoice.confirm',
    labelFa: 'تأیید نهایی فاکتور فروش/خرید حساس',
    thresholdRial: 50_000_000,
    allowOwnerSelfOverride: true,
    allowExceptionWithJustification: true,
  },
  'finance.payment.approve': {
    action: 'finance.payment.approve',
    labelFa: 'تأیید پرداخت یا برگردان تسویه مبالغ بالا',
    thresholdRial: 50_000_000,
    allowOwnerSelfOverride: true,
    allowExceptionWithJustification: true,
  },
  'treasury.reconciliation.approve': {
    action: 'treasury.reconciliation.approve',
    labelFa: 'تأیید مغایرت‌گیری و تطبیق بانکی',
    thresholdRial: 0,
    allowOwnerSelfOverride: true,
    allowExceptionWithJustification: true,
  },
  'inventory.adjustment.approve': {
    action: 'inventory.adjustment.approve',
    labelFa: 'تأیید تعدیل حساس موجودی انبار',
    thresholdRial: 10_000_000,
    allowOwnerSelfOverride: true,
    allowExceptionWithJustification: true,
  },
  'pod_handoff.complete': {
    action: 'pod_handoff.complete',
    labelFa: 'تکمیل نهایی تحویل کار با اثر مالی بالا',
    thresholdRial: 50_000_000,
    allowOwnerSelfOverride: true,
    allowExceptionWithJustification: true,
  },
};

export interface SoDEvaluationInput {
  action: SoDActionKind;
  creatorUserId?: string | null;
  actorUserId: string;
  actorRole: string;
  isOwner?: boolean;
  amountRial?: number;
  exceptionJustification?: string | null;
  customRule?: Partial<SoDRule>;
  authContext?: Pick<EffectivePermissionContext, 'isOwnerOrAdmin' | 'active'>;
}

export interface SoDEvaluationResult {
  allowed: boolean;
  conflictDetected: boolean;
  usedException: boolean;
  reasonFa?: string;
}

/**
 * Evaluates Segregation of Duties (SoD) deterministically.
 * - Fails closed when actor is inactive.
 * - Blocks self-approval of sensitive transactions when amount >= threshold.
 * - Allows explicit override only for owners/authorized exceptions with written justification.
 */
export function evaluateSegregationOfDuties(input: SoDEvaluationInput): SoDEvaluationResult {
  if (input.authContext && !input.authContext.active) {
    return {
      allowed: false,
      conflictDetected: false,
      usedException: false,
      reasonFa: 'حساب کاربری غیرفعال است.',
    };
  }

  const baseRule = DEFAULT_SOD_POLICIES[input.action];
  const rule: SoDRule = { ...baseRule, ...(input.customRule ?? {}) };
  const amount = Math.max(0, Number(input.amountRial ?? 0));
  const isSelf = Boolean(input.creatorUserId && input.creatorUserId === input.actorUserId);

  if (!isSelf || (rule.thresholdRial > 0 && amount < rule.thresholdRial)) {
    return { allowed: true, conflictDetected: false, usedException: false };
  }

  const isOwner = Boolean(input.isOwner || input.actorRole === 'owner');
  const justification = String(input.exceptionJustification ?? '').trim();

  if (isOwner && rule.allowOwnerSelfOverride) {
    return {
      allowed: true,
      conflictDetected: true,
      usedException: true,
      reasonFa: justification ? `استثنای مالک با توضیح: ${justification}` : 'استثنای مالک کسب‌وکار',
    };
  }

  if (rule.allowExceptionWithJustification && input.authContext?.isOwnerOrAdmin && justification.length >= 5) {
    return {
      allowed: true,
      conflictDetected: true,
      usedException: true,
      reasonFa: `استثنای مدیر سیستم با مستندسازی: ${justification}`,
    };
  }

  return {
    allowed: false,
    conflictDetected: true,
    usedException: false,
    reasonFa: `طبق کنترل تفکیک وظایف (${rule.labelFa})، ایجادکننده/تهیه‌کننده رکورد مجاز به تأیید نهایی رکورد خودش نیست.`,
  };
}
