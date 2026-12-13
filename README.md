# EPOS Now Product Manager

Excel-driven Playwright automation for the EPOS Now Back Office: add new products or update prices, driven by barcode lookup.

## Quick start
1. Double-click `run-ui.bat` (first run installs dependencies and creates `.env` – fill in `EPOS_EMAIL` / `EPOS_PASSWORD`).
2. In the page that opens: download the template, fill it in, choose the file, leave **Dry run** ticked, click **Start**.
3. When the log says the MFA page is showing, type the SMS code in the page (or in the browser). You have `MFA_WAIT_MINUTES` (default 3).
4. Download the results workbook (Status / Message / ProcessedAt added per row). Failure screenshots are in `output\screenshots`.

CLI alternative: `run-cli.bat` (file picker) or `npm start -- input\products.xlsx [--dry-run]`.

## Excel columns
One row per product. For each row the tool searches EPOS by **Barcode** (or Name if blank):
- no record with that barcode -> **adds** a new product (barcode is the unique key, so a barcode is never duplicated);
- record found: the price is only **raised** (sheet higher than portal -> updated; equal/lower -> portal price kept, even when the tax rate changes); Name/TaxRate/CostPrice differences -> **edits** the price and name;
- record found and both match -> nothing to do.

| Column | Notes |
|---|---|
| Barcode | Lookup key (Text format) |
| Name | Required; the record's name is corrected to this if different |
| Description | Used when adding |
| TaxRate | Optional dropdown (`GST`). Blank = no tax |
| PriceExTax | Optional - with a TaxRate, EPOS works it out from PriceIncTax; if filled it must agree |
| PriceIncTax | Required. With no tax, this is the only price needed |
| CostPrice | Optional cost price (ex tax). Set on add; on edit it is updated if it differs |
| Checkboxes | Used when adding; labels separated by `;` (prefix `-` to untick). "Sell on till" is OFF on new products unless listed |
| Run | `N` skips the row |

## Disclaimer
Unofficial; not affiliated with EPOS Now. It drives the Back Office web UI, so a UI change can break it. **Always dry-run first** (nothing is saved) and use at your own risk. If the UI changes, `npm run inspect` saves page HTML/screenshots to `snapshots\` to help update the selectors.

## Security
Credentials live only in your local `.env` (git-ignored). The session is cached in `.auth\` to skip login/MFA while valid. Never commit either.

## Commands
`npm run ui` · `npm start -- <file> [--dry-run]` · `npm run template` · `npm run inspect` · `npm test` · `npm run typecheck`

## Quick Edit vs full Edit
Search always ticks *Show Price Details*. If only the name and/or inc-tax price differ (tax rate unchanged) the grid's **Quick Edit** is used; if the tax rate differs, the full **Edit** form is used (it has the ex-tax price and tax dropdown).

## Cloud Sync (automatic, last step)
After all rows are processed and at least one product was added/updated, the tool opens Setup -> Cloud Sync, ticks **Sync All Locations** and clicks **Schedule Sync** (Sync Immediately). Skipped in dry runs. Disable with `CLOUD_SYNC=false` in .env.

## Multiple workers
Set `WORKERS=2` or `3` in .env (max 3, default 1). Rows are split across separate browser windows sharing one login (MFA is entered once). Rows with the same barcode always go to the same worker, and Cloud Sync runs once at the very end after all workers finish. Use 1 if you see errors/timeouts from EPOS.

