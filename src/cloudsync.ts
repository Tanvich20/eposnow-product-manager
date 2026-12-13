import { Page } from 'playwright';
import { log } from './logger.js';

// Side nav -> Setup -> (page loads) -> Cloud Sync -> Sync All Locations -> Schedule Sync.
export async function cloudSync(page: Page): Promise<void> {
  try {
    log('Cloud Sync: opening Setup...');
    await page.getByRole('link', { name: 'Setup', exact: true }).first().click({ force: true });
    await page.waitForLoadState('networkidle').catch(() => undefined);

    log('Cloud Sync: opening Cloud Sync page...');
    await page.getByRole('link', { name: 'Cloud Sync', exact: true }).first().click({ force: true });
    await page.waitForLoadState('networkidle').catch(() => undefined);

    const frame = page.frameLocator('#react-iframe');
    const syncAll = frame.locator('[data-qa-id="syncAll__checkbox"]');
    await syncAll.waitFor({ state: 'attached', timeout: 45_000 });
    if (!(await syncAll.isChecked())) {
      await frame.locator('[data-qa-id="syncAll__checkbox_clickable"]').click();
    }
    if (!(await syncAll.isChecked())) throw new Error('Could not tick "Sync All Locations".');

    await frame.locator('[data-qa-id="submit-sync-request"]').click();
    await frame.getByText('Your CloudSync request has been sent').waitFor({ timeout: 30_000 });
    await frame.locator('[data-qa-id="close-sync-request-modal"]').click().catch(() => undefined);
    log('Cloud Sync: request sent for all locations.', 'ok');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Cloud Sync failed: ${msg}`);
  }
}
