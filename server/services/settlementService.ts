import type { DatabaseSync } from 'node:sqlite';
import {
  ACCOUNT_NAMES,
  assertJournalBalanced,
  assertPeriodNotLocked,
  createReversalJournal,
} from '../../src/engine/accounting.ts';
import { todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman } from '../../src/engine/money.ts';
import { userRoleToRoleId } from '../../src/engine/policies.ts';
import type { AccountCode, JournalEntry, JournalLine } from '../../src/engine/types.ts';
import { getBusinessById, insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';

export type PaymentInstrumentKind = 'cash' | 'bank_transfer' | 'card_pos' | 'cheque';

export interface PaymentInstrument {
  kind: PaymentInstrumentKind;
  amountRial: number;
  referenceNumber?: string;
  bankAccountLabel?: string;
  sayadId?: string;
}

export interface InvoiceAllocationInput {
  invoiceId: string;
  amountRial: number;
}

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function assertFinanceRole(db: DatabaseSync, actor: LifecycleActor): void {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'accountant' && roleId !== 'sales') {
    throw new HttpServiceError(403, 'مجوز ثبت یا مشاهده تسویه مالی را ندارید.');
  }
}

function assertCanReverseSettlement(db: DatabaseSync, actor: LifecycleActor): void {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'accountant') {
    throw new HttpServiceError(403, 'فقط مالک، مدیر سیستم یا حسابدار مجاز به برگردان سند تسویه است.');
  }
}

/**
 * Computes authoritative outstanding balance of an invoice from:
 * grand_total_rial - (upfront paid_cash + paid_bank + paid_check) - SUM(active settlement_allocations).
 */
export function computeInvoiceOutstandingRial(
  db: DatabaseSync,
  businessId: string,
  invoiceId: string
): {
  invoiceId: string;
  number: string;
  type: string;
  grandTotalRial: number;
  upfrontPaidRial: number;
  allocatedRial: number;
  outstandingRial: number;
} {
  const inv = db
    .prepare(
      `SELECT id, number, type, data_json
       FROM invoices WHERE id = ? AND business_id = ?`
    )
    .get(invoiceId, businessId) as
    | {
        id: string;
        number: string;
        type: string;
        data_json: string;
      }
    | undefined;
  if (!inv) {
    throw new HttpServiceError(404, 'فاکتور یافت نشد.');
  }

  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(inv.data_json || '{}');
  } catch {
    data = {};
  }

  const allocRow = db
    .prepare(
      `SELECT COALESCE(SUM(allocated_amount_rial), 0) as total
       FROM settlement_allocations
       WHERE business_id = ? AND invoice_id = ? AND status = 'active'`
    )
    .get(businessId, invoiceId) as { total: number };

  const grandTotalRial = Number(data.grandTotalRial ?? 0);
  const upfrontPaidRial =
    Number(data.paidCashRial ?? 0) +
    Number(data.paidBankRial ?? 0) +
    Number(data.paidCheckRial ?? 0);
  const allocatedRial = Number(allocRow.total ?? 0);
  const outstandingRial = Math.max(0, grandTotalRial - upfrontPaidRial - allocatedRial);

  return {
    invoiceId: inv.id,
    number: inv.number,
    type: inv.type,
    grandTotalRial,
    upfrontPaidRial,
    allocatedRial,
    outstandingRial,
  };
}

export function getSettlementOverview(db: DatabaseSync, actor: LifecycleActor) {
  assertFinanceRole(db, actor);
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  const canReverse = actor.role === 'owner' || roleId === 'admin' || roleId === 'accountant';

  const payments = (
    db
      .prepare('SELECT * FROM settlement_payments WHERE business_id = ? ORDER BY created_at_iso DESC LIMIT 100')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).map((p) => {
    const pid = String(p.id);
    const allocs = db
      .prepare('SELECT id, invoice_id, allocated_amount_rial, status FROM settlement_allocations WHERE business_id = ? AND payment_id = ?')
      .all(actor.businessId, pid) as Array<{
      id: string;
      invoice_id: string;
      allocated_amount_rial: number;
      status: string;
    }>;

    let instruments: PaymentInstrument[] = [];
    try {
      instruments = JSON.parse(String(p.instruments_json || '[]'));
    } catch {
      instruments = [];
    }

    return {
      id: pid,
      direction: String(p.direction),
      partyId: String(p.party_id),
      partyName: String(p.party_name),
      dateIso: String(p.date_iso),
      method: String(p.method),
      totalAmountRial: Number(p.total_amount_rial),
      allocatedAmountRial: Number(p.allocated_amount_rial),
      unallocatedAmountRial: Number(p.unallocated_amount_rial),
      referenceNumber: String(p.reference_number ?? ''),
      bankAccountLabel: String(p.bank_account_label ?? ''),
      instruments,
      status: String(p.status),
      journalEntryId: p.journal_entry_id ? String(p.journal_entry_id) : null,
      notes: String(p.notes ?? ''),
      allocations: allocs.map((a) => ({
        id: a.id,
        invoiceId: a.invoice_id,
        allocatedAmountRial: a.allocated_amount_rial,
        status: a.status,
      })),
      createdAtIso: String(p.created_at_iso),
    };
  });

  // Authoritative open invoices with remaining balance
  const invoiceRows = db
    .prepare(
      `SELECT id, number, type, party_id, party_name, issue_date_iso
       FROM invoices
       WHERE business_id = ? AND status = 'confirmed'
       ORDER BY issue_date_iso DESC LIMIT 120`
    )
    .all(actor.businessId) as Array<{
    id: string;
    number: string;
    type: string;
    party_id: string;
    party_name: string;
    issue_date_iso: string;
  }>;

  const openInvoices = invoiceRows
    .map((inv) => {
      const bal = computeInvoiceOutstandingRial(db, actor.businessId, inv.id);
      return {
        ...bal,
        partyId: inv.party_id,
        partyName: inv.party_name,
        issueDateIso: inv.issue_date_iso,
      };
    })
    .filter((i) => i.outstandingRial > 0);

  return { payments, openInvoices, canReverse };
}

/**
 * Records an independent customer receipt or supplier payment with single or MIXED payment instruments
 * and optional multi-invoice allocations. Enforces balanced double-entry journal & integer Rial sums.
 */
export function createMixedSettlementTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    direction: 'receive' | 'pay';
    partyId: string;
    dateIso?: string;
    instruments: PaymentInstrument[];
    allocations?: InvoiceAllocationInput[];
    referenceNumber?: string;
    bankAccountLabel?: string;
    notes?: string;
  }
) {
  assertFinanceRole(db, actor);
  const biz = getBusinessById(params.partyId ? actor.businessId : actor.businessId);
  const dateIso = params.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(params.dateIso)
    ? params.dateIso
    : todayIsoDate();

  if (biz) {
    assertPeriodNotLocked(dateIso, biz.settings.lockedUntilIso);
  }

  if (!Array.isArray(params.instruments) || params.instruments.length === 0) {
    throw new HttpServiceError(400, 'حداقل یک روش پرداخت (نقد، بانکی، کارتخوان یا چک) الزامی است.');
  }

  const validKinds = new Set<PaymentInstrumentKind>(['cash', 'bank_transfer', 'card_pos', 'cheque']);
  const cleanInstruments: PaymentInstrument[] = params.instruments.map((inst) => {
    const amountRial = Math.trunc(Number(inst.amountRial));
    if (!validKinds.has(inst.kind) || !Number.isSafeInteger(amountRial) || amountRial <= 0) {
      throw new HttpServiceError(400, 'نوع ابزار پرداخت یا مبلغ آن نامعتبر است.');
    }
    return {
      kind: inst.kind,
      amountRial,
      referenceNumber: inst.referenceNumber ? String(inst.referenceNumber).trim() : undefined,
      bankAccountLabel: inst.bankAccountLabel ? String(inst.bankAccountLabel).trim() : undefined,
      sayadId: inst.sayadId ? String(inst.sayadId).trim() : undefined,
    };
  });

  const totalAmountRial = cleanInstruments.reduce((s, i) => s + i.amountRial, 0);
  const method =
    new Set(cleanInstruments.map((i) => i.kind)).size > 1 ? 'mixed' : cleanInstruments[0].kind;

  return runInTransaction(db, () => {
    const party = db
      .prepare('SELECT id, name FROM parties WHERE id = ? AND business_id = ?')
      .get(String(params.partyId), actor.businessId) as { id: string; name: string } | undefined;
    if (!party) throw new HttpServiceError(404, 'طرف‌حساب یافت نشد.');

    // Validate invoice allocations
    const cleanAllocations: InvoiceAllocationInput[] = [];
    let allocatedAmountRial = 0;
    const seenInv = new Set<string>();

    for (const al of params.allocations ?? []) {
      const amountRial = Math.trunc(Number(al.amountRial));
      if (!al.invoiceId || !Number.isSafeInteger(amountRial) || amountRial <= 0) continue;
      if (seenInv.has(al.invoiceId)) {
        throw new HttpServiceError(400, 'یک فاکتور نمی‌تواند دوبار در تخصیص یک پرداخت تکرار شود.');
      }
      seenInv.add(al.invoiceId);

      const bal = computeInvoiceOutstandingRial(db, actor.businessId, al.invoiceId);
      if (amountRial > bal.outstandingRial) {
        throw new HttpServiceError(
          400,
          `مبلغ تخصیص‌یافته (${formatToman(amountRial)}) بیشتر از مانده فاکتور ${bal.number} (${formatToman(bal.outstandingRial)}) است.`
        );
      }
      cleanAllocations.push({ invoiceId: al.invoiceId, amountRial });
      allocatedAmountRial += amountRial;
    }

    if (allocatedAmountRial > totalAmountRial) {
      throw new HttpServiceError(400, 'مجموع مبلغ تخصیص‌یافته به فاکتورها نباید از مبلغ کل پرداخت بیشتر باشد.');
    }

    const unallocatedAmountRial = totalAmountRial - allocatedAmountRial;
    const paymentId = genId('spay');
    const nowIso = new Date().toISOString();

    // Build deterministic balanced double-entry journal for mixed payment instruments
    const instrumentBuckets = new Map<AccountCode, number>();
    for (const inst of cleanInstruments) {
      const acc: AccountCode =
        inst.kind === 'cash'
          ? '1010'
          : inst.kind === 'cheque'
            ? params.direction === 'receive'
              ? '1120'
              : '2120'
            : '1020';
      instrumentBuckets.set(acc, (instrumentBuckets.get(acc) ?? 0) + inst.amountRial);
    }

    const lines: JournalLine[] = [];
    if (params.direction === 'receive') {
      for (const [acc, amt] of instrumentBuckets.entries()) {
        lines.push({
          accountCode: acc,
          accountName: ACCOUNT_NAMES[acc],
          debitRial: amt,
          creditRial: 0,
        });
      }
      lines.push({
        accountCode: '1100',
        accountName: ACCOUNT_NAMES['1100'],
        partyId: party.id,
        debitRial: 0,
        creditRial: totalAmountRial,
      });
    } else {
      lines.push({
        accountCode: '2100',
        accountName: ACCOUNT_NAMES['2100'],
        partyId: party.id,
        debitRial: totalAmountRial,
        creditRial: 0,
      });
      for (const [acc, amt] of instrumentBuckets.entries()) {
        lines.push({
          accountCode: acc,
          accountName: ACCOUNT_NAMES[acc],
          debitRial: 0,
          creditRial: amt,
        });
      }
    }
    assertJournalBalanced(lines);

    const journalId = `jrn_spay_${paymentId}`;
    db.prepare(
      `INSERT INTO journal_entries (
        id, business_id, date_iso, reference_type, reference_id, description,
        lines_json, created_by, created_at, is_reversal, reverses_entry_id
      ) VALUES (?, ?, ?, 'settlement_payment', ?, ?, ?, ?, ?, 0, NULL)`
    ).run(
      journalId,
      actor.businessId,
      dateIso,
      paymentId,
      `${params.direction === 'receive' ? 'دریافت' : 'پرداخت'} ${method === 'mixed' ? 'ترکیبی' : method} — ${party.name}`,
      JSON.stringify(lines),
      actor.userId,
      nowIso
    );

    db.prepare(
      `INSERT INTO settlement_payments (
        id, business_id, direction, party_id, party_name, date_iso, method,
        total_amount_rial, allocated_amount_rial, unallocated_amount_rial,
        reference_number, bank_account_label, instruments_json, journal_entry_id,
        status, reverses_payment_id, notes, created_by_user_id, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', NULL, ?, ?, ?, ?)`
    ).run(
      paymentId,
      actor.businessId,
      params.direction,
      party.id,
      party.name,
      dateIso,
      method,
      totalAmountRial,
      allocatedAmountRial,
      unallocatedAmountRial,
      String(params.referenceNumber ?? '').trim(),
      String(params.bankAccountLabel ?? '').trim(),
      JSON.stringify(cleanInstruments),
      journalId,
      String(params.notes ?? '').trim(),
      actor.userId,
      nowIso,
      nowIso
    );

    const insAlloc = db.prepare(
      `INSERT INTO settlement_allocations (id, business_id, payment_id, invoice_id, allocated_amount_rial, status, created_at_iso)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`
    );
    for (const al of cleanAllocations) {
      insAlloc.run(genId('sal'), actor.businessId, paymentId, al.invoiceId, al.amountRial, nowIso);
    }

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ثبت سند تسویه و تخصیص فاکتور',
      targetType: 'settlement_payment',
      targetId: paymentId,
      summary: `${params.direction === 'receive' ? 'دریافت از' : 'پرداخت به'} «${party.name}»: کل ${formatToman(totalAmountRial)}، تخصیص‌یافته ${formatToman(allocatedAmountRial)}، اعتبار آزاد ${formatToman(unallocatedAmountRial)}`,
    });

    return {
      id: paymentId,
      direction: params.direction,
      partyId: party.id,
      partyName: party.name,
      method,
      totalAmountRial,
      allocatedAmountRial,
      unallocatedAmountRial,
      journalEntryId: journalId,
      allocations: cleanAllocations,
    };
  });
}

/**
 * Reverses a posted settlement payment atomically:
 * - Marks payment & all its invoice allocations as 'reversed'
 * - Inserts a balanced reversing journal entry linked to the original
 * - Writes an immutable audit log entry
 */
export function reverseSettlementPaymentTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: { paymentId: string; reason: string }
) {
  assertCanReverseSettlement(db, actor);
  const reason = String(params.reason ?? '').trim();
  if (reason.length < 3) {
    throw new HttpServiceError(400, 'ثبت دلیل برگردان سند تسویه الزامی است.');
  }

  return runInTransaction(db, () => {
    const pay = db
      .prepare('SELECT * FROM settlement_payments WHERE id = ? AND business_id = ?')
      .get(params.paymentId, actor.businessId) as
      | { id: string; status: string; party_name: string; journal_entry_id: string | null }
      | undefined;
    if (!pay) throw new HttpServiceError(404, 'سند تسویه یافت نشد.');
    if (pay.status === 'reversed') {
      throw new HttpServiceError(400, 'این سند تسویه قبلاً برگردان شده است.');
    }

    const nowIso = new Date().toISOString();
    const dateIso = todayIsoDate();

    let reversalJournalId: string | null = null;
    if (pay.journal_entry_id) {
      const origRow = db
        .prepare('SELECT * FROM journal_entries WHERE id = ? AND business_id = ?')
        .get(pay.journal_entry_id, actor.businessId) as
        | {
            id: string;
            business_id: string;
            date_iso: string;
            reference_type: string;
            reference_id: string;
            description: string;
            lines_json: string;
            created_by: string;
            created_at: string;
          }
        | undefined;
      if (origRow) {
        const origEntry: JournalEntry = {
          id: origRow.id,
          businessId: origRow.business_id,
          dateIso: origRow.date_iso,
          referenceType: origRow.reference_type as JournalEntry['referenceType'],
          referenceId: origRow.reference_id,
          description: origRow.description,
          lines: JSON.parse(origRow.lines_json),
          createdBy: origRow.created_by,
          createdAt: origRow.created_at,
        };
        const rev = createReversalJournal(origEntry, reason, actor.userId, dateIso, nowIso);
        reversalJournalId = rev.id;
        db.prepare(
          `INSERT INTO journal_entries (
            id, business_id, date_iso, reference_type, reference_id, description,
            lines_json, created_by, created_at, is_reversal, reverses_entry_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        ).run(
          rev.id,
          rev.businessId,
          rev.dateIso,
          rev.referenceType,
          rev.referenceId,
          rev.description,
          JSON.stringify(rev.lines),
          rev.createdBy,
          rev.createdAt,
          origRow.id
        );
      }
    }

    db.prepare(
      `UPDATE settlement_payments SET status = 'reversed', updated_at_iso = ? WHERE id = ? AND business_id = ?`
    ).run(nowIso, pay.id, actor.businessId);
    db.prepare(
      `UPDATE settlement_allocations SET status = 'reversed' WHERE payment_id = ? AND business_id = ?`
    ).run(pay.id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'برگردان سند تسویه',
      targetType: 'settlement_payment',
      targetId: pay.id,
      summary: `برگردان سند تسویه «${pay.party_name}» — دلیل: ${reason}`,
    });

    return { ok: true, id: pay.id, status: 'reversed', reversalJournalId };
  });
}
