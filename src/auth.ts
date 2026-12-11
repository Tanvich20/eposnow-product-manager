import fs from 'fs';
import path from 'path';
import type { BrowserContext, Page } from 'playwright';
import { Config, URLS } from './config.js';
import { MfaChannel, log } from './logger.js';
import { find, isVisible, tryFind } from './selectors.js';

const onBackOffice = (page: Page) => /eposnowhq\.com\/hq/i.test(page.url());

async function clickMaybeOpensTab(
  context: BrowserContext,
  page: Page,
  click: () => Promise<void>,
): Promise<Page> {
  const popup = context.waitForEvent('page', { timeout: 6_000 }).catch(() => null);
  await click();
  const opened = await popup;
  const target = opened ?? page;
  await target.waitForLoadState('domcontentloaded').catch(() => undefined);
  return target;
}

async function saveSession(context: BrowserContext, cfg: Config): Promise<void> {
  fs.mkdirSync(path.dirname(cfg.authFile), { recursive: true });
  await context.storageState({ path: cfg.authFile });
}

/** Returns a page that is sitting on the Back Office. MFA is entered by the user. */
export async function login(
  context: BrowserContext,
  cfg: Config,
  mfa?: MfaChannel,
): Promise<Page> {
  let page = await context.newPage();

  if (cfg.reuseSession && fs.existsSync(cfg.authFile)) {
    log('Trying the saved session first...');
    await page.goto(URLS.backOfficeHome, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await page.waitForTimeout(2_000);
    if (onBackOffice(page)) {
      log('Saved session is still valid - skipping login and MFA.', 'ok');
      return page;
    }
    log('Saved session expired - logging in again.', 'warn');
  }

  log('Opening the EPOS Now login page...');
  await page.goto(URLS.login, { waitUntil: 'domcontentloaded' });
  const loginLink = await find(page, 'loginToBackOffice');
  page = await clickMaybeOpensTab(context, page, () => loginLink.click());

  log('Entering email and password...');
  const email = await find(page, 'email', 30_000);
  await email.fill(cfg.email);
  if (!(await isVisible(page, 'password', 1_000))) {
    await (await find(page, 'signIn')).click(); // two-step sign-in: email first
  }
  const password = await find(page, 'password', 15_000);
  await password.fill(cfg.password);
  await (await find(page, 'signIn')).click();

  await waitForMfaOrDashboard(page, cfg, mfa);

  if (!onBackOffice(page)) {
    log('Dashboard reached - opening Go to Back Office...');
    const go = await find(page, 'goToBackOffice', 30_000);
    page = await clickMaybeOpensTab(context, page, () => go.click());
    await page.waitForURL(/eposnowhq\.com\/hq/i, { timeout: 60_000 });
  }

  await saveSession(context, cfg);
  log('Logged in to the Back Office.', 'ok');
  return page;
}

async function waitForMfaOrDashboard(page: Page, cfg: Config, mfa?: MfaChannel): Promise<void> {
  const deadline = Date.now() + cfg.mfaWaitMs;
  let announced = false;

  while (Date.now() < deadline) {
    if (onBackOffice(page) || (await isVisible(page, 'goToBackOffice', 500))) return;

    const codeBox = await tryFind(page, 'mfaCode', 800);
    if (codeBox && !announced) {
      announced = true;
      log(
        `MFA page detected. Enter the 6-digit SMS code (in the browser window${
          mfa ? ' or in the web UI' : ''
        }). Waiting up to ${Math.round(cfg.mfaWaitMs / 60_000)} minutes...`,
        'warn',
      );
    }

    const code = mfa?.take();
    if (code && codeBox) {
      log('Submitting the SMS code...');
      await codeBox.fill(code);
      await (await find(page, 'mfaSubmit')).click();
    }
    await page.waitForTimeout(1_000);
  }
  throw new Error('Timed out waiting for MFA / the dashboard. Run again and enter the code sooner.');
}
