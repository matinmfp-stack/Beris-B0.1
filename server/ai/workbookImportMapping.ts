import { toAsciiDigits } from '../../src/engine/persian.ts';
import type { WorkbookRegionRowPreview } from './workbookIntelligence.ts';
import type { ImportRowProvenance } from '../services/dataImportService.ts';

export type WorkbookImportKind = 'parties' | 'products';
export type WorkbookPartyType = 'customer' | 'supplier' | 'both';
export type WorkbookAmountUnit = 'rial' | 'toman';

export interface WorkbookImportMapping {
  nameColumn: string;
  phoneColumn?: string;
  nationalIdColumn?: string;
  skuColumn?: string;
  unitColumn?: string;
  unitPriceColumn?: string;
  costPriceColumn?: string;
  stockQtyColumn?: string;
}

export interface WorkbookImportOptions {
  kind: WorkbookImportKind;
  mapping: WorkbookImportMapping;
  partyType?: WorkbookPartyType;
  amountUnit?: WorkbookAmountUnit;
}

export interface WorkbookMappedImportRows {
  rows: Array<Record<string, unknown>>;
  rowMetadata: ImportRowProvenance[];
}

function workbookAmountToRial(value: string, unit: WorkbookAmountUnit): string {
  const normalized = toAsciiDigits(value)
    .replace(/ریال|تومان/g, '')
    .replace(/[\s,٬،]/g, '');
  if (!/^\d+$/.test(normalized)) return value;
  const amount = Number(normalized);
  const rial = unit === 'toman' ? amount * 10 : amount;
  return Number.isSafeInteger(rial) ? String(rial) : value;
}

export function mapWorkbookRowsToImportRows(
  preview: WorkbookRegionRowPreview,
  options: WorkbookImportOptions
): WorkbookMappedImportRows {
  if (options.kind !== 'parties' && options.kind !== 'products') {
    throw new Error('در این مرحله فقط ورود طرف‌حساب‌ها و کالاها پشتیبانی می‌شود.');
  }
  if (!options.mapping || typeof options.mapping.nameColumn !== 'string') {
    throw new Error('ستون نام الزامی است.');
  }
  if (options.kind === 'parties' &&
    options.partyType !== 'customer' &&
    options.partyType !== 'supplier' &&
    options.partyType !== 'both') {
    throw new Error('نوع طرف‌حساب باید مشخص باشد.');
  }
  if (options.kind === 'products' &&
    (!options.mapping.unitPriceColumn ||
      (options.amountUnit !== 'rial' && options.amountUnit !== 'toman'))) {
    throw new Error('ستون قیمت و واحد آن (ریال یا تومان) الزامی است.');
  }

  const allowedFields = options.kind === 'parties'
    ? ['nameColumn', 'phoneColumn', 'nationalIdColumn'] as const
    : ['nameColumn', 'skuColumn', 'unitColumn', 'unitPriceColumn', 'costPriceColumn', 'stockQtyColumn'] as const;
  const selectedColumns: string[] = [];
  for (const field of allowedFields) {
    const value = options.mapping[field];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' || !/^[A-Z]{1,3}$/.test(value)) {
      throw new Error('یکی از ستون‌های انتخاب‌شده معتبر نیست.');
    }
    selectedColumns.push(value);
  }
  if (!/^[A-Z]{1,3}$/.test(options.mapping.nameColumn)) {
    throw new Error('ستون نام معتبر نیست.');
  }
  if (new Set(selectedColumns).size !== selectedColumns.length) {
    throw new Error('هر ستون فقط یک‌بار می‌تواند به فیلد مقصد نگاشت شود.');
  }
  const availableColumns = new Set(preview.source.columns.map((column) => column.column));
  if (selectedColumns.some((column) => !availableColumns.has(column))) {
    throw new Error('یکی از ستون‌های انتخابی متعلق به این ناحیه جدول نیست.');
  }

  const rows: Array<Record<string, unknown>> = [];
  const rowMetadata: ImportRowProvenance[] = [];
  for (const row of preview.rows) {
    const cells = new Map(row.cells.map((cell) => [cell.column, cell]));
    const read = (column: string | undefined): string =>
      column ? (cells.get(column)?.value ?? '').trim() : '';
    const sourceErrors: string[] = [];
    for (const column of selectedColumns) {
      const cell = cells.get(column);
      if (cell?.isError) sourceErrors.push('ستون ' + column + ' دارای خطای سلول است و باید دستی بررسی شود.');
      if (cell?.isFormula) sourceErrors.push('ستون ' + column + ' از فرمول می‌آید و برای جلوگیری از ورود مقدار cache، باید دستی بررسی شود.');
    }

    if (options.kind === 'parties') {
      rows.push({
        name: read(options.mapping.nameColumn),
        phone: read(options.mapping.phoneColumn),
        nationalOrEconomicId: read(options.mapping.nationalIdColumn),
        type: options.partyType,
      });
    } else {
      const amountUnit = options.amountUnit!;
      const price = read(options.mapping.unitPriceColumn);
      const cost = read(options.mapping.costPriceColumn);
      if (!price) {
        sourceErrors.push('قیمت فروش در ستون انتخاب‌شده خالی است و باید پیش از ورود بررسی شود.');
      }
      rows.push({
        name: read(options.mapping.nameColumn),
        sku: read(options.mapping.skuColumn),
        unit: read(options.mapping.unitColumn),
        unitPriceRial: workbookAmountToRial(price, amountUnit),
        costPriceRial: cost ? workbookAmountToRial(cost, amountUnit) : '',
        stockQty: read(options.mapping.stockQtyColumn),
      });
    }

    rowMetadata.push({
      sourceLocator: row.sourceLocator,
      confidence: {
        mappingMethod: 'user-confirmed',
        mappingConfidence: 1,
        fileSha256: preview.source.sha256,
        sheetName: preview.source.sheetName,
        regionId: preview.source.regionId,
        sourceRowNumber: row.sourceRowNumber,
      },
      warnings: row.warnings,
      errors: sourceErrors,
    });
  }

  return { rows, rowMetadata };
}
