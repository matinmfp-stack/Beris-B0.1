import { useState } from 'react';
import { toPersianDigits } from '../engine/persian.ts';
import {
  computeAvailableStock,
  computeDaysOfCover,
  formatDemoToman,
  INVOICE_STATUS_LABELS,
  MISSION_STATUS_LABELS,
} from './format.ts';
import { PROTOTYPE_BRANCHES, ROLE_DEFINITIONS } from './mockData.ts';
import { computeLiveKpis, type PrototypeAction } from './state.ts';
import type { PrototypeState } from './types.ts';

export function PrototypeBusinessSpaceView({
  state,
  dispatch,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}) {
  const [section, setSection] = useState<'customers' | 'products' | 'invoices'>('invoices');
  const branchMatch = (b: string) => state.activeBranchId === 'all' || b === state.activeBranchId;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="text-xs text-[var(--text-secondary)]">فضای کسب‌وکار · نمای یکپارچه داده‌های نمایشی</div>
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">
          فاکتورها، مشتریان و کالاهای نمونه
        </h1>
      </div>

      <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--bg-surface-muted)]/70 w-fit">
        {(
          [
            ['invoices', `فاکتورها (${toPersianDigits(state.invoices.filter((i) => branchMatch(i.branchId)).length)})`],
            ['customers', `مشتریان (${toPersianDigits(state.customers.filter((c) => branchMatch(c.branchId)).length)})`],
            ['products', `کالاها (${toPersianDigits(state.products.filter((p) => branchMatch(p.branchId)).length)})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSection(id)}
            className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              section === id
                ? 'bg-[var(--bg-surface-solid)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-x-auto">
        {section === 'invoices' && (
          <table className="w-full text-xs text-start min-w-[640px]">
            <thead className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
              <tr>
                <th className="py-3 px-4 text-start font-medium">شماره فاکتور</th>
                <th className="py-3 px-4 text-start font-medium">مشتری</th>
                <th className="py-3 px-4 text-start font-medium">سررسید</th>
                <th className="py-3 px-4 text-start font-medium">وضعیت</th>
                <th className="py-3 px-4 text-start font-medium">مبلغ کل</th>
                <th className="py-3 px-4 text-start font-medium">مانده باز</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
              {state.invoices
                .filter((i) => branchMatch(i.branchId))
                .map((inv) => {
                  const cust = state.customers.find((c) => c.id === inv.customerId);
                  return (
                    <tr
                      key={inv.id}
                      onClick={() =>
                        dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'invoice', id: inv.id } })
                      }
                      className="hover:bg-[var(--bg-surface-muted)]/45 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-semibold text-[var(--brand-primary)]">{inv.id}</td>
                      <td className="py-3 px-4 text-[var(--text-primary)]">{cust?.name ?? inv.customerId}</td>
                      <td className="py-3 px-4 text-[var(--text-secondary)]">{inv.dueDate}</td>
                      <td className="py-3 px-4 text-[var(--text-primary)]">{INVOICE_STATUS_LABELS[inv.status]}</td>
                      <td className="py-3 px-4 text-[var(--text-primary)]">{formatDemoToman(inv.totalToman)}</td>
                      <td className="py-3 px-4 font-semibold text-[var(--text-primary)]">
                        {formatDemoToman(inv.totalToman - inv.paidToman)}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        )}

        {section === 'customers' && (
          <table className="w-full text-xs text-start min-w-[640px]">
            <thead className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
              <tr>
                <th className="py-3 px-4 text-start font-medium">کد</th>
                <th className="py-3 px-4 text-start font-medium">نام مشتری</th>
                <th className="py-3 px-4 text-start font-medium">شهر</th>
                <th className="py-3 px-4 text-start font-medium">سقف اعتبار</th>
                <th className="py-3 px-4 text-start font-medium">مانده بدهی</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
              {state.customers
                .filter((c) => branchMatch(c.branchId))
                .map((c) => (
                  <tr
                    key={c.id}
                    onClick={() =>
                      dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'customer', id: c.id } })
                    }
                    className="hover:bg-[var(--bg-surface-muted)]/45 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-semibold text-[var(--brand-primary)]">{c.id}</td>
                    <td className="py-3 px-4 text-[var(--text-primary)]">{c.name}</td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">{c.city}</td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">{formatDemoToman(c.creditLimitToman)}</td>
                    <td className="py-3 px-4 font-semibold text-[var(--text-primary)]">{formatDemoToman(c.balanceToman)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}

        {section === 'products' && (
          <table className="w-full text-xs text-start min-w-[680px]">
            <thead className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
              <tr>
                <th className="py-3 px-4 text-start font-medium">کد کالا</th>
                <th className="py-3 px-4 text-start font-medium">نام کالا</th>
                <th className="py-3 px-4 text-start font-medium">موجودی آزاد</th>
                <th className="py-3 px-4 text-start font-medium">نقطه سفارش</th>
                <th className="py-3 px-4 text-start font-medium">پوشش تقریبی</th>
                <th className="py-3 px-4 text-start font-medium">تأمین‌کننده</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
              {state.products
                .filter((p) => branchMatch(p.branchId))
                .map((p) => {
                  const avail = computeAvailableStock(p.onHand, p.reserved);
                  const days = computeDaysOfCover(avail, p.avgDailySales);
                  const low = avail < p.reorderPoint;
                  return (
                    <tr
                      key={p.id}
                      onClick={() =>
                        dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'product', id: p.id } })
                      }
                      className="hover:bg-[var(--bg-surface-muted)]/45 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-semibold text-[var(--brand-primary)]">{p.id}</td>
                      <td className="py-3 px-4 text-[var(--text-primary)]">{p.name}</td>
                      <td className={`py-3 px-4 font-semibold ${low ? 'text-[var(--status-warning)]' : 'text-[var(--text-primary)]'}`}>
                        {toPersianDigits(avail)} {p.unit}
                      </td>
                      <td className="py-3 px-4 text-[var(--text-secondary)]">{toPersianDigits(p.reorderPoint)}</td>
                      <td className="py-3 px-4 text-[var(--text-secondary)]">{toPersianDigits(days)} روز</td>
                      <td className="py-3 px-4 text-[var(--text-secondary)]">{p.supplierName}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function PrototypeIntelligenceView({
  state,
  dispatch,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}) {
  const kpis = computeLiveKpis(state);
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="text-xs text-[var(--text-secondary)]">هوشمندی · نمای شفاف و قابل ممیزی</div>
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">تحلیل شاخص‌ها و هشدارهای عملیاتی</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          تمام شاخص‌های این صفحه به‌صورت زنده از حافظه نمایشی محاسبه می‌شوند.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {kpis.map((k) => (
          <button
            key={k.id}
            type="button"
            onClick={() => dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'kpi', id: k.id } })}
            className="text-start rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 hover:border-[var(--brand-primary)]/45 transition-colors cursor-pointer space-y-2"
          >
            <div className="text-xs text-[var(--text-secondary)]">{k.label}</div>
            <div className="text-xl font-bold tabular-nums text-[var(--text-primary)]">{k.valueText}</div>
            <div className="text-xs text-[var(--text-secondary)] leading-relaxed">{k.formula}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function PrototypeAiWorkforceView({
  state,
  dispatch,
}: {
  state: PrototypeState;
  dispatch: (action: PrototypeAction) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs text-[var(--text-secondary)]">نیروی کار هوشمند · کنترل و نظارت انسانی</div>
          <h1 className="text-2xl font-bold text-[var(--text-primary)]">مأموریت‌های هوشمند و پیش‌نویس‌ها</h1>
        </div>
        <button
          type="button"
          onClick={() => dispatch({ type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK', openContext: true })}
          className="min-h-[44px] px-4 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:bg-[var(--brand-primary-hover)] cursor-pointer"
        >
          تهیه پیش‌نویس سفارش خرید کم‌موجودی
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {state.missions.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => dispatch({ type: 'PUSH_CONTEXT', selection: { kind: 'mission', id: m.id } })}
            className="text-start rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-2.5 hover:border-[var(--brand-primary)]/45 transition-colors cursor-pointer"
          >
            <div className="text-xs font-semibold text-[var(--brand-primary)]">
              {m.id} · {MISSION_STATUS_LABELS[m.status]}
            </div>
            <div className="text-sm font-bold text-[var(--text-primary)]">{m.title}</div>
            <div className="text-xs text-[var(--text-secondary)] leading-relaxed">{m.objective}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function PrototypeAdminView({
  state,
  onExitPrototype,
}: {
  state: PrototypeState;
  onExitPrototype: () => void;
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="text-xs text-[var(--text-secondary)]">مدیریت سیستم · محیط آزمایشی ایزوله</div>
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">اطلاعات محیط Prototype</h1>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3 text-xs leading-relaxed">
          <h2 className="text-sm font-bold text-[var(--text-primary)]">جداسازی کامل از نسخه واقعی</h2>
          <p className="text-[var(--text-secondary)]">
            تمام داده‌های این بخش در حافظه مرورگر (React State) نگهداری می‌شوند. هیچ درخواست نوشتنی به دیتابیس واقعی یا API عملیاتی ارسال نمی‌شود.
          </p>
          <div className="text-[var(--text-primary)] tabular-nums">
            شعب نمایشی: {PROTOTYPE_BRANCHES.map((b) => b.name).join(' · ')}
          </div>
          <div className="text-[var(--text-primary)] tabular-nums">
            نقش فعال: {ROLE_DEFINITIONS[state.activeRole].titleFa} ({ROLE_DEFINITIONS[state.activeRole].personName})
          </div>
        </div>

        <div className="rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-3 text-xs leading-relaxed">
          <h2 className="text-sm font-bold text-[var(--text-primary)]">بازگشت به نسخه اصلی بریس</h2>
          <p className="text-[var(--text-secondary)]">
            نسخه فعلی برنامه دست‌نخورده و سالم باقی مانده است. برای خروج از محیط نمایشی می‌توانید روی دکمه زیر کلیک کنید.
          </p>
          <button
            type="button"
            onClick={onExitPrototype}
            className="min-h-[42px] px-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] font-semibold hover:bg-[var(--bg-surface-muted)] cursor-pointer"
          >
            خروج از Prototype و بازگشت به برنامه اصلی
          </button>
        </div>
      </div>
    </div>
  );
}
