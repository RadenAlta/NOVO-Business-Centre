import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { ActivityInsightRecord } from "@novo/contracts/activity-insights";
import { ActivityInsightsCard, ActivityInsightResult, insightWindow } from "./activity-insights-card";
import type { Session } from "./api";

const record: ActivityInsightRecord = { id: "synthetic", createdAt: "2026-11-19T00:00:00Z", insight: {
  version: 1, mode: "AGGREGATE_ONLY", reason: "DISABLED", model: null,
  aggregate: { from: "2026-11-01T17:00:00Z", to: "2026-11-02T17:00:00Z", unitCode: "STORE", timezone: "Asia/Jakarta", total: 2, categories: { INVENTORY: 0, SALES: 2, SERVICE: 0, ADMINISTRATION: 0 }, days: [{ day: "2026-11-02", count: 2 }] },
  narrative: { headline: "Ringkasan tersimpan", facts: [{ category: "SALES", count: 2 }], recommendations: ["Periksa stok."] },
} };
describe("activity insight result and WIB filters", () => {
  it("uses half-open ordered WIB periods and rejects invalid/overlong filters", () => {
    expect(insightWindow("2026-11-01", "2026-11-02")).toBe(true);
    expect(insightWindow("2026-11-02", "2026-11-02")).toBe(false);
    expect(insightWindow("2026-11-03", "2026-11-02")).toBe(false);
    expect(insightWindow("", "2026-11-02")).toBe(false);
    expect(insightWindow("2026-01-01", "2026-12-31")).toBe(false);
  });
  it("renders real source counts, explicit non-AI mode, WIB and human-review caveat", () => {
    const html = renderToStaticMarkup(<ActivityInsightResult record={record} />);
    expect(html).toContain("tanpa generative AI"); expect(html).toContain("Provider AI belum diaktifkan"); expect(html).toContain("<dd>2</dd>"); expect(html).toContain("Jumlah aktivitas bukan pendapatan"); expect(html).toContain("Periode WIB"); expect(html).toContain("Sumber angka");
  });
  it("renders provider text as escaped text, never executable HTML", () => {
    const malicious = { ...record, insight: { ...record.insight!, narrative: { ...record.insight!.narrative, headline: '<img src=x onerror="alert(1)">', recommendations: ["<script>alert(1)</script>"] } } };
    const html = renderToStaticMarkup(<ActivityInsightResult record={malicious} />); expect(html).not.toContain("<script>"); expect(html).not.toContain("<img"); expect(html).toContain("&lt;script&gt;");
  });
  it("marks unavailable historical content honestly", () => {
    expect(renderToStaticMarkup(<ActivityInsightResult record={{ ...record, insight: null }} />)).toContain("Ringkasan lama tidak dapat ditampilkan");
  });
  it("exposes labelled native controls and one initial polite status for an allowed role", () => {
    const session: Session = { user: { id: "synthetic", name: "Synthetic", email: "fake@example.test", role: "OWNER", tenantId: "tenant" }, tenant: { id: "tenant", name: "Synthetic QA", slug: "synthetic-qa" }, csrfToken: "synthetic-only" };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const html = renderToStaticMarkup(<QueryClientProvider client={client}><ActivityInsightsCard session={session} /></QueryClientProvider>);
    expect(html).toContain('type="date"'); expect(html).toContain('aria-invalid="false"'); expect(html.match(/aria-live="polite"/g)).toHaveLength(1);
    expect(html).toContain("Buat dan simpan ringkasan"); expect(html).toContain("Sebelum tanggal (WIB)"); expect(html).not.toContain('aria-invalid="true"'); client.clear();
  });
  it("does not render aggregate controls for an unauthorized role", () => {
    const session: Session = { user: { id: "synthetic", name: "Synthetic", email: "fake@example.test", role: "VIEWER", tenantId: "tenant" }, tenant: { id: "tenant", name: "Synthetic QA", slug: "synthetic-qa" }, csrfToken: "synthetic-only" };
    const client = new QueryClient();
    expect(renderToStaticMarkup(<QueryClientProvider client={client}><ActivityInsightsCard session={session} /></QueryClientProvider>)).toBe(""); client.clear();
  });
});
