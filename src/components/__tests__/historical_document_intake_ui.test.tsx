// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nContext, buildI18nValue } from '../../i18n/index.tsx';
import type { HistoricalDocumentAnalysis } from '../../types/historicalDocument.ts';

const { prepareUploadDocumentDataUrlMock } = vi.hoisted(() => ({
  prepareUploadDocumentDataUrlMock: vi.fn(),
}));

vi.mock('../../lib/imageUpload.ts', () => ({
  prepareUploadDocumentDataUrl: prepareUploadDocumentDataUrlMock,
}));

import { HistoricalDocumentIntakeModal } from '../HistoricalDocumentIntakeModal.tsx';

function productAnalysis(mayBeTruncated = false): HistoricalDocumentAnalysis {
  return {
    providerName: 'gemini-test',
    documentKind: 'product_catalog',
    title: 'فهرست کالاهای انبار قدیمی',
    summary: 'فهرست کالاهای انبار با قیمت فروش، بهای خرید و تعداد اولیه.',
    overallConfidence: 0.93,
    estimatedPageCount: 2,
    currency: 'toman',
    partyName: '',
    documentNumber: 'CAT-1403',
    documentDateIso: '2024-10-01',
    mayBeTruncated,
    records: [{
      rowIndex: 1,
      pageNumber: 1,
      recordType: 'product',
      name: 'سرنگ ۵ سی‌سی',
      description: 'سرنگ لوئرلاک',
      phone: '',
      nationalOrEconomicId: '',
      partyType: 'unknown',
      sku: 'S-005',
      unit: 'عدد',
      quantity: 120,
      unitPriceRaw: 12500,
      costPriceRaw: 8500,
      amountRaw: null,
      currency: 'toman',
      unitPriceRial: 125000,
      costPriceRial: 85000,
      amountRial: null,
      direction: 'unknown',
      dateIso: '',
      referenceNumber: '',
      runningBalanceRaw: null,
      confidence: 0.96,
      fieldConfidence: { name: 0.99, sku: 0.98, quantity: 0.92, unitPriceRaw: 0.95, costPriceRaw: 0.91 },
      warnings: [],
    }],
    warnings: [],
  };
}

function ledgerAnalysis(): HistoricalDocumentAnalysis {
  return {
    providerName: 'gemini-test',
    documentKind: 'customer_ledger',
    title: 'دفتر حساب مشتری قدیمی',
    summary: 'گردش حساب مشتری با مانده‌های چاپ‌شده؛ برای ثبت مالی نیازمند تطبیق است.',
    overallConfidence: 0.88,
    estimatedPageCount: 4,
    currency: 'toman',
    partyName: 'فروشگاه بهار',
    documentNumber: 'LEDGER-88',
    documentDateIso: '',
    records: [{
      rowIndex: 1,
      pageNumber: 2,
      recordType: 'ledger_entry',
      name: 'فروشگاه بهار',
      description: 'مانده بدهکار ابتدای دوره',
      phone: '',
      nationalOrEconomicId: '',
      partyType: 'customer',
      sku: '',
      unit: '',
      quantity: null,
      unitPriceRaw: null,
      costPriceRaw: null,
      amountRaw: 450000,
      currency: 'toman',
      unitPriceRial: null,
      costPriceRial: null,
      amountRial: 4500000,
      direction: 'debit',
      dateIso: '2024-03-20',
      referenceNumber: 'OPEN-1403',
      runningBalanceRaw: -450000,
      confidence: 0.9,
      fieldConfidence: { name: 0.95, amountRaw: 0.9, runningBalanceRaw: 0.82 },
      warnings: ['علامت مانده نیازمند تطبیق با ساختار دفتر است.'],
    }],
    warnings: ['مانده تاریخی به‌صورت خودکار به حسابداری منتقل نمی‌شود.'],
  };
}

function bankStatementAnalysis(): HistoricalDocumentAnalysis {
  return {
    providerName: 'gemini-test',
    documentKind: 'bank_statement',
    title: 'گردش حساب بانک آزمایشی',
    summary: 'گردش حساب دوصفحه‌ای با برداشت و واریز',
    overallConfidence: 0.92,
    estimatedPageCount: 2,
    currency: 'toman',
    partyName: '',
    documentNumber: 'BANK-1403-01',
    documentDateIso: '',
    records: [{
      rowIndex: 1,
      pageNumber: 1,
      recordType: 'bank_transaction',
      name: 'تأمین پزشکی پارس',
      description: 'برداشت بابت خرید کالا',
      phone: '',
      nationalOrEconomicId: '',
      partyType: 'unknown',
      sku: '',
      unit: '',
      quantity: null,
      unitPriceRaw: null,
      costPriceRaw: null,
      amountRaw: -250000,
      currency: 'toman',
      unitPriceRial: null,
      costPriceRial: null,
      amountRial: -2500000,
      direction: 'out',
      dateIso: '2024-06-10',
      referenceNumber: 'BT-1001',
      runningBalanceRaw: 4750000,
      confidence: 0.94,
      fieldConfidence: { amountRaw: 0.96, direction: 0.91, dateIso: 0.92 },
      warnings: [],
    }],
    warnings: [],
  };
}

function mockResponse(body: unknown, ok = true) {
  return {
    ok,
    status: ok ? 200 : 400,
    json: async () => body,
  } as Response;
}

function renderModal(onSuccess = vi.fn().mockResolvedValue(undefined)) {
  return render(
    <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
      <HistoricalDocumentIntakeModal
        open
        token="test-token"
        isOffline={false}
        onClose={vi.fn()}
        onSuccess={onSuccess}
        onError={vi.fn()}
        onQueueInvoiceReview={vi.fn().mockResolvedValue(undefined)}
      />
    </I18nContext.Provider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  prepareUploadDocumentDataUrlMock.mockReset();
});

describe('Historical document intake — upload to reviewed data', () => {
  it('analyzes a multi-page product PDF, stages the extracted rows, then requires explicit import approval', async () => {
    prepareUploadDocumentDataUrlMock.mockResolvedValue('data:application/pdf;base64,QQ==');
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/ai/historical-documents' && (!init || init.method === undefined)) {
        return mockResponse({ documents: [] });
      }
      if (url === '/api/ai/historical-documents/analyze') {
        const request = JSON.parse(String(init?.body));
        expect(request.sourceName).toBe('old-catalog.pdf');
        expect(request.fileDataUrl).toBe('data:application/pdf;base64,QQ==');
        return mockResponse({
          intakeId: 'hdi_1',
          sourceName: 'old-catalog.pdf',
          createdAtIso: '2026-12-21T10:00:00.000Z',
          analysis: productAnalysis(),
        }, true);
      }
      if (url === '/api/onboarding/import/prepare') {
        const request = JSON.parse(String(init?.body));
        expect(request.kind).toBe('products');
        expect(request.rows).toEqual([{
          name: 'سرنگ ۵ سی‌سی اصلاح‌شده',
          sku: 'S-005',
          unit: 'عدد',
          unitPriceRial: 125000,
          costPriceRial: 85000,
          stockQty: 120,
        }]);
        return mockResponse({
          batchId: 'imp_from_archive',
          totalRows: 1,
          readyRows: 1,
          duplicateRows: 0,
          invalidRows: 0,
          previewRows: [{ rowIndex: 1, name: 'سرنگ ۵ سی‌سی', status: 'ready', warnings: [], errors: [] }],
        }, true);
      }
      if (url === '/api/onboarding/import/imp_from_archive/commit') {
        expect(init?.method).toBe('POST');
        return mockResponse({ importedCount: 1, duplicatesSkipped: 0, invalidSkipped: 0, reviewRequiredCount: 0 }, true);
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSuccess = vi.fn().mockResolvedValue(undefined);
    renderModal(onSuccess);

    const file = new File(['pdf bytes'], 'old-catalog.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('انتخاب فایل سند قدیمی'), { target: { files: [file] } });

    expect(await screen.findByText('فهرست کالاهای انبار قدیمی')).toBeTruthy();
    expect(screen.getByTitle('پیش‌نمایش سند PDF')).toBeTruthy();
    const nameInput = screen.getByLabelText('نام ردیف 1') as HTMLInputElement;
    expect(nameInput.value).toBe('سرنگ ۵ سی‌سی');
    expect(screen.getByText('۹۶٪')).toBeTruthy();

    fireEvent.change(nameInput, { target: { value: 'سرنگ ۵ سی‌سی اصلاح‌شده' } });
    expect((screen.getByLabelText('نام ردیف 1') as HTMLInputElement).value).toBe('سرنگ ۵ سی‌سی اصلاح‌شده');
    expect(screen.getByText('اصلاح دستی')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'آماده‌سازی ورود کالاها' }));
    expect(await screen.findByText('پیش‌نمایش سمت سرور آماده است')).toBeTruthy();
    expect(onSuccess).toHaveBeenCalledWith(expect.stringContaining('هنوز اطلاعات اصلی تغییر نکرده است'));

    fireEvent.click(screen.getByRole('button', { name: 'تأیید و ثبت ردیف‌های آماده' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/import/imp_from_archive/commit',
      expect.objectContaining({ method: 'POST' })
    ));
    await waitFor(() => expect(screen.getByText('این بسته قبلاً ثبت قطعی شده است.')).toBeTruthy());
    expect(onSuccess).toHaveBeenCalledTimes(2);
  });

  it('stages an AI-classified bank statement against a user-selected bank account without auto-reconciling', async () => {
    prepareUploadDocumentDataUrlMock.mockResolvedValue('data:application/pdf;base64,QQ==');
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/ai/historical-documents' && (!init || init.method === undefined)) {
        return mockResponse({ documents: [] });
      }
      if (url === '/api/ai/historical-documents/analyze') {
        return mockResponse({
          intakeId: 'hdi_bank',
          sourceName: 'bank-statement.pdf',
          createdAtIso: '2026-12-21T10:00:00.000Z',
          analysis: bankStatementAnalysis(),
        });
      }
      if (url === '/api/enterprise/treasury') {
        return mockResponse({
          accounts: [{
            id: 'bank_1',
            label: 'حساب جاری',
            bankName: 'بانک آزمایشی',
            ibanOrNumber: 'IR-TEST-0001',
            active: true,
          }],
        });
      }
      if (url === '/api/enterprise/treasury/statements/prepare') {
        const request = JSON.parse(String(init?.body));
        expect(request.kind).toBe('bank_statements');
        expect(request.rows).toEqual([{
          bankAccountId: 'bank_1',
          txDateIso: '2024-06-10',
          direction: 'out',
          amountRial: 2_500_000,
          referenceNumber: 'BT-1001',
          counterpartyName: 'تأمین پزشکی پارس',
          description: 'برداشت بابت خرید کالا',
        }]);
        expect(init?.headers).toEqual(expect.objectContaining({ 'Idempotency-Key': 'hdi-stage-hdi_bank' }));
        return mockResponse({
          batchId: 'bank_import_1',
          totalRows: 1,
          readyRows: 1,
          duplicateRows: 0,
          invalidRows: 0,
          previewRows: [{ rowIndex: 1, name: 'تأمین پزشکی پارس', status: 'ready', warnings: [], errors: [] }],
        }, true);
      }
      if (url === '/api/enterprise/treasury/statements/batches/bank_import_1/commit') {
        expect(init?.method).toBe('POST');
        return mockResponse({ importedCount: 1, duplicatesSkipped: 0, invalidSkipped: 0, reviewRequiredCount: 0 }, true);
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderModal();

    const file = new File(['pdf bytes'], 'bank-statement.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('انتخاب فایل سند قدیمی'), { target: { files: [file] } });

    expect(await screen.findByText('گردش حساب بانک آزمایشی')).toBeTruthy();
    const accountSelect = await screen.findByLabelText('حساب مقصد صورت‌حساب بانکی') as HTMLSelectElement;
    await waitFor(() => expect(accountSelect.value).toBe('bank_1'));
    fireEvent.click(screen.getByRole('button', { name: 'آماده‌سازی ورود گردش بانکی' }));
    expect(await screen.findByText('پیش‌نمایش سمت سرور آماده است')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تأیید و ثبت ردیف‌های آماده' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/enterprise/treasury/statements/batches/bank_import_1/commit',
      expect.objectContaining({ method: 'POST' })
    ));
  });

  it('keeps customer ledgers read-only and preserves negative historical balances for inspection', async () => {
    prepareUploadDocumentDataUrlMock.mockResolvedValue('data:application/pdf;base64,QQ==');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/ai/historical-documents') return mockResponse({ documents: [] });
      if (url === '/api/ai/historical-documents/analyze') {
        return mockResponse({
          intakeId: 'hdi_ledger',
          sourceName: 'customer-ledger.pdf',
          createdAtIso: '2026-12-21T10:00:00.000Z',
          analysis: ledgerAnalysis(),
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderModal();

    const file = new File(['pdf bytes'], 'customer-ledger.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('انتخاب فایل سند قدیمی'), { target: { files: [file] } });

    expect(await screen.findByText('دفتر حساب مشتری قدیمی')).toBeTruthy();
    const historicalBalance = screen.getByLabelText('مانده چاپ‌شده ردیف 1') as HTMLInputElement;
    expect(historicalBalance.value).toBe('-450000');
    expect(screen.queryByRole('button', { name: 'آماده‌سازی ورود کالاها' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'آماده‌سازی ورود طرف‌حساب‌ها' })).toBeNull();
    expect(screen.getByRole('button', { name: 'خروجی CSV' })).toBeTruthy();
  });

  it('blocks bulk import when AI marks the historical document as potentially truncated', async () => {
    prepareUploadDocumentDataUrlMock.mockResolvedValue('data:application/pdf;base64,QQ==');
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/ai/historical-documents' && (!init || init.method === undefined)) {
        return mockResponse({ documents: [] });
      }
      if (url === '/api/ai/historical-documents/analyze') {
        return mockResponse({
          intakeId: 'hdi_partial',
          sourceName: 'partial-catalog.pdf',
          createdAtIso: '2026-12-21T10:00:00.000Z',
          analysis: productAnalysis(true),
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderModal();
    const file = new File(['pdf bytes'], 'partial-catalog.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('انتخاب فایل سند قدیمی'), { target: { files: [file] } });
    expect(await screen.findByText('فهرست کالاهای انبار قدیمی')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('کامل‌بودن اطلاعات تأیید نشده');
    expect(screen.queryByRole('button', { name: 'آماده‌سازی ورود کالاها' })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/import/prepare', expect.anything());
  });

});
