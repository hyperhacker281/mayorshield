// End-to-end check of the public demo: one click to sign in, then every screen
// must render from the sample data, with no network call leaving the page and no
// console errors. Run in Docker — see tests/run.sh.

const { test, expect } = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = 4173;

// Set DEMO_URL to check a deployment instead of the working copy:
//   DEMO_URL=https://…vercel.app sh tests/run.sh
const LIVE = (process.env.DEMO_URL || '').replace(/\/+$/, '');
const ORIGIN = LIVE ? new URL(LIVE).origin : `http://127.0.0.1:${PORT}`;
// Vercel adds its own toolbar to preview deployments; it is not part of the app.
const PLATFORM = /^https:\/\/vercel\.live\//;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};

let server;

test.beforeAll(async () => {
  if (LIVE) return;
  server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = path.join(ROOT, url === '/' ? 'index.html' : url);
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
});

test.afterAll(async () => { if (server) await new Promise(r => server.close(r)); });

const problems = [];

async function open(page) {
  problems.length = 0;
  page.on('console', m => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('request', r => {
    const url = r.url();
    if (new URL(url).origin === ORIGIN) return;
    if (LIVE && PLATFORM.test(url)) return;
    problems.push('left the page: ' + url);
  });
  page.on('response', r => {
    if (r.status() >= 400 && r.url().startsWith(ORIGIN)) {
      problems.push('http ' + r.status() + ': ' + r.url());
    }
  });
  await page.goto(ORIGIN + '/', { waitUntil: 'load' });
}

async function signIn(page) {
  await expect(page.locator('form[data-form="login"]')).toBeVisible();
  await expect(page.locator('#le')).toHaveValue('starostka@ukazka.test');
  await page.locator('form[data-form="login"] button.primary').click();
  await expect(page.locator('.shell')).toBeVisible({ timeout: 15000 });
}

test('one click signs in and the workspace loads', async ({ page }) => {
  await open(page);
  await signIn(page);
  const name = await page.locator('.who b').first().textContent();
  expect(name).toContain('starostka');
  await expect(page.locator('#demopill')).toBeVisible();
});

test('every screen renders from the sample data', async ({ page }) => {
  await open(page);
  await signIn(page);

  const routes = await page.evaluate(() => Object.keys(VIEWS));
  const detail = [
    'content/61', 'content/127', 'flags/1', 'authors/38', 'kb/19',
    'evidence/1', 'scans/1', 'scans/3', 'a106req/1', 'a106req/2', 'reviews/2', 'rumours/1'
  ];
  const list = [...routes.map(r => r), ...detail];
  const failed = [];

  for (const r of list) {
    await page.evaluate(h => { location.hash = h; }, '#/' + r);
    await page.waitForTimeout(350);
    const text = (await page.locator('main').innerText().catch(() => '')) || '';
    const errBox = page.locator('main .err');
    const err = await errBox.count() ? (await errBox.first().textContent()).trim() : null;
    if (err) failed.push(r + ' → ' + err);
    else if (text.trim().length < 40) failed.push(r + ' → rendered nothing');
    if (r === 'overview' || r === 'feed' || r === 'a106' || r === 'review') {
      // viewport-sized, so the fixed demo bar sits where a visitor sees it
      await page.screenshot({ path: `test-results/${r}.png` });
    }
  }

  const demo = await page.evaluate(() => ({
    miss: window.__demoMiss.slice(), errors: window.__demoErrors.slice()
  }));
  expect(demo.miss, 'unmapped API calls: ' + demo.miss.join(', ')).toEqual([]);
  expect(demo.errors, 'mock threw: ' + demo.errors.join(', ')).toEqual([]);
  expect(failed, 'screens with a problem: ' + failed.join(' | ')).toEqual([]);
  expect(problems, 'page problems: ' + problems.join(' | ')).toEqual([]);
});

test('the actions a visitor is likely to press keep working', async ({ page }) => {
  await open(page);
  await signIn(page);

  // read a thread
  await page.evaluate(() => { location.hash = '#/content/127'; });
  await page.waitForTimeout(400);
  await expect(page.locator('main .thread')).toBeVisible();

  // approve a flag in the review queue: it leaves the waiting list
  await page.evaluate(() => { location.hash = '#/review'; });
  const inbox = page.locator('.inbox article.ibx');
  await expect(inbox.first()).toBeVisible();
  const firstId = await inbox.first().getAttribute('data-flag');
  await page.locator('[data-act="verdict"][data-do="confirm"]').first().click();
  await page.waitForTimeout(800);
  expect(await page.locator(`.inbox article.ibx[data-flag="${firstId}"]`).count(),
    'the approved item should leave the waiting list').toBe(0);

  // open the Act 106 dashboard and a request
  await page.evaluate(() => { location.hash = '#/a106'; });
  await page.waitForTimeout(500);
  await expect(page.locator('main')).toContainText('106');
  await page.evaluate(() => { location.hash = '#/a106req/1'; });
  await page.waitForTimeout(500);
  await expect(page.locator('main')).toContainText('106/2026/0042');

  // the demo bar restarts cleanly
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'load' }),
    page.locator('#demorestart').click()
  ]);
  await expect(page.locator('form[data-form="login"]')).toBeVisible();

  const miss = await page.evaluate(() => window.__demoMiss.slice());
  expect(miss, 'unmapped API calls: ' + miss.join(', ')).toEqual([]);
  expect(problems, 'page problems: ' + problems.join(' | ')).toEqual([]);
});

test('on a phone the bar leaves the app its own space', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await signIn(page);
  await page.evaluate(() => { location.hash = '#/review'; });
  await page.waitForTimeout(500);

  const bar = await page.locator('#demopill').boundingBox();
  // the app's own Facebook / Requests switch is fixed to the bottom too
  const part = await page.locator('.partswitch').boundingBox();
  expect(part.y + part.height, 'the part switch should sit above the bar')
    .toBeLessThanOrEqual(bar.y + 1);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow, 'no horizontal scrolling').toBeLessThanOrEqual(0);

  await page.screenshot({ path: 'test-results/phone-review.png' });
  expect(problems, 'page problems: ' + problems.join(' | ')).toEqual([]);
});
