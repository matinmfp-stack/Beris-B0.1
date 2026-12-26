import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { extractWorkbookEvidence, extractWorkbookRegionRows, normalizeWorkbookInterpretation } from '../workbookIntelligence.ts';

function zip(entries: Array<{ name: string; text: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.from(entry.text, 'utf8');
    const compressed = deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, name);
    localOffset += local.length + name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function fixtureWorkbook(): Buffer {
  const strings = [
    'کد فاکتور', 'شرح کالا', 'تأمین کننده', 'تعداد', 'مبلغ خرید', 'قیمت واحد',
    'PO-001', 'سرنگ ۵ سی‌سی', 'شرکت نمونه', '2', '80000', 'مقدار اصلاحی',
    'TO-001', 'تاریخ سفارش', 'شرح کالا', 'کد فاکتور', '2026-12-01', 'خرید کالای پزشکی', 'نام کالا', 'تأمین‌کننده', 'نیدل صورتی آوا', 'شرکت آوا',
  ];
  const sharedStrings = '<sst>' + strings.map((value) => '<si><t>' + value + '</t></si>').join('') + '</sst>';
  const workbook = '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    '<sheet name="PO" sheetId="1" r:id="rId1"/><sheet name="TO" sheetId="2" r:id="rId2"/>' +
    '</sheets><workbookPr date1904="0"/></workbook>';
  const rels = '<Relationships>' +
    '<Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="worksheet"/>' +
    '<Relationship Id="rId2" Target="worksheets/sheet2.xml" Type="worksheet"/>' +
    '</Relationships>';
  const po = '<worksheet><sheetData>' +
    '<row r="1">' +
      '<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c>' +
      '<c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c>' +
      '<c r="H1" t="s"><v>18</v></c><c r="I1" t="s"><v>19</v></c>' +
    '</row>' +
    '<row r="2">' +
      '<c r="A2" t="s"><v>6</v></c><c r="B2" t="s"><v>7</v></c><c r="C2" t="s"><v>8</v></c>' +
      '<c r="D2" t="s"><v>9</v></c><c r="E2" t="s"><v>10</v></c><c r="F2"><f>E2=0</f><v>40000</v></c>' +
      '<c r="H2" t="s"><v>20</v></c><c r="I2" t="s"><v>21</v></c>' +
    '</row>' +
    '<row r="3"><c r="A3" t="s"><v>11</v></c><c r="F3"><f>__xludf.DUMMYFUNCTION("QUERY")</f><v>#VALUE!</v></c>' +
      '<c r="H3" t="s"><v>20</v></c><c r="I3" t="s"><v>21</v></c></row>' +
    '</sheetData></worksheet>';
  const to = '<worksheet><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>12</v></c><c r="B1" t="s"><v>13</v></c><c r="C1" t="s"><v>14</v></c><c r="D1" t="s"><v>15</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>12</v></c><c r="B2" t="s"><v>16</v></c><c r="C2" t="s"><v>17</v></c><c r="D2"><f>&apos;PO&apos;!A2</f><v>PO-001</v></c></row>' +
    '</sheetData></worksheet>';
  return zip([
    { name: 'xl/workbook.xml', text: workbook },
    { name: 'xl/_rels/workbook.xml.rels', text: rels },
    { name: 'xl/sharedStrings.xml', text: sharedStrings },
    { name: 'xl/worksheets/sheet1.xml', text: po },
    { name: 'xl/worksheets/sheet2.xml', text: to },
  ]);
}

describe('Workbook structural intelligence parser', () => {
  it('discovers sheets, headers, row samples, formula dependencies, and unsupported formula risks', () => {
    const result = extractWorkbookEvidence(fixtureWorkbook(), 'inventory-control.xlsx');
    expect(result.sheetCount).toBe(2);
    expect(result.workbookDateSystem).toBe('1900');
    expect(result.sheets.map((sheet) => sheet.name)).toEqual(['PO', 'TO']);

    const po = result.sheets[0];
    expect(po.headerRowNumber).toBe(1);
    expect(po.estimatedDataRows).toBe(2);
    expect(po.headers.find((header) => header.column === 'B')?.label).toBe('شرح کالا');
    expect(po.formulaCount).toBe(2);
    expect(po.unsupportedFormulaCount).toBe(1);
    expect(po.regions).toHaveLength(2);
    expect(po.regions[0]).toMatchObject({ id: 'region_1', startColumn: 'A', endColumn: 'F', headerRowNumber: 1 });
    expect(po.regions[1]).toMatchObject({ id: 'region_2', startColumn: 'H', endColumn: 'I', headerRowNumber: 1 });
    expect(po.regions[1].headers.map((header) => header.label)).toEqual(['نام کالا', 'تأمین‌کننده']);
    expect(po.regions[1].sampleRows[0].values.find((cell) => cell.column === 'I')?.value).toContain('مخفی‌شده');
    expect(po.warnings.join(' ')).toContain('DUMMYFUNCTION');
    expect(po.sampleRows[0].values.find((cell) => cell.column === 'C')?.value).toContain('مخفی‌شده');

    const to = result.sheets[1];
    expect(to.formulaSheetDependencies).toContain('PO');
    expect(result.formulaCount).toBe(3);
    expect(result.unsupportedFormulaCount).toBe(1);
  });

  it('keeps AI region mappings attached to evidenced regions and columns only', () => {
    const evidence = extractWorkbookEvidence(fixtureWorkbook(), 'inventory-control.xlsx');
    const normalized = normalizeWorkbookInterpretation({
      sheets: [{
        sheetName: 'PO',
        businessRole: 'جدول سفارش خرید',
        rowMeaning: 'هر ردیف یک قلم خرید است.',
        description: 'اطلاعات خرید.',
        confidence: 0.9,
        columns: [],
        relationships: [],
        regions: [
          {
            regionId: 'region_2',
            businessRole: 'فهرست کالا و تأمین‌کننده',
            rowMeaning: 'هر ردیف یک رابطه کالا و تأمین‌کننده است.',
            description: 'جدول مرجع مستقل.',
            confidence: 0.92,
            columns: [
              { column: 'H', canonicalField: 'product_name', explanation: 'نام کالا', confidence: 0.93 },
              { column: 'Z', canonicalField: 'fake_field', explanation: 'ستون ساختگی', confidence: 1 },
            ],
            relationships: [],
          },
          {
            regionId: 'invented_region',
            businessRole: 'ساختگی',
            rowMeaning: 'ساختگی',
            description: 'ساختگی',
            confidence: 1,
            columns: [],
            relationships: [],
          },
        ],
      }],
    }, evidence);
    expect(normalized.sheets[0].regions).toHaveLength(1);
    expect(normalized.sheets[0].regions[0].regionId).toBe('region_2');
    expect(normalized.sheets[0].regions[0].columns.map((column) => column.column)).toEqual(['H']);
  });

  it('extracts real rows from one selected region with exact source provenance', () => {
    const workbook = fixtureWorkbook();
    const preview = extractWorkbookRegionRows(workbook, 'inventory-control.xlsx', 'PO', 'region_1', 10);

    expect(preview.source).toMatchObject({
      fileName: 'inventory-control.xlsx',
      sha256: expect.any(String),
      sheetName: 'PO',
      regionId: 'region_1',
      headerRowNumber: 1,
      columns: expect.arrayContaining([
        { column: 'A', header: 'شماره فاکتور' },
        { column: 'B', header: 'شرح کالا' },
      ]),
    });
    expect(preview.totalDataRows).toBe(2);
    expect(preview.rows.map((row) => row.sourceRowNumber)).toEqual([2, 3]);
    expect(preview.rows[0].sourceLocator).toBe('inventory-control.xlsx::PO!2');
    expect(preview.rows[0].cells.find((cell) => cell.column === 'B')?.value).toBe('سرنگ ۵ سی‌سی');
    expect(preview.rows[0].cells.find((cell) => cell.column === 'F')).toMatchObject({
      value: '40000',
      isFormula: true,
      cachedValueOnly: true,
      isError: false,
    });
    expect(preview.rows[1].warnings).toContain('سلول دارای خطای مقدار یا فرمول است');
    expect(preview.rows[1].cells.find((cell) => cell.column === 'F')).toMatchObject({
      value: '#VALUE!',
      isFormula: true,
      isError: true,
    });
  });

  it('keeps side-by-side table regions isolated and caps returned preview rows', () => {
    const preview = extractWorkbookRegionRows(fixtureWorkbook(), 'inventory-control.xlsx', 'PO', 'region_2', 1);

    expect(preview.totalDataRows).toBe(2);
    expect(preview.returnedRows).toBe(1);
    expect(preview.truncated).toBe(true);
    expect(preview.rows[0].cells.map((cell) => cell.column)).toEqual(['H', 'I']);
    expect(preview.rows[0].cells.find((cell) => cell.column === 'I')?.value).toBe('شرکت آوا');
    expect(preview.rows[0].sourceLocator).toContain('::PO!2');
  });

  it('refuses row preview when the selected sheet or table region is missing', () => {
    const workbook = fixtureWorkbook();
    expect(() => extractWorkbookRegionRows(workbook, 'inventory-control.xlsx', 'Missing', 'region_1')).toThrow(/شیت انتخاب‌شده/);
    expect(() => extractWorkbookRegionRows(workbook, 'inventory-control.xlsx', 'PO', 'missing_region')).toThrow(/ناحیه انتخاب‌شده/);
  });

  it('rejects non-XLSX data and files over the safe processing limit', () => {
    expect(() => extractWorkbookEvidence(Buffer.from('not a workbook'), 'bad.xlsx')).toThrow();
    expect(() => extractWorkbookEvidence(Buffer.alloc(9 * 1024 * 1024 + 1), 'huge.xlsx')).toThrow(/۹ مگابایت/);
  });
});
