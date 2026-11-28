import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

function probe(...dates: string[]): { a: { id: string; slug: string }; b: { id: string; slug: string }; email: string; rows: { category: string }[] } {
  return JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "src/activity-qa.ts", "browser-probe", ...dates], {
    cwd: resolve(process.cwd(), "apps/api"), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000,
  }));
}

test.describe("Activity controlled browser acceptance", () => {
  test.skip(process.env.NOVO_ACTIVITY_QA_WRITE !== "approved", "Explicit activity QA approval is required.");
  let fixture: ReturnType<typeof probe>;

  async function login(page: Page, side: "a" | "b") {
    await page.goto("/");
    await page.getByLabel("Slug workspace").fill(fixture[side].slug);
    await page.getByLabel("Email", { exact: true }).fill(fixture.email);
    await page.getByLabel("Kata sandi").fill(process.env.NOVO_ACTIVITY_QA_PASSWORD!);
    await page.getByRole("button", { name: "Masuk ke NOVO" }).click();
    await page.getByRole("link", { name: "Histori Aktivitas", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Aktivitas Operasional" })).toBeVisible();
  }

  test("persists, corrects, reports stale revision, reconciles dashboard and clears tenant cache", async ({ page, context }) => {
    test.setTimeout(90000);
    fixture = probe();
    const note = "Synthetic browser activity " + process.env.NOVO_E2E_RUN_ID;
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await login(page, "a");
    await page.getByLabel("Catatan tanpa data pribadi").fill(note);
    await page.getByLabel("Kategori akhir", { exact: true }).selectOption("SALES");
    const createdResponse = page.waitForResponse((r) => r.url().endsWith("/api/v1/activities") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Simpan aktivitas", exact: true }).click();
    const response = await createdResponse;
    expect(response.status()).toBe(201);
    const record = await response.json();
    await page.reload();
    let row = page.getByRole("listitem").filter({ has: page.getByText(note, { exact: true }) });
    await expect(row).toContainText("Revisi 1");
    await row.getByRole("combobox").selectOption("SERVICE");
    await row.getByRole("button", { name: "Simpan koreksi", exact: true }).click();
    await expect(row).toContainText("Revisi 2");
    await page.reload();
    row = page.getByRole("listitem").filter({ has: page.getByText(note, { exact: true }) });
    await expect(row).toContainText("SERVICE");
    const me = await (await context.request.get("http://localhost:4000/api/v1/me")).json();
    expect(me.user).toMatchObject({ role: "OWNER", tenantId: fixture.a.id });
    expect((await context.request.patch("http://localhost:4000/api/v1/activities/" + record.id + "/category", {
      headers: { Origin: "http://localhost:5173", "X-Novo-Csrf": me.csrfToken },
      data: { category: "INVENTORY", expectedRevision: 2 },
    })).status()).toBe(200);
    await row.getByRole("combobox").selectOption("ADMINISTRATION");
    await row.getByRole("button", { name: "Simpan koreksi", exact: true }).click();
    await expect(row.getByRole("alert")).toContainText("Catatan sudah berubah");
    await page.getByRole("button", { name: "Muat ulang histori", exact: true }).click();
    await expect(row).toContainText("Revisi 3");
    await expect(row).toContainText("INVENTORY");

    const from = await page.getByLabel("Dari (WIB)", { exact: true }).inputValue();
    const to = await page.getByLabel("Sebelum (WIB)", { exact: true }).inputValue();
    const raw = probe(from + "T00:00:00+07:00", to + "T00:00:00+07:00").rows;
    await expect(page.getByText("Total aktivitas: " + raw.length, { exact: true })).toBeVisible();
    const categories = { INVENTORY: 0, SALES: 0, SERVICE: 0, ADMINISTRATION: 0 };
    for (const item of raw) categories[item.category as keyof typeof categories]++;
    for (const [category, count] of Object.entries(categories)) {
      await expect(page.getByRole("listitem").filter({ hasText: new RegExp("^" + category + ": " + count + "$") })).toBeVisible();
    }
    await page.getByRole("button", { name: "Keluar", exact: true }).click();
    await expect(page.getByRole("button", { name: "Masuk ke NOVO" })).toBeVisible();
    await login(page, "b");
    await expect(page.getByText(note, { exact: true })).toHaveCount(0);
    const bMe = await (await context.request.get("http://localhost:4000/api/v1/me")).json();
    expect(bMe.user.tenantId).toBe(fixture.b.id);
    expect((await context.request.get("http://localhost:4000/api/v1/activities/" + record.id)).status()).toBe(404);
    expect(pageErrors).toEqual([]);
  });
});
