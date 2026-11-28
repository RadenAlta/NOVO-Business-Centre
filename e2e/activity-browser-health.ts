import { createHash } from "node:crypto";
export type DenialRule = { method: string; path: string; status: number; limit: number };
type Rule = DenialRule & { used: number };
type Phase = { id: number; label: string; rules: Rule[] };
type RequestState = { method: string; path: string; phases: Phase[]; pending: boolean };
const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex");
const routeClass = (path: string) => {
  if (["/api/v1/me", "/api/v1/activities", "/api/v1/activities/aggregate"].includes(path)) return path;
  if (/^\/api\/v1\/activities\/[^/]+\/category$/.test(path)) return "/api/v1/activities/:id/category";
  return "other";
};
export class BrowserHealthLedger {
  private phases = new Map<number, Phase>();
  private requests = new Map<string, RequestState>();
  private expected: { path: string; status: number; consumed: boolean }[] = [];
  private resourceConsole: { path: string; status: number }[] = [];
  private errors: object[] = [];
  private sequence = 0;
  private finished = false;
  private responses = 0;
  begin(label: string, rules: DenialRule[], includePending = false): () => void {
    if (!/^[a-z-]{1,40}$/.test(label)) throw Error("Unapproved phase label");
    for (const rule of rules) if (!["GET", "PATCH", "POST"].includes(rule.method) ||
      ![401, 403, 404, 409].includes(rule.status) || !rule.path.startsWith("/api/v1/") ||
      /[?#]/.test(rule.path) || !Number.isInteger(rule.limit) || rule.limit < 1 || rule.limit > 8) throw Error("Unbounded denial rule");
    const phase = { id: ++this.sequence, label, rules: rules.map(rule => ({ ...rule, used: 0 })) };
    this.phases.set(phase.id, phase);
    if (includePending) for (const request of this.requests.values()) {
      if (request.pending && rules.some(rule => rule.method === request.method && rule.path === request.path)) request.phases.push(phase);
    }
    return () => { this.phases.delete(phase.id); };
  }
  request(id: string, method: string, path: string) {
    if (this.requests.has(id)) throw Error("Duplicate request identity");
    this.requests.set(id, { method, path, phases: [...this.phases.values()], pending: true });
  }
  response(id: string, status: number) {
    this.responses++;
    const request = this.requests.get(id);
    if (!request) { this.errors.push({ code: "untracked-response", status }); return; }
    request.pending = false;
    if (status < 400) return;
    for (const phase of request.phases) {
      const rule = phase.rules.find(rule => rule.method === request.method && rule.path === request.path && rule.status === status && rule.used < rule.limit);
      if (rule) { rule.used++; this.expected.push({ path: request.path, status, consumed: false }); return; }
    }
    this.errors.push({ code: "unexpected-http", method: request.method, route: routeClass(request.path), status });
  }
  failed(id: string, reason: string) {
    const request = this.requests.get(id);
    if (request) request.pending = false;
    if (request?.method === "GET" && ["/api/v1/activities", "/api/v1/activities/aggregate"].includes(request.path) && reason === "net::ERR_ABORTED") return;
    this.errors.push({ code: "request-failed", route: routeClass(request?.path ?? ""), fingerprint: fingerprint(reason) });
  }
  consoleResource(path: string, status: number) { this.resourceConsole.push({ path, status }); }
  unexpectedConsole(message: string) { this.errors.push({ code: "console-error", fingerprint: fingerprint(message) }); }
  pageError(message: string) { this.errors.push({ code: "page-error", fingerprint: fingerprint(message) }); }
  finish() {
    if (!this.finished) for (const error of this.resourceConsole) {
      const match = this.expected.find(response => response.path === error.path && response.status === error.status && !response.consumed);
      if (match) match.consumed = true;
      else this.errors.push({ code: "unmatched-resource-console", route: routeClass(error.path), status: error.status });
    }
    this.finished = true;
    return { responses: this.responses, expectedDenials: this.expected.length, errors: [...this.errors] };
  }
}

