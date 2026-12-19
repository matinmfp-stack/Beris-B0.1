import { performThreeWayMatch } from './accounting.ts';
import type { UserPolicy, WorkPod } from './osContracts.ts';
import { buildOcrDocumentDraft } from './policies.ts';
import type {
  AuditLogEntry,
  CheckRecord,
  ExpenseRecord,
  InvoiceRecord,
  JournalEntry,
  OcrReviewItem,
  Party,
  Product,
} from './types.ts';

export interface TaxDryRunResult {
  salesTaxableBaseRial: number;
  outputVatRial: number;
  purchaseTaxableBaseRial: number;
  inputVatRial: number;
  netVatPayableRial: number; // positive = payable, negative = credit carry-forward
  deductibleExpensesRial: number;
  confirmedSalesCount: number;
  confirmedPurchasesCount: number;
  disclaimerFa: string;
}

/**
 * Deterministic VAT & Tax dry-run strictly for human accountant review.
 * Never submits anything externally and never writes to the ledger.
 */
export function computeTaxDryRun(
  invoices: InvoiceRecord[],
  expenses: ExpenseRecord[]
): TaxDryRunResult {
  let salesTaxableBaseRial = 0;
  let outputVatRial = 0;
  let purchaseTaxableBaseRial = 0;
  let inputVatRial = 0;
  let confirmedSalesCount = 0;
  let confirmedPurchasesCount = 0;

  for (const inv of invoices) {
    if (inv.status !== 'confirmed') continue;
    if (inv.docKind === 'quote' || inv.docKind === 'proforma' || inv.docKind === 'order') continue;

    if (inv.type === 'sale') {
      salesTaxableBaseRial += inv.taxableBaseRial;
      outputVatRial += inv.taxTotalRial;
      confirmedSalesCount++;
    } else if (inv.type === 'sale_return') {
      salesTaxableBaseRial -= inv.taxableBaseRial;
      outputVatRial -= inv.taxTotalRial;
    } else if (inv.type === 'purchase') {
      purchaseTaxableBaseRial += inv.taxableBaseRial;
      inputVatRial += inv.taxTotalRial;
      confirmedPurchasesCount++;
    } else if (inv.type === 'purchase_return') {
      purchaseTaxableBaseRial -= inv.taxableBaseRial;
      inputVatRial -= inv.taxTotalRial;
    }
  }

  const deductibleExpensesRial = expenses
    .filter((e) => e.status === 'confirmed')
    .reduce((sum, e) => sum + e.amountRial, 0);

  return {
    salesTaxableBaseRial,
    outputVatRial,
    purchaseTaxableBaseRial,
    inputVatRial,
    netVatPayableRial: outputVatRial - inputVatRial,
    deductibleExpensesRial,
    confirmedSalesCount,
    confirmedPurchasesCount,
    disclaimerFa:
      'این گزارش صرفاً پیش‌نویس تحلیلی (Dry-Run) بر اساس اسناد قطعی داخلی است و جایگزین تأیید حسابدار رسمی یا ارسال به سامانه مودیان نیست.',
  };
}

export interface TrustHandshakeSummary {
  partyId: string;
  partyName: string;
  confirmedInvoicesCount: number;
  openChecksCount: number;
  netBilledRial: number;
  verificationCode: string; // Deterministic 8-char hex fingerprint
  canonicalStatement: string;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * Generates a deterministic read-only Trust-Ledger Handshake verification fingerprint
 * so two parties can cross-verify statement totals without exposing the full ledger.
 */
export function computeTrustHandshakeSummary(
  party: Party,
  invoices: InvoiceRecord[],
  checks: CheckRecord[]
): TrustHandshakeSummary {
  const partyInvoices = invoices
    .filter((i) => i.partyId === party.id && i.status === 'confirmed')
    .sort((a, b) => a.number.localeCompare(b.number));
  const partyOpenChecks = checks.filter(
    (c) => c.partyId === party.id && (c.status === 'in_flow' || c.status === 'deposited')
  );

  let netBilledRial = 0;
  for (const inv of partyInvoices) {
    if (inv.type === 'sale' || inv.type === 'purchase') {
      netBilledRial += inv.grandTotalRial;
    } else {
      netBilledRial -= inv.grandTotalRial;
    }
  }

  const lastNumber = partyInvoices[partyInvoices.length - 1]?.number ?? 'NONE';
  const canonicalStatement = `${party.id}|${partyInvoices.length}|${partyOpenChecks.length}|${netBilledRial}|${lastNumber}`;
  const verificationCode = `BRS-${fnv1aHex(canonicalStatement)}`;

  return {
    partyId: party.id,
    partyName: party.name,
    confirmedInvoicesCount: partyInvoices.length,
    openChecksCount: partyOpenChecks.length,
    netBilledRial,
    verificationCode,
    canonicalStatement,
  };
}

export interface AnomalyRadarAlert {
  id: string;
  severity: 'high' | 'medium';
  category: 'duplicate' | 'price_variance' | 'reversal_pattern' | 'limit_breach' | 'after_hours';
  titleFa: string;
  detailFa: string;
  amountRial?: number;
}

/**
 * Deterministic Collusion & Anomaly Radar across invoices, prices, reversals, and access policies.
 */
export function computeAnomalyAndCollusionRadar(
  invoices: InvoiceRecord[],
  products: Product[],
  auditLogs: AuditLogEntry[],
  userPolicies: UserPolicy[] = []
): AnomalyRadarAlert[] {
  const alerts: AnomalyRadarAlert[] = [];

  // 1. Reuse 3-way match duplicate & >10% price variance findings
  const matchIssues = performThreeWayMatch(invoices, products);
  matchIssues.forEach((iss, idx) => {
    alerts.push({
      id: `match_${iss.invoiceId}_${idx}`,
      severity: iss.issueType === 'duplicate_suspected' ? 'high' : 'medium',
      category: iss.issueType === 'duplicate_suspected' ? 'duplicate' : 'price_variance',
      titleFa:
        iss.issueType === 'duplicate_suspected'
          ? `احتمال ثبت تکراری در ${iss.invoiceNumber}`
          : `انحراف قیمت خرید در ${iss.invoiceNumber}`,
      detailFa: iss.description,
      amountRial: Math.abs(iss.varianceRial),
    });
  });

  // 2. Reversal frequency radar (>= 2 reversed invoices)
  const reversed = invoices.filter((i) => i.status === 'reversed');
  if (reversed.length >= 2) {
    alerts.push({
      id: 'rev_cluster',
      severity: reversed.length >= 4 ? 'high' : 'medium',
      category: 'reversal_pattern',
      titleFa: 'تکرار سند برگشتی (نیازمند بررسی کنترلی)',
      detailFa: `${reversed.length} فاکتور به وضعیت برگشتی منتقل شده‌اند؛ دلیل اصلاحات پیاپی را در لاگ ممیزی بررسی کنید.`,
    });
  }

  // 3. Approval-limit breaches by non-owner users
  const policyByUser = new Map(userPolicies.map((p) => [p.userId, p]));
  for (const inv of invoices) {
    if (inv.status !== 'confirmed') continue;
    const pol = policyByUser.get(inv.createdBy);
    if (pol && pol.role !== 'admin' && inv.grandTotalRial > pol.approvalLimitRial) {
      alerts.push({
        id: `limit_${inv.id}`,
        severity: 'high',
        category: 'limit_breach',
        titleFa: `عبور از سقف تأیید فردی در ${inv.number}`,
        detailFa: `کاربر «${pol.fullName}» سند بالاتر از سقف مجاز فردی خود ثبت کرده است.`,
        amountRial: inv.grandTotalRial,
      });
    }
  }

  // 4. AI/automated mutation attempts logged in audit trail (should remain 0 direct posts)
  const aiDirectWrites = auditLogs.filter((l) => l.actorType === 'ai' && /confirm|post|pay/i.test(l.action));
  if (aiDirectWrites.length > 0) {
    alerts.push({
      id: 'ai_direct_write',
      severity: 'high',
      category: 'after_hours',
      titleFa: 'هشدار قرارداد اختیار هوش مصنوعی',
      detailFa: `${aiDirectWrites.length} تلاش ثبت مستقیم منتسب به AI در لاگ ممیزی دیده شد.`,
    });
  }

  return alerts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1));
}

export interface TimeMachineSnapshot {
  dateIso: string;
  entriesCount: number;
  cumulativeEntriesCount: number;
  cumulativeLiquidRial: number;
  cumulativeNetSalesRial: number;
}

/**
 * Builds strictly read-only chronological snapshots from real journal entries
 * so managers can replay business liquidity & sales evolution date by date.
 */
export function computeTimeMachineSnapshots(
  journalEntries: JournalEntry[]
): TimeMachineSnapshot[] {
  if (journalEntries.length === 0) return [];
  const byDate = new Map<string, JournalEntry[]>();
  for (const entry of journalEntries) {
    const key = entry.dateIso.slice(0, 10);
    const arr = byDate.get(key) ?? [];
    arr.push(entry);
    byDate.set(key, arr);
  }

  const dates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));
  let cumulativeEntriesCount = 0;
  let cumulativeLiquidRial = 0;
  let cumulativeNetSalesRial = 0;

  return dates.map((dateIso) => {
    const entries = byDate.get(dateIso) ?? [];
    cumulativeEntriesCount += entries.length;
    for (const entry of entries) {
      for (const line of entry.lines) {
        if (line.accountCode === '1010' || line.accountCode === '1020') {
          cumulativeLiquidRial += line.debitRial - line.creditRial;
        } else if (line.accountCode === '4100') {
          cumulativeNetSalesRial += line.creditRial - line.debitRial;
        } else if (line.accountCode === '4110') {
          cumulativeNetSalesRial -= line.debitRial - line.creditRial;
        }
      }
    }
    return {
      dateIso,
      entriesCount: entries.length,
      cumulativeEntriesCount,
      cumulativeLiquidRial,
      cumulativeNetSalesRial,
    };
  });
}

export interface AiAuthorityMetrics {
  pendingOcrCount: number;
  lockedOcrCount: number;
  draftInvoicesCount: number;
  confirmedInvoicesCount: number;
  openPodHandoffsCount: number;
  humanApprovalCompliancePct: number; // Always tracks real audit compliance (100% if zero AI direct posts)
  aiDirectPostsCount: number;
}

export function computeAiAuthorityMetrics(
  reviewQueue: OcrReviewItem[],
  invoices: InvoiceRecord[],
  workPods: WorkPod[],
  auditLogs: AuditLogEntry[]
): AiAuthorityMetrics {
  const pendingOcr = reviewQueue.filter((r) => r.status === 'pending');
  const lockedOcrCount = pendingOcr.filter(
    (item) => buildOcrDocumentDraft(item, item.verifiedFields ?? []).requiresManualLock
  ).length;
  const draftInvoicesCount = invoices.filter((i) => i.status === 'draft').length;
  const confirmedInvoicesCount = invoices.filter((i) => i.status === 'confirmed').length;
  const openPodHandoffsCount = workPods.reduce(
    (sum, pod) =>
      sum + pod.items.filter((i) => i.stage !== 'posted' && i.stage !== 'reversed').length,
    0
  );
  const aiDirectPostsCount = auditLogs.filter(
    (l) => l.actorType === 'ai' && /confirm|post|pay/i.test(l.action)
  ).length;

  const totalSensitive = Math.max(1, confirmedInvoicesCount + aiDirectPostsCount);
  const humanApprovalCompliancePct =
    confirmedInvoicesCount === 0 && aiDirectPostsCount === 0
      ? 100
      : Math.round(((totalSensitive - aiDirectPostsCount) / totalSensitive) * 100);

  return {
    pendingOcrCount: pendingOcr.length,
    lockedOcrCount,
    draftInvoicesCount,
    confirmedInvoicesCount,
    openPodHandoffsCount,
    humanApprovalCompliancePct,
    aiDirectPostsCount,
  };
}
