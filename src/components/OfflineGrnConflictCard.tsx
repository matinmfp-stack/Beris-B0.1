import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n/index.tsx';
import type { SyncConflictItem } from '../lib/offline.ts';

interface OfflineGrnLine {
  productId: string;
  orderedQty?: number;
  acceptedQty: number;
  quarantinedQty?: number;
  damagedQty?: number;
  unitCostRial: number;
}

interface OfflineGrnPayload {
  poId: string;
  supplierId: string;
  warehouseId: string;
  receivedDateIso?: string;
  notes?: string;
  lines: OfflineGrnLine[];
}

interface OfflineGrnConflictCardProps {
  conflict: SyncConflictItem;
  products: Array<{ id: string; name: string }>;
  busy?: boolean;
  canRetry?: boolean;
  onRetry: (body: OfflineGrnPayload) => Promise<void>;
  onDiscard: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parsePayload(value: unknown): OfflineGrnPayload | null {
  if (!isRecord(value)) return null;
  if (typeof value.poId !== 'string' || typeof value.supplierId !== 'string' || typeof value.warehouseId !== 'string') {
    return null;
  }
  if (!Array.isArray(value.lines) || value.lines.length === 0) return null;

  const lines: OfflineGrnLine[] = [];
  for (const candidate of value.lines) {
    if (!isRecord(candidate) || typeof candidate.productId !== 'string' || !candidate.productId) return null;
    const acceptedQty = Number(candidate.acceptedQty ?? 0);
    const quarantinedQty = Number(candidate.quarantinedQty ?? 0);
    const damagedQty = Number(candidate.damagedQty ?? 0);
    const unitCostRial = Number(candidate.unitCostRial);
    const orderedQty = candidate.orderedQty === undefined ? undefined : Number(candidate.orderedQty);
    const values = [acceptedQty, quarantinedQty, damagedQty, unitCostRial, ...(orderedQty === undefined ? [] : [orderedQty])];
    if (values.some((number) => !Number.isSafeInteger(number) || number < 0)) return null;
    lines.push({ productId: candidate.productId, acceptedQty, quarantinedQty, damagedQty, unitCostRial, ...(orderedQty === undefined ? {} : { orderedQty }) });
  }

  return {
    poId: value.poId,
    supplierId: value.supplierId,
    warehouseId: value.warehouseId,
    ...(typeof value.receivedDateIso === 'string' ? { receivedDateIso: value.receivedDateIso } : {}),
    ...(typeof value.notes === 'string' ? { notes: value.notes } : {}),
    lines,
  };
}

function safeQuantity(value: string): number {
  if (!/^\d+$/.test(value)) return Number.NaN;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
}

export function OfflineGrnConflictCard({
  conflict,
  products,
  busy = false,
  canRetry = true,
  onRetry,
  onDiscard,
}: OfflineGrnConflictCardProps) {
  const { t } = useI18n();
  const payload = useMemo(() => parsePayload(conflict.mutation.body), [conflict.mutation.body]);
  const [submitting, setSubmitting] = useState(false);
  const [values, setValues] = useState(() =>
    payload?.lines.map((line) => ({
      acceptedQty: String(line.acceptedQty),
      quarantinedQty: String(line.quarantinedQty ?? 0),
      damagedQty: String(line.damagedQty ?? 0),
    })) ?? []
  );
  const isBusy = busy || submitting;

  const valid = Boolean(payload) && values.length === payload?.lines.length && values.every((line) => {
    const accepted = safeQuantity(line.acceptedQty);
    const quarantined = safeQuantity(line.quarantinedQty);
    const damaged = safeQuantity(line.damagedQty);
    return Number.isSafeInteger(accepted) && Number.isSafeInteger(quarantined) &&
      Number.isSafeInteger(damaged) && accepted + quarantined + damaged > 0;
  });

  const updateLine = (index: number, key: keyof (typeof values)[number], value: string) => {
    setValues((current) => current.map((line, lineIndex) =>
      lineIndex === index ? { ...line, [key]: value } : line
    ));
  };

  const handleRetry = async () => {
    if (!payload || !valid || isBusy) return;
    const nextPayload: OfflineGrnPayload = {
      ...payload,
      lines: payload.lines.map((line, index) => ({
        ...line,
        acceptedQty: safeQuantity(values[index].acceptedQty),
        quarantinedQty: safeQuantity(values[index].quarantinedQty),
        damagedQty: safeQuantity(values[index].damagedQty),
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
    <section className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--status-warning)]/35 space-y-3 text-xs">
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{t('رسید محلی نیازمند بازبینی', 'Local receipt needs review')}</span>
              <span className="text-[10px] text-[var(--text-secondary)]">PO · {payload.poId}</span>
            </div>
            <p className="text-[10px] leading-relaxed text-[var(--text-secondary)]">
              {t('مقادیر را با وضعیت فعلی سفارش و رسیدهای ثبت‌شده مقایسه و اصلاح کنید. ارسال مجدد، یک درخواست جدید با کلید یکتای تازه می‌سازد؛ نسخه قبلی خودکار تکرار نمی‌شود.', 'Compare these quantities with the current order and posted receipts. Retrying creates a new request with a fresh idempotency key; the old request is not replayed automatically.')}
            </p>
            {payload.lines.map((line, index) => {
              const productName = products.find((product) => product.id === line.productId)?.name ?? line.productId;
              const value = values[index] ?? { acceptedQty: '0', quarantinedQty: '0', damagedQty: '0' };
              return (
                <div key={line.productId} className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
                  <div className="font-semibold">{productName}</div>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      ['acceptedQty', t('سالم', 'Accepted')],
                      ['quarantinedQty', t('قرنطینه', 'Quarantined')],
                      ['damagedQty', t('آسیب‌دیده', 'Damaged')],
                    ] as const).map(([key, label]) => (
                      <label key={key} className="space-y-1 min-w-0">
                        <span className="block text-[10px] text-[var(--text-secondary)]">{label}</span>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          inputMode="numeric"
                          value={value[key]}
                          onChange={(event) => updateLine(index, key, event.target.value)}
                          aria-label={label + ' ' + productName}
                          disabled={isBusy}
                          className="w-full min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-solid)] px-2 text-xs tabular-nums"
                        />
                      </label>
                    ))}
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    {t('بهای واحد:', 'Unit cost:')} {line.unitCostRial.toLocaleString(t('fa-IR', 'en-US'))} {t('ریال', 'Rial')}
                    {line.orderedQty !== undefined ? ` · ${t('تعداد سفارش:', 'Ordered:')} ${line.orderedQty}` : ''}
                  </div>
                </div>
              );
            })}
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
              {t('صرف‌نظر و حفظ نسخه سرور', 'Discard local receipt')}
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={isBusy} onClick={onDiscard} className="min-h-[36px] px-3 rounded-xl border border-[var(--border-hairline)] cursor-pointer disabled:opacity-40">
            {t('صرف‌نظر و حفظ نسخه سرور', 'Discard local change')}
          </button>
        </div>
      )}
    </section>
  );
}
