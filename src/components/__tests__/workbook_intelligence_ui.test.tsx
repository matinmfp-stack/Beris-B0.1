// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nContext, buildI18nValue } from '../../i18n/index.tsx';
import { WorkbookIntelligenceModal } from '../WorkbookIntelligenceModal.tsx';

function response(payload: unknown, ok = true) {
  return { ok, status: ok ? 201 : 400, json: async () => payload } as Response;
}
const analysis = {
  analysisId: 'wba_1',
  sourceName: 'inventory-control.xlsx',
  createdAtIso: '2026-12-21T11:00:00.000Z',
  providerName: 'gemini-test',
  modelId: 'gemini-test',
  evidence: {
    fileSizeBytes: 1024,
    sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    workbookDateSystem: '1900',
    sheetCount: 1,
    estimatedDataRows: 25,
    formulaCount: 4,
    unsupportedFormulaCount: 1,
    warnings: ['فرمول ناسازگار نیازمند بررسی است.'],
    sheets: [{
      name: 'PO',
      visibility: 'visible',
      estimatedDataRows: 25,
      maxColumnCount: 3,
      headerRowNumber: 1,
      headers: [{ column: 'A', label: 'کد فاکتور' }, { column: 'B', label: 'شرح کالا' }],
      columns: [],
      regions: [
        {
          id: 'region_1',
          startColumn: 'A',
          endColumn: 'B',
          headerRowNumber: 1,
          estimatedDataRows: 20,
          headers: [{ column: 'A', label: 'کد فاکتور' }, { column: 'B', label: 'شرح کالا' }],
          columns: [],
          sampleRows: [{ rowNumber: 2, values: [{ column: 'A', header: 'کد فاکتور', value: 'PO-001', isFormula: false, cachedValueOnly: false }] }],
          formulaCount: 2,
          formulaWithoutCachedValueCount: 0,
          warnings: [],
        },
        {
          id: 'region_2',
          startColumn: 'H',
          endColumn: 'I',
          headerRowNumber: 1,
          estimatedDataRows: 5,
          headers: [{ column: 'H', label: 'نام کالا' }, { column: 'I', label: 'تأمین‌کننده' }],
          columns: [],
          sampleRows: [{ rowNumber: 2, values: [{ column: 'H', header: 'نام کالا', value: 'نیدل صورتی آوا', isFormula: false, cachedValueOnly: false }, { column: 'I', header: 'تأمین‌کننده', value: '[مخفی‌شده برای حفظ حریم خصوصی]', isFormula: false, cachedValueOnly: false }] }],
          formulaCount: 0,
          formulaWithoutCachedValueCount: 0,
          warnings: [],
        },
      ],
      formulaCount: 4,
      formulaWithoutCachedValueCount: 0,
      unsupportedFormulaCount: 1,
      formulaSheetDependencies: [],
      warnings: [],
    }],
  },
  interpretation: {
    summaryFa: 'این فایل گردش خرید و ورود کالا را مدیریت می‌کند.',
    workbookPurpose: 'کنترل موجودی و خرید',
    businessDomains: ['خرید', 'انبار'],
    workflows: [{ name: 'خرید تا ورود انبار', description: 'از سفارش خرید تا ثبت ورود کالا', sourceSheets: ['PO'], confidence: 0.9 }],
    sheets: [{
      sheetName: 'PO',
      businessRole: 'دفتر خرید',
      rowMeaning: 'هر ردیف یک قلم خرید است.',
      description: 'ثبت خرید کالا از تأمین‌کننده',
      confidence: 0.9,
      columns: [{ column: 'B', canonicalField: 'product_name', explanation: 'شرح کالا', confidence: 0.92 }],
      relationships: [],
      regions: [
        {
          regionId: 'region_1',
          businessRole: 'جدول اقلام سفارش خرید',
          rowMeaning: 'هر ردیف یک قلم کالا در سفارش است.',
          description: 'اقلام هر PO همراه با تعداد و قیمت.',
          confidence: 0.94,
          columns: [{ column: 'B', canonicalField: 'product_name', explanation: 'نام کالای خریداری‌شده', confidence: 0.96 }],
          relationships: [],
        },
        {
          regionId: 'region_2',
          businessRole: 'فهرست پایه کالا و تأمین‌کننده',
          rowMeaning: 'هر ردیف یک نگاشت کالا به تأمین‌کننده احتمالی است.',
          description: 'جدول مرجع مستقل در همان شیت.',
          confidence: 0.88,
          columns: [{ column: 'H', canonicalField: 'product_name', explanation: 'نام کالا', confidence: 0.9 }],
          relationships: [],
        },
      ],
    }],
    dataRisks: [{ severity: 'high', sheetName: 'PO', issue: 'فرمول ناسازگار', evidence: 'DUMMYFUNCTION', recommendedCheck: 'بازسازی فرمول و تطبیق با سند اصلی' }],
    recommendedNextSteps: ['نقشه کلیدهای PO را مشخص کنید.'],
    warnings: ['مقادیر فرمول‌های ناسازگار قطعی نیستند.'],
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Workbook intelligence modal', () => {
  it('does not upload before the user explicitly confirms masked Gemini analysis', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <WorkbookIntelligenceModal open token="test-token" isOffline={false} onClose={vi.fn()} />
      </I18nContext.Provider>
    );

    const file = new File(['workbook bytes'], 'inventory-control.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('انتخاب فایل Excel'), { target: { files: [file] } });
    const analyzeButton = screen.getByRole('button', { name: 'تحلیل هوشمند فایل' });
    expect((analyzeButton as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText(/تأیید می‌کنم نمونه‌های محدود/));
    expect((analyzeButton as HTMLButtonElement).disabled).toBe(false);
  });

  it('uploads XLSX only after consent and renders the semantic workbook map and risk warnings', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      expect(request.sourceName).toBe('inventory-control.xlsx');
      expect(request.confirmExternalAnalysis).toBe(true);
      expect(request.workbookDataUrl).toMatch(/^data:application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet;base64,/);
      return response(analysis);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <WorkbookIntelligenceModal open token="test-token" isOffline={false} onClose={vi.fn()} />
      </I18nContext.Provider>
    );

    const file = new File(['workbook bytes'], 'inventory-control.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('انتخاب فایل Excel'), { target: { files: [file] } });
    fireEvent.click(screen.getByLabelText(/تأیید می‌کنم نمونه‌های محدود/));
    fireEvent.click(screen.getByRole('button', { name: 'تحلیل هوشمند فایل' }));

    expect(await screen.findByText('این فایل گردش خرید و ورود کالا را مدیریت می‌کند.')).toBeTruthy();
    expect(screen.getByText('دفتر خرید')).toBeTruthy();
    expect(screen.getByText(/ناحیه A:B · جدول اقلام سفارش خرید/)).toBeTruthy();
    expect(screen.getByText(/ناحیه H:I · فهرست پایه کالا و تأمین‌کننده/)).toBeTruthy();
    expect(screen.getAllByText(/نمونه ماسک‌شده/)).toHaveLength(2);
    expect(screen.getByText(/فرمول ناسازگار/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('previews actual source rows from a selected region without importing them', async () => {
    const preview = {
      source: {
        fileName: 'inventory-control.xlsx',
        fileSizeBytes: 1024,
        sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        sheetName: 'PO',
        regionId: 'region_1',
        headerRowNumber: 1,
        columns: [
          { column: 'A', header: 'نام' },
          { column: 'B', header: 'تلفن' },
        ],
      },
      totalDataRows: 40,
      returnedRows: 1,
      maxRows: 25,
      truncated: true,
      rows: [{
        sourceRowNumber: 2,
        sourceLocator: 'inventory-control.xlsx::PO!2',
        cells: [
          { column: 'A', header: 'کد فاکتور', value: 'PO-001', isFormula: false, cachedValueOnly: false, isError: false },
          { column: 'B', header: 'شرح کالا', value: 'سرنگ ۵ سی‌سی', isFormula: false, cachedValueOnly: false, isError: false },
        ],
        warnings: [],
      }],
      warnings: [],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const request = JSON.parse(String(init?.body));
      if (url.endsWith('/rows-preview')) {
        expect(request.sourceName).toBe('inventory-control.xlsx');
        expect(request.sheetName).toBe('PO');
        expect(request.regionId).toBe('region_1');
        expect(request.expectedSha256).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
        expect(request.maxRows).toBe(25);
        expect(request.confirmExternalAnalysis).toBeUndefined();
        return response(preview, true);
      }
      expect(url).toBe('/api/ai/workbooks/analyze');
      expect(request.confirmExternalAnalysis).toBe(true);
      return response(analysis);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <WorkbookIntelligenceModal open token="test-token" isOffline={false} onClose={vi.fn()} />
      </I18nContext.Provider>
    );

    const file = new File(['workbook bytes'], 'inventory-control.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('انتخاب فایل Excel'), { target: { files: [file] } });
    fireEvent.click(screen.getByLabelText(/تأیید می‌کنم نمونه‌های محدود/));
    fireEvent.click(screen.getByRole('button', { name: 'تحلیل هوشمند فایل' }));

    expect(await screen.findByText('این فایل گردش خرید و ورود کالا را مدیریت می‌کند.')).toBeTruthy();
    const previewButtons = screen.getAllByRole('button', { name: 'نمایش ردیف‌های واقعی' });
    fireEvent.click(previewButtons[0]);

    expect(await screen.findByText('سرنگ ۵ سی‌سی')).toBeTruthy();
    expect(screen.getByText('inventory-control.xlsx::PO!2')).toBeTruthy();
    expect(screen.getByText(/فقط بخشی از ردیف‌ها نمایش داده شد/)).toBeTruthy();
    expect(screen.getByText(/هیچ داده‌ای وارد بریس نشده است/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('maps columns, stages a reviewable batch, and commits only after a separate explicit action', async () => {
    const preview = {
      source: {
        fileName: 'inventory-control.xlsx',
        fileSizeBytes: 1024,
        sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        sheetName: 'PO',
        regionId: 'region_1',
        headerRowNumber: 1,
        columns: [
          { column: 'A', header: 'نام طرف‌حساب' },
          { column: 'B', header: 'تلفن' },
        ],
      },
      totalDataRows: 2,
      returnedRows: 2,
      maxRows: 25,
      truncated: false,
      rows: [
        {
          sourceRowNumber: 2,
          sourceLocator: 'inventory-control.xlsx::PO!2',
          cells: [
            { column: 'A', header: 'نام طرف‌حساب', value: 'تأمین‌کننده الف', isFormula: false, cachedValueOnly: false, isError: false },
            { column: 'B', header: 'تلفن', value: '09120000000', isFormula: false, cachedValueOnly: false, isError: false },
          ],
          warnings: [],
        },
        {
          sourceRowNumber: 3,
          sourceLocator: 'inventory-control.xlsx::PO!3',
          cells: [
            { column: 'A', header: 'نام طرف‌حساب', value: 'تأمین‌کننده ب', isFormula: false, cachedValueOnly: false, isError: false },
            { column: 'B', header: 'تلفن', value: '09121111111', isFormula: false, cachedValueOnly: false, isError: false },
          ],
          warnings: [],
        },
      ],
      warnings: [],
    };
    const staged = {
      batchId: 'imp_batch_1',
      kind: 'parties',
      status: 'staged',
      totalRows: 2,
      readyRows: 1,
      duplicateRows: 1,
      invalidRows: 0,
      previewRowsTruncated: false,
      previewRows: [{
        rowIndex: 1,
        name: 'تأمین‌کننده الف',
        status: 'ready',
        warnings: [],
        errors: [],
        sourceLocator: 'inventory-control.xlsx::PO!2',
        confidence: { mappingMethod: 'user-confirmed', mappingConfidence: 1 },
      }],
    };
    const committed = {
      batchId: 'imp_batch_1',
      status: 'committed',
      importedCount: 1,
      duplicatesSkipped: 1,
      invalidSkipped: 0,
      reviewRequiredCount: 1,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const request = JSON.parse(String(init?.body ?? '{}'));
      if (url.endsWith('/rows-preview')) return response(preview, true);
      if (url.endsWith('/rows-stage')) {
        expect(request.kind).toBe('parties');
        expect(request.mapping).toMatchObject({ nameColumn: 'A', phoneColumn: 'B' });
        expect(request.partyType).toBe('supplier');
        expect(request.expectedSha256).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
        expect(new Headers(init?.headers).get('Idempotency-Key')).toContain('beris-xlsx-stage');
        return response(staged, true);
      }
      if (url.endsWith('/commit')) {
        expect(url).toBe('/api/onboarding/import/imp_batch_1/commit');
        expect(new Headers(init?.headers).get('Idempotency-Key')).toBe('beris-xlsx-commit:imp_batch_1');
        return response(committed, true);
      }
      expect(url).toBe('/api/ai/workbooks/analyze');
      expect(request.confirmExternalAnalysis).toBe(true);
      return response(analysis);
    });
    const onImportComplete = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <WorkbookIntelligenceModal
          open
          token="test-token"
          isOffline={false}
          onClose={vi.fn()}
          onImportComplete={onImportComplete}
        />
      </I18nContext.Provider>
    );

    const file = new File(['workbook bytes'], 'inventory-control.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('انتخاب فایل Excel'), { target: { files: [file] } });
    fireEvent.click(screen.getByLabelText(/تأیید می‌کنم نمونه‌های محدود/));
    fireEvent.click(screen.getByRole('button', { name: 'تحلیل هوشمند فایل' }));

    expect(await screen.findByText('این فایل گردش خرید و ورود کالا را مدیریت می‌کند.')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'نمایش ردیف‌های واقعی' })[0]);
    expect(await screen.findByText('تأمین‌کننده الف')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('نوع داده مقصد'), { target: { value: 'parties' } });
    fireEvent.change(screen.getByLabelText('ستون نام'), { target: { value: 'A' } });
    fireEvent.change(screen.getByLabelText('ستون تلفن'), { target: { value: 'B' } });
    fireEvent.click(screen.getByRole('button', { name: 'آماده‌سازی بسته ورود' }));

    expect(await screen.findByText('بسته آماده بررسی')).toBeTruthy();
    expect(screen.getByText(/Batch ID: imp_batch_1/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onImportComplete).not.toHaveBeenCalled();
    const commitButton = screen.getByRole('button', { name: 'تأیید و ثبت قطعی ردیف‌های آماده' });
    expect((commitButton as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(commitButton);
    expect(await screen.findByText('ثبت قطعی انجام شد')).toBeTruthy();
    expect(screen.getByText(/کالا برای بررسی تکمیلی موجودی/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(onImportComplete).toHaveBeenCalledTimes(1);
  });

  it('rejects legacy XLS before sending it to the server', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(
      <I18nContext.Provider value={buildI18nValue('fa', 'toman')}>
        <WorkbookIntelligenceModal open token="test-token" isOffline={false} onClose={vi.fn()} />
      </I18nContext.Provider>
    );

    const file = new File(['legacy'], 'inventory.xls', { type: 'application/vnd.ms-excel' });
    fireEvent.change(screen.getByLabelText('انتخاب فایل Excel'), { target: { files: [file] } });
    expect(screen.getByRole('alert').textContent).toContain('فقط فایل Excel');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
