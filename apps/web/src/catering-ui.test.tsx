import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { canUseCatering, type CateringInvoice } from "@novo/contracts/catering";
import { cateringError, feeBalance, feePercentToBps } from "./catering-ui";
import { CateringFeePage, CateringInvoiceView, CateringReconciliation } from "./catering-page";
import type { Session } from "./api";

const invoice: CateringInvoice = { id: "synthetic", periodId: "synthetic-period", invoiceNo: "SYN-FEE", vendorName: "Synthetic Vendor", packageName: "Synthetic Lunch", participantCount: 4, servicePrice: 25000, feeBps: 1000, serviceValue: 100000, feeAmount: 10000, status: "ISSUED", payments: [{ id: "synthetic-pay", amount: 3000, method: "TRANSFER", reference: "synthetic-ref", createdAt: "2026-11-20T00:00:00Z" }] };
describe("Catering UI financial contracts", () => {
  it("converts configured fee percent without binary floating-point multiplication", () => { expect(feePercentToBps("12.34")).toBe(1234); expect(feePercentToBps("0.01")).toBe(1); expect(feePercentToBps("100")).toBe(10000); expect(feePercentToBps("0")).toBe(0); });
  it.each(["100.01", "-1", "NaN", "1.001", "", "1e2"])("rejects invalid share %s", text => { expect(() => feePercentToBps(text)).toThrow(); });
  it("keeps frontend permissions aligned with the server's explicit role matrix", () => { expect(canUseCatering("CATERING_MANAGER", "finance")).toBe(false); expect(canUseCatering("TREASURER", "finance")).toBe(true); expect(canUseCatering("AUDITOR", "manage")).toBe(false); expect(canUseCatering("VIEWER", "read")).toBe(false); });
  it("calculates remaining fee and rejects inconsistent financial history", () => { expect(feeBalance(invoice)).toEqual({ paid: 3000, outstanding: 7000 }); expect(() => feeBalance({ ...invoice, feeAmount: 2000 })).toThrow(); });
  it("shows consumer service value separately from actual cooperative receipts", () => { const html = renderToStaticMarkup(<CateringReconciliation report={{ invoiceCount: 1, serviceValue: 100000, feeBilled: 10000, feeReceived: 3000, feeOutstanding: 7000 }} />); expect(html).toContain("bukan pendapatan koperasi"); expect(html).toContain("Fee diterima"); expect(html).toContain("Sisa fee"); });
  it("renders invoice snapshot and payment history using semantic tables and escaped text", () => { const html = renderToStaticMarkup(<CateringInvoiceView invoice={{ ...invoice, vendorName: "<script>unsafe</script>" }} />); expect(html).not.toContain("<script>"); expect(html).toContain("&lt;script&gt;"); expect(html).toContain("<caption>"); expect(html).toContain('scope="col"'); expect(html).toContain("synthetic-ref"); expect(html).toContain("4 peserta"); });
  it("does not expose arbitrary exceptions as user errors", () => { expect(cateringError(new Error("private internal details"))).not.toContain("private internal details"); });
  it("renders actual owner workflow forms with native required controls, not dummy metrics", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const session: Session = { user: { id: "synthetic", name: "Synthetic", email: "fake@example.test", role: "OWNER", tenantId: "tenant" }, tenant: { id: "tenant", name: "Synthetic QA", slug: "synthetic-qa" }, csrfToken: "synthetic" };
    const html = renderToStaticMarkup(<QueryClientProvider client={client}><CateringFeePage session={session} /></QueryClientProvider>);
    expect(html).toContain("Tambah vendor"); expect(html).toContain("Tambah paket dan persyaratan fee"); expect(html).toContain("Buat periode"); expect(html).toContain('type="date"'); expect(html).toContain("required"); expect(html).toContain("Memuat Catering"); expect(html).not.toContain("Fee diterima</dt><dd>Rp"); client.clear();
  });
  it("does not expose finance mutation forms to a Catering operator", () => {
    const client = new QueryClient(); const session: Session = { user: { id: "synthetic", name: "Synthetic", email: "fake@example.test", role: "CATERING_MANAGER", tenantId: "tenant" }, tenant: { id: "tenant", name: "Synthetic QA", slug: "synthetic-qa" }, csrfToken: "synthetic" };
    const html = renderToStaticMarkup(<QueryClientProvider client={client}><CateringFeePage session={session} /></QueryClientProvider>);
    expect(html).toContain("Tambah vendor"); expect(html).not.toContain("Tambah paket dan persyaratan fee"); expect(html).not.toContain("Catat pembayaran fee vendor"); client.clear();
  });
});
