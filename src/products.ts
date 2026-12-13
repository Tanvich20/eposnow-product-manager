import type { FrameLocator, Locator, Page } from 'playwright';
import type { ProductRow } from './excel.js';
import { log } from './logger.js';

const LIST_URL = 'https://www.eposnowhq.com/Pages/BackOffice/ProductList.aspx';
const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const money = (s: string) => Number(s.replace(/[^0-9.\-]/g, ''));

/** Friendly checkbox names (Excel "Checkboxes" column) -> data-qa-id on the product form. */
export const CHECKBOXES: Record<string, string> = {
  'sell on till': 'product-details__sell-on-till__checkbox',
  'sell on web': 'product-details__sell-on-web__checkbox',
  'exclude from loyalty points': 'product-details__ExcludeFromLoyaltyPointsGain__checkbox',
  'variable price': 'product-pricing__variable-price__checkbox',
  'tax exempt': 'product-pricing__tax-exempt__checkbox',
  'track stock': 'product-inventory__track-stock__checkbox',
  'scannable only': 'till-options__-scannable-only-checkbox__checkbox',
  'autogenerate barcode': 'product-details__autogenerate-barcode__checkbox',
};

export interface GridRow {
  index: number;
  name: string;
  description: string;
  barcode: string;
  price: string;
  cost: string;
  taxRate: string;
}

const qa = (frame: FrameLocator, id: string): Locator => frame.locator(`[data-qa-id="${id}"]`);

export class ProductsPage {
  constructor(
    private page: Page,
    private dryRun: boolean,
  ) {
    // Leaving a half-filled form (dry run) triggers a "leave site?" dialog.
    page.on('dialog', (d) => void d.accept().catch(() => undefined));
  }

  private get form(): FrameLocator {
    return this.page.frameLocator('#react-iframe');
  }

  /** Old Products list (ProductList.aspx). */
  async open(): Promise<void> {
    await this.page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
    await this.page.locator('#MainContent_searchbox').waitFor({ timeout: 30_000 });
  }

  async search(term: string): Promise<GridRow[]> {
    log(`Searching for "${term}"...`);
    await this.page.locator('#MainContent_searchbox').fill(term);
    await Promise.all([
      this.page.waitForLoadState('domcontentloaded'),
      this.page.locator('#MainContent_searchbutton').click(),
    ]);

    const price = this.page.locator('#MainContent_chkPriceDetails');
    if (!(await price.isChecked())) {
      await Promise.all([this.page.waitForLoadState('domcontentloaded'), price.check()]);
    }
    await this.page.waitForTimeout(500);
    return this.readRows();
  }

  async readRows(): Promise<GridRow[]> {
    await this.page.waitForLoadState('networkidle').catch(() => undefined);
    return this.page.locator('[id^="MainContent_gvProducts_lblName_"]').evaluateAll((els) =>
      els.map((el) => {
        const n = Number(el.id.split('_').pop());
        const pre = 'MainContent_gvProducts_';
        // Tax rate has no element id; find its column by header text.
        const table = el.closest('table');
        const tr = el.closest('tr');
        const heads = Array.from(table?.querySelectorAll('tr:first-child th') ?? []).map((h) => (h.textContent ?? '').trim().toLowerCase());
        const col = heads.findIndex((h) => h.startsWith('tax rate'));
        const taxCell = col >= 0 ? tr?.children[col] : undefined;
        return {
          cost: (document.getElementById(pre + 'CostLabel_' + n)?.textContent ?? '').trim(),
          taxRate: (taxCell?.textContent ?? '').trim(),
          index: n,
          name: (el.textContent ?? '').trim(),
          description: (document.getElementById(pre + 'lblDescription_' + n)?.textContent ?? '').trim(),
          barcode: (document.getElementById(pre + 'lblBarcode_' + n)?.textContent ?? '').trim(),
          price: (document.getElementById(pre + 'SaleLabel_' + n)?.textContent ?? '').trim(),
        };
      }),
    );
  }

  /** Barcode is the unique key; with no barcode, fall back to an exact name match. */
  private matches(rows: GridRow[], row: ProductRow): GridRow[] {
    return row.barcode ? rows.filter((r) => r.barcode === row.barcode) : rows.filter((r) => squash(r.name) === squash(row.name));
  }
  private async setNumber(frame: FrameLocator, id: string, value: string): Promise<void> {
    const box = qa(frame, id);
    await box.fill(value);
    await box.press('Tab');
    const got = await box.inputValue();
    if (money(got) !== money(value)) throw new Error(`Field ${id} shows "${got}" after typing "${value}"`);
  }

  private async submitForm(buttonId: 'update' | 'create'): Promise<void> {
    if (this.dryRun) {
      log('DRY RUN: skipping the Save click.', 'warn');
      return;
    }
    await qa(this.form, buttonId).first().click();
    const onList = (u: URL) => /ProductList\.aspx/i.test(u.toString());
    const landed = await this.page.waitForURL(onList, { timeout: 20_000 }).then(() => true, () => false);
    if (landed) return;
    // EPOS sometimes stays on the form after a successful save; only fail if it shows an error.
    const err = await this.form.locator('[role="alert"], .error, .Mui-error').first().textContent({ timeout: 1_000 }).catch(() => null);
    if (err?.trim()) throw new Error(`Save was rejected: ${err.trim()}`);
    log('Did not land on the product list after saving; going there directly (the result is verified next).', 'warn');
    await this.open();
  }
  // -------------------------------------------------------------- UPSERT
  /** Barcode lookup. None -> add; price and/or name differ -> edit both; same -> nothing. */
  async upsert(row: ProductRow): Promise<{ action: 'Added' | 'Updated' | 'Unchanged'; message: string }> {
    const step = async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
        log(`${what} failed: ${msg}`, 'error');
        throw new Error(`${what} failed: ${msg}`);
      }
    };

    const found = await step(`Searching for "${row.barcode || row.name}"`, async () => {
      await this.open();
      return this.matches(await this.search(row.barcode || row.name), row);
    });
    if (found.length === 0) {
      log(`No record for ${row.barcode || row.name}; adding a new product.`);
      return { action: 'Added', message: await step(`Adding "${row.name}"`, () => this.add(row)) };
    }
    if (found.length > 1) {
      throw new Error(`Ambiguous: ${found.length} products share "${row.barcode || row.name}" (${found.map((r) => `${r.name} @ ${r.price}`).join('; ')}). Remove duplicates in EPOS first.`);
    }
    const hit = found[0];
    // Price is only ever raised: keep the portal price when the sheet's is equal or lower.
    const raise = money(row.price) > money(hit.price);
    if (!raise && money(row.price) < money(hit.price)) log(`Portal price ${hit.price} is higher than sheet ${row.price}; keeping the portal price.`);
    const keep = raise ? row : { ...row, price: money(hit.price).toFixed(2), priceExTax: '' };
    const priceDiff = raise;
    const costDiff = !!row.costPrice && money(hit.cost) !== money(row.costPrice);
    const nameDiff = squash(hit.name) !== squash(row.name);
    const taxDiff = squash(hit.taxRate) !== squash(row.taxRate);
    if (!priceDiff && !nameDiff && !taxDiff && !costDiff) {
      return { action: 'Unchanged', message: `Already correct ("${hit.name}" / ${hit.barcode} at ${hit.price})` };
    }
    // Quick Edit (inline in the list) only covers name + inc-tax price; a tax rate change needs the full form.
    const useQuick = !taxDiff;
    log(`Differences: ${[priceDiff && 'price', costDiff && 'cost', nameDiff && 'name', taxDiff && 'tax rate'].filter(Boolean).join(', ')} -> ${useQuick ? 'Quick Edit' : 'full Edit'}.`);
    const message = await step(`Updating "${hit.name}"`, () =>
      useQuick ? this.quickEdit(keep, hit, priceDiff, nameDiff, costDiff) : this.fullEdit(keep, hit, priceDiff, nameDiff, taxDiff, costDiff),
    );
    return { action: 'Updated', message };
  }

  private async verifyInList(row: ProductRow, term: string, changes: string[]): Promise<string> {
    await this.open();
    const after = this.matches(await this.search(term), row);
    if (after.length !== 1) throw new Error(`Saved, but could not find the product again when searching "${term}"`);
    if (money(after[0].price) !== money(row.price)) throw new Error(`Saved, but the list shows price ${after[0].price}, expected ${row.price}`);
    if (squash(after[0].name) !== squash(row.name)) throw new Error(`Saved, but the list shows name "${after[0].name}", expected "${row.name}"`);
    if (squash(after[0].taxRate) !== squash(row.taxRate)) throw new Error(`Saved, but the list shows tax rate "${after[0].taxRate}", expected "${row.taxRate}"`);
    return `Updated ${changes.join(', ')} - verified in the product list`;
  }

  /** Inline edit of the grid row: name and sale price (inc. tax) only. */
  private async quickEdit(row: ProductRow, hit: GridRow, priceDiff: boolean, nameDiff: boolean, costDiff: boolean): Promise<string> {
    const id = (s: string) => this.page.locator(`#MainContent_gvProducts_${s}_${hit.index}`);
    log(`Found "${hit.name}" / ${hit.barcode} / ${hit.price}. Opening Quick Edit...`);
    await Promise.all([this.page.waitForLoadState('domcontentloaded'), id('EditItemButton').click()]);
    await id('txtSale').waitFor({ timeout: 30_000 });

    const shownTax = (await id('DropDownListTax').locator('option:checked').textContent())?.trim() ?? '';
    if (squash(shownTax) !== squash(row.taxRate)) {
      log(`Quick Edit shows tax "${shownTax}", sheet wants "${row.taxRate}"; switching to full Edit.`, 'warn');
      return this.fullEdit(row, hit, priceDiff, nameDiff, true, costDiff, true);
    }

    const changes: string[] = [];
    if (priceDiff) {
      await id('txtSale').fill(row.price);
      await id('txtSale').press('Tab');
      changes.push(`price ${hit.price} -> ${row.price}`);
    }
    if (costDiff) {
      await id('CostText').fill(row.costPrice);
      await id('CostText').press('Tab');
      changes.push(`cost ${hit.cost} -> ${row.costPrice}`);
    }
    if (nameDiff) {
      await id('txtName').fill(row.name);
      changes.push(`name "${hit.name}" -> "${row.name}"`);
    }
    if (this.dryRun) {
      log('DRY RUN: cancelling Quick Edit instead of Update.', 'warn');
      await Promise.all([this.page.waitForLoadState('domcontentloaded'), id('btnCancel').click()]);
      return `Would quick-edit ${changes.join(', ')}`;
    }
    await Promise.all([this.page.waitForLoadState('domcontentloaded'), id('btnUpdate').click()]);
    const err = await this.page.locator('.failureNotification:visible').first().textContent({ timeout: 1_000 }).catch(() => null);
    if (err?.trim()) throw new Error(`Quick Edit validation message: ${err.trim()}`);
    return this.verifyInList(row, hit.barcode || row.name, changes);
  }

  private async fullEdit(row: ProductRow, hit: GridRow, priceDiff: boolean, nameDiff: boolean, taxDiff: boolean, costDiff: boolean, fromQuick = false): Promise<string> {
    if (!fromQuick) log(`Found "${hit.name}" / ${hit.barcode} / ${hit.price}. Opening the record...`);

    await Promise.all([
      this.page.waitForURL(/products\/\d+\/edit/, { timeout: 45_000 }),
      this.page.locator(`#MainContent_gvProducts_btnFullEdit_${hit.index}`).click(),
    ]);
    const nameBox = qa(this.form, 'product-details__name');
    await nameBox.waitFor({ timeout: 60_000 });
    await this.page.waitForTimeout(1_500);

    // Validate the opened record is the one the list showed.
    const openedName = (await nameBox.inputValue()).trim();
    const openedBarcode = (await qa(this.form, 'product-details__barcode').inputValue()).trim();
    log(`Opened record: "${openedName}" / barcode "${openedBarcode}"`);
    if (squash(openedName) !== squash(hit.name) || openedBarcode !== hit.barcode) {
      throw new Error(`Validation failed: opened "${openedName}"/"${openedBarcode}" but the list showed "${hit.name}"/"${hit.barcode}"`);
    }

    const changes: string[] = [];
    if (taxDiff || priceDiff) {
      await this.fillTaxAndPrices(row);
      if (taxDiff) changes.push(`tax "${hit.taxRate}" -> "${row.taxRate || 'none'}"`);
      if (priceDiff) changes.push(`price ${hit.price} -> ${row.price}`);
    }
    if (costDiff) {
      await this.setNumber(this.form, 'product-pricing__cost-price-exc', row.costPrice);
      changes.push(`cost ${hit.cost} -> ${row.costPrice}`);
    }
    if (nameDiff) {
      await nameBox.fill(row.name);
      changes.push(`name "${hit.name}" -> "${row.name}"`);
    }
    await this.submitForm('update');
    if (this.dryRun) return `Would update ${changes.join(', ')}`;
    return this.verifyInList(row, openedBarcode || row.name, changes);
  }

  /** Select the tax rate (or none), then fill the inc-tax price and, when taxed, the ex-tax price. */
  private async fillTaxAndPrices(row: ProductRow): Promise<void> {
    const tax = qa(this.form, 'product-pricing__tax-rate-select');
    if (row.taxRate) {
      await tax.selectOption({ label: row.taxRate }).catch(() => {
        throw new Error(`Tax rate "${row.taxRate}" is not in the dropdown`);
      });
    } else {
      await tax.selectOption({ value: '0' });
    }
    await this.setNumber(this.form, 'product-pricing__sale-price-inc', row.price);
    const ex = qa(this.form, 'product-pricing__sale-price-exc');
    await this.page.waitForTimeout(300);
    const computed = await ex.inputValue();
    if (row.taxRate) {
      // EPOS calculates the ex-tax price from the inc-tax price; only cross-check a supplied value.
      log(`EPOS calculated ex-tax price: ${computed || '(empty)'}`);
      if (!computed) throw new Error(`EPOS did not calculate the ex-tax price for ${row.taxRate}`);
      if (row.priceExTax && Math.abs(money(computed) - money(row.priceExTax)) > 0.011) {
        throw new Error(`PriceExTax ${row.priceExTax} does not agree with PriceIncTax ${row.price} for ${row.taxRate} (EPOS calculates ${computed})`);
      }
    } else if (money(computed) !== money(row.price)) {
      await this.setNumber(this.form, 'product-pricing__sale-price-exc', row.price);
    }
  }
  // ----------------------------------------------------------------- ADD
  async add(row: ProductRow): Promise<string> {
    await this.open();
    log(`Adding "${row.name}"...`);
    await Promise.all([
      this.page.waitForURL(/products\/create/, { timeout: 45_000 }),
      this.page.locator('#MainContent_ButtonAddProduct').click(),
    ]);
    await qa(this.form, 'product-details__name').waitFor({ timeout: 60_000 });
    await this.page.waitForTimeout(1_500);

    await qa(this.form, 'product-details__name').fill(row.name);
    if (row.description) await qa(this.form, 'product-details__description').fill(row.description);
    if (row.barcode) await qa(this.form, 'product-details__barcode').fill(row.barcode);

    await this.fillTaxAndPrices(row);
    if (row.costPrice) await this.setNumber(this.form, 'product-pricing__cost-price-exc', row.costPrice);

    // "Sell on till" is on by default in EPOS; turn it off unless the sheet asks for it.
    const asked = row.checkboxes.some((c) => squash(c.replace(/^-/, '')) === 'sell on till');
    const checkboxes = asked ? row.checkboxes : ['-Sell on till', ...row.checkboxes];
    for (const raw of checkboxes) {
      const want = !raw.startsWith('-');
      const key = squash(raw.replace(/^-/, ''));
      const id = CHECKBOXES[key];
      if (!id) throw new Error(`Unknown checkbox "${raw}". Allowed: ${Object.keys(CHECKBOXES).join(', ')} (prefix with - to untick)`);
      // The real <input> is visually hidden by the UI library, so click it via the DOM.
      const box = qa(this.form, id);
      if ((await box.isChecked()) !== want) await box.evaluate((e: HTMLElement) => e.click());
      if ((await box.isChecked()) !== want) throw new Error(`Could not ${want ? 'tick' : 'untick'} "${raw}"`);
    }
    await this.submitForm('create');
    if (this.dryRun) return `Would add "${row.name}" at ${row.price}`;

    await this.open();
    const after = (await this.search(row.barcode || row.name)).filter((r) => squash(r.name) === squash(row.name));
    if (after.length === 0) throw new Error(`Saved, but "${row.name}" was not found in the list afterwards`);
    if (money(after[0].price) !== money(row.price)) {
      throw new Error(`Added, but the list shows price ${after[0].price}, expected ${row.price}`);
    }
    return `Added "${row.name}" at ${row.price} - verified in the product list`;
  }
}
