import { describe, expect, it, vi } from 'vitest';
import { GeminiAiProvider } from '../../../server/ai/provider.ts';

describe('Historical document extraction normalization', () => {
  it('preserves signed ledger and bank amounts while converting Rial/Toman without changing their sign', async () => {
    const provider = new GeminiAiProvider('test-key');
    vi.spyOn(provider as any, 'callWithModelFailover').mockResolvedValue({
      usedModel: 'gemini-test',
      outputText: JSON.stringify({
        documentKind: 'customer_ledger',
        title: 'دفتر حساب آزمایشی',
        summary: 'مانده و گردش تاریخی',
        overallConfidence: 0.91,
        estimatedPageCount: 2,
        hasMoreRecords: false,
        currency: 'toman',
        partyName: 'فروشگاه نمونه',
        documentNumber: 'L-1403-01',
        documentDateIso: '',
        records: [
          {
            rowIndex: 1,
            pageNumber: 1,
            recordType: 'ledger_entry',
            name: 'فروشگاه نمونه',
            description: 'اصلاح بدهکار',
            amountRaw: -120000,
            currency: 'toman',
            direction: 'debit',
            runningBalanceRaw: -450000,
            confidence: 0.94,
            fieldConfidence: { amountRaw: 0.92, runningBalanceRaw: 0.96 },
            warnings: [],
          },
          {
            rowIndex: 2,
            pageNumber: 2,
            recordType: 'bank_transaction',
            name: 'واریز اصلاحی',
            description: 'مبلغ چاپ‌شده با علامت منفی',
            amountRaw: -2750000,
            currency: 'rial',
            direction: 'out',
            runningBalanceRaw: -8100000,
            confidence: 0.88,
            fieldConfidence: { amountRaw: 0.9, runningBalanceRaw: 0.9 },
            warnings: [],
          },
        ],
        warnings: [],
      }),
    });

    const result = await provider.analyzeHistoricalDocument('QQ==', 'application/pdf', 'ledger.pdf');

    expect(result.records).toHaveLength(2);
    expect(result.records[0].amountRaw).toBe(-120000);
    expect(result.records[0].amountRial).toBe(-1_200_000);
    expect(result.records[0].runningBalanceRaw).toBe(-450000);
    expect(result.records[1].amountRaw).toBe(-2_750_000);
    expect(result.records[1].amountRial).toBe(-2_750_000);
    expect(result.records[1].runningBalanceRaw).toBe(-8_100_000);
  });

  it('fails closed when extraction reaches the 150-row cap, even if the model reports no more rows', async () => {
    const provider = new GeminiAiProvider('test-key');
    vi.spyOn(provider as any, 'callWithModelFailover').mockResolvedValue({
      usedModel: 'gemini-test',
      outputText: JSON.stringify({
        documentKind: 'product_catalog',
        title: 'فهرست بزرگ کالا',
        summary: 'بیش از سقف مجاز ردیف استخراج‌شده',
        overallConfidence: 0.9,
        hasMoreRecords: false,
        records: Array.from({ length: 150 }, (_, index) => ({
          rowIndex: index + 1,
          recordType: 'product',
          name: `کالای ${index + 1}`,
          confidence: 0.9,
          currency: 'rial',
          unitPriceRaw: 1000,
        })),
        warnings: [],
      }),
    });
    const result = await provider.analyzeHistoricalDocument('QQ==', 'application/pdf', 'large-catalog.pdf');
    expect(result.records).toHaveLength(150);
    expect(result.mayBeTruncated).toBe(true);
    expect(result.warnings).toContain('کامل‌بودن سند تأیید نشده است؛ ورود گروهی تا بررسی نسخه کامل‌تر غیرفعال شد.');
  });

  it('marks a short extraction incomplete when the model reports more records', async () => {
    const provider = new GeminiAiProvider('test-key');
    vi.spyOn(provider as any, 'callWithModelFailover').mockResolvedValue({
      usedModel: 'gemini-test',
      outputText: JSON.stringify({
        documentKind: 'product_catalog',
        title: 'فهرست ناقص کالا',
        summary: 'مدل ادامه‌دار بودن سند را گزارش کرده است',
        overallConfidence: 0.7,
        hasMoreRecords: true,
        records: [{
          rowIndex: 1,
          recordType: 'product',
          name: 'سرنگ آزمایشی',
          confidence: 0.8,
          currency: 'rial',
          unitPriceRaw: 1000,
        }],
        warnings: [],
      }),
    });
    const result = await provider.analyzeHistoricalDocument('QQ==', 'application/pdf', 'partial-catalog.pdf');
    expect(result.records).toHaveLength(1);
    expect(result.mayBeTruncated).toBe(true);
    expect(result.warnings).toContain('کامل‌بودن سند تأیید نشده است؛ ورود گروهی تا بررسی نسخه کامل‌تر غیرفعال شد.');
  });


  it('rejects impossible calendar dates from historical OCR while preserving valid leap days', async () => {
    const provider = new GeminiAiProvider('test-key');
    vi.spyOn(provider as any, 'callWithModelFailover').mockResolvedValue({
      usedModel: 'gemini-test',
      outputText: JSON.stringify({
        documentKind: 'customer_ledger',
        title: 'دفتر تاریخ‌دار آزمایشی',
        summary: 'بررسی اعتبار تقویمی تاریخ‌های استخراج‌شده',
        overallConfidence: 0.9,
        hasMoreRecords: false,
        documentDateIso: '2024-13-40',
        records: [
          {
            rowIndex: 1,
            pageNumber: 1,
            recordType: 'ledger_entry',
            dateIso: '2024-02-30',
            confidence: 0.96,
            fieldConfidence: { dateIso: 0.99 },
            warnings: [],
          },
          {
            rowIndex: 2,
            pageNumber: 1,
            recordType: 'ledger_entry',
            dateIso: '2024-02-29',
            confidence: 0.96,
            fieldConfidence: { dateIso: 0.99 },
            warnings: [],
          },
        ],
        warnings: [],
      }),
    });

    const result = await provider.analyzeHistoricalDocument('QQ==', 'application/pdf', 'dated-ledger.pdf');

    expect(result.documentDateIso).toBe('');
    expect(result.warnings).toContain('تاریخ سربرگ سند از نظر تقویمی معتبر نبود و خالی نگه داشته شد.');
    expect(result.records[0].dateIso).toBe('');
    expect(result.records[0].fieldConfidence.dateIso).toBe(0);
    expect(result.records[0].warnings).toContain('تاریخ این ردیف از نظر تقویمی معتبر نیست و برای بررسی خالی نگه داشته شد.');
    expect(result.records[1].dateIso).toBe('2024-02-29');
  });

});
