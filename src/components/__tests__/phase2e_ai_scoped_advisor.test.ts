import { describe, expect, it } from 'vitest';
import { buildBusinessAdvisorContext } from '../../../server/ai/advisorContext.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';

function fixture(permissions: string[]): WorkspaceSnapshot {
  return {
    business: { id: 'biz_ai_scope', name: 'بریس آزمایش', tradeSegment: 'medical' },
    parties: [],
    products: [],
    warehouses: [],
    batches: [],
    invoices: [],
    checks: [],
    expenses: [],
    journalEntries: [],
    reviewQueue: [],
    auditLogs: [],
    messages: [],
    aiMemories: [],
    automations: [],
    paymentPromises: [],
    employees: [],
    fixedAssets: [],
    loans: [],
    inventoryMovements: [],
    contracts: [],
    businesses: [],
    users: [],
    authContext: {
      permissions,
    } as WorkspaceSnapshot['authContext'],
  } as unknown as WorkspaceSnapshot;
}

describe('AI Advisor — permission-aware business facts', () => {
  it('does not turn a missing finance permission into a false zero balance', () => {
    const context = buildBusinessAdvisorContext(fixture(['sales.customer.read']), '2026-12-21');

    expect(context.cashAndBankTomanText).toContain('قابل مشاهده نیست');
    expect(context.receivables7dText).toContain('قابل مشاهده نیست');
    expect(context.payables7dText).toContain('قابل مشاهده نیست');
    expect(context.operatingProfitText).toContain('قابل مشاهده نیست');
    expect(context.cashAndBankTomanText).not.toMatch(/(?:^|\\D)0(?:\\D|$)/);
  });

  it('preserves a real zero when an authorized ledger is actually empty', () => {
    const context = buildBusinessAdvisorContext(fixture(['finance.reports.read']), '2026-12-21');

    expect(context.cashAndBankTomanText).not.toContain('قابل مشاهده نیست');
    expect(context.receivables7dText).not.toContain('قابل مشاهده نیست');
    expect(context.operatingProfitText).not.toContain('قابل مشاهده نیست');
  });

  it('fails closed when an older snapshot has no authoritative authorization context', () => {
    const snapshot = fixture([]);
    snapshot.authContext = undefined;
    const context = buildBusinessAdvisorContext(snapshot, '2026-12-21');

    expect(context.cashAndBankTomanText).toContain('قابل مشاهده نیست');
    expect(context.operatingProfitText).toContain('قابل مشاهده نیست');
  });
});
