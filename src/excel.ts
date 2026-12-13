import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';

export interface ProductRow {
  rowNumber: number;
  /** Primary lookup key. */
  barcode: string;
  name: string;
  description: string;
  /** Tax rate name (e.g. GST). Blank = no tax. */
  taxRate: string;
  /** Optional sale price excluding tax (EPOS calculates it from the inc-tax price). */
  priceExTax: string;
  /** Optional cost price excluding tax. */
  costPrice: string;
  /** Sale price including tax. */
  price: string;
  /** Labels of the checkboxes to tick when a new product is added. */
  checkboxes: string[];
  run: boolean;
}
export interface RowIssue {
  rowNumber: number;
  message: string;
}

export interface ParsedSheet {
  rows: ProductRow[];
  issues: RowIssue[];
}

export const SHEET_NAME = 'Products';
export const HEADERS = ['Barcode', 'Name', 'Description', 'TaxRate', 'PriceExTax', 'PriceIncTax', 'CostPrice', 'Checkboxes', 'Run'] as const;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function cellToString(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('').trim();
    if ('result' in value) return cellToString(value.result as ExcelJS.CellValue);
    if ('text' in value) return String(value.text).trim();
    if (value instanceof Date) return value.toISOString();
  }
  return String(value).trim();
}

export function normalisePrice(raw: string): string | null {
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Number(cleaned).toFixed(2);
}

export function parseRows(sheet: ExcelJS.Worksheet): ParsedSheet {
  const headerRow = sheet.getRow(1);
  const col: Record<string, number> = {};
  headerRow.eachCell((cell, n) => {
    col[norm(cellToString(cell.value))] = n;
  });

  const missing = ['barcode', 'name'].filter((h) => !(h in col));
  if (missing.length) {
    throw new Error(`Sheet "${sheet.name}" is missing the header(s): ${missing.join(', ')}`);
  }

  const get = (row: ExcelJS.Row, header: string) =>
    col[norm(header)] ? cellToString(row.getCell(col[norm(header)]).value) : '';

  const rows: ProductRow[] = [];
  const issues: RowIssue[] = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const barcode = get(row, 'Barcode');
    const name = get(row, 'Name');
    if (!barcode && !name) return; // blank line

    const fail = (message: string) => issues.push({ rowNumber, message });
    const runRaw = get(row, 'Run');
    const run = runRaw === '' || /^(y|yes|true|1)$/i.test(runRaw);
    const priceRaw = get(row, 'PriceIncTax') || get(row, 'Price');
    const price = priceRaw ? normalisePrice(priceRaw) : '';
    if (price === null) return fail(`PriceIncTax "${priceRaw}" is not a valid amount`);
    const costRaw = get(row, 'CostPrice');
    const costPrice = costRaw ? normalisePrice(costRaw) : '';
    if (costPrice === null) return fail(`CostPrice "${costRaw}" is not a valid amount`);
    const taxRate = get(row, 'TaxRate');
    const exRaw = get(row, 'PriceExTax');
    const priceExTax = taxRate && exRaw ? normalisePrice(exRaw) : '';
    if (priceExTax === null) return fail(`PriceExTax "${exRaw}" is not a valid amount`);
    if (!name) return fail('Name is required (used to verify and to add the product)');
    if (!price) return fail('PriceIncTax is required');

    rows.push({
      rowNumber,
      barcode,
      name,
      description: get(row, 'Description'),
      taxRate,
      priceExTax,
      price,
      costPrice,
      checkboxes: get(row, 'Checkboxes')
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean),
      run,
    });
  });
  return { rows, issues };
}

export async function readProducts(file: string): Promise<ParsedSheet> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const sheet = wb.getWorksheet(SHEET_NAME) ?? wb.worksheets[0];
  if (!sheet) throw new Error('The workbook has no sheets.');
  return parseRows(sheet);
}

export interface RowResult {
  rowNumber: number;
  status: 'PASS' | 'FAIL' | 'SKIPPED' | 'DRY-RUN';
  message: string;
}

/** Copies the input workbook and adds Status / Message / ProcessedAt columns. */
export async function writeResults(
  inputFile: string,
  outputDir: string,
  results: RowResult[],
): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(inputFile);
  const sheet = wb.getWorksheet(SHEET_NAME) ?? wb.worksheets[0];
  const base = sheet.columnCount;
  const header = sheet.getRow(1);
  ['Status', 'Message', 'ProcessedAt'].forEach((h, i) => {
    const c = header.getCell(base + 1 + i);
    c.value = h;
    c.font = { bold: true };
  });

  const fills: Record<RowResult['status'], string> = {
    PASS: 'FFC6EFCE',
    FAIL: 'FFFFC7CE',
    SKIPPED: 'FFFFEB9C',
    'DRY-RUN': 'FFDDEBF7',
  };
  const stamp = new Date().toLocaleString();
  for (const r of results) {
    const row = sheet.getRow(r.rowNumber);
    row.getCell(base + 1).value = r.status;
    row.getCell(base + 2).value = r.message;
    row.getCell(base + 3).value = stamp;
    row.getCell(base + 1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: fills[r.status] },
    };
  }
  sheet.getColumn(base + 2).width = 70;
  sheet.getColumn(base + 3).width = 20;

  fs.mkdirSync(outputDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const out = path.join(outputDir, `results-${ts}.xlsx`);
  await wb.xlsx.writeFile(out);
  return out;
}

export async function writeTemplate(file: string): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(SHEET_NAME);
  sheet.addRow([...HEADERS]);
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };

  sheet.addRow(['9300000000011', 'Sample Basmati Rice 5kg', 'Premium basmati rice', 'GST', 22.72, 24.99, 18.5, 'Sell on till', 'N']);
  sheet.addRow(['9300000000028', 'Sample Jasmine Rice 5kg', '', '', '', 19.5, '', '', 'N']);

  [18, 32, 34, 10, 12, 12, 12, 28, 8].forEach((w, i) => (sheet.getColumn(i + 1).width = w));
  for (const c of [1, 2]) sheet.getColumn(c).numFmt = '@'; // keep barcodes as text
  for (let r = 2; r <= 500; r++) {
    sheet.getCell(r, 9).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Y,N"'] };
    sheet.getCell(r, 4).dataValidation = { type: 'list', allowBlank: true, formulae: ['"GST"'] };
  }

  const help = wb.addWorksheet('Instructions');
  const lines = [
    ['Column', 'Notes'],
    ['Barcode', 'Used to look the product up. Format the column as Text. Blank = look up by Name.'],
    ['Name', 'Required. If the barcode exists with a different name, the name is updated to this.'],
    ['Description', 'Used when adding a new product.'],
    ['TaxRate', 'Optional dropdown (GST). Blank = no tax; then only PriceIncTax is needed.'],
    ['PriceExTax', 'Optional. With a TaxRate, EPOS calculates it from PriceIncTax; if you fill it, it must agree with PriceIncTax.'],
    ['PriceIncTax', 'Required. Existing product: the price is only RAISED - if the sheet price is higher than the portal price it is updated, otherwise the portal price is kept (a tax rate change still applies). Name/tax differences are edited (Quick Edit when only name/price change, full Edit when the tax rate changes). Barcode not found -> new product added.'],
    ['CostPrice', 'Optional cost price (ex tax). Blank = leave the cost alone. Applied on add, and on edit when it differs.'],
    ['Checkboxes', 'Used when adding. Labels separated by ; (e.g. Sell on till;Track stock). Prefix with - to untick.'],
    ['Run', 'Y (default) to process the row, N to skip it. Sample rows are set to N.'],
  ];
  lines.forEach((l) => help.addRow(l));
  help.getRow(1).font = { bold: true };
  help.getColumn(1).width = 14;
  help.getColumn(2).width = 110;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await wb.xlsx.writeFile(file);
  return file;
}
