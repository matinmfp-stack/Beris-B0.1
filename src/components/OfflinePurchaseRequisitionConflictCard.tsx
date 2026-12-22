import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n/index.tsx';
import type { SyncConflictItem } from '../lib/offline.ts';

interface PurchaseRequisitionLine {
  productId: string;
  qty: number;
  unitPriceRial: number;
}

interface PurchaseRequisitionPayload {
  lines: PurchaseRequisitionLine[];
  neededByIso?: string;
  departmentId?: string | null;
  notes?: string;
}

interface EditableLine {
  productId: string;
  qty: string;
  unitPriceRial: string;
}

interface OfflinePurchaseRequisitionConflictCardProps {
  conflict: SyncConflictItem;
  products: Array<{ id: string; name: string }>;
  busy?: boolean;
  canRetry?: boolean;
  onRetry: (body: PurchaseRequisitionPayload) => Promise<void>;
  onDiscard: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parsePayload(value: unknown): PurchaseRequisitionPayload | null {
  if (!isRecord(value) || !Array.isArray(value.lines) || value.lines.length === 0 || value.lines.length > 50) {
    return null;
  }

  const lines: PurchaseRequisitionLine[] = [];
  for (const candidate of value.lines) {
    if (!isRecord(candidate) || typeof candidate.productId !== 'string' || !candidate.productId) return null;
    const qty = Number(candidate.qty);
    const unitPriceRial = Number(candidate.unitPriceRial);
    if (!Number.isSafeInteger(qty) || qty <= 0 || !Number.isSafeInteger(unitPriceRial) || unitPriceRial < 0) {
      return null;
    }
    lines.push({ productId: candidate.productId, qty, unitPriceRial });
  }

  return {
    lines,
    ...(typeof value.neededByIso === 'string' ? { neededByIso: value.neededByIso } : {}),
    ...(typeof value.departmentId === 'string' || value.departmentId === null
      ? { departmentId: value.departmentId as string | null }
      : {}),
    ...(typeof value.notes === 'string' ? { notes: value.notes } : {}),
  };
}

function parseWholeNumber(value: string): number {
  if (!/^\d+$/.test(value)) return Number.NaN;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
}

export function OfflinePurchaseRequisitionConflictCard({
  conflict,
  products,
  busy = false,
  canRetry = true,
  onRetry,
  onDiscard,
}: OfflinePurchaseRequisitionConflictCardProps) {
  const { t } = useI18n();
  const payload = useMemo(() => parsePayload(conflict.mutation.body), [conflict.mutation.body]);
  const [submitting, setSubmitting] = useState(false);
  const [values, setValues] = useState<EditableLine[]>(() =>
    payload?.lines.map((line) => ({
      productId: line.productId,
      qty: String(line.qty),
      unitPriceRial: String(line.unitPriceRial),
    })) ?? []
  );
  const isBusy = busy || submitting;
  const valid = Boolean(payload) &&
    values.length === payload?.lines.length &&
    values.every((line) => {
      const productExists = products.some((product) => product.id === line.productId);
      const qty = parseWholeNumber(line.qty);
      const unitPriceRial = parseWholeNumber(line.unitPriceRial);
      return productExists && Number.isSafeInteger(qty) && qty > 0 &&
        Number.isSafeInteger(unitPriceRial) && unitPriceRial >= 0;
    });

  const updateLine = (index: number, patch: Partial<EditableLine>) => {
    setValues((current) => current.map((line, lineIndex) =>
      lineIndex === index ? { ...line, ...patch } : line
    ));
  };

  const handleRetry = async () => {
    if (!payload || !valid || isBusy) return;
    const nextPayload: PurchaseRequisitionPayload = {
      ...payload,
      lines: values.map((line) => ({
        productId: line.productId,
        qty: parseWholeNumber(line.qty),
        unitPriceRial: parseWholeNumber(line.unitPriceRial),
      })),
    };
    setSubmitting(true);
    try {
      await onRetry(nextPayload);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--status-warning)]/35 space-y-3 text-xs" data-testid="offline-purchase-requisition-conflict">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-[var(--status-warning)]" />
        <div className="min-w-0 flex-1">
          <div className="font-bold">{conflict.mutation.description}</div>
          <div className="mt-1 text-[var(--status-danger)]">{conflict.errorMessage}</div>
          <div className="mt-1 text-[10px] text-[var(--text-secondary)]">
            {t('نسخه فعلی سرور:', 'Current server version:')} v{conflict.serverVersion ?? '?'}
            {conflict.statusCode ? ' · HTTP ' + conflict.statusCode : ''}
            {' · '}
            {new Date(conflict.detectedAt).toLocaleString(t('fa-IR', 'en-US'))}
          </div>
        </div>
      </div>

      {payload ? (
        <>
          <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-3 space-y-2">
            <div className="font-semibold">{t('درخواست خرید نیازمند بازبینی', 'Purchase requisition needs review')}</div>
            <p className="text-[10px] leading-relaxed text-[var(--text-secondary)]">
              {t(
                'اقلام و مقادیر را با وضعیت فعلی کالاها و نیاز خرید تطبیق دهید. ارسال مجدد یک درخواست تازه با کلید یکتای جدید می‌سازد؛ درخواست قبلی کورکورانه تکرار نمی‌شود.',
                'Review the products and quantities against the current catalog and purchase need. Retrying creates a new request with a fresh idempotency key; the old request is never replayed blindly.'
              )}
            </p>
            {values.map((line, index) => {
              const productName = products.find((product) => product.id === line.productId)?.name ?? line.productId;
              return (
                <div key={payload.lines[index].productId + '_' + index} className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
                  <label className="block space-y-1">
                    <span className="block text-[10px] text-[var(--text-secondary)]">{t('کالا', 'Product')}</span>
                    <select
                      value={line.productId}
                      onChange={(event) => updateLine(index, { productId: event.target.value })}
                      disabled={isBusy}
                      aria-label={t('کالا برای ردیف ', 'Product for line ') + (index + 1)}
                      className="w-full min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] px-2 text-xs"
                    >
                      {!products.some((product) => product.id === line.productId) && (
                        <option value={line.productId}>{line.productId} · {t('دیگر در کاتالوگ نیست', 'no longer in catalog')}</option>
                      )}
                      {products.map((product) => (
                        <option key={product.id} value={product.id}>{product.name}</option>
                      ))}
                    </select>
                    <span className="sr-only">{productName}</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 min-w-0">
                      <span className="block text-[10px] text-[var(--text-secondary)]">{t('تعداد', 'Quantity')}</span>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={line.qty}
                        onChange={(event) => updateLine(index, { qty: event.target.value })}
                        aria-label={t('تعداد ردیف ', 'Quantity for line ') + (index + 1)}
                        disabled={isBusy}
                        className="w-full min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] px-2 text-xs tabular-nums"
                      />
                    </label>
                    <label className="space-y-1 min-w-0">
                      <span className="block text-[10px] text-[var(--text-secondary)]">{t('بهای واحد (ریال)', 'Unit price (Rial)')}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        value={line.unitPriceRial}
                        onChange={(event) => updateLine(index, { unitPriceRial: event.target.value })}
                        aria-label={t('بهای واحد ردیف ', 'Unit price for line ') + (index + 1)}
                        disabled={isBusy}
                        className="w-full min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] px-2 text-xs tabular-nums"
                      />
                    </label>
                  </div>
                </div>
              );
            })}
            {payload.notes && (
              <div className="pt-1 text-[10px] text-[var(--text-secondary)]">{t('یادداشت:', 'Notes:')} {payload.notes}</div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!valid || isBusy || !canRetry}
              onClick={() => void handleRetry()}
              className="min-h-[36px] px-3 rounded-xl bg-[var(--brand-primary)] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isBusy ? t('در حال ارسال…', 'Submitting…') : t('ارسال مجدد پس از اصلاح', 'Review and retry')}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={onDiscard}
              className="min-h-[36px] px-3 rounded-xl border border-[var(--border-hairline)] text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('صرف‌نظر و حفظ نسخه سرور', 'Discard local request')}
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={isBusy} onClick={onDiscard} className="min-h-[36px] px-3 rounded-xl border border-[var(--border-hairline)] cursor-pointer disabled:opacity-40">
            {t('صرف‌نظر و حفظ نسخه سرور', 'Discard local request')}
          </button>
        </div>
      )}
    </section>
  );
}
