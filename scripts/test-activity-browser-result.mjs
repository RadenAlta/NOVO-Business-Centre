import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateBrowserReport } from "./activity-browser-result.mjs";
const inventory = JSON.parse(readFileSync("e2e/activity-browser.07e1.inventory.json", "utf8"));
const good = { errors: [], stats: { expected: 24, unexpected: 0, skipped: 0, flaky: 0 }, suites: [{ title: inventory.suite, specs: inventory.tests.map(title => ({
  title, file: inventory.file, ok: true, tests: inventory.projects.map(projectName => ({ projectName, expectedStatus: "passed", status: "expected", results: [{ status: "passed", retry: 0, duration: 1, errors: [] }] })),
})) }] };
let checks = 0;
assert.equal(validateBrowserReport(good, inventory).total, 24); checks++;
assert.equal(validateBrowserReport(good, inventory, true).total, 24); checks++;
for (const change of [
  r => r.suites[0].specs.pop(), r => r.suites[0].specs.push(r.suites[0].specs[0]),
  r => r.suites[0].specs[0].title = "unreviewed", r => r.suites[0].specs[0].tests[0].projectName = "foreign",
  r => r.suites[0].specs[0].tests[0].results[0].status = "timedOut", r => r.suites[0].specs[0].tests[0].results[0].status = "failed",
  r => r.suites[0].specs[0].tests[0].results[0].status = "skipped", r => r.suites[0].specs[0].tests[0].expectedStatus = "failed",
  r => r.suites[0].specs[0].tests[0].results.push(r.suites[0].specs[0].tests[0].results[0]),
  r => r.suites[0].specs[0].tests[0].results[0].retry = 1, r => r.errors.push({ message: "reporter failed" }),
  r => r.stats.flaky = 1, r => r.suites[0].specs[0].tests[0].status = "skipped",
]) { const report = structuredClone(good); change(report); assert.throws(() => validateBrowserReport(report, inventory)); checks++; }
for (const input of [null, {}, { suites: [], errors: [] }]) { assert.throws(() => validateBrowserReport(input, inventory)); checks++; }
console.log(JSON.stringify({checks,passed:checks,failed:0}));
