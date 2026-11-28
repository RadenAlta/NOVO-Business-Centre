import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

// Pure configuration: no imported app, DB helpers, setup, dependency project or service commands.
const run = process.env.NOVO_E2E_RUN_ID;
const privateRoot = process.env.NOVO_BROWSER_RAW_ROOT;
const approved = !!run && /^[a-f0-9]{32}$/.test(run) && !!privateRoot;
// Collection is pure: absent private approval may list tests but never executes hooks.
const directory = approved ? resolve(privateRoot!) : resolve("work", "activity-qa-discovery");
export default defineConfig({
  testDir: "./e2e", testMatch: "activity-browser.07e1.spec.ts", outputDir: resolve(directory, "browser-artifacts"),
  fullyParallel: false, workers: 1, forbidOnly: true, retries: 0, repeatEach: 1, timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.NOVO_BROWSER_PHASE === "discovery" || !approved
    ? [["json", { outputFile: resolve(directory, "browser-discovery.json") }]]
    : [["json", { outputFile: resolve(directory, "browser.json") }], ["./scripts/browser-progress-reporter.mjs"]],
  use: {
    baseURL: "http://localhost:5173", headless: true,
    // Raw Playwright traces/video can retain cookies, headers and fill values.
    // The spec attaches an allowlisted, secret-free action/network trace on failure instead.
    trace: "off", video: "off", screenshot: "off",
  },
  projects: [
    { name: "desktop-utc", use: { browserName: "chromium", viewport: { width: 1280, height: 800 }, timezoneId: "UTC" } },
    { name: "mobile-wib", use: { browserName: "chromium", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: "Asia/Jakarta" } },
  ],
});
