import { test as base, expect, type Page, type BrowserContext, type APIResponse } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { BrowserHealthLedger, type DenialRule } from "./activity-browser-health.js";
import { resolve } from "node:path";

const web = "http://localhost:5173", api = "http://localhost:4000/api/v1";
type Role = "OWNER" | "ADMIN_STAFF" | "ANALYST" | "AUDITOR" | "VIEWER";
type Actor = { user: { id: string; role: Role; tenantId: string }; csrfToken: string };
type RecordRow = { id: string; category: string; revision: number; occurredAt: string };
type Fixture = { a: { id: string; slug: string }; b: { id: string; slug: string }; rows: RecordRow[] };
const inventory = JSON.parse(readFileSync(resolve("e2e/activity-browser.07e1.inventory.json"), "utf8")) as { tests: string[] };
const healthStates = new WeakMap<Page, BrowserHealthLedger>();
const revokedReads: DenialRule[] = ["/api/v1/me", "/api/v1/activities", "/api/v1/activities/aggregate"].map(path => ({ method: "GET", path, status: 401, limit: 2 }));
async function intentionalHTTP(page: Page, phase: string, rules: DenialRule[], action: () => Promise<void>, includePending = false) {
  const ledger = healthStates.get(page); if (!ledger) throw Error("Health collector unavailable");
  const close = ledger.begin(phase, rules, includePending);
  try { await action(); } finally { close(); }
}
async function signedOutPage(page: Page, action: () => Promise<void>, revoke = false) {
  await intentionalHTTP(page, revoke ? "session-revocation" : "unauthenticated-entry", revoke ? revokedReads : [{ method: "GET", path: "/api/v1/me", status: 401, limit: 2 }], async () => {
    await action();
    await expect(page.getByRole("button", { name: "Masuk ke NOVO", exact: true })).toBeVisible();
  }, revoke);
}
async function logoutAPI(page: Page, actor: Actor, reload = false) {
  await signedOutPage(page, async () => {
    expect((await page.context().request.post(api + "/auth/logout", { headers: headers(actor) })).status()).toBe(204);
    if (reload) await page.reload(); else await page.goto(web + "/activities");
  }, true);
}
async function logoutUI(page: Page) {
  await signedOutPage(page, async () => { await page.getByRole("button", { name: "Keluar", exact: true }).click(); }, true);
}

function run() {
  const id = process.env.NOVO_E2E_RUN_ID;
  if (process.env.NOVO_ACTIVITY_BROWSER_WRITE !== "approved" || process.env.NOVO_ACTIVITY_QA_WRITE !== "approved" ||
      !id || !/^[a-f0-9]{32}$/.test(id) || !process.env.NOVO_ACTIVITY_QA_PASSWORD) throw Error("Reviewed browser fixture approval required");
  return id;
}
function fixture(from?: string, to?: string): Fixture {
  run();
  return JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "src/activity-qa.ts", "browser-probe", ...from && to ? [from, to] : []],
    { cwd: resolve("apps/api"), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 }));
}
async function login(page: Page, side: "a" | "b" = "a", role: Role = "OWNER", navigate = true): Promise<Actor> {
  const f = fixture();
  if (navigate) await signedOutPage(page, async () => { await page.goto(web + "/activities"); });
  await page.getByLabel("Slug workspace").fill(f[side].slug);
  await page.getByLabel("Email", { exact: true }).fill(role.toLowerCase() + "@activity-qa.invalid");
  await page.getByLabel("Kata sandi").fill(process.env.NOVO_ACTIVITY_QA_PASSWORD!);
  await page.getByRole("button", { name: "Masuk ke NOVO", exact: true }).click();
  await expect(page.getByRole("button", { name: "Keluar", exact: true })).toBeAttached();
  const response = await page.context().request.get(api + "/me");
  expect(response.status()).toBe(200);
  const actor = await response.json() as Actor;
  // Compare only non-secret fields; never put a csrf/cookie/password value in assertion output.
  expect(actor.user).toMatchObject({ id: f[side].id + "-" + role, role, tenantId: f[side].id });
  if (typeof actor.csrfToken !== "string" || !actor.csrfToken.length) throw Error("Missing session CSRF token");
  return actor;
}
async function openActivity(page: Page) {
  const menu = page.getByRole("button", { name: "Buka navigasi", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Histori Aktivitas", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Aktivitas Operasional", exact: true })).toBeVisible();
  const reload = page.getByRole("button", { name: "Muat ulang histori", exact: true });
  if (await reload.isVisible()) {
    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/activities" && response.request().method() === "GET");
    await reload.click();
    expect((await refreshed).status()).toBe(200);
  }
}
function headers(actor: Actor) { return { Origin: web, "X-Novo-Csrf": actor.csrfToken }; }
async function create(context: BrowserContext, actor: Actor, name: string, occurredAt = new Date().toISOString(), category = "SALES", unitCode = "STORE") {
  const response = await context.request.post(api + "/activities", { headers: headers(actor), data: {
    unitCode, category, occurredAt, noteDeidentified: "Synthetic " + run() + " " + name,
  } });
  expect(response.status()).toBe(201); return await response.json() as RecordRow;
}
async function correction(context: BrowserContext, actor: Actor, row: RecordRow, category: string) {
  return context.request.patch(api + "/activities/" + row.id + "/category", {
    headers: headers(actor), data: { category, expectedRevision: row.revision },
  });
}
async function audit(context: BrowserContext, id: string) {
  const response = await context.request.get(api + "/activities/" + id + "/audit");
  expect(response.status()).toBe(200); return (await response.json()).data as { action: string }[];
}
async function dates(page: Page) {
  // Empty start disables the query independent of the initial date window.
  await page.getByLabel("Dari (WIB)", { exact: true }).clear();
  await page.getByLabel("Sebelum (WIB)", { exact: true }).fill("2020-01-03");
  await page.getByLabel("Dari (WIB)", { exact: true }).fill("2020-01-01");
}
async function aggregate(context: BrowserContext) {
  const response = await context.request.get(api + "/activities/aggregate", { params: {
    from: "2020-01-01T00:00:00+07:00", to: "2020-01-03T00:00:00+07:00", unitCode: "STORE",
  } });
  expect(response.status()).toBe(200); return response.json();
}

// Collect only status/method/path/type. No bodies, headers, query strings or arbitrary console text.
const test = base.extend<{ health: BrowserHealthLedger }>({
  health: [async ({ page }, use, info) => {
    const ledger = new BrowserHealthLedger(); healthStates.set(page, ledger);
    const ids = new WeakMap<object, string>(); let sequence = 0;
    page.on("request", request => { const id = String(++sequence); ids.set(request, id); ledger.request(id, request.method(), new URL(request.url()).pathname); });
    page.on("response", response => ledger.response(ids.get(response.request()) ?? "untracked", response.status()));
    page.on("requestfailed", request => ledger.failed(ids.get(request) ?? "untracked", request.failure()?.errorText ?? "unknown"));
    page.on("pageerror", error => ledger.pageError(error.message));
    page.on("dialog", async dialog => { ledger.pageError("Unexpected browser dialog"); await dialog.dismiss(); });
    page.on("console", message => {
      if (message.type() !== "error") return;
      const match = /^Failed to load resource: the server responded with a status of (\d+)/.exec(message.text());
      let path = ""; try { path = new URL(message.location().url).pathname; } catch { /* remains unmatched */ }
      if (match) ledger.consoleResource(path, Number(match[1])); else ledger.unexpectedConsole(message.text());
    });
    await use(ledger);
    const summary = ledger.finish(), healthPath = info.outputPath("browser-health-summary.json");
    writeFileSync(healthPath, JSON.stringify(summary), { flag: "wx" });
    await info.attach("browser-health-summary", { path: healthPath, contentType: "application/json" });
    if (info.status !== info.expectedStatus || summary.errors.length) {
      // File-backed safe diagnostics survive loss of the terminal JSON reporter.
      const tracePath = info.outputPath("sanitized-browser-trace.json");
      writeFileSync(tracePath, JSON.stringify(summary), { flag: "wx" });
      await info.attach("sanitized-browser-trace", { path: tracePath, contentType: "application/json" });
      if (new URL(page.url()).pathname === "/activities" && await page.getByRole("heading", { name: "Aktivitas Operasional", exact: true }).isVisible()) {
        const screenshot = info.outputPath("activity-failure.png");
        await page.screenshot({ path: screenshot });
        await info.attach("activity-failure", { path: screenshot, contentType: "image/png" });
      }
    }
    healthStates.delete(page);
    expect(summary.errors).toEqual([]);
  }, { auto: true }],
});

test.describe("Activity browser-only 07E1", () => {
  test.beforeEach(() => { run(); }); // collection is pure; execution without approval fails, never skips.

  test(inventory.tests[0]!, async ({ page, context }) => {
    await signedOutPage(page, async () => { await page.goto(web + "/activities"); });
    const actor = await login(page); await openActivity(page); await page.reload();
    expect((await (await context.request.get(api + "/me")).json()).user.id).toBe(actor.user.id);
    const old = await context.cookies(api); // values never printed or attached
    await logoutAPI(page, actor, true);
    await context.addCookies(old);
    expect((await context.request.get(api + "/me")).status()).toBe(401);
    await context.clearCookies(); await login(page); await openActivity(page);
    await page.getByRole("button", { name: "Buka navigasi" }).isVisible().then(async visible => { if (visible) await page.getByRole("button", { name: "Buka navigasi" }).click(); });
    await logoutUI(page);
  });
  test(inventory.tests[1]!, async ({ page }) => {
    await login(page); await openActivity(page);
    const invalid = await page.getByLabel("Catatan tanpa data pribadi").evaluate((el: HTMLTextAreaElement) => !el.checkValidity());
    expect(invalid).toBe(true);
    let posts = 0; page.on("request", r => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/v1/activities") posts++; });
    await page.getByRole("button", { name: "Simpan aktivitas", exact: true }).click(); expect(posts).toBe(0);
    const note = "Synthetic UI " + run() + " " + test.info().project.name;
    await page.getByLabel("Catatan tanpa data pribadi").fill(note);
    const date = page.getByLabel("Tanggal aktivitas"), originalDate = await date.inputValue();
    await date.fill("");
    await page.getByRole("button", { name: "Simpan aktivitas", exact: true }).click();
    expect(posts).toBe(0);
    await date.fill(originalDate);
    await page.getByRole("combobox", { name: "Kategori akhir", exact: true }).selectOption("SALES");
    const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/activities" && r.request().method() === "POST");
    await page.getByRole("button", { name: "Simpan aktivitas", exact: true }).click();
    expect((await response).status()).toBe(201); await page.reload();
    await expect(page.getByRole("listitem").filter({ has: page.getByText(note, { exact: true }) })).toContainText("Revisi 1");
  });
  test(inventory.tests[2]!, async ({ page, context }) => {
    const actor = await login(page), row = await create(context, actor, "correction"); await openActivity(page);
    const item = page.getByRole("listitem").filter({ has: page.getByLabel("Koreksi kategori " + row.id, { exact: true }) });
    await item.getByRole("combobox").selectOption("SERVICE");
    const response = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith(row.id + "/category"));
    await item.getByRole("button", { name: "Simpan koreksi" }).click();
    const result = await response; expect(result.request().postDataJSON()).toMatchObject({ expectedRevision: 1 }); expect(result.status()).toBe(200);
    await expect(item).toContainText("Revisi 2"); await page.reload(); await expect(item).toContainText("SERVICE");
    expect((await audit(context, row.id)).filter(x => x.action === "correct_category")).toHaveLength(1);
  });
  test(inventory.tests[3]!, async ({ page, context }) => {
    const actor = await login(page), row = await create(context, actor, "concurrent"); await openActivity(page);
    const item = page.getByRole("listitem").filter({ has: page.getByLabel("Koreksi kategori " + row.id, { exact: true }) });
    await expect(item).toContainText("Revisi 1");
    const responses = await Promise.all([correction(context, actor, row, "SERVICE"), correction(context, actor, row, "INVENTORY")]);
    expect(responses.map(r => r.status()).sort()).toEqual([200, 409]);
    expect((await audit(context, row.id)).filter(x => x.action === "correct_category")).toHaveLength(1);
    // The UI loaded revision1 before both mutations and must report its stale write.
    await item.getByRole("combobox").selectOption("ADMINISTRATION");
    await intentionalHTTP(page, "stale-revision", [{ method: "PATCH", path: "/api/v1/activities/" + row.id + "/category", status: 409, limit: 1 }], async () => {
      const stale = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith(row.id + "/category"));
      await item.getByRole("button", { name: "Simpan koreksi" }).click(); expect((await stale).status()).toBe(409);
      await expect(item.getByRole("alert")).toContainText("Catatan sudah berubah");
    });
    await page.getByRole("button", { name: "Muat ulang histori", exact: true }).click(); await expect(item).toContainText("Revisi 2");
  });
  test(inventory.tests[4]!, async ({ page, context }) => {
    const a = await login(page), row = await create(context, a, "tenant-a");
    await logoutAPI(page, a);
    const b = await login(page, "b");
    expect((await context.request.get(api + "/activities/" + row.id)).status()).toBe(404);
    expect((await correction(context, b, row, "SERVICE")).status()).toBe(404);
    expect((await context.request.get(api + "/activities/" + row.id + "/audit")).status()).toBe(404);
    expect((await context.request.get(api + "/activities?cursor=" + row.id)).status()).toBe(400);
    const list = await (await context.request.get(api + "/activities", { headers: { "X-Tenant-Id": a.user.tenantId } })).json();
    expect(list.data.some((r: RecordRow) => r.id === row.id)).toBe(false);
  });
  test(inventory.tests[5]!, async ({ page, context }) => {
    const owner = await login(page), row = await create(context, owner, "rbac");
    const before = (await audit(context, row.id)).length;
    await logoutAPI(page, owner);
    for (const role of ["ADMIN_STAFF", "ANALYST", "AUDITOR", "VIEWER"] as const) {
      const actor = await login(page, "a", role);
      if (role === "VIEWER") {
        await page.goto(web + "/activities");
        await expect(page.getByRole("alert")).toContainText("Akun ini tidak memiliki akses aktivitas.");
      } else await openActivity(page);
      await expect(page.getByRole("button", { name: "Simpan aktivitas", exact: true })).toHaveCount(role === "ADMIN_STAFF" ? 1 : 0);
      await expect(page.getByRole("button", { name: "Simpan koreksi", exact: true })).toHaveCount(0);
      expect((await correction(context, actor, row, "SERVICE")).status()).toBe(403);
      expect((await context.request.get(api + "/activities/" + row.id + "/audit")).status()).toBe(role === "AUDITOR" ? 200 : 403);
      expect((await context.request.get(api + "/activities")).status()).toBe(role === "ADMIN_STAFF" ? 200 : 403);
      await logoutAPI(page, actor);
    }
    await login(page); expect((await audit(context, row.id)).length).toBe(before);
    expect((await (await context.request.get(api + "/activities/" + row.id)).json()).category).toBe("SALES");
  });
  test(inventory.tests[6]!, async ({ page, context }) => {
    const actor = await login(page), row = await create(context, actor, "aggregate", "2020-01-01T12:00:00+07:00");
    const before = await aggregate(context); expect((await correction(context, actor, row, "SERVICE")).status()).toBe(200);
    const after = await aggregate(context); expect(after.total).toBe(before.total); expect(after.categories.SERVICE).toBe(before.categories.SERVICE + 1);
    await openActivity(page); await dates(page); await page.getByLabel("Filter unit").selectOption("STORE");
    const rows = fixture("2020-01-01T00:00:00+07:00", "2020-01-03T00:00:00+07:00").rows;
    const expected = { INVENTORY: 0, SALES: 0, SERVICE: 0, ADMINISTRATION: 0 };
    const days: Record<string, number> = {};
    for (const item of rows) {
      expected[item.category as keyof typeof expected]++;
      const day = new Date(new Date(item.occurredAt).getTime() + 7 * 3600000).toISOString().slice(0, 10);
      days[day] = (days[day] ?? 0) + 1;
    }
    await expect(page.getByText("Total aktivitas: " + rows.length, { exact: true })).toBeVisible();
    for (const [category, count] of Object.entries(expected)) await expect(page.getByText(category + ": " + count, { exact: true })).toBeVisible();
    for (const [day, count] of Object.entries(days)) await expect(page.getByText(day + ": " + count, { exact: true })).toBeVisible();
  });
  test(inventory.tests[7]!, async ({ page, context }) => {
    const a = await login(page); const before = await aggregate(context);
    for (const time of ["2019-12-31T16:59:59.999Z", "2019-12-31T17:00:00.000Z", "2020-01-01T17:00:00.000Z", "2020-01-02T17:00:00.000Z"]) await create(context, a, "boundary " + time, time);
    const after = await aggregate(context); expect(after.total).toBe(before.total + 2); expect(after.timezone).toBe("Asia/Jakarta");
    await openActivity(page); await dates(page); await page.getByLabel("Filter unit").selectOption("STORE");
    await expect(page.getByText("Total aktivitas: " + after.total, { exact: true })).toBeVisible();
    await page.getByLabel("Sebelum (WIB)", { exact: true }).fill("2020-01-02");
    const end = "2020-01-02T00:00:00+07:00";
    const expected = fixture("2020-01-01T00:00:00+07:00", end).rows.length;
    await expect(page.getByText("Total aktivitas: " + expected, { exact: true })).toBeVisible();
    await page.reload(); await expect(page.getByLabel("Tanggal aktivitas")).toHaveValue(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  });
  test(inventory.tests[8]!, async ({ page, context }) => {
    const a = await login(page), unit = test.info().project.name === "desktop-utc" ? "SHUTTLE" : "FINANCING";
    const created: RecordRow[] = [];
    for (let i = 0; i < 27; i++) created.push(await create(context, a, "paging-" + i, new Date(Date.UTC(2024, 0, 1) + Math.floor(i / 2) * 1000).toISOString(), "SALES", unit));
    const ordered = [...created].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime() || (a.id > b.id ? -1 : a.id < b.id ? 1 : 0));
    const row = ordered[0]!;
    const first = await (await context.request.get(api + "/activities", { params: { limit: "2", unitCode: unit } })).json();
    expect(first.data.map((r: RecordRow) => r.id)).toEqual(ordered.slice(0, 2).map(r => r.id));
    expect(first.nextCursor).toBe(ordered[1]!.id);
    const next = await (await context.request.get(api + "/activities", { params: { limit: "2", unitCode: unit, cursor: first.nextCursor } })).json();
    expect(next.data.map((r: RecordRow) => r.id)).toEqual(ordered.slice(2, 4).map(r => r.id));
    expect(next.data.every((r: RecordRow) => !first.data.some((p: RecordRow) => p.id === r.id))).toBe(true);
    await openActivity(page);
    const filtered = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/activities" && new URL(r.url()).searchParams.get("unitCode") === unit);
    await page.getByRole("combobox", { name: "Filter unit", exact: true }).selectOption(unit); expect((await filtered).status()).toBe(200);
    const pageTwo = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/activities" && new URL(r.url()).searchParams.get("cursor") === ordered[24]!.id);
    await page.getByRole("button", { name: "Halaman berikutnya" }).click();
    expect((await (await pageTwo).json()).data.map((r: RecordRow) => r.id)).toEqual(ordered.slice(25).map(r => r.id));
    await page.getByRole("button", { name: "Kembali ke awal" }).click();
    const menu = page.getByRole("button", { name: "Buka navigasi", exact: true });
    if (await menu.isVisible()) await menu.click();
    await logoutUI(page);
    await login(page, "b", "OWNER", false); await openActivity(page);
    await expect(page.getByLabel("Koreksi kategori " + row.id, { exact: true })).toHaveCount(0);
    await expect(page.getByText(new RegExp("Synthetic " + run()))).toHaveCount(0);
    const b = await aggregate(context); expect(b.total).toBe(0);
  });
  test(inventory.tests[9]!, async ({ page }) => {
    await login(page); await openActivity(page);
    if (test.info().project.name === "mobile-wib") await page.setViewportSize({ width: 320, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const note = page.getByLabel("Catatan tanpa data pribadi"); await note.focus(); await expect(note).toBeFocused();
    await page.keyboard.press("Tab"); await expect(page.getByRole("combobox", { name: "Kategori akhir", exact: true })).toBeFocused();
    const focus = await page.getByRole("combobox", { name: "Kategori akhir", exact: true }).evaluate(el => {
      const style = getComputedStyle(el); return style.outlineStyle !== "none" || style.boxShadow !== "none";
    }); expect(focus).toBe(true);
    const menu = page.getByRole("button", { name: "Buka navigasi" });
    if (await menu.isVisible()) { await expect(menu).toHaveAttribute("aria-expanded", "false"); await menu.press("Enter"); await expect(menu).toHaveAttribute("aria-expanded", "true"); }
    expect(await page.locator('input:not([type="hidden"]), select, textarea').evaluateAll(els => els.every(el => (el as HTMLInputElement).labels?.length || el.getAttribute("aria-label")))).toBe(true);
  });
  test(inventory.tests[10]!, async ({ page }) => {
    await login(page); await openActivity(page); await page.reload();
    await expect(page.getByRole("heading", { name: "Aktivitas Operasional" })).toBeVisible();
    const literal = "Synthetic " + run() + " " + test.info().project.name + " <img src=x onerror=alert(1)>";
    await page.getByRole("combobox", { name: "Unit", exact: true }).selectOption("CATERING");
    await page.getByLabel("Catatan tanpa data pribadi").fill(literal);
    const saved = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/activities" && r.request().method() === "POST");
    await page.getByRole("button", { name: "Simpan aktivitas", exact: true }).click();
    expect((await saved).status()).toBe(201); await page.reload();
    await page.getByRole("combobox", { name: "Filter unit", exact: true }).selectOption("CATERING");
    await expect(page.getByText(literal, { exact: true })).toBeVisible();
    expect(await page.locator("main img").count()).toBe(0);
    const timing = await page.evaluate(() => ({ navigation: performance.getEntriesByType("navigation").length, hasPerformance: typeof performance.now === "function" }));
    expect(timing.hasPerformance).toBe(true); expect(timing.navigation).toBe(1);
  });
  test(inventory.tests[11]!, async ({ page, context }) => {
    const actor = await login(page), row = await create(context, actor, "csrf");
    const cookie = (await context.cookies(api)).find(c => c.name === "novo_session");
    expect(cookie && { httpOnly: cookie.httpOnly, secure: cookie.secure, sameSite: cookie.sameSite, path: cookie.path }).toEqual({ httpOnly: true, secure: false, sameSite: "Lax", path: "/api/v1" });
    const count = (await audit(context, row.id)).length;
    const negativeHeaders: Record<string, string>[] = [{ Origin: web }, { Origin: web, "X-Novo-Csrf": "invalid" }, { Origin: "http://untrusted.invalid", "X-Novo-Csrf": actor.csrfToken }];
    for (const hdr of negativeHeaders) {
      const response: APIResponse = await context.request.patch(api + "/activities/" + row.id + "/category", { headers: hdr, data: { category: "SERVICE", expectedRevision: 1 } });
      expect(response.status()).toBe(403);
    }
    expect((await audit(context, row.id)).length).toBe(count);
    expect((await (await context.request.get(api + "/activities/" + row.id)).json()).revision).toBe(1);
    expect((await correction(context, actor, row, "SERVICE")).status()).toBe(200);
  });
});
