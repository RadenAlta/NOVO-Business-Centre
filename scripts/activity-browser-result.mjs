import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function validateBrowserReport(report, inventory, discovery = false) {
  if (!report || !Array.isArray(report.suites) || !Array.isArray(report.errors) || report.errors.length) throw Error("Missing browser report or reporter errors");
  const found = new Set();
  function visit(suite, parents = []) {
    const ancestry = [...parents, suite.title];
    for (const spec of suite.specs ?? []) {
      if (spec.file?.replaceAll("\\", "/").split("/").at(-1) !== inventory.file ||
          !ancestry.includes(inventory.suite) || !inventory.tests.includes(spec.title) || spec.tags?.length) throw Error("Unexpected browser scenario");
      for (const item of spec.tests ?? []) {
        const key = item.projectName + "|" + spec.title;
        if (!inventory.projects.includes(item.projectName) || found.has(key)) throw Error("Unknown or duplicate browser scenario");
        found.add(key);
        if (item.expectedStatus !== "passed" || (item.annotations ?? []).some(a => ["skip", "fixme", "fail"].includes(a.type))) throw Error("Disabled browser scenario");
        if (!discovery && (item.expectedStatus !== "passed" || item.status !== "expected" || item.results?.length !== 1 ||
            item.results[0].status !== "passed" || item.results[0].retry !== 0 || (item.results[0].errors ?? []).length ||
            !Number.isFinite(item.results[0].duration) || item.results[0].duration < 0 || spec.ok !== true)) throw Error("Browser scenario not executed exactly once and passed");
      }
    }
    for (const child of suite.suites ?? []) visit(child, ancestry);
  }
  report.suites.forEach(suite => visit(suite));
  const count = inventory.tests.length * inventory.projects.length;
  if (found.size !== count) throw Error("Browser inventory count differs");
  for (const project of inventory.projects) for (const name of inventory.tests) if (!found.has(project + "|" + name)) throw Error("Browser inventory incomplete");
  if (!discovery && (!report.stats || report.stats.expected !== count || report.stats.unexpected !== 0 || report.stats.skipped !== 0 || report.stats.flaky !== 0)) throw Error("Browser summary is not entirely passing");
  return { phase: discovery ? "BrowserDiscovery" : "ActivityBrowser", total: count, passed: discovery ? 0 : count, skipped: 0, flaky: 0 };
}


if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
 const [mode,input,inventoryPath,output]=process.argv.slice(2);
 if(!['result','discovery'].includes(mode)||!output||resolve(input)===resolve(output))throw Error('Invalid report command');
 const report=JSON.parse(readFileSync(input,'utf8')),inventory=JSON.parse(readFileSync(inventoryPath,'utf8'));
 const value=validateBrowserReport(report,inventory,mode==='discovery');
 writeFileSync(output,JSON.stringify(value)+'\n',{flag:'wx'});
 console.log(JSON.stringify(value));
 }catch{console.error('Browser report validation failed; original private report retained.');process.exitCode=1;}
}
