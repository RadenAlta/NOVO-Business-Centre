import { appendFileSync, writeFileSync, existsSync } from 'node:fs';
import { relative } from 'node:path';
import { canonical, fingerprint, artifactType } from './browser-evidence.mjs';

export default class BrowserProgressReporter {
  constructor() { this.sequence = 0; }
  onBegin(config, suite) {
    this.runId = process.env.NOVO_E2E_RUN_ID;
    this.root = process.env.NOVO_BROWSER_RAW_ROOT;
    this.inventory = new Map(suite.allTests().map(test => [test.id, test.title]));
    if (!/^[a-f0-9]{32}$/.test(this.runId ?? '') || !this.root) throw Error('Private reporter approval missing');
    this.journal = canonical(this.root, 'browser-progress.jsonl');
    this.registration = canonical(this.root, 'artifact-registration.jsonl');
    // Discovery uses only the JSON reporter; one writer and exclusive creation per actual worker.
    writeFileSync(this.journal, '', { flag: 'wx' });
    writeFileSync(this.registration, '', { flag: 'wx' });
  }
  event(event, test, result) {
    if (!this.inventory.has(test.id)) throw Error('Unregistered browser scenario');
    appendFileSync(this.journal, JSON.stringify({ runId: this.runId, seq: ++this.sequence, event,
      project: test.parent.project().name, title: test.title, retry: result.retry,
      status: event === 'test-end' ? result.status : 'running', duration: event === 'test-end' ? result.duration : null,
      errors: result.errors.length }) + '\n');
  }
  onTestBegin(test, result) { this.event('test-begin', test, result); }
  onTestEnd(test, result) {
    const paths = new Set(result.attachments.filter(a => a.path).map(a => a.path));
    // testInfo.attach(path) copies a file into attachments/. Register the specifically
    // named source too; accepting only the copy would leave a legitimate original unregistered.
    const originals = new Map([['browser-health-summary','browser-health-summary.json'],
      ['sanitized-browser-trace','sanitized-browser-trace.json'],['activity-failure','activity-failure.png']]);
    for (const attachment of result.attachments) {
      if (!attachment.path || !originals.has(attachment.name)) continue;
      const parts = relative(this.root, attachment.path).replaceAll('\\', '/').split('/');
      if (parts[0] !== 'browser-artifacts' || parts.length < 3) throw Error('Unexpected attachment source');
      const original = canonical(this.root, parts.slice(0,2).join('/') + '/' + originals.get(attachment.name));
      if (!existsSync(original)) throw Error('Original attachment evidence missing');
      paths.add(original);
    }
    // Playwright may generate error-context without exposing it as an attachment.
    const context = test.outcome() !== 'expected' ? result.attachments.find(a => a.name === 'error-context')?.path : null;
    if (context) paths.add(context);
    for (const full of paths) {
      const name = relative(this.root, full).replaceAll('\\', '/');
      canonical(this.root, name);
      const type = artifactType(name); // trace remains disallowed by current capture policy.
      appendFileSync(this.registration, JSON.stringify({ ...fingerprint(this.root, name), runId: this.runId,
        source: 'playwright-reporter', lifecycle: 'test-end', project: test.parent.project().name, title: test.title, type }) + '\n');
    }
    this.event('test-end', test, result);
  }
  onEnd(result) {
    appendFileSync(this.journal, JSON.stringify({ runId: this.runId, seq: ++this.sequence, event: 'worker-end',
      status: result.status }) + '\n');
  }
}
