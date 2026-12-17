import { test, expect, type Page } from '@playwright/test';

// No axe dependency: these checks read Chromium's accessibility tree (ariaSnapshot) and the DOM,
// and compute WCAG 2.x AA text contrast from computed styles.
// shortcut: text over gradients/images and ancestor opacity are not measured; add axe-core if those grow.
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
      lowContrast: (() => {
        const rgba = (value: string) => {
          const [r, g, b, a = 1] = (value.match(/[\d.]+/g) || []).map(Number);
          return [r, g, b, a];
        };
        const over = (top: number[], below: number[]) =>
          [0, 1, 2].map((i) => top[i] * top[3] + below[i] * (1 - top[3])).concat(1);
        const luminance = (c: number[]) => {
          const [r, g, b] = c.slice(0, 3).map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        // Effective background: blend translucent layers from the root down; undefined over images.
        const background = (el: Element | null): number[] | undefined => {
          const layers: number[][] = [];
          for (let node = el; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.backgroundImage !== 'none') return undefined;
            const colour = rgba(style.backgroundColor);
            if (colour[3] > 0) layers.push(colour);
            if (colour[3] === 1) break;
          }
          return layers.reduceRight((below, top) => over(top, below), [255, 255, 255, 1]);
        };
        const hex = (c: number[]) =>
          '#' +
          c
            .slice(0, 3)
            .map((v) => Math.round(v).toString(16).padStart(2, '0'))
            .join('');
        const failures: string[] = [];
        for (const el of document.querySelectorAll('body *')) {
          const text = [...el.childNodes]
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent)
            .join('')
            .trim();
          if (!text) continue;
          const style = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          // Hidden, visually-hidden (sr-only), decorative (aria-hidden) and disabled text is exempt.
          if (style.visibility !== 'visible' || box.width <= 1 || box.height <= 1) continue;
          if (el.closest(':disabled, [aria-disabled=true], [aria-hidden=true]')) continue;
          const bg = background(el);
          if (!bg) continue;
          const fg = over(rgba(style.color), bg);
          const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
          const ratio = (hi + 0.05) / (lo + 0.05);
          const size = parseFloat(style.fontSize);
          const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
          if (ratio < (large ? 3 : 4.5)) {
            failures.push(
              `${ratio.toFixed(2)}:1 ${hex(fg)} on ${hex(bg)} ${el.tagName.toLowerCase()}.${el.className} "${text.slice(0, 30)}"`,
            );
          }
        }
        return failures;
      })(),
    };
  });
  if (!dom.lang) problems.push('html has no lang');
  problems.push(...dom.duplicateIds.map((id) => `duplicate id: ${id}`));
  problems.push(...dom.unlabelled.map((html) => `unlabelled field: ${html}`));
  problems.push(...dom.imagesWithoutAlt.map((html) => `img without alt: ${html}`));
  problems.push(...dom.lowContrast.map((item) => `low contrast: ${item}`));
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
