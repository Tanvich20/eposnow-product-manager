import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { login } from './auth.js';
import { loadConfig } from './config.js';
import { MfaChannel, log } from './logger.js';

async function dump(page: Page, dir: string, n: number): Promise<void> {
  const slug = new URL(page.url()).pathname.replace(/[^a-z0-9]+/gi, '_').slice(0, 50) || 'page';
  const base = path.join(dir, `${String(n).padStart(2, '0')}-${slug}`);
  fs.writeFileSync(`${base}.html`, await page.content());
  const controls = await page.evaluate(() =>
    Array.from(document.querySelectorAll('input,select,textarea,button,a[href]'))
      .slice(0, 400)
      .map((e) => {
        const el = e as HTMLInputElement;
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id,
          name: el.getAttribute('name'),
          type: el.getAttribute('type'),
          value: (el.getAttribute('value') ?? '').slice(0, 40),
          text: (el.textContent ?? '').trim().slice(0, 40),
          label: el.getAttribute('aria-label') ?? el.getAttribute('title'),
        };
      }),
  );
  fs.writeFileSync(`${base}.controls.json`, JSON.stringify({ url: page.url(), controls }, null, 2));
  await page.screenshot({ path: `${base}.png`, fullPage: true });
  log(`Saved snapshot: ${path.basename(base)} (${page.url()})`, 'ok');
}

/**
 * Logs in, then saves the HTML / list of controls / screenshot of every page
 * you visit for a few minutes. Use it to capture the Products, Edit and Add
 * pages so selectors can be tuned in src/selectors.ts.
 */
export async function inspect(minutes = 10, mfa?: MfaChannel): Promise<void> {
  const cfg = loadConfig();
  fs.mkdirSync(cfg.snapshotDir, { recursive: true });
  const browser = await chromium.launch({ headless: false, slowMo: 100 });
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    storageState: cfg.reuseSession && fs.existsSync(cfg.authFile) ? cfg.authFile : undefined,
  });
  try {
    let page = await login(context, cfg, mfa);
    log(`Inspect mode: browse to Manage > Products, search, open a product, and Add Product. Snapshots save automatically for ${minutes} min.`, 'warn');
    let n = 0;
    let last = '';
    const end = Date.now() + minutes * 60_000;
    while (Date.now() < end) {
      const open = context.pages();
      page = open[open.length - 1] ?? page;
      const sig = `${page.url()}#${await page.title().catch(() => '')}`;
      if (sig !== last && !page.isClosed()) {
        last = sig;
        await page.waitForLoadState('domcontentloaded').catch(() => undefined);
        await page.waitForTimeout(1_500);
        await dump(page, cfg.snapshotDir, ++n).catch((e) => log(`Snapshot failed: ${e}`, 'warn'));
      }
      await new Promise((r) => setTimeout(r, 2_000));
    }
  } finally {
    await browser.close();
  }
}
