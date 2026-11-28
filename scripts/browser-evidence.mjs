import { readFileSync, writeFileSync, lstatSync, readdirSync, realpathSync, existsSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { validateBrowserReport } from './activity-browser-result.mjs';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const idOK = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const codes = new Set(['run-failure','worker-failure','worker-deadline','cleanup-failure','writers-active','postcheck-failure','worktree-failure','manifest-failure','evidence-gap','terminal-report-failure','final-write-failure']);
export function canonical(root, name) {
  if (typeof name !== 'string' || !name || /[\\:\x00-\x1f]/.test(name) || isAbsolute(name) || name.split('/').some(p => !p || p === '.' || p === '..')) throw Error('Unsafe artifact path');
  const full = resolve(root, name), rel = relative(resolve(root), full);
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw Error('Artifact escaped root');
  let cursor = full;
  for (;;) {
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) throw Error('Reparse/symlink path');
    const parent = dirname(cursor); if (parent === cursor) break; cursor = parent;
  }
  if (existsSync(full) && realpathSync(full).toLowerCase() !== full.toLowerCase()) throw Error('Noncanonical artifact');
  return full;
}
export function fingerprint(root, name) {
  const full = canonical(root, name), st = lstatSync(full);
  if (!st.isFile() || st.nlink !== 1) throw Error('Artifact must be a single-link regular file');
  return { path: name, bytes: st.size, sha256: hash(readFileSync(full)), createdUtc: st.birthtime.toISOString(), modifiedUtc: st.mtime.toISOString() };
}
function lines(path) { return readFileSync(path, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)); }
function walk(root, prefix = '') {
  const files = [];
  for (const item of readdirSync(canonical(root, prefix || '.root-check').replace(/[/\\]\.root-check$/, ''), { withFileTypes: true })) {
    const name = prefix ? prefix + '/' + item.name : item.name, full = canonical(root, name);
    if (item.isDirectory()) files.push(...walk(root, name));
    else { if (!item.isFile() || lstatSync(full).nlink !== 1) throw Error('Unsafe tree entry'); files.push(name); }
  }
  return files;
}
export function artifactType(name, policy = {}) {
  if (/^browser-artifacts\/[A-Za-z0-9_.-]+\/error-context\.md$/.test(name)) return 'context';
  if (/^browser-artifacts\/[A-Za-z0-9_.-]+\/(?:attachments\/)?[A-Za-z0-9_.-]+\.json$/.test(name)) return 'health';
  if (/^browser-artifacts\/[A-Za-z0-9_.-]+\/(?:attachments\/)?[A-Za-z0-9_.-]+\.png$/.test(name)) return 'screenshot';
  if (/^browser-artifacts\/[A-Za-z0-9_.-]+\/trace\.zip$/.test(name) && policy.trace === true) return 'trace';
  throw Error('Unapproved browser artifact type');
}
export function validateRegistrations(records, root, runId, inventory) {
  if (!idOK(runId)) throw Error('Invalid run');
  const seen = new Set();
  return records.map(record => {
    if (record.runId !== runId || record.source !== 'playwright-reporter' || record.lifecycle !== 'test-end' ||
        !inventory.tests.includes(record.title) || !inventory.projects.includes(record.project)) throw Error('Registration provenance');
    const identity = record.path.toLowerCase();
    if (seen.has(identity)) throw Error('Duplicate artifact registration'); seen.add(identity);
    canonical(root, record.path);
    if (record.type !== artifactType(record.path) || !record.path.split('/')[1].endsWith('-' + record.project)) throw Error('Artifact classification mismatch');
    const actual = fingerprint(root, record.path);
    if (actual.bytes !== record.bytes || actual.sha256 !== record.sha256) throw Error('Artifact changed after registration');
    return { ...actual, runId, kind: 'raw-private', source: record.source, lifecycle: record.lifecycle, type: record.type };
  });
}
export function safeSummary(raw, artifactId) {
  // Fixed projection: do not recursively copy arbitrary JSON/string diagnostics.
  return { kind: 'sanitized-summary', artifactId, rawBytes: raw.bytes, rawSha256: raw.sha256, type: raw.type };
}
export function terminalCounts(rawRoot, inventory) {
  try {
    const result = validateBrowserReport(JSON.parse(readFileSync(canonical(rawRoot, 'browser.json'), 'utf8')), inventory);
    return { verified: true, started: result.total, passed: result.passed, failed: 0, skipped: 0, incomplete: 0 };
  } catch { return { verified: false, started: 'UNKNOWN', passed: 'UNKNOWN', failed: 'UNKNOWN', skipped: 'UNKNOWN', incomplete: 'UNKNOWN' }; }
}
export function validateProgress(rows, runId, inventory) {
  let sequence = 0;
  const states = new Map();
  for (const row of rows) {
    if (row.runId !== runId || row.seq !== ++sequence || !['test-begin','test-end','worker-end'].includes(row.event)) throw Error('Progress provenance mismatch');
    if (row.event === 'worker-end') { if (!['passed','failed','timedout','interrupted'].includes(row.status)) throw Error('Invalid worker status'); continue; }
    if (!inventory.tests.includes(row.title) || !inventory.projects.includes(row.project) || row.retry !== 0) throw Error('Unapproved progress scenario');
    const key = row.project + '|' + row.title;
    if (row.event === 'test-begin') { if (states.has(key)) throw Error('Duplicate scenario begin'); states.set(key, 'running'); }
    else {
      if (states.get(key) !== 'running' || !['passed','failed','timedOut','skipped','interrupted'].includes(row.status) || !Number.isFinite(row.duration) || row.duration < 0 || !Number.isInteger(row.errors) || row.errors < 0) throw Error('Invalid progress end');
      states.set(key, row.status);
    }
  }
  // Durable observations only. A worker killed before onEnd leaves running entries explicit.
  return { started: states.size, ended: [...states.values()].filter(s => s !== 'running').length, running: [...states].filter(([,s]) => s === 'running').map(([key]) => key) };
}
export function finalValue(runId, errors, counts, manifestSha256) {
  if (!idOK(runId) || errors.some(code => !codes.has(code))) throw Error('Invalid final input');
  const all = [...new Set(errors)];
  if (!counts.verified) all.push('terminal-report-failure');
  if (!/^[A-F0-9]{64}$/.test(manifestSha256 ?? '')) all.push('manifest-failure');
  return { protocol: 2, runId, event: 'final-status', passed: all.length === 0, errors: [...new Set(all)], counts, manifestSha256: manifestSha256 ?? null };
}
export function postchecksPassed(publicRoot) {
  const events = lines(canonical(publicRoot, 'events.jsonl'));
  return events.some(e => e.event === 'execution-complete') &&
    events.some(e => e.event === 'recovery' && e.detail?.status === 'PASS') &&
    events.some(e => e.event === 'postcheck-database' && e.detail?.residue === 0 && e.detail?.migrations === 12) &&
    events.some(e => e.event === 'postcheck-listeners' && Array.isArray(e.detail?.portsFree) &&
      e.detail.portsFree.length === 3 && [4000,5173,8016].every(port => e.detail.portsFree.includes(port)));
}
export function writeFinal(publicRoot, value) {
  const path = canonical(publicRoot, 'final-status.json'), bytes = JSON.stringify(value, null, 2) + '\n';
  if (existsSync(path)) {
    if (readFileSync(path, 'utf8') !== bytes) throw Error('Conflicting finalization');
    return; // Retry with exactly the same result is idempotent.
  }
  writeFileSync(path, bytes, { flag: 'wx' });
}
export function seal({ rawRoot, publicRoot, runId, plan, inventory }) {
  if (!idOK(runId)) throw Error('Invalid run');
  const marker = JSON.parse(readFileSync(canonical(rawRoot, 'owner.json'), 'utf8'));
  const run = JSON.parse(readFileSync(canonical(publicRoot, 'run.json'), 'utf8'));
  if (marker.runId !== runId || marker.protocol !== 2 || marker.sessionId !== run.sessionId) throw Error('Private owner mismatch');
  const journal = canonical(rawRoot, 'artifact-registration.jsonl');
  const registered = validateRegistrations(existsSync(journal) ? lines(journal) : [], rawRoot, runId, inventory);
  const progress = canonical(rawRoot, 'browser-progress.jsonl');
  const observations = existsSync(progress) ? validateProgress(lines(progress), runId, inventory) : { started: 'UNKNOWN', ended: 'UNKNOWN', running: 'UNKNOWN' };
  const names = new Set(['owner.json', 'plan.json', 'errors.json', 'artifact-registration.jsonl', 'browser-progress.jsonl', 'browser-artifacts/.last-run.json']);
  const expected = new Set();
  for (const entry of plan) {
    if (entry.runId !== runId || !['supervisor-stream','reporter-json','validator-json'].includes(entry.source)) throw Error('Invalid planned writer');
    canonical(rawRoot, entry.path);
    if (expected.has(entry.path.toLowerCase())) throw Error('Duplicate planned writer'); expected.add(entry.path.toLowerCase()); names.add(entry.path);
  }
  for (const entry of registered) names.add(entry.path);
  const actual = walk(rawRoot);
  if (actual.some(name => !names.has(name))) throw Error('Unregistered raw artifact evidence gap');
  const raws = actual.map(name => {
    const registration = registered.find(row => row.path === name), planned = plan.find(row => row.path === name);
    return registration ?? { ...fingerprint(rawRoot, name), runId, kind: 'raw-private', source: planned?.source ?? 'reporter-control', lifecycle: 'writers-stopped', type: planned?.source ?? 'control' };
  });
  // No raw diagnostic or path is copied into a user-facing summary.
  const summary = { protocol: 2, runId, partialObservations: observations, artifacts: raws.map((row, index) => safeSummary(row, 'artifact-' + index)) };
  writeFileSync(canonical(publicRoot, 'diagnostic-summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  const publicNames = walk(publicRoot);
  if (publicNames.some(name => !['run.json','events.jsonl','diagnostic-summary.json'].includes(name))) throw Error('Unexpected public evidence');
  const files = publicNames.map(name => ({ ...fingerprint(publicRoot, name), runId, kind: name === 'diagnostic-summary.json' ? 'sanitized-summary' : 'supervisor-record' }));
  const manifest = { protocol: 2, runId, kind: 'evidence-manifest', raw: raws, files };
  writeFileSync(canonical(publicRoot, 'evidence-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  return hash(readFileSync(canonical(publicRoot, 'evidence-manifest.json')));
}
export function validatePublic(publicRoot, rawRoot, runId, active = false) {
  if (!idOK(runId)) throw Error('Invalid run');
  const record = JSON.parse(readFileSync(canonical(publicRoot, 'run.json'), 'utf8'));
  if (record.runId !== runId || record.protocol !== 2 || record.mode !== 'ActivityBrowser' || record.kind !== 'activity-qa' ||
      record.identity?.system !== '7708760802101465122' || record.identity?.version !== '170012' || record.identity?.database !== 'novo_test' ||
      record.identity?.role !== 'novo_qa' || record.identity?.schema !== 'public' || !/^[0-9]+[.][0-9]+$/.test(record.identity?.started ?? '')) throw Error('Run protocol mismatch');
  const eventNames = new Set(['preflight','listeners','browser-discovery','browser-discovery-validation','fixture-setup','browser','browser-validation','browser-validated','fixture-recovery','recovery','postcheck-database','postcheck-listeners','execution-complete']);
  const events = lines(canonical(publicRoot, 'events.jsonl'));
  if (!events.length || events.some(event => event.runId !== runId || !eventNames.has(event.event) || !Number.isFinite(Date.parse(event.utc)))) throw Error('Event provenance mismatch');
  const names = walk(publicRoot), manifestPath = canonical(publicRoot, 'evidence-manifest.json');
  if (!existsSync(manifestPath)) {
    if (!active || names.some(n => !['run.json','events.jsonl','final-status.json'].includes(n))) throw Error('Missing sealed evidence');
    // A failed/incomplete active run may be retained; never authorizes a PASS.
    if (existsSync(canonical(publicRoot, 'final-status.json')) && JSON.parse(readFileSync(canonical(publicRoot, 'final-status.json'))).passed !== false) throw Error('Unsealed PASS');
    return names;
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.runId !== runId || manifest.protocol !== 2) throw Error('Manifest identity');
  const seen = new Set();
  for (const row of manifest.files) {
    if (row.runId !== runId || seen.has(row.path.toLowerCase())) throw Error('Duplicate public registration'); seen.add(row.path.toLowerCase());
    const actual = fingerprint(publicRoot, row.path);
    if (actual.sha256 !== row.sha256 || actual.bytes !== row.bytes) throw Error('Public integrity mismatch');
  }
  const rawSeen = new Set();
  for (const row of manifest.raw) {
    if (row.runId !== runId || row.kind !== 'raw-private' || rawSeen.has(row.path.toLowerCase()) ||
        !['supervisor-stream','reporter-json','validator-json','playwright-reporter','reporter-control'].includes(row.source)) throw Error('Raw provenance mismatch');
    rawSeen.add(row.path.toLowerCase());
    const actual = fingerprint(rawRoot, row.path);
    if (actual.sha256 !== row.sha256 || actual.bytes !== row.bytes) throw Error('Raw integrity mismatch');
  }
  if (walk(rawRoot).some(name => !rawSeen.has(name.toLowerCase()))) throw Error('Unregistered post-seal raw artifact');
  const allowed = new Set([...manifest.files.map(row => row.path), 'evidence-manifest.json', 'final-status.json']);
  if (names.some(name => !allowed.has(name))) throw Error('Unexpected public path');
  const terminalPath = canonical(publicRoot, 'final-status.json');
  if (existsSync(terminalPath)) {
    const final = JSON.parse(readFileSync(terminalPath, 'utf8'));
    if (final.runId !== runId || final.event !== 'final-status' || final.manifestSha256 !== hash(readFileSync(manifestPath)) ||
        (final.passed && (!final.counts.verified || final.errors.length || !postchecksPassed(publicRoot)))) throw Error('Terminal integrity mismatch');
  } else if (!active) throw Error('Incomplete run has no terminal status');
  return names;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [mode, rawRoot, publicRoot, runId, planPath, inventoryPath, errorsPath] = process.argv.slice(2);
    if (mode === 'paths' || mode === 'active-paths') console.log(JSON.stringify(validatePublic(publicRoot, rawRoot, runId, mode === 'active-paths')));
    else if (mode === 'seal' || mode === 'finish') {
      const errors = JSON.parse(errorsPath.startsWith('codes:') ? errorsPath.slice(6) : readFileSync(errorsPath, 'utf8')), inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
      let manifestHash = null;
      try {
        if (mode === 'seal') { console.log(seal({ rawRoot, publicRoot, runId, plan: JSON.parse(readFileSync(planPath, 'utf8')), inventory })); }
        else { validatePublic(publicRoot, rawRoot, runId, true); manifestHash = hash(readFileSync(canonical(publicRoot, 'evidence-manifest.json'))); }
      }
      catch { errors.push('evidence-gap','manifest-failure'); }
      if (mode === 'seal') { if(errors.includes('manifest-failure'))process.exitCode=1; } else {
      if (!postchecksPassed(publicRoot)) errors.push('postcheck-failure');
      const value = finalValue(runId, errors, terminalCounts(rawRoot, inventory), manifestHash);
      writeFinal(publicRoot, value);
      if (manifestHash) validatePublic(publicRoot, rawRoot, runId);
      console.log(JSON.stringify({ passed: value.passed, errors: value.errors, counts: value.counts }));
      if (!value.passed) process.exitCode = 1;
      }
    } else throw Error('Unknown evidence mode');
  } catch { console.error('Evidence protocol failure; raw diagnostics remain private.'); process.exitCode = 1; }
}
