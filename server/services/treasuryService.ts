import type { DatabaseSync } from 'node:sqlite';
import { todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman } from '../../src/engine/money.ts';
import { userRoleToRoleId } from '../../src/engine/policies.ts';
import { insertAuditLogRow, loadUserPolicyRow } from '../db.ts';
import { HttpServiceError, type LifecycleActor } from './invoiceLifecycleService.ts';
import { runInTransaction } from './transaction.ts';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function assertTreasuryRole(db: DatabaseSync, actor: LifecycleActor): void {
  const policy = loadUserPolicyRow(db, actor.businessId, actor.userId);
  if (policy && !policy.active) {
    throw new HttpServiceError(403, 'حساب کاربری شما غیرفعال است.');
  }
  const roleId = policy?.role ?? userRoleToRoleId(actor.role);
  if (actor.role !== 'owner' && roleId !== 'admin' && roleId !== 'accountant') {
    throw new HttpServiceError(403, 'فقط مالک، مدیر سیستم یا حسابدار مجاز به دسترسی به خزانه‌داری و تطبیق بانکی است.');
  }
}

export function getTreasuryOverview(db: DatabaseSync, actor: LifecycleActor) {
  assertTreasuryRole(db, actor);

  const accounts = (
    db
      .prepare('SELECT * FROM bank_accounts WHERE business_id = ? ORDER BY created_at_iso ASC')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).map((a) => ({
    id: String(a.id),
    label: String(a.label),
    accountType: String(a.account_type),
    bankName: String(a.bank_name ?? ''),
    ibanOrNumber: String(a.iban_or_number ?? ''),
    openingBalanceRial: Number(a.opening_balance_rial ?? 0),
    active: Number(a.active) === 1,
  }));

  const statements = (
    db
      .prepare('SELECT * FROM bank_statements WHERE business_id = ? ORDER BY tx_date_iso DESC, created_at_iso DESC LIMIT 150')
      .all(actor.businessId) as Array<Record<string, unknown>>
  ).map((s) => {
    let explanation: string[] = [];
    try {
      explanation = JSON.parse(String(s.match_explanation_json || '[]'));
    } catch {
      explanation = [];
    }
    return {
      id: String(s.id),
      bankAccountId: String(s.bank_account_id),
      txDateIso: String(s.tx_date_iso),
      direction: String(s.direction),
      amountRial: Number(s.amount_rial ?? 0),
      referenceNumber: String(s.reference_number ?? ''),
      counterpartyName: String(s.counterparty_name ?? ''),
      description: String(s.description ?? ''),
      status: String(s.status),
      matchedPaymentId: s.matched_payment_id ? String(s.matched_payment_id) : null,
      matchScore: Number(s.match_score ?? 0),
      matchExplanation: explanation,
    };
  });

  const unmatchedCount = statements.filter((s) => s.status === 'unmatched').length;
  const matchedCount = statements.filter((s) => s.status === 'matched').length;

  return { accounts, statements, unmatchedCount, matchedCount };
}

export function createBankAccountTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    label: string;
    accountType?: 'bank' | 'cash' | 'petty_cash';
    bankName?: string;
    ibanOrNumber?: string;
    openingBalanceRial?: number;
  }
) {
  assertTreasuryRole(db, actor);
  const label = String(params.label ?? '').trim();
  if (label.length < 2) throw new HttpServiceError(400, 'عنوان حساب بانکی/صندوق الزامی است.');

  return runInTransaction(db, () => {
    const id = genId('bnk');
    const nowIso = new Date().toISOString();
    const accountType =
      params.accountType === 'cash' || params.accountType === 'petty_cash'
        ? params.accountType
        : 'bank';
    const openingBalanceRial = Math.max(0, Math.trunc(Number(params.openingBalanceRial) || 0));

    db.prepare(
      `INSERT INTO bank_accounts (
        id, business_id, label, account_type, bank_name, iban_or_number, opening_balance_rial, active, created_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      id,
      actor.businessId,
      label,
      accountType,
      String(params.bankName ?? '').trim(),
      String(params.ibanOrNumber ?? '').trim(),
      openingBalanceRial,
      nowIso
    );

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ایجاد حساب بانکی/صندوق',
      targetType: 'bank_account',
      targetId: id,
      summary: `ثبت حساب «${label}» (${accountType}) با مانده اول‌دوره ${formatToman(openingBalanceRial)}`,
    });

    return { id, label, accountType, openingBalanceRial };
  });
}

export function importBankStatementsTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params: {
    bankAccountId: string;
    rows: Array<{
      txDateIso?: string;
      direction: 'in' | 'out';
      amountRial: number;
      referenceNumber?: string;
      counterpartyName?: string;
      description?: string;
    }>;
  }
) {
  assertTreasuryRole(db, actor);
  if (!Array.isArray(params.rows) || params.rows.length === 0) {
    throw new HttpServiceError(400, 'حداقل یک ردیف صورت‌حساب بانکی برای ورود الزامی است.');
  }

  return runInTransaction(db, () => {
    const acc = db
      .prepare('SELECT id, label FROM bank_accounts WHERE id = ? AND business_id = ?')
      .get(params.bankAccountId, actor.businessId) as { id: string; label: string } | undefined;
    if (!acc) throw new HttpServiceError(404, 'حساب بانکی یافت نشد.');

    const nowIso = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT INTO bank_statements (
        id, business_id, bank_account_id, tx_date_iso, direction, amount_rial,
        reference_number, counterparty_name, description, status, created_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unmatched', ?)`
    );

    const insertedIds: string[] = [];
    for (const r of params.rows.slice(0, 200)) {
      const amountRial = Math.trunc(Number(r.amountRial));
      if (!Number.isSafeInteger(amountRial) || amountRial <= 0) continue;
      const id = genId('bst');
      const txDateIso = r.txDateIso && /^\d{4}-\d{2}-\d{2}$/.test(r.txDateIso) ? r.txDateIso : todayIsoDate();
      stmt.run(
        id,
        actor.businessId,
        acc.id,
        txDateIso,
        r.direction === 'out' ? 'out' : 'in',
        amountRial,
        String(r.referenceNumber ?? '').trim(),
        String(r.counterpartyName ?? '').trim(),
        String(r.description ?? '').trim(),
        nowIso
      );
      insertedIds.push(id);
    }

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'ورود صورت‌حساب بانکی',
      targetType: 'bank_statement',
      targetId: acc.id,
      summary: `ورود ${insertedIds.length} تراکنش به حساب «${acc.label}»`,
    });

    return { ok: true, importedCount: insertedIds.length, ids: insertedIds };
  });
}

function daysBetweenIso(a: string, b: string): number {
  const ms = Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`));
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : 999;
}

/**
 * Multi-Signal Bank Statement Reconciliation Engine (B5):
 * Matches using amount + direction + date proximity + reference number + counterparty/description.
 * Never relies exclusively on exact amount matching!
 */
export function runMultiSignalReconciliationTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  params?: { statementId?: string }
) {
  assertTreasuryRole(db, actor);
  return runInTransaction(db, () => {
    const stmts = params?.statementId
      ? (db
          .prepare(`SELECT * FROM bank_statements WHERE business_id = ? AND id = ? AND status = 'unmatched'`)
          .all(actor.businessId, params.statementId) as Array<Record<string, unknown>>)
      : (db
          .prepare(`SELECT * FROM bank_statements WHERE business_id = ? AND status = 'unmatched'`)
          .all(actor.businessId) as Array<Record<string, unknown>>);

    const alreadyMatchedIds = new Set(
      (
        db
          .prepare(`SELECT matched_payment_id FROM bank_statements WHERE business_id = ? AND status = 'matched' AND matched_payment_id IS NOT NULL`)
          .all(actor.businessId) as Array<{ matched_payment_id: string }>
      ).map((r) => r.matched_payment_id)
    );

    const payments = db
      .prepare(`SELECT * FROM settlement_payments WHERE business_id = ? AND status = 'posted'`)
      .all(actor.businessId) as Array<{
      id: string;
      direction: string;
      party_name: string;
      date_iso: string;
      total_amount_rial: number;
      reference_number: string;
      notes: string;
    }>;

    const nowIso = new Date().toISOString();
    const matchedResults: Array<{ statementId: string; paymentId: string; score: number; signals: string[] }> = [];

    for (const s of stmts) {
      const sId = String(s.id);
      const sDir = String(s.direction) === 'out' ? 'pay' : 'receive';
      const sAmt = Number(s.amount_rial);
      const sDate = String(s.tx_date_iso);
      const sRef = String(s.reference_number ?? '').trim().toLowerCase();
      const sCp = `${String(s.counterparty_name ?? '')} ${String(s.description ?? '')}`.toLowerCase();

      let best: { paymentId: string; score: number; signals: string[] } | null = null;

      for (const p of payments) {
        if (alreadyMatchedIds.has(p.id)) continue;
        if (p.direction !== sDir) continue;
        if (p.total_amount_rial !== sAmt) continue;

        let score = 40;
        const signals: string[] = ['تطابق مبلغ و جهت تراکنش (+۴۰)'];

        const dayDiff = daysBetweenIso(sDate, p.date_iso);
        if (dayDiff === 0) {
          score += 25;
          signals.push('تطابق دقیق تاریخ (+۲۵)');
        } else if (dayDiff <= 3) {
          score += 15;
          signals.push(`نزدیکی تاریخ (${dayDiff} روز) (+۱۵)`);
        }

        const pRef = String(p.reference_number ?? '').trim().toLowerCase();
        if (sRef && pRef && (sRef === pRef || sRef.includes(pRef) || pRef.includes(sRef))) {
          score += 25;
          signals.push('تطابق شماره پیگیری/مرجع (+۲۵)');
        }

        const pName = String(p.party_name ?? '').trim().toLowerCase();
        if (pName && sCp.includes(pName)) {
          score += 10;
          signals.push('تطابق نام طرف‌حساب (+۱۰)');
        }

        if (score >= 55 && (!best || score > best.score)) {
          best = { paymentId: p.id, score, signals };
        }
      }

      if (best) {
        alreadyMatchedIds.add(best.paymentId);
        db.prepare(
          `UPDATE bank_statements
           SET status = 'matched', matched_payment_id = ?, match_score = ?,
               match_explanation_json = ?, reconciled_by_user_id = ?, reconciled_at_iso = ?
           WHERE id = ? AND business_id = ?`
        ).run(
          best.paymentId,
          best.score,
          JSON.stringify(best.signals),
          actor.userId,
          nowIso,
          sId,
          actor.businessId
        );
        matchedResults.push({ statementId: sId, ...best });
      }
    }

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'تطبیق چندسیگناله صورت‌حساب بانکی',
      targetType: 'bank_reconciliation',
      targetId: actor.businessId,
      summary: `${matchedResults.length} تراکنش با بررسی چندسیگناله تطبیق داده شد`,
    });

    return { ok: true, matchedCount: matchedResults.length, matches: matchedResults };
  });
}

export function reverseStatementMatchTx(
  db: DatabaseSync,
  actor: LifecycleActor,
  statementId: string
) {
  assertTreasuryRole(db, actor);
  return runInTransaction(db, () => {
    const row = db
      .prepare('SELECT id, status FROM bank_statements WHERE id = ? AND business_id = ?')
      .get(statementId, actor.businessId) as { id: string; status: string } | undefined;
    if (!row) throw new HttpServiceError(404, 'ردیف صورت‌حساب یافت نشد.');
    if (row.status !== 'matched') throw new HttpServiceError(400, 'این ردیف در وضعیت تطبیق‌شده نیست.');

    db.prepare(
      `UPDATE bank_statements
       SET status = 'unmatched', matched_payment_id = NULL, match_score = 0,
           match_explanation_json = '[]', reconciled_by_user_id = NULL, reconciled_at_iso = NULL
       WHERE id = ? AND business_id = ?`
    ).run(row.id, actor.businessId);

    insertAuditLogRow(db, {
      businessId: actor.businessId,
      userId: actor.userId,
      userName: actor.name,
      userRole: actor.role,
      action: 'لغو تطبیق صورت‌حساب بانکی',
      targetType: 'bank_statement',
      targetId: row.id,
      summary: 'تطبیق بانکی با ثبت سابقه به حالت تطبیق‌نشده برگشت',
    });

    return { ok: true, id: row.id, status: 'unmatched' };
  });
}
