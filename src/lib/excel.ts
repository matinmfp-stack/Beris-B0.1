import { jalaliDateLabel } from '../engine/jalali.ts';
import { rialToToman } from '../engine/money.ts';
import { toPersianDigits } from '../engine/persian.ts';
import type { CheckRecord, InvoiceRecord, JournalEntry, Party } from '../engine/types.ts';

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildWorksheetXml(name: string, headers: string[], rows: Array<Array<string | number>>): string {
  const headerCells = headers
    .map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
    .join('');

  const dataRows = rows
    .map((row) => {
      const cells = row
        .map((cell) => {
          if (typeof cell === 'number' && Number.isFinite(cell)) {
            return `<Cell><Data ss:Type="Number">${cell}</Data></Cell>`;
          }
          return `<Cell><Data ss:Type="String">${escapeXml(String(cell))}</Data></Cell>`;
        })
        .join('');
      return `<Row>${cells}</Row>`;
    })
    .join('\n');

  return `<Worksheet ss:Name="${escapeXml(name)}" ss:RightToLeft="1">
    <Table>
      <Row>${headerCells}</Row>
      ${dataRows}
    </Table>
  </Worksheet>`;
}

/**
 * Generates an RTL Persian Excel Workbook (.xls SpreadsheetML) with zero external runtime dependencies.
 * Opens cleanly in Microsoft Excel, LibreOffice Calc, and mobile viewers.
 */
export function downloadBusinessExcelWorkbook(params: {
  businessName: string;
  invoices: InvoiceRecord[];
  checks: CheckRecord[];
  parties: Party[];
  journalEntries: JournalEntry[];
}): void {
  const invoiceRows = params.invoices.map((inv) => [
    inv.number,
    inv.type === 'sale' ? 'فروش' : inv.type === 'purchase' ? 'خرید' : 'برگشت',
    inv.status === 'confirmed' ? 'ثبت قطعی' : inv.status === 'draft' ? 'پیش‌نویس' : 'برگردان',
    inv.partyName,
    jalaliDateLabel(inv.issueDateIso),
    jalaliDateLabel(inv.dueDateIso),
    rialToToman(inv.grandTotalRial),
    rialToToman(inv.paidTotalRial),
    rialToToman(inv.remainingCreditRial),
  ]);

  const checkStatusFa: Record<string, string> = {
    in_flow: 'در جریان',
    deposited: 'خوابانده',
    cleared: 'وصول شده',
    bounced: 'برگشتی',
    endorsed: 'واگذار شده',
  };

  const checkRows = params.checks.map((c) => [
    c.serialNumber,
    c.sayadId,
    c.direction === 'receivable' ? 'دریافتی' : 'پرداختی',
    c.partyName,
    c.bankName,
    jalaliDateLabel(c.dueDateIso),
    rialToToman(c.amountRial),
    checkStatusFa[c.status] ?? c.status,
  ]);

  const partyRows = params.parties.map((p) => [
    p.name,
    p.type === 'customer' ? 'مشتری' : p.type === 'supplier' ? 'تأمین‌کننده' : 'هر دو',
    p.phone,
    p.nationalOrEconomicId ?? '',
    rialToToman(p.creditLimitRial),
  ]);

  const journalRows: Array<Array<string | number>> = [];
  for (const j of params.journalEntries) {
    for (const line of j.lines) {
      journalRows.push([
        jalaliDateLabel(j.dateIso),
        j.description,
        toPersianDigits(line.accountCode),
        line.accountName,
        rialToToman(line.debitRial),
        rialToToman(line.creditRial),
      ]);
    }
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Font ss:FontName="Vazirmatn" ss:Size="11"/>
    </Style>
    <Style ss:ID="Header">
      <Font ss:FontName="Vazirmatn" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#0E8A7D" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  ${buildWorksheetXml(
    'فاکتورها',
    ['شماره', 'نوع', 'وضعیت', 'طرف حساب', 'تاریخ صدور', 'سررسید', 'جمع کل (تومان)', 'پرداختی (تومان)', 'مانده نسیه (تومان)'],
    invoiceRows
  )}
  ${buildWorksheetXml(
    'چک‌ها',
    ['شماره چک', 'شناسه صیاد', 'نوع', 'طرف حساب', 'بانک', 'سررسید', 'مبلغ (تومان)', 'وضعیت'],
    checkRows
  )}
  ${buildWorksheetXml(
    'طرف‌حساب‌ها',
    ['نام', 'نوع', 'تلفن', 'شناسه ملی/اقتصادی', 'سقف اعتبار (تومان)'],
    partyRows
  )}
  ${buildWorksheetXml(
    'دفتر روزنامه',
    ['تاریخ', 'شرح سند', 'کد حساب', 'نام حساب', 'بدهکار (تومان)', 'بستانکار (تومان)'],
    journalRows
  )}
</Workbook>`;

  const blob = new Blob(['\uFEFF', xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `گزارش-مالی-${params.businessName.replace(/\s+/g, '-')}.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeCsvField(val: string | number): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const lines = [headers.map(escapeCsvField).join(',')];
  for (const r of rows) {
    lines.push(r.map(escapeCsvField).join(','));
  }
  const csv = lines.join('\r\n');
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

