import type { Locator, Page } from 'playwright';

/**
 * Every selector the framework uses lives here, as an ordered list of
 * candidates - the first one that becomes visible wins. Entries marked
 * CONFIRMED came straight from the site's HTML; the rest are best guesses
 * and should be tightened after running `npm run inspect` (see README).
 */
export const S: Record<string, string[]> = {
  // ---- eposnow.com login landing page
  loginToBackOffice: [
    'a:has-text("Login to Back Office")',
    'a:has-text("Log in to Back Office")',
    'text=/log ?in to back ?office/i',
  ],

  // ---- Back Office sign-in (separate site)
  email: [
    '#username', // CONFIRMED
    'input[type="email"]',
    'input[name*="email" i]',
    'input[id*="email" i]',
    'input[autocomplete="username"]',
  ],
  password: ['#password', 'input[type="password"]'], // #password CONFIRMED
  signIn: [
    'button[type="submit"]:has-text("Log in")', // CONFIRMED
    'button[type="submit"]',
    'input[type="submit"]',
    'button:has-text("Log in")',
    'button:has-text("Login")',
    'button:has-text("Sign in")',
    'button:has-text("Continue")',
    'button:has-text("Next")',
  ],

  // ---- Multi-factor authentication
  mfaCode: [
    'input[autocomplete="one-time-code"]',
    'input[name*="code" i]',
    'input[id*="code" i]',
    'input[inputmode="numeric"]',
    'input[type="text"]',
  ],
  mfaSubmit: ['button:has-text("Submit code")', 'button:has-text("Submit")', 'button[type="submit"]'],

  // ---- Dashboard
  goToBackOffice: ['[data-qa-id="sideBarGoToBackoffice"]', 'a[aria-label="Go to Back Office"]'], // CONFIRMED

  // ---- Back Office
  manageLink: [
    'a:text-is("Manage")',
    'a[href*="manage" i]:has-text("Manage")',
    'text=/^\\s*Manage\\s*$/',
  ],
  searchBox: ['#MainContent_searchbox'], // CONFIRMED
  searchButton: [
    'input[id*="search" i][type="submit"]',
    'input[type="submit"][value*="Search" i]',
    'input[type="button"][value*="Search" i]',
    'button:has-text("Search")',
    'a:has-text("Search")',
  ],
  resultRows: [
    'table[id*="Grid" i] tr:has(td)',
    'table[id*="Product" i] tr:has(td)',
    'table.table tr:has(td)',
    '#MainContent_Panel1 table tr:has(td)',
    'table tr:has(td)',
  ],

  // ---- Product form (add + edit)
  addProductButton: [
    'a:has-text("Add Product")',
    'input[value*="Add Product" i]',
    'button:has-text("Add Product")',
    'a:has-text("Add New")',
    'a:has-text("New Product")',
  ],
  fieldName: ['input[id*="Name" i]:not([id*="Search" i])', 'input[name*="Name" i]'],
  fieldDescription: ['textarea[id*="Description" i]', 'input[id*="Description" i]', 'textarea[name*="Description" i]'],
  fieldBarcode: ['input[id*="Barcode" i]', 'input[name*="Barcode" i]'],
  fieldPrice: [
    'input[id*="SalePrice" i]',
    'input[id*="Price" i]:not([id*="Cost" i])',
    'input[name*="Price" i]',
  ],
  saveButton: [
    'input[type="submit"][value*="Save" i]',
    'input[type="button"][value*="Save" i]',
    'button:has-text("Save")',
    'a:has-text("Save")',
  ],
};

/** First candidate that becomes visible, or throws with the key that failed. */
export async function find(page: Page, key: string, timeout = 15_000): Promise<Locator> {
  const candidates = S[key];
  if (!candidates) throw new Error(`Unknown selector key: ${key}`);
  try {
    const winner = await Promise.any(
      candidates.map(async (sel) => {
        const loc = page.locator(sel).first();
        await loc.waitFor({ state: 'visible', timeout });
        return { loc, sel };
      }),
    );
    return winner.loc;
  } catch {
    throw new Error(
      `Could not find "${key}" on ${page.url()} - tried: ${candidates.join(' | ')}. ` +
        `Update src/selectors.ts (run "npm run inspect" to capture the page HTML).`,
    );
  }
}

export async function isVisible(page: Page, key: string, timeout = 1_500): Promise<boolean> {
  const candidates = S[key] ?? [];
  const checks = candidates.map((sel) =>
    page
      .locator(sel)
      .first()
      .waitFor({ state: 'visible', timeout })
      .then(() => true)
      .catch(() => false),
  );
  return (await Promise.all(checks)).some(Boolean);
}

export async function tryFind(page: Page, key: string, timeout = 1_500): Promise<Locator | null> {
  try {
    return await find(page, key, timeout);
  } catch {
    return null;
  }
}
