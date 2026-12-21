import {
  computeLiquiditySummary,
  computePartyBalances,
  computeProfitAndLoss,
  getCheckReminderStage,
} from '../../src/engine/accounting.ts';
import { todayIsoDate } from '../../src/engine/jalali.ts';
import { formatToman } from '../../src/engine/money.ts';
import type { WorkspaceSnapshot } from '../../src/types/workspace.ts';
import type { BusinessAdvisorContext } from './provider.ts';

const FINANCE_UNAVAILABLE = 'در نمای مجاز فعلی قابل مشاهده نیست';

/**
 * Build AI facts exclusively from the authenticated user's server-scoped snapshot.
 * Missing permission is deliberately different from an authorized empty ledger.
 */
export function buildBusinessAdvisorContext(
  snapshot: WorkspaceSnapshot,
  todayIso: string = todayIsoDate()
): BusinessAdvisorContext {
  const canReadFinancialReports =
    snapshot.authContext?.permissions.includes('finance.reports.read') === true;

  const liquidity = canReadFinancialReports
    ? computeLiquiditySummary(snapshot.journalEntries, snapshot.invoices, snapshot.checks, todayIso)
    : null;
  const pnl = canReadFinancialReports
    ? computeProfitAndLoss(snapshot.journalEntries)
    : null;

  const partyBalances = computePartyBalances(
    snapshot.parties,
    snapshot.invoices,
    snapshot.checks,
    snapshot.journalEntries,
    todayIso
  );

  const dueSoonChecksCount = snapshot.checks.filter((check) => {
    if (check.status !== 'in_flow' && check.status !== 'deposited') return false;
    return getCheckReminderStage(check.dueDateIso, todayIso) !== null;
  }).length;

  const overdueCustomers = partyBalances
    .filter((party) => party.netReceivableRial > 0)
    .sort((a, b) => b.netReceivableRial - a.netReceivableRial)
    .slice(0, 3)
    .map((party) => ({
      name: party.partyName,
      balanceText: formatToman(party.netReceivableRial),
      overdueDays: party.maxOverdueDays,
    }));

  return {
    businessName: snapshot.business.name,
    cashAndBankTomanText: liquidity
      ? formatToman(liquidity.totalLiquidRial)
      : FINANCE_UNAVAILABLE,
    receivables7dText: liquidity
      ? formatToman(liquidity.receivablesDue7DaysRial)
      : FINANCE_UNAVAILABLE,
    payables7dText: liquidity
      ? formatToman(liquidity.payablesDue7DaysRial)
      : FINANCE_UNAVAILABLE,
    operatingProfitText: pnl
      ? formatToman(pnl.operatingProfitRial)
      : FINANCE_UNAVAILABLE,
    bouncedChecksCount: snapshot.checks.filter((check) => check.status === 'bounced').length,
    dueSoonChecksCount,
    lowStockNames: snapshot.products
      .filter((product) => product.stockQty <= product.minStockThreshold)
      .map((product) => product.name),
    overdueCustomers,
    pendingReviewsCount: snapshot.reviewQueue.filter((review) => review.status === 'pending').length,
  };
}
