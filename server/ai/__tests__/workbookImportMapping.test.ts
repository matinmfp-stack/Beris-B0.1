import { describe, expect, it } from 'vitest';
import type { WorkbookRegionRowPreview } from '../workbookIntelligence.ts';
import { mapWorkbookRowsToImportRows } from '../workbookImportMapping.ts';

function previewFixture(): WorkbookRegionRowPreview {
  return {
    source: {
      fileName: 'inventory.xlsx',
      fileSizeBytes: 2048,
      sha256: 'a'.repeat(64),
      sheetName: 'Products',
      regionId: 'region_1',
      headerRowNumber: 1,
      columns: [
        { column: 'A', header: 'نام کالا' },
        { column: 'B', header: 'کد کالا' },
        { column: 'C', header: 'قیمت فروش' },
        { column: 'D', header: 'بهای خرید' },
        { column: 'E', header: 'موجودی' },
        { column: 'F', header: 'واحد' },
        { column: 'G', header: 'تلفن' },
      ],
    },
    totalDataRows: 2,
    returnedRows: 2,
    maxRows: 25,
    truncated: false,
    rows: [
      {
        sourceRowNumber: 2,
        sourceLocator: 'inventory.xlsx::Products!2',
        cells: [
          { column: 'A', header: 'نام کالا', value: 'سرنگ ۵ سی‌سی', isFormula: false, cachedValueOnly: false, isError: false },
          { column: 'B', header: 'کد کالا', value: 'SYR-5', isFormula: false, cachedValueOnly: false, isError: false },
          { column: 'C', header: 'قیمت فروش', value: '۱۲۵,۰۰۰', isFormula: false, cachedValueOnly: false, isError: false },
          { column: 'D', header: 'بهای خرید', value: '۹۰,۰۰۰', isFormula: false, cachedValueOnly: false, isError: false },
          { column: 'E', header: 'موجودی', value: '۲۰', isFormula: false, cachedValueOnly: false, isError: false },
          { column: 'F', header: 'واحد', value: 'بسته', isFormula: false, cachedValueOnly: false, isError: false },
        ],
        warnings: [],
      },
      {
        sourceRowNumber: 3,
        sourceLocator: 'inventory.xlsx::Products!3',
        cells: [
          { column: 'A', header: 'نام کالا', value: 'چسب زخم', isFormula: false, cachedValueOnly: false, isError: false },
          { column: 'C', header: 'قیمت فروش', value: '۶۰,۰۰۰', isFormula: true, cachedValueOnly: true, isError: false },
        ],
        warnings: ['مقدار قیمت از cache فرمول خوانده شده است.'],
      },
    ],
    warnings: [],
  };
}

describe('workbook manual import mapping', () => {
  it('maps parties with a user-selected type and preserves per-row provenance', () => {
    const preview = previewFixture();
    const result = mapWorkbookRowsToImportRows(preview, {
      kind: 'parties',
      partyType: 'supplier',
      mapping: { nameColumn: 'A', phoneColumn: 'G' },
    });

    expect(result.rows[0]).toMatchObject({
      name: 'سرنگ ۵ سی‌سی',
      phone: '',
      nationalOrEconomicId: '',
      type: 'supplier',
    });
    expect(result.rowMetadata[0]).toMatchObject({
      sourceLocator: 'inventory.xlsx::Products!2',
      confidence: {
        mappingMethod: 'user-confirmed',
        mappingConfidence: 1,
        fileSha256: 'a'.repeat(64),
        sourceRowNumber: 2,
      },
    });
  });

  it('converts toman amounts to integer rial values and flags mapped formula cells for review', () => {
    const result = mapWorkbookRowsToImportRows(previewFixture(), {
      kind: 'products',
      amountUnit: 'toman',
      mapping: {
        nameColumn: 'A',
        skuColumn: 'B',
        unitPriceColumn: 'C',
        costPriceColumn: 'D',
        stockQtyColumn: 'E',
        unitColumn: 'F',
      },
    });

    expect(result.rows[0]).toMatchObject({
      name: 'سرنگ ۵ سی‌سی',
      sku: 'SYR-5',
      unit: 'بسته',
      unitPriceRial: '1250000',
      costPriceRial: '900000',
      stockQty: '۲۰',
    });
    expect(result.rowMetadata[0].sourceLocator).toBe('inventory.xlsx::Products!2');
    expect(result.rows[1]).toMatchObject({ unitPriceRial: '600000' });
    expect(result.rowMetadata[1].errors).toEqual([
      'ستون C از فرمول می‌آید و برای جلوگیری از ورود مقدار cache، باید دستی بررسی شود.',
    ]);
  });

  it('marks blank required sale prices for review instead of silently accepting zero', () => {
    const preview = previewFixture();
    preview.rows[0].cells.find((cell) => cell.column === 'C')!.value = '';
    const result = mapWorkbookRowsToImportRows(preview, {
      kind: 'products',
      amountUnit: 'rial',
      mapping: { nameColumn: 'A', unitPriceColumn: 'C' },
    });
    expect(result.rows[0]).toMatchObject({ unitPriceRial: '' });
    expect(result.rowMetadata[0].errors).toContain('قیمت فروش در ستون انتخاب‌شده خالی است و باید پیش از ورود بررسی شود.');
  });

  it('rejects duplicate or unknown source columns instead of silently remapping fields', () => {
    expect(() => mapWorkbookRowsToImportRows(previewFixture(), {
      kind: 'products',
      amountUnit: 'rial',
      mapping: { nameColumn: 'A', unitPriceColumn: 'A' },
    })).toThrow(/هر ستون فقط یک‌بار/);

    expect(() => mapWorkbookRowsToImportRows(previewFixture(), {
      kind: 'parties',
      partyType: 'customer',
      mapping: { nameColumn: 'Z' },
    })).toThrow(/متعلق به این ناحیه/);
  });

  it('requires explicit type and price unit before mapping', () => {
    expect(() => mapWorkbookRowsToImportRows(previewFixture(), {
      kind: 'parties',
      mapping: { nameColumn: 'A' },
    })).toThrow(/نوع طرف‌حساب/);

    expect(() => mapWorkbookRowsToImportRows(previewFixture(), {
      kind: 'products',
      mapping: { nameColumn: 'A', unitPriceColumn: 'C' },
    })).toThrow(/واحد آن/);
  });
});
