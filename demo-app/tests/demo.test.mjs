import { test, expect } from "@playwright/test";

const LOCAL = new Set(["127.0.0.1", "localhost", "::1"]);

/** Collect every HTTP(S) request that leaves the demo's own origin. */
function watchExternal(page) {
  const external = [];
  page.on("request", (request) => {
    let url;
    try {
      url = new URL(request.url());
    } catch {
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    if (!LOCAL.has(url.hostname)) external.push(request.url());
  });
  return external;
}

test("opens the original MayorDesk shell on sample data", async ({ page }) => {
  const external = watchExternal(page);
  await page.goto("/");

  await expect(page.locator(".crest b")).toHaveText("Městys Stonařov");
  await expect(page.locator(".crest small")).toHaveText("MayorDesk");
  await expect(page.locator('[data-nav="dash"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator('[data-nav="shield"]')).toBeVisible();

  // Give late-loading modules a moment, then prove nothing left the origin.
  await page.waitForTimeout(750);
  expect(external).toEqual([]);
});

test("every main view is filled with sample data", async ({ page }) => {
  await page.goto("/");

  for (const view of ["mail", "fb", "facts"]) {
    await page.locator(`[data-nav="${view}"]`).click();
    await expect(page.locator(`[data-nav="${view}"]`)).toHaveAttribute("aria-current", "page");
    await expect(page.locator("body")).not.toContainText("Nepodařilo se");
    await expect(page.locator("body")).not.toContainText("Failed to fetch");
  }
});

test("Shield triage, early warning and evidence draft work without a server", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-nav="shield"]').click();

  await expect(page.getByText("Včasné varování: možná koordinovaná kampaň")).toBeVisible();
  await expect(page.getByText("Protiprávní", { exact: true })).toBeVisible();
  await expect(page.getByText("Dezinformace / hrubost", { exact: true })).toBeVisible();
  await expect(page.getByText("Legitimní kritika", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /Podnět pro Policii/ }).click();

  const draft = page.locator("pre").first();
  await expect(draft).toContainText("Podnět k prošetření");
  await expect(draft).toContainText("ukázková data, nikoli podání");
  await expect(draft).toContainText("SHA-256:");
  await expect(draft).toContainText("s1");
  await expect(page.getByText("Koncept — vždy rozhoduje a podepisuje člověk")).toBeVisible();
});

test("the public fact-check widget filters the sample facts", async ({ page }) => {
  await page.goto("/fact-check.html");

  await expect(page.getByRole("heading", { name: "Fakta na pravou míru" })).toBeVisible();
  await expect(page.locator("article")).toHaveCount(17);

  await page.getByPlaceholder("Hledat ve faktech…").fill("referenda");
  await expect(page.locator("article")).toHaveCount(1);
  await expect(page.locator("article h2")).toContainText("Výsledky místního referenda");

  await page.getByPlaceholder("Hledat ve faktech…").fill("nesmysl-xyz");
  await expect(page.locator("article")).toHaveCount(0);
  await expect(page.getByText("Tomuto hledání neodpovídá žádné ověřené tvrzení.")).toBeVisible();
});

test("neither tested viewport scrolls sideways", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-nav="shield"]').click();
  await expect(page.getByText("Včasné varování: možná koordinovaná kampaň")).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
