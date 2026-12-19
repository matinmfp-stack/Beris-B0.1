import { describe, expect, it } from 'vitest';
import {
  assertPeriodNotLocked,
  computeCashFlowForecast,
  computeInvoiceTotals,
  computeLiquiditySummary,
  computePartyBalances,
  computeProfitAndLoss,
  computeTrialBalance,
  createReversalJournal,
  generateJournalForCheckReceipt,
  generateJournalForCheckStatusChange,
  generateJournalForInvoice,
  generateJournalForSettlement,
  getCheckReminderStage,
  validateMoadianReadiness,
  validateSayadId,
} from '../accounting.ts';
import { addDaysIso, gregorianToJalali, jalaliToGregorian, toJalali } from '../jalali.ts';
import { applyBasisPoints, formatToman, rialToToman, tomanToRial } from '../money.ts';
import { normalizePersianText, persianMatch, toPersianDigits } from '../persian.ts';
import type { CheckRecord, InvoiceRecord, Party } from '../types.ts';

describe('Persian normalization and Jalali calendar', () => {
  it('normalizes Arabic/Persian variants and ZWNJ in search', () => {
    expect(normalizePersianText('كريمى\u200cپور')).toBe('کریمی پور');
    expect(persianMatch('محمد‌علی رضایی', 'محمدعلی')).toBe(true);
    expect(persianMatch('كالاي لبني', 'کالای')).toBe(true);
    expect(toPersianDigits(12500)).toBe('۱۲۵۰۰');
  });

  it('converts Gregorian to Jalali and back accurately', () => {
    const j = gregorianToJalali(2026, 3, 21); // 1 Farvardin 1405
    expect(j).toEqual({ jy: 1405, jm: 1, jd: 1 });
    const g = jalaliToGregorian(1405, 1, 1);
    expect(g).toEqual({ gy: 2026, gm: 3, gd: 21 });
    expect(toJalali('2026-12-14').formattedAscii).toBe('1405/09/23');
    expect(addDaysIso('2026-12-14', 7)).toBe('2026-12-21');
  });
});

describe('Integer-only money arithmetic', () => {
  it('converts Toman to Rial and formats without floating-point drift', () => {
    const rial = tomanToRial(1_250_000);
    expect(rial).toBe(12_500_000);
    expect(rialToToman(rial)).toBe(1_250_000);
    expect(formatToman(rial)).toBe('۱٬۲۵۰٬۰۰۰ تومان');
    // 10% VAT on 333,335 Rials -> 33,334 (half-up)
    expect(applyBasisPoints(333_335, 1000)).toBe(33_334);
  });

  it('rejects floating point amounts', () => {
    expect(() => tomanToRial(10.5)).toThrow();
  });
});

describe('Deterministic invoice calculation & double-entry ledger', () => {
  it('computes totals, line discounts, invoice discount, VAT, and partial payments', () => {
    const computed = computeInvoiceTotals({
      type: 'sale',
      partyId: 'p1',
      issueDateIso: '2026-12-14',
      dueDateIso: '2027-01-13',
      lines: [
        { description: 'شیر پاستوریزه', qty: 10, unit: 'کارتن', unitPriceRial: 2_500_000, discountRial: 500_000 },
        { description: 'پنیر سفید', qty: 5, unit: 'بسته', unitPriceRial: 1_200_000 },
      ],
      invoiceDiscountRial: 500_000,
      taxRateBps: 1000, // 10%
      paidCashRial: 5_000_000,
      paidBankRial: 10_000_000,
    });

    // Line 1: 25,000,000 - 500,000 = 24,500,000
    // Line 2: 6,000,000
    // Subtotal: 30,500,000 - 500,000 invoice discount = 30,000,000 taxable
    // VAT 10%: 3,000,000 -> Grand total: 33,000,000
    // Paid: 15,000,000 -> Remaining credit: 18,000,000
    expect(computed.grossTotalRial).toBe(31_000_000);
    expect(computed.taxableBaseRial).toBe(30_000_000);
    expect(computed.taxTotalRial).toBe(3_000_000);
    expect(computed.grandTotalRial).toBe(33_000_000);
    expect(computed.remainingCreditRial).toBe(18_000_000);
    expect(computed.paymentType).toBe('mixed');

    const journal = generateJournalForInvoice(
      {
        id: 'inv_1',
        businessId: 'biz_1',
        number: 'F-1001',
        type: 'sale',
        partyId: 'p1',
        partyName: 'آقای رضایی',
        issueDateIso: '2026-12-14',
        createdBy: 'u1',
        ...computed,
      },
      '2026-12-14T08:00:00Z'
    );

    const debitSum = journal.lines.reduce((s, l) => s + l.debitRial, 0);
    const creditSum = journal.lines.reduce((s, l) => s + l.creditRial, 0);
    expect(debitSum).toBe(33_000_000);
    expect(creditSum).toBe(33_000_000);

    const tb = computeTrialBalance([journal]);
    expect(tb.find((r) => r.accountCode === '1010')?.netBalanceRial).toBe(5_000_000);
    expect(tb.find((r) => r.accountCode === '1020')?.netBalanceRial).toBe(10_000_000);
    expect(tb.find((r) => r.accountCode === '1100')?.netBalanceRial).toBe(18_000_000);
    expect(tb.find((r) => r.accountCode === '4100')?.netBalanceRial).toBe(-30_000_000);
  });

  it('supports sale returns and full audit-safe reversals', () => {
    const ret = computeInvoiceTotals({
      type: 'sale_return',
      partyId: 'p1',
      issueDateIso: '2026-12-14',
      dueDateIso: '2026-12-14',
      lines: [{ description: 'شیر پاستوریزه', qty: 2, unit: 'کارتن', unitPriceRial: 2_500_000 }],
      taxRateBps: 0,
    });
    const jRet = generateJournalForInvoice(
      {
        id: 'inv_ret_1',
        businessId: 'biz_1',
        number: 'R-1001',
        type: 'sale_return',
        partyId: 'p1',
        partyName: 'آقای رضایی',
        issueDateIso: '2026-12-14',
        createdBy: 'u1',
        ...ret,
      },
      '2026-12-14T09:00:00Z'
    );
    const jRev = createReversalJournal(jRet, 'اشتباه ثبت', 'u1', '2026-12-14', '2026-12-14T09:05:00Z');
    const tb = computeTrialBalance([jRet, jRev]);
    for (const row of tb) {
      expect(row.netBalanceRial).toBe(0);
    }
  });
});

describe('Check lifecycle, aging, risk score, and period lock', () => {
  it('handles check lifecycle transitions and restores debt on bounce', () => {
    const party: Party = {
      id: 'p1',
      businessId: 'biz_1',
      name: 'آقای رضایی',
      type: 'customer',
      phone: '09121112233',
      creditLimitRial: 500_000_000,
      createdAt: '2026-11-01',
    };

    const saleComputed = computeInvoiceTotals({
      type: 'sale',
      partyId: 'p1',
      issueDateIso: '2026-10-01',
      dueDateIso: '2026-11-01',
      lines: [{ description: 'برنج', qty: 10, unit: 'کیسه', unitPriceRial: 10_000_000 }],
    });

    const inv: InvoiceRecord = {
      id: 'inv_sale_1',
      businessId: 'biz_1',
      number: 'F-1',
      type: 'sale',
      status: 'confirmed',
      partyId: 'p1',
      partyName: 'آقای رضایی',
      issueDateIso: '2026-10-01',
      dueDateIso: '2026-11-01',
      createdBy: 'u1',
      createdAt: '2026-10-01',
      ...saleComputed,
    };

    const chk: CheckRecord = {
      id: 'chk_1',
      businessId: 'biz_1',
      direction: 'receivable',
      partyId: 'p1',
      partyName: 'آقای رضایی',
      sayadId: '1234567890123456',
      serialNumber: '450012',
      bankName: 'ملت',
      amountRial: 60_000_000,
      issueDateIso: '2026-10-01',
      dueDateIso: '2026-12-15',
      status: 'in_flow',
      createdAt: '2026-10-01',
      updatedAt: '2026-10-01',
    };

    const jSale = generateJournalForInvoice(inv, '2026-10-01');
    const jChk = generateJournalForCheckReceipt(chk, 'u1', '2026-10-01');
    const jBounce = generateJournalForCheckStatusChange(
      chk,
      'in_flow',
      'bounced',
      '2026-12-14',
      'u1',
      '2026-12-14'
    );
    expect(jBounce).not.toBeNull();

    const bouncedChk: CheckRecord = { ...chk, status: 'bounced' };
    const balances = computePartyBalances([party], [inv], [bouncedChk], [jSale, jChk, jBounce!], '2026-12-14');
    // Since check bounced, full 100,000,000 is back in receivable!
    expect(balances[0].netReceivableRial).toBe(100_000_000);
    expect(balances[0].bouncedChecksCount).toBe(1);
    expect(balances[0].maxOverdueDays).toBe(43); // 2026-11-01 to 2026-12-14
    expect(balances[0].aging.days31To60Rial).toBe(100_000_000);
    expect(balances[0].riskScore).toBeGreaterThan(40);

    // Invalid transition after cleared
    expect(() =>
      generateJournalForCheckStatusChange(chk, 'cleared', 'bounced', '2026-12-14', 'u1', '2026-12-14')
    ).toThrow();
  });

  it('computes liquidity summary, reminder stages, period locks, Sayad & Moadian checks', () => {
    expect(getCheckReminderStage('2026-12-15', '2026-12-14')).toBe(1);
    expect(getCheckReminderStage('2026-12-17', '2026-12-14')).toBe(3);
    expect(getCheckReminderStage('2026-12-21', '2026-12-14')).toBe(7);
    expect(getCheckReminderStage('2026-12-10', '2026-12-14')).toBe('overdue');

    expect(() => assertPeriodNotLocked('2026-11-30', '2026-12-01')).toThrow();
    expect(() => assertPeriodNotLocked('2026-12-02', '2026-12-01')).not.toThrow();

    expect(validateSayadId('۱۲۳۴۵۶۷۸۹۰۱۲۳۴۵۶').valid).toBe(true);
    expect(validateSayadId('1234').valid).toBe(false);

    const moadian = validateMoadianReadiness(
      { type: 'sale', taxRateBps: 1000, grandTotalRial: 10_000_000 },
      { name: 'آقای رضایی', nationalOrEconomicId: '' }
    );
    expect(moadian.ready).toBe(false);

    const liq = computeLiquiditySummary([], [], [], '2026-12-14');
    expect(liq.totalLiquidRial).toBe(0);
  });

  it('records customer settlements, computes P&L, and forecasts 30/60/90 cash flow with scenarios', () => {
    const party: Party = {
      id: 'p1',
      businessId: 'b1',
      name: 'مشتری نمونه',
      type: 'customer',
      phone: '09121110000',
      creditLimitRial: 100_000_000,
      createdAt: '2026-12-01',
    };

    const sale = computeInvoiceTotals({
      type: 'sale',
      partyId: 'p1',
      issueDateIso: '2026-12-01',
      dueDateIso: '2026-12-24',
      lines: [{ description: 'شیر', qty: 10, unit: 'کارتن', unitPriceRial: 5_000_000 }],
    });
    const inv: InvoiceRecord = {
      id: 'inv_f1',
      businessId: 'b1',
      number: 'F-10',
      type: 'sale',
      status: 'confirmed',
      partyId: 'p1',
      partyName: 'مشتری نمونه',
      issueDateIso: '2026-12-01',
      dueDateIso: '2026-12-24',
      createdBy: 'u1',
      createdAt: '2026-12-01',
      ...sale,
    };
    const jSale = generateJournalForInvoice(inv, '2026-12-01');
    const jSettle = generateJournalForSettlement(
      {
        id: 'stl_1',
        businessId: 'b1',
        direction: 'receive',
        partyId: 'p1',
        partyName: 'مشتری نمونه',
        amountRial: 20_000_000,
        channel: 'bank',
        dateIso: '2026-12-14',
      },
      'u1',
      '2026-12-14'
    );

    const pnl = computeProfitAndLoss([jSale, jSettle]);
    expect(pnl.salesRevenueRial).toBe(50_000_000);
    expect(pnl.operatingProfitRial).toBe(50_000_000);

    const chk: CheckRecord = {
      id: 'chk_f1',
      businessId: 'b1',
      direction: 'receivable',
      partyId: 'p1',
      partyName: 'مشتری نمونه',
      sayadId: '1234567890123456',
      serialNumber: '100',
      bankName: 'ملت',
      amountRial: 30_000_000,
      issueDateIso: '2026-12-14',
      dueDateIso: '2026-12-29', // 15 days ahead
      status: 'in_flow',
      createdAt: '2026-12-14',
      updatedAt: '2026-12-14',
    };

    const base = computeCashFlowForecast(
      [jSale, jSettle],
      [{ ...inv, remainingCreditRial: 30_000_000 }],
      [chk],
      [party],
      '2026-12-14',
      30,
      'baseline'
    );
    expect(base.startingLiquidRial).toBe(20_000_000);
    expect(base.totalInflowRial).toBe(60_000_000);
    expect(base.endingProjectedRial).toBe(80_000_000);

    const withoutChk = computeCashFlowForecast(
      [jSale, jSettle],
      [{ ...inv, remainingCreditRial: 30_000_000 }],
      [chk],
      [party],
      '2026-12-14',
      30,
      'exclude_specific_check',
      'chk_f1'
    );
    expect(withoutChk.endingProjectedRial).toBe(50_000_000);
  });
});

