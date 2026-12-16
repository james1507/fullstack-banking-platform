import { test, expect, type Page } from '@playwright/test';

// No axe dependency: these checks read Chromium's accessibility tree (ariaSnapshot) and the DOM.
// shortcut: covers names, headings, ids and lang only, not colour contrast; add axe-core for contrast.
const NAMED =
  /^\s*- (button|link|textbox|combobox|checkbox|radio|searchbox|spinbutton|switch|tab|menuitem|option)(:|\s*$|\s\[)/;

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Sign in to your workspace' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

async function audit(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('main h1, main [role=alert]').first()).toBeVisible();
  await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
  const tree = await page.locator('body').ariaSnapshot();
  const lines = tree.split('\n');
  const problems = lines
    .filter((line) => NAMED.test(line))
    .map((line) => `unnamed: ${line.trim()}`);
  const h1 = lines.filter((line) => /- heading .*\[level=1\]/.test(line)).length;
  if (h1 !== 1) problems.push(`expected one h1, found ${h1}`);
  const dom = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
    return {
      lang: document.documentElement.lang,
      duplicateIds: ids.filter((id, i) => ids.indexOf(id) !== i),
      unlabelled: [...document.querySelectorAll('input:not([type=hidden]), select, textarea')]
        .filter((el) => !(el as HTMLInputElement).labels?.length && !el.getAttribute('aria-label'))
        .map((el) => el.outerHTML.slice(0, 80)),
      imagesWithoutAlt: [...document.querySelectorAll('img:not([alt])')].map((el) => el.outerHTML),
    };
  });
  if (!dom.lang) problems.push('html has no lang');
  problems.push(...dom.duplicateIds.map((id) => `duplicate id: ${id}`));
  problems.push(...dom.unlabelled.map((html) => `unlabelled field: ${html}`));
  problems.push(...dom.imagesWithoutAlt.map((html) => `img without alt: ${html}`));
  return problems.map((problem) => `${path} ${problem}`);
}

test('login page has named controls and one heading', async ({ page }) => {
  expect(await audit(page, '/login')).toEqual([]);
});

test('customer pages expose names, headings and labels', async ({ page }) => {
  await signIn(page, 'alice@example.test');
  const pages = [
    '/',
    '/accounts',
    '/accounts/new',
    '/beneficiaries',
    '/beneficiaries/new',
    '/transfers',
    '/transfers/new',
    '/transfers/search',
    '/statements',
    '/analytics',
    '/scheduled-transfers',
    '/scheduled-transfers/new',
    '/templates',
    '/goals',
    '/support',
    '/notifications',
    '/settings',
    '/about',
  ];
  const problems = [];
  for (const path of pages) problems.push(...(await audit(page, path)));
  expect(problems).toEqual([]);
});

test('operations and audit pages expose names, headings and labels', async ({ page }) => {
  await signIn(page, 'operator@example.test');
  const problems = [];
  for (const path of ['/ops', '/ops/queues', '/ops/support', '/ops/reconciliation', '/audit']) {
    problems.push(...(await audit(page, path)));
  }
  expect(problems).toEqual([]);
});
