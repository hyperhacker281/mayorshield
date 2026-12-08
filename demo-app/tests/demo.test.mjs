import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const dist = path.resolve("dist");
const docs = path.resolve("../docs");
fs.mkdirSync(docs, { recursive: true });
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
};

const server = http.createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const candidate = pathname === "/" ? "/index.html" : pathname;
  let file = path.join(dist, candidate);
  if (!file.startsWith(dist + path.sep)) {
    response.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, "index.html");
  fs.readFile(file, (error, data) => {
    if (error) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
    response.end(data);
  });
});

let browser;
let page;
let origin;
const errors = [];

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith(origin)) return route.continue();
    throw new Error("Unexpected external request from the demo: " + url);
  });
  await page.addInitScript(() => {
    // The demo must never ask for a real account or integration.
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new Error("Devices must not be requested in this demo");
      };
    }
  });
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("main.page"));
});

after(async () => {
  if (browser) await browser.close();
  server.close();
  assert.deepEqual(errors, []);
});

test("loads synthetic triage with all three review tiers", async () => {
  assert.equal(await page.title(), "MayorShield · Strazce demonstration");
  const body = await page.locator("body").innerText();
  assert.match(body, /synthetic product walkthrough/i);
  assert.match(body, /no live social account, database, AI provider/i);
  assert.match(body, /Early warning: possible coordinated campaign/i);

  await page.waitForFunction(() => document.querySelectorAll("main .card, main [style]").length > 0);
  const counts = await page.locator("main b").evaluateAll((nodes) => nodes.map((n) => n.textContent.trim()).filter((t) => /^\d+$/.test(t)));
  assert.deepEqual(counts.slice(0, 3), ["3", "9", "6"], "red, yellow and green sample counts render");
  const text = await page.locator("main").innerText();
  assert.match(text, /Repeated public message for this synthetic demonstration/);
  await page.screenshot({ path: path.join(docs, "demo-preview.png"), fullPage: true });
});

test("builds a draft evidence file locally with a SHA-256 fingerprint", async () => {
  await page.getByRole("button", { name: /Police notice/i }).click();
  await page.waitForFunction(() => document.body.innerText.includes("Generated SHA-256 fingerprint"));
  const draft = await page.locator("pre").innerText();
  assert.match(draft, /Police notice \(§ 158\) — synthetic template/);
  assert.match(draft, /DEMO-14/);
  assert.match(draft, /not a completed submission or legal advice/i);
  assert.match(draft, /Reviewer signature/);
  const download = page.getByRole("button", { name: /Download/i });
  assert.equal(await download.count(), 1);
  await page.screenshot({ path: path.join(docs, "demo-evidence.png"), fullPage: true });
});

test("renders the static fact-check widget with filtering", async () => {
  const href = await page.getByRole("link", { name: /Open preview/i }).getAttribute("href");
  assert.equal(href, "/fact-check.html");
  const widget = await browser.newPage({ viewport: { width: 900, height: 900 } });
  await widget.goto(origin + "/fact-check.html", { waitUntil: "networkidle" });
  assert.match(await widget.locator("body").innerText(), /Synthetic fact-check illustration/i);
  await widget.locator("#q").fill("streetlight");
  assert.equal(await widget.locator("article:visible").count(), 1);
  assert.match(await widget.locator("#count").innerText(), /1 of 3 sample facts/);
  await widget.screenshot({ path: path.join(docs, "demo-fact-widget.png"), fullPage: true });
  await widget.close();
});

test("refuses to contact any external service", async () => {
  const result = await page.evaluate(async () => {
    const response = await fetch("https://example.com/collect");
    return { status: response.status, body: await response.json() };
  });
  assert.equal(result.status, 418);
  assert.match(result.body.detail, /does not contact external services/i);
});

test("stays readable on a phone viewport", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(docs, "demo-mobile.png"), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal overflow (found ${overflow}px)`);
});
