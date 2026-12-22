import { normalizePersianText, normalizePersianTight } from './persian.ts';

export interface PurchaseCatalogProduct {
  id: string;
  name: string;
  sku?: string | null;
  barcode?: string | null;
}

export type ProductMatchReason = 'exact_name' | 'name_contains' | 'sku' | 'token_overlap';

export interface PurchaseProductMatchCandidate {
  productId: string;
  productName: string;
  sku?: string;
  score: number;
  reason: ProductMatchReason;
}

function tokens(value: string): string[] {
  return normalizePersianText(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2);
}

/**
 * Deterministic suggestions only. A candidate is never selected automatically;
 * the reviewer must explicitly choose the catalog product before saving a
 * purchase invoice draft.
 */
export function suggestPurchaseProductMatches(
  description: string,
  products: PurchaseCatalogProduct[],
  limit = 3
): PurchaseProductMatchCandidate[] {
  const query = normalizePersianText(description);
  const tightQuery = normalizePersianTight(description);
  if (!query || !tightQuery) return [];

  const queryTokens = new Set(tokens(description));
  const candidates = products.map((product) => {
    const name = normalizePersianText(product.name);
    const tightName = normalizePersianTight(product.name);
    const sku = normalizePersianTight(product.sku ?? '');
    const barcode = normalizePersianTight(product.barcode ?? '');
    const productTokens = new Set(tokens(product.name));
    const overlap = [...queryTokens].filter((token) => productTokens.has(token)).length;
    const union = new Set([...queryTokens, ...productTokens]).size;
    const tokenScore = union > 0 ? overlap / union : 0;

    let score = 0;
    let reason: ProductMatchReason = 'token_overlap';
    if (tightQuery === tightName) {
      score = 1;
      reason = 'exact_name';
    } else if ((sku && tightQuery.includes(sku)) || (barcode && tightQuery.includes(barcode))) {
      score = 0.99;
      reason = 'sku';
    } else if (query.includes(name) || name.includes(query) || tightQuery.includes(tightName) || tightName.includes(tightQuery)) {
      score = 0.9;
      reason = 'name_contains';
    } else {
      score = Math.min(0.84, tokenScore * 0.84);
      reason = 'token_overlap';
    }

    return {
      productId: product.id,
      productName: product.name,
      ...(product.sku ? { sku: product.sku } : {}),
      score: Math.round(score * 1000) / 1000,
      reason,
    };
  });

  return candidates
    .filter((candidate) => candidate.score >= 0.35)
    .sort((a, b) => b.score - a.score || a.productName.localeCompare(b.productName))
    .slice(0, Math.max(0, Math.min(10, Math.trunc(limit))));
}
