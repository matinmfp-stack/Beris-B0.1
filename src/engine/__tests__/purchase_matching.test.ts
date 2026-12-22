import { describe, expect, it } from 'vitest';
import { suggestPurchaseProductMatches } from '../purchaseMatching.ts';

const catalog = [
  { id: 'p1', name: 'دستکش نیتریل سایز متوسط', sku: 'GLV-M' },
  { id: 'p2', name: 'دستکش لاتکس سایز کوچک', sku: 'LAT-S' },
  { id: 'p3', name: 'سرنگ ۵ سی‌سی', sku: 'SYR-5' },
];

describe('purchase invoice product matching suggestions', () => {
  it('ranks an exact Persian catalog description first', () => {
    const matches = suggestPurchaseProductMatches('دستکش نیتریل سایز متوسط', catalog);
    expect(matches[0]).toMatchObject({ productId: 'p1', score: 1, reason: 'exact_name' });
  });

  it('matches a SKU printed in the invoice description', () => {
    const matches = suggestPurchaseProductMatches('دستکش GLV-M', catalog);
    expect(matches[0]).toMatchObject({ productId: 'p1', score: 0.99, reason: 'sku' });
  });

  it('normalizes Arabic/Persian glyph variants and Persian digits', () => {
    const matches = suggestPurchaseProductMatches('سرنگ 5 سی سی', catalog);
    expect(matches[0]?.productId).toBe('p3');
  });

  it('returns no candidate for unrelated text', () => {
    expect(suggestPurchaseProductMatches('هزینه ارسال بار', catalog)).toEqual([]);
  });

  it('limits candidate count and preserves deterministic ordering', () => {
    const expanded = [...catalog, { id: 'p4', name: 'دستکش نیتریل سایز بزرگ', sku: 'GLV-L' }];
    const matches = suggestPurchaseProductMatches('دستکش نیتریل سایز', expanded, 2);
    expect(matches).toHaveLength(2);
    expect(matches[0].productId).toBe('p1');
  });
});
