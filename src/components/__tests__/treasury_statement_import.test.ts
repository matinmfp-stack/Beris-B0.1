import { describe, expect, it } from 'vitest';
import { parseStatementCsv } from '../enterprise/TreasuryReconcileTab.tsx';

describe('Treasury statement CSV mapping', () => {
  it('maps Persian CSV fields, converts toman amounts to rial and keeps Jalali dates for server validation', () => {
    const rows = parseStatementCsv(
      'تاریخ,جهت,مبلغ (تومان),شماره پیگیری,طرف حساب,شرح\n۱۴۰۳/۰۱/۱۵,واریز,۱۲۳۴۵,TR-1,مشتری الف,"پرداخت، سفارش ۱"',
      'bank_1'
    );
    expect(rows).toEqual([{
      bankAccountId: 'bank_1',
      txDateIso: '۱۴۰۳/۰۱/۱۵',
      direction: 'in',
      amountRial: '123450',
      referenceNumber: 'TR-1',
      counterpartyName: 'مشتری الف',
      description: 'پرداخت، سفارش ۱',
    }]);
  });

  it('infers debit/credit direction from signed values when no direction column is present', () => {
    const rows = parseStatementCsv(
      'Date,Amount,Reference\n2026-12-01,-2500,DB-1\n2026-12-02,4500,CR-1',
      'bank_1'
    );
    expect(rows.map((row) => ({ direction: row.direction, amount: row.amountRial }))).toEqual([
      { direction: 'out', amount: '2500' },
      { direction: 'in', amount: '4500' },
    ]);
  });

  it('supports tab-separated exports and rejects files without date/amount columns', () => {
    const rows = parseStatementCsv(
      'Date\tDirection\tAmount\n2026-12-01\tout\t1000',
      'bank_1'
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ txDateIso: '2026-12-01', direction: 'out', amountRial: '1000' });
    expect(() => parseStatementCsv('Name,Reference\nA,1', 'bank_1')).toThrow(/ستون تاریخ و مبلغ/);
  });
});
