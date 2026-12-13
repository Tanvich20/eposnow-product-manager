import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { login } from './auth.js';
import { cloudSync } from './cloudsync.js';
import { Config, loadConfig } from './config.js';
import { RowResult, readProducts, writeResults } from './excel.js';
import { MfaChannel, log } from './logger.js';
import { ProductsPage } from './products.js';

export interface RunOptions {
  file: string;
  dryRun?: boolean;
  mfa?: MfaChannel;
  cfg?: Config;
}

export interface RunSummary {
  resultsFile: string;
  pass: number;
  fail: number;
  skipped: number;
}

export async function runBatch(opts: RunOptions): Promise<RunSummary> {
  const cfg = opts.cfg ?? loadConfig();
  const dryRun = opts.dryRun ?? false;

  log(`Reading ${path.basename(opts.file)}...`);
  const { rows, issues } = await readProducts(opts.file);
  const results: RowResult[] = issues.map((i) => ({
    rowNumber: i.rowNumber,
    status: 'FAIL' as const,
    message: `Invalid row: ${i.message}`,
  }));
  issues.forEach((i) => log(`Row ${i.rowNumber}: ${i.message}`, 'error'));

  const toRun = rows.filter((r) => r.run);
  rows.filter((r) => !r.run).forEach((r) =>
    results.push({ rowNumber: r.rowNumber, status: 'SKIPPED', message: 'Run = N' }),
  );
  log(`${toRun.length} row(s) to process${dryRun ? ' (DRY RUN - nothing will be saved)' : ''}.`);

  if (toRun.length > 0) {
    fs.mkdirSync(path.join(cfg.outputDir, 'screenshots'), { recursive: true });
    const browser = await chromium.launch({ headless: cfg.headless, slowMo: cfg.slowMo });
    const context = await browser.newContext({
      viewport: { width: 1400, height: 900 },
      storageState: cfg.reuseSession && fs.existsSync(cfg.authFile) ? cfg.authFile : undefined,
    });
    context.setDefaultTimeout(cfg.timeout);

    try {
      const page = await login(context, cfg, opts.mfa);
      const products = new ProductsPage(page, dryRun);

      for (const row of toRun) {
        const label = `Row ${row.rowNumber} ${row.barcode} ${row.name}`;
        log(`--- ${label}`);
        try {
          const { message } = await products.upsert(row);
          results.push({ rowNumber: row.rowNumber, status: dryRun ? 'DRY-RUN' : 'PASS', message });
          log(`${label}: ${message}`, 'ok');
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const shot = path.join(cfg.outputDir, 'screenshots', `row-${row.rowNumber}.png`);
          await page.screenshot({ path: shot, fullPage: true }).catch(() => undefined);
          results.push({ rowNumber: row.rowNumber, status: 'FAIL', message });
          log(`${label}: FAILED - ${message}`, 'error');
        }
      }

      const changed = results.some((r) => r.status === 'PASS');
      if (!cfg.cloudSync) {
        log('Cloud Sync disabled (CLOUD_SYNC=false).');
      } else if (dryRun) {
        log('Dry run: would run Cloud Sync for all locations at the end.');
      } else if (!changed) {
        log('No products were added/updated, skipping Cloud Sync.');
      } else {
        try {
          await cloudSync(page);
        } catch (err) {
          log(err instanceof Error ? err.message : String(err), 'error');
          await page.screenshot({ path: path.join(cfg.outputDir, 'screenshots', 'cloudsync.png') }).catch(() => undefined);
          results.push({ rowNumber: 0, status: 'FAIL', message: `Cloud Sync failed: ${err instanceof Error ? err.message : err}` });
        }
      }
    } finally {
      await browser.close();
    }
  }

  const resultsFile = await writeResults(opts.file, cfg.outputDir, results);
  const count = (s: RowResult['status']) => results.filter((r) => r.status === s).length;
  const summary = {
    resultsFile,
    pass: count('PASS') + count('DRY-RUN'),
    fail: count('FAIL'),
    skipped: count('SKIPPED'),
  };
  log(`Done: ${summary.pass} ok, ${summary.fail} failed, ${summary.skipped} skipped. Results: ${resultsFile}`, summary.fail ? 'warn' : 'ok');
  return summary;
}
