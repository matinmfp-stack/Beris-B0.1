import { useState } from 'react';
import { LifeBuoy, ShieldAlert } from 'lucide-react';
import { formatToman } from '../../engine/money.ts';
import { toPersianDigits } from '../../engine/persian.ts';
import { useI18n } from '../../i18n/index.tsx';
import { createIdempotencyKey, mutateApiJson } from '../../lib/apiClient.ts';
import type { WorkspaceSnapshot } from '../../types/workspace.ts';
import { GlassCard } from '../os/GlassPrimitives.tsx';

export interface SupportOverview {
  tickets: Array<{
    id: string;
    number: string;
    partyId: string | null;
    partyName: string;
    category: string;
    priority: string;
    status: string;
    subject: string;
    description: string;
    slaDueIso: string | null;
    resolutionNote: string;
    createdAtIso: string;
  }>;
  returns: Array<{
    id: string;
    number: string;
    partyName: string;
    reason: string;
    status: string;
    totalReturnRial: number;
    lines: Array<{ productId: string; productName: string; qty: number; unitPriceRial: number }>;
    createdAtIso: string;
  }>;
}

interface Props {
  data: SupportOverview | null;
  workspace: WorkspaceSnapshot;
  authToken: string | null;
  onSuccess: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}

export function SupportReturnsTab({ data, workspace, authToken, onSuccess, onError }: Props) {
  const { lang, t } = useI18n();
  const isEn = lang === 'en';
  const fmtNum = (n: number) => (isEn ? String(n) : toPersianDigits(n));

  const [subject, setSubject] = useState('');
  const [priority, setPriority] = useState<'critical' | 'high' | 'medium' | 'low'>('medium');
  const [ticketPartyId, setTicketPartyId] = useState('');

  const [retPartyId, setRetPartyId] = useState('');
  const [retWhId, setRetWhId] = useState('');
  const [retProdId, setRetProdId] = useState('');
  const [retQty, setRetQty] = useState('1');
  const [retReason, setRetReason] = useState('');

  const warehouses = workspace.warehouses ?? [];

  const handleCreateTicket = async () => {
    try {
      await mutateApiJson({
        url: '/api/enterprise/support/tickets',
        method: 'POST',
        token: authToken,
        body: {
          subject,
          priority,
          partyId: ticketPartyId || workspace.parties[0]?.id || null,
        },
      });
      setSubject('');
      await onSuccess(t('تیکت پشتیبانی با موعد SLA ثبت شد ✓', 'Support ticket created with SLA ✓'));
    } catch (err) {
      onError(err instanceof Error ? err.message : t('خطا در ثبت تیکت.', 'Ticket creation failed.'));
    }
  };

  const handleCreateReturn = async () => {
    const partyId = retPartyId || workspace.parties[0]?.id;
    const warehouseId = retWhId || warehouses[0]?.id;
    const product = workspace.products.find((p) => p.id === retProdId) ?? workspace.products[0];
    if (!partyId || !warehouseId || !product) {
      onError(t('مشتری، انبار و کالا الزامی است.', 'Select customer, warehouse, and product.'));
      return;
    }
    try {
      await mutateApiJson({
        url: '/api/enterprise/support/returns',
        method: 'POST',
        token: authToken,
        idempotencyKey: createIdempotencyKey(),
        body: {
          partyId,
          warehouseId,
          reason: retReason,
          lines: [{ productId: product.id, qty: Math.max(1, Math.trunc(Number(retQty) || 1)) }],
        },
      });
      setRetQty('1');
      setRetReason('');
      await onSuccess(
        t(
          'مرجوعی به قرنطینه کنترل کیفیت منتقل شد (موجودی قابل‌فروش افزایش نیافت) ✓',
          'Return routed to quarantine QC (sellable stock unchanged) ✓'
        )
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : t('خطا در ثبت مرجوعی.', 'Return registration failed.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard as="section" className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-1.5">
            <LifeBuoy className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{t('ثبت تیکت پشتیبانی با SLA', 'New Support Ticket (SLA)')}</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={t('موضوع شکایت یا درخواست', 'Ticket subject')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs sm:col-span-2"
            />
            <select
              value={ticketPartyId}
              onChange={(e) => setTicketPartyId(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              {workspace.parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as 'critical' | 'high' | 'medium' | 'low')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              <option value="critical">{t('بحرانی (SLA: ۱ روز)', 'Critical (1d SLA)')}</option>
              <option value="high">{t('فوری (SLA: ۲ روز)', 'High (2d SLA)')}</option>
              <option value="medium">{t('متوسط (SLA: ۵ روز)', 'Medium (5d SLA)')}</option>
              <option value="low">{t('عادی (SLA: ۵ روز)', 'Low (5d SLA)')}</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => void handleCreateTicket()}
            className="min-h-[38px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
          >
            {t('ثبت تیکت', 'Create Ticket')}
          </button>
        </GlassCard>

        <GlassCard as="section" className="space-y-2.5">
          <h3 className="text-sm font-bold flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-[var(--status-warning)]" />
            <span>{t('ثبت مرجوعی مشتری (ورود به قرنطینه QC)', 'Customer Return (Quarantine QC)')}</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={retPartyId}
              onChange={(e) => setRetPartyId(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              {workspace.parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={retWhId}
              onChange={(e) => setRetWhId(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <select
              value={retProdId}
              onChange={(e) => setRetProdId(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs"
            >
              {workspace.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              value={retQty}
              onChange={(e) => setRetQty(e.target.value)}
              placeholder={t('تعداد مرجوعی', 'Qty')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs tabular-nums"
            />
            <input
              value={retReason}
              onChange={(e) => setRetReason(e.target.value)}
              placeholder={t('دلیل مرجوعی (الزامی)', 'Return reason (required)')}
              className="min-h-[38px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs sm:col-span-2"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleCreateReturn()}
            className="min-h-[38px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
          >
            {t('ثبت مرجوعی در قرنطینه', 'Register Quarantine Return')}
          </button>
        </GlassCard>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard as="section" className="space-y-2.5">
          <h3 className="text-sm font-bold">
            {t('تیکت‌های پشتیبانی', 'Support Tickets')} ({fmtNum(data?.tickets.length ?? 0)})
          </h3>
          {(data?.tickets.length ?? 0) === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              {t('هنوز تیکتی ثبت نشده است.', 'No support tickets yet.')}
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {data?.tickets.map((tk) => (
                <div key={tk.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold">{tk.number}</span> · {tk.subject}
                    <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {tk.partyName || t('داخلی', 'Internal')} · {tk.priority} · {tk.status}
                      {tk.slaDueIso ? ` · SLA: ${tk.slaDueIso}` : ''}
                    </div>
                  </div>
                  {tk.status !== 'resolved' && tk.status !== 'closed' && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await mutateApiJson({
                            url: `/api/enterprise/support/tickets/${tk.id}/status`,
                            method: 'POST',
                            token: authToken,
                            body: { status: 'resolved', resolutionNote: 'بررسی و حل شد' },
                          });
                          await onSuccess(t(`تیکت ${tk.number} حل شد ✓`, `${tk.number} resolved ✓`));
                        } catch (err) {
                          onError(err instanceof Error ? err.message : t('خطا در بستن تیکت.', 'Resolve failed.'));
                        }
                      }}
                      className="min-h-[30px] px-2.5 rounded-lg bg-[var(--status-success)]/15 text-[var(--status-success)] font-semibold cursor-pointer"
                    >
                      {t('حل شد', 'Resolve')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard as="section" className="space-y-2.5">
          <h3 className="text-sm font-bold">
            {t('مرجوعی‌های قرنطینه‌شده', 'Quarantined Returns')} ({fmtNum(data?.returns.length ?? 0)})
          </h3>
          {(data?.returns.length ?? 0) === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              {t('هنوز مرجوعی‌ای ثبت نشده است.', 'No customer returns yet.')}
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {data?.returns.map((ret) => (
                <div key={ret.id} className="py-2">
                  <span className="font-bold">{ret.number}</span> · {ret.partyName} · {formatToman(ret.totalReturnRial)}
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {ret.status} · {ret.reason} — {t('برای آزادسازی به تب تدارکات/QC بروید', 'Release from Procurement/QC tab')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}
