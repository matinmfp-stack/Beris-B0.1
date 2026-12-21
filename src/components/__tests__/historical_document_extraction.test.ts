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
});
