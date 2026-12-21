// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInitialPrototypeState } from '../mockData.ts';
import { computeLiveKpis, prototypeReducer } from '../state.ts';
import PrototypeApp from '../PrototypeApp.tsx';

describe('Beris Phase 1C Isolated Prototype', () => {
  it('provides consistent fixture counts meeting minimum specification', () => {
    const state = createInitialPrototypeState();
    expect(state.customers.length).toBeGreaterThanOrEqual(8);
    expect(state.products.length).toBeGreaterThanOrEqual(10);
    expect(state.orders.length).toBeGreaterThanOrEqual(6);
    expect(state.invoices.length).toBeGreaterThanOrEqual(5);
    expect(state.approvals.length).toBeGreaterThanOrEqual(5);
    expect(state.tasks.length).toBeGreaterThanOrEqual(8);
    expect(state.missions.length).toBeGreaterThanOrEqual(3);
    expect(state.handoffs.length).toBeGreaterThanOrEqual(4);
    expect(state.alerts.length).toBeGreaterThanOrEqual(5);

    // Every invoice references an existing customer ID
    const customerIds = new Set(state.customers.map((c) => c.id));
    for (const inv of state.invoices) {
      expect(customerIds.has(inv.customerId)).toBe(true);
    }

    // Every order references an existing customer ID and existing product IDs
    const productIds = new Set(state.products.map((p) => p.id));
    for (const ord of state.orders) {
      expect(customerIds.has(ord.customerId)).toBe(true);
      for (const line of ord.lines) {
        expect(productIds.has(line.productId)).toBe(true);
      }
    }
  });

  it('prevents a role switch or direct navigation from retaining a restricted prototype hub', () => {
    const initial = createInitialPrototypeState();
    const adminHub = prototypeReducer(initial, { type: 'SET_HUB', hub: 'system_admin' });
    expect(adminHub.activeHub).toBe('system_admin');

    const warehouseState = prototypeReducer(adminHub, { type: 'SET_ROLE', role: 'warehouse' });
    expect(warehouseState.activeRole).toBe('warehouse');
    expect(warehouseState.activeHub).toBe('home');

    const blockedDirectNavigation = prototypeReducer(warehouseState, {
      type: 'SET_HUB',
      hub: 'system_admin',
    });
    expect(blockedDirectNavigation.activeHub).toBe('home');
    expect(blockedDirectNavigation.toast?.tone).toBe('warning');
  });

  it('requires rejection reason when rejecting an approval and supports PO draft without auto-posting', () => {
    const initial = createInitialPrototypeState();

    // Reject without reason must NOT change status
    const afterEmptyReject = prototypeReducer(initial, {
      type: 'DECIDE_APPROVAL',
      approvalId: 'APR-501',
      decision: 'rejected',
      note: '   ',
    });
    expect(afterEmptyReject.approvals.find((a) => a.id === 'APR-501')?.status).toBe('pending');

    // Reject with reason succeeds
    const afterValidReject = prototypeReducer(initial, {
      type: 'DECIDE_APPROVAL',
      approvalId: 'APR-501',
      decision: 'rejected',
      note: 'نیاز به استعلام قیمت دوم از تأمین‌کننده دیگر',
    });
    const rejected = afterValidReject.approvals.find((a) => a.id === 'APR-501');
    expect(rejected?.status).toBe('rejected');
    expect(rejected?.decisionNote).toContain('استعلام قیمت دوم');

    // AI PO draft creates editable draft without adding approval until human submits
    const approvalCountBefore = initial.approvals.length;
    const afterDraft = prototypeReducer(initial, { type: 'CREATE_PO_DRAFT_FOR_LOW_STOCK' });
    expect(afterDraft.poDrafts.length).toBe(1);
    expect(afterDraft.approvals.length).toBe(approvalCountBefore);

    // Submitting draft creates a pending approval (never auto-executes)
    const afterSubmit = prototypeReducer(afterDraft, {
      type: 'SUBMIT_PO_DRAFT_FOR_APPROVAL',
      draftId: afterDraft.poDrafts[0].id,
    });
    expect(afterSubmit.approvals.length).toBe(approvalCountBefore + 1);
    expect(afterSubmit.approvals[0].status).toBe('pending');
  });

  it('updates live KPIs when Quick Create records an expense into local state', () => {
    const initial = createInitialPrototypeState();
    const cashBefore = computeLiveKpis(initial).find((k) => k.id === 'cash')?.valueText;

    const afterExpense = prototypeReducer(initial, {
      type: 'QUICK_CREATE_SUBMIT',
      kind: 'expense',
      payload: {
        title: 'خرید لیبل چاپگر',
        amount: '5000000',
        category: 'عملیاتی',
      },
    });
    const cashAfter = computeLiveKpis(afterExpense).find((k) => k.id === 'cash')?.valueText;
    expect(afterExpense.expenses.length).toBe(initial.expenses.length + 1);
    expect(cashAfter).not.toBe(cashBefore);
  });

  it('renders PrototypeApp, switches roles, searches in Command Bar, and opens KPI Source Trace', async () => {
    render(<PrototypeApp onExitPrototype={() => {}} />);

    // Banner clearly labels demo/prototype mode
    expect(screen.getByText(/Prototype \/ داده‌های نمایشی/)).toBeTruthy();

    // Open KPI Source Trace from Home
    fireEvent.click(screen.getByText('مطالبات باز مشتریان'));
    expect(screen.getByRole('dialog', { name: /منشأ محاسبه شاخص/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'بستن پنل کناری' }));

    // Open Command Bar and search for a customer
    fireEvent.click(screen.getByRole('button', { name: 'باز کردن جستجو و نوار فرمان' }));
    const commandDialog = screen.getByRole('dialog', { name: 'نوار فرمان سراسری بریس' });
    expect(within(commandDialog).getByText('نتایج جستجو')).toBeTruthy();
    expect(within(commandDialog).getByText('اقدامات قابل اجرا')).toBeTruthy();
    const searchInput = within(commandDialog).getByLabelText('جستجو یا فرمان سراسری');
    fireEvent.change(searchInput, { target: { value: 'سپهر' } });
    expect(within(commandDialog).getByText('پخش مواد غذایی سپهر')).toBeTruthy();
    fireEvent.click(within(commandDialog).getByRole('button', { name: 'بستن نوار فرمان' }));

    // Navigate to Workspace and switch roles smoothly
    fireEvent.click(screen.getByRole('button', { name: 'فضای کار شخصی' }));
    expect(screen.getByText('میز کار مالک کسب‌وکار')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'اپراتور انبار' }));
    expect(screen.getByText('میز کار اپراتور انبار')).toBeTruthy();
    // Warehouse Operator should not see Approvals or AI Missions blocks after exit transition
    await waitFor(() => {
      expect(screen.queryByText('تأییدیه‌های من')).toBeNull();
      expect(screen.queryByText('مأموریت‌های هوشمند من')).toBeNull();
    });

    // Navigate to Work Center -> create task & verify approval reject guard
    const sidebar = screen.getByLabelText('منوی اصلی Prototype');
    fireEvent.click(within(sidebar).getByRole('button', { name: /مرکز کار/ }));
    const quickTaskInput = screen.getByLabelText('افزودن سریع وظیفه');
    fireEvent.change(quickTaskInput, { target: { value: 'کنترل موجودی روغن شعبه تهران' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت' }));
    expect(screen.getByText('کنترل موجودی روغن شعبه تهران')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'باز کردن جستجو و نوار فرمان' }));
    const taskSearchDialog = screen.getByRole('dialog', { name: 'نوار فرمان سراسری بریس' });
    fireEvent.change(within(taskSearchDialog).getByLabelText('جستجو یا فرمان سراسری'), {
      target: { value: 'کنترل موجودی روغن شعبه تهران' },
    });
    expect(within(taskSearchDialog).getByText('کنترل موجودی روغن شعبه تهران')).toBeTruthy();
    fireEvent.click(within(taskSearchDialog).getByRole('button', { name: 'بستن نوار فرمان' }));

    fireEvent.click(screen.getByRole('button', { name: /تأییدیه‌ها \(/ }));
    fireEvent.click(screen.getByText('تأیید سفارش خرید اضطراری روغن و برنج'));
    const rejectBtn = screen.getByRole('button', { name: 'رد درخواست با ذکر دلیل' });
    fireEvent.click(rejectBtn);
    expect(screen.getByText(/برای رد کردن این درخواست باید دلیل مشخصی بنویسید/)).toBeTruthy();
  });
});
