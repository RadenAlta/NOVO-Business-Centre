import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { canUseCatering, type CateringInvoice, type CateringList, type CateringPackage, type CateringParticipant, type CateringPeriod, type CateringReport, type CateringVendor } from "@novo/contracts/catering";
import { api, type Session } from "./api";
import { protectedQueryKey } from "./session-cache";
import { cateringError, feeBalance, feePercentToBps } from "./catering-ui";
import "./catering.css";

const money = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
const date = (s: string) => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium" }).format(new Date(s));
const val = (f: FormData, key: string) => String(f.get(key) ?? "");
type Save = (path: string, body: unknown, signal?: AbortSignal, method?: string) => Promise<unknown>;
function Label({ title, children }: { title: string; children: ReactNode }) { const id = useId(); return <label className="catering-field"><span id={id}>{title}</span>{/* Native controls receive their accessible name from this label. */}{children}</label>; }
function ActionForm({ title, action, children }: { title: string; action: (f: FormData, signal: AbortSignal) => Promise<unknown>; children: ReactNode }) {
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(""); const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  return <form className="stack-form catering-form" aria-label={title} aria-busy={busy} onSubmit={event => {
    event.preventDefault(); if (busy) return; const form = event.currentTarget, values = new FormData(form), current = new AbortController(); controller.current = current;
    setBusy(true); setNotice("");
    void action(values, current.signal).then(() => { if (!current.signal.aborted) { form.reset(); setNotice("Berhasil disimpan. Data telah dimuat ulang."); } })
      .catch(cause => { if (!current.signal.aborted) setNotice(cateringError(cause)); }).finally(() => { if (!current.signal.aborted) setBusy(false); });
  }}><h3>{title}</h3><fieldset disabled={busy}>{children}<button className="secondary" type="submit">{busy ? "Menyimpan…" : title}</button></fieldset><p role="status" aria-live="polite">{notice}</p></form>;
}
function QueryState({ pending, error, retry }: { pending: boolean; error: unknown; retry: () => void }) {
  if (pending) return <p role="status">Memuat Catering…</p>;
  if (error) return <p role="alert">{cateringError(error)} <button type="button" className="text-button" onClick={retry}>Coba lagi</button></p>;
  return null;
}
export function CateringReconciliation({ report }: { report: CateringReport }) {
  return <section aria-label="Rekonsiliasi fee Catering"><h2>Rekonsiliasi fee</h2><dl className="catering-totals">
    <div><dt>Invoice fee</dt><dd>{report.invoiceCount}</dd></div><div><dt>Fee ditagihkan</dt><dd>{money(report.feeBilled)}</dd></div><div><dt>Fee diterima</dt><dd>{money(report.feeReceived)}</dd></div><div><dt>Sisa fee</dt><dd>{money(report.feeOutstanding)}</dd></div>
  </dl><p>Nilai layanan vendor: {money(report.serviceValue)}. Nilai ini bukan pendapatan koperasi. Fee diterima adalah pembayaran fee vendor yang tercatat.</p></section>;
}
export function CateringInvoiceView({ invoice }: { invoice: CateringInvoice }) {
  let balance; try { balance = feeBalance(invoice); } catch (cause) { return <p role="alert">{cateringError(cause)}</p>; }
  return <section className="catering-invoice" aria-label="Invoice fee vendor"><h3>Invoice {invoice.invoiceNo}</h3><p>{invoice.vendorName} · {invoice.packageName} · {invoice.status}</p>
    <p>{invoice.participantCount} peserta × {money(invoice.servicePrice)} × {invoice.feeBps / 100}% = fee {money(invoice.feeAmount)}.</p>
    <p>Nilai layanan: {money(invoice.serviceValue)} (bukan pendapatan koperasi). Diterima: {money(balance.paid)}. Sisa fee: {money(balance.outstanding)}.</p>
    <h4>Riwayat pembayaran fee</h4>{invoice.payments.length === 0 ? <p>Belum ada pembayaran fee.</p> : <div className="catering-table"><table><caption>Pembayaran vendor untuk invoice ini</caption><thead><tr><th scope="col">Waktu WIB</th><th scope="col">Referensi</th><th scope="col">Metode</th><th scope="col">Nominal</th></tr></thead><tbody>{invoice.payments.map(p => <tr key={p.id}><td>{date(p.createdAt)}</td><td>{p.reference}</td><td>{p.method}</td><td>{money(p.amount)}</td></tr>)}</tbody></table></div>}
  </section>;
}
function PaymentForm({ invoice, save }: { invoice: CateringInvoice; save: Save }) {
  const [reference, setReference] = useState<string>(() => crypto.randomUUID());
  let remaining = 0; try { remaining = feeBalance(invoice).outstanding; } catch { return null; }
  if (!remaining) return null;
  return <ActionForm title="Catat pembayaran fee vendor" action={async (f, signal) => {
    await save(`/invoices/${encodeURIComponent(invoice.id)}/payments`, { amount: Number(f.get("amount")), method: val(f, "method"), reference }, signal); setReference(crypto.randomUUID());
  }}><p>Pembayaran yang dicatat adalah fee kepada koperasi, bukan pembayaran konsumsi kepada vendor. Untuk transfer/QRIS, gunakan referensi bukti pembayaran. Jika koneksi gagal, ulangi dengan referensi yang sama dan periksa histori.</p>
    <Label title="Nominal pembayaran fee (Rp)"><input name="amount" type="number" min="1" max={remaining} step="1" required /></Label>
    <Label title="Metode pembayaran"><select name="method"><option>CASH</option><option>TRANSFER</option><option>QRIS</option></select></Label>
    <Label title="Referensi pembayaran / bukti"><input value={reference} onChange={event => setReference(event.target.value)} required minLength={6} maxLength={80} pattern={"[A-Za-z0-9_\\-]{6,80}"} /></Label>
  </ActionForm>;
}
export function CateringFeePage({ session }: { session: Session }) {
  const allowed = canUseCatering(session.user.role, "read"), manage = canUseCatering(session.user.role, "manage"), finance = canUseCatering(session.user.role, "finance");
  const client = useQueryClient();
  const [vendorSearch, setVendorSearch] = useState(""), [packageSearch, setPackageSearch] = useState(""), [identitySearch, setIdentitySearch] = useState(""), [periodSearch, setPeriodSearch] = useState("");
  const [periodPage, setPeriodPage] = useState(1), [participantPage, setParticipantPage] = useState(1), [periodId, setPeriodId] = useState("");
  const [notice, setNotice] = useState("");
  function useResource<T>(name: string, path: string, enabled = allowed) {
    return useQuery({ queryKey: [...protectedQueryKey(`catering:${name}`, session), path], enabled, queryFn: ({ signal }) => api<T>(`/catering${path}`, { signal }) });
  }
  const vendors = useResource<CateringList<CateringVendor>>("vendors", `/vendors?pageSize=100&q=${encodeURIComponent(vendorSearch)}`);
  const packages = useResource<CateringList<CateringPackage>>("packages", `/packages?pageSize=100&q=${encodeURIComponent(packageSearch)}`);
  const periods = useResource<CateringList<CateringPeriod>>("periods", `/periods?page=${periodPage}&q=${encodeURIComponent(periodSearch)}`);
  const identities = useResource<CateringList<CateringParticipant["identity"]>>("identities", `/identities?pageSize=100&q=${encodeURIComponent(identitySearch)}`, allowed && manage);
  const participants = useResource<CateringList<CateringParticipant>>("participants", `/periods/${encodeURIComponent(periodId)}/participants?page=${participantPage}`, allowed && !!periodId);
  const report = useResource<CateringReport>("report", `/report${periodId ? `?periodId=${encodeURIComponent(periodId)}` : ""}`);
  const period = periods.data?.data.find(p => p.id === periodId);
  const save: Save = async (path, body, signal, method = "POST") => {
    const result = await api<unknown>(`/catering${path}`, { method, signal, body: JSON.stringify(body) });
    if (!signal?.aborted) await Promise.all(["vendors", "packages", "periods", "participants", "report"].map(name => client.invalidateQueries({ queryKey: protectedQueryKey(`catering:${name}`, session) })));
    return result;
  };
  async function toggle(path: string, active: boolean) { setNotice(""); try { await save(path, { active }, undefined, "PATCH"); setNotice("Status berhasil diperbarui."); } catch (cause) { setNotice(cateringError(cause)); } }
  if (!allowed) return <section className="page"><h1>Fee Catering</h1><p role="alert">Akun ini tidak memiliki akses workflow fee vendor Catering.</p></section>;
  return <section className="page catering-page"><header className="page-header"><div><h1>Catering vendor & fee</h1><p>Vendor → paket → periode → peserta → invoice fee → pembayaran dan rekonsiliasi.</p></div></header>
    <p className="catering-rule">Pendapatan koperasi berasal dari fee/sharing vendor. Pembayaran utama konsumsi kepada vendor tidak dicatat sebagai revenue koperasi.</p>
    <p role="status">{notice}</p>
    <section className="card"><h2>Vendor dan paket</h2><div className="grid-two">
      <div><Label title="Cari vendor (nama/kode)"><input value={vendorSearch} onChange={e => setVendorSearch(e.target.value)} /></Label><QueryState pending={vendors.isPending} error={vendors.error} retry={() => void vendors.refetch()} />
        {vendors.data && <><p>Menampilkan {vendors.data.data.length} dari {vendors.data.total} vendor. Gunakan pencarian untuk mempersempit pilihan.</p><ul>{vendors.data.data.map(v => <li key={v.id}>{v.code} · {v.name} · {v.active ? "Aktif" : "Nonaktif"} {manage && <button type="button" className="text-button" onClick={() => void toggle(`/vendors/${encodeURIComponent(v.id)}/active`, !v.active)}>{v.active ? "Nonaktifkan vendor" : "Aktifkan vendor"}</button>}</li>)}</ul>{vendors.data.total === 0 && <p>Belum ada vendor yang cocok.</p>}</>}
        {manage && <ActionForm title="Tambah vendor" action={async (f, signal) => { await save("/vendors", { code: val(f, "code"), name: val(f, "name") }, signal); setVendorSearch(""); }}><Label title="Kode vendor"><input name="code" required pattern={"[A-Z0-9_\\-]{2,40}"} maxLength={40} /></Label><Label title="Nama vendor"><input name="name" required minLength={2} maxLength={160} /></Label></ActionForm>}
      </div>
      <div><Label title="Cari paket"><input value={packageSearch} onChange={e => setPackageSearch(e.target.value)} /></Label><QueryState pending={packages.isPending} error={packages.error} retry={() => void packages.refetch()} />
        {packages.data && <><p>Menampilkan {packages.data.data.length} dari {packages.data.total} paket. Cari nama paket bila belum terlihat.</p><ul>{packages.data.data.map(p => <li key={p.id}>{p.vendor.name} · {p.name} ({p.kind}) · {money(p.servicePrice)} · fee {p.feeBps / 100}% · {p.active ? "Aktif" : "Nonaktif"} {finance && <button className="text-button" type="button" onClick={() => void toggle(`/packages/${encodeURIComponent(p.id)}/active`, !p.active)}>{p.active ? "Nonaktifkan paket" : "Aktifkan paket"}</button>}</li>)}</ul>{packages.data.total === 0 && <p>Belum ada paket yang cocok.</p>}</>}
        {finance && <ActionForm title="Tambah paket dan persyaratan fee" action={async (f, signal) => { await save("/packages", { vendorId: val(f, "vendorId"), name: val(f, "name"), kind: val(f, "kind"), servicePrice: Number(f.get("servicePrice")), feeBps: feePercentToBps(val(f, "feePercent")) }, signal); setPackageSearch(""); }}>
          <Label title="Vendor aktif"><select name="vendorId" required defaultValue=""><option value="" disabled>Pilih vendor</option>{vendors.data?.data.filter(v => v.active).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Label>
          <Label title="Nama paket"><input name="name" required minLength={2} maxLength={160} /></Label><Label title="Jenis layanan"><select name="kind"><option>LUNCH</option><option>SNACK</option></select></Label>
          <Label title="Harga layanan per peserta untuk satu periode (Rp)"><input name="servicePrice" type="number" min="1" max="99999999999999" step="1" required /></Label><Label title="Sharing/fee koperasi (%)"><input name="feePercent" type="number" min="0" max="100" step="0.01" required /></Label>
          <p>Harga dan sharing paket tidak ditimpa; buat paket baru jika persyaratan berubah. Periode menyimpan salinan persyaratan paket.</p>
        </ActionForm>}
      </div>
    </div></section>
    <section className="card"><h2>Periode layanan</h2><Label title="Cari periode"><input value={periodSearch} onChange={e => { setPeriodSearch(e.target.value); setPeriodPage(1); setPeriodId(""); }} /></Label>
      <QueryState pending={periods.isPending} error={periods.error} retry={() => void periods.refetch()} />
      {periods.data && <><Label title="Pilih periode"><select value={periodId} onChange={e => { setPeriodId(e.target.value); setParticipantPage(1); }}><option value="">Semua periode untuk laporan / pilih untuk rincian</option>{periods.data.data.map(p => <option key={p.id} value={p.id}>{p.title} · {p.package.vendor.name} · {p.status}</option>)}</select></Label>
        <div className="form-pair"><button className="secondary" type="button" disabled={periodPage <= 1} onClick={() => { setPeriodId(""); setPeriodPage(p => p - 1); }}>Periode sebelumnya</button><button className="secondary" type="button" disabled={periodPage * periods.data.pageSize >= periods.data.total} onClick={() => { setPeriodId(""); setPeriodPage(p => p + 1); }}>Periode berikutnya</button></div>
        {periods.data.total === 0 && <p>Belum ada periode yang cocok.</p>}</>}
      {manage && <ActionForm title="Buat periode" action={async (f, signal) => { const r = await save("/periods", { title: val(f, "title"), packageId: val(f, "packageId"), startsAt: val(f, "startsAt") + "T00:00:00+07:00", endsAt: val(f, "endsAt") + "T00:00:00+07:00" }, signal) as { id: string }; setPeriodSearch(""); setPeriodPage(1); setPeriodId(r.id); setParticipantPage(1); }}>
        <Label title="Judul periode"><input name="title" required minLength={2} maxLength={160} /></Label><Label title="Paket aktif"><select name="packageId" required defaultValue=""><option value="" disabled>Pilih paket</option>{packages.data?.data.filter(p => p.active && p.vendor.active).map(p => <option key={p.id} value={p.id}>{p.vendor.name} · {p.name} · {money(p.servicePrice)} · {p.feeBps / 100}%</option>)}</select></Label>
        <div className="form-pair"><Label title="Mulai (WIB)"><input name="startsAt" type="date" required /></Label><Label title="Sebelum tanggal (WIB, tidak termasuk)"><input name="endsAt" type="date" required /></Label></div>
        <p>Harga paket berlaku untuk satu periode ini; tidak ada perkalian jumlah hari atau prorata otomatis.</p>
      </ActionForm>}
    </section>
    {period && <section className="card" key={period.id}><h2>{period.title}</h2><p>{date(period.startsAt)} sampai sebelum {date(period.endsAt)} WIB · {period.status} · {money(period.servicePrice)} per peserta · fee {period.feeBps / 100}%</p>
      <h3>Peserta</h3><QueryState pending={participants.isPending} error={participants.error} retry={() => void participants.refetch()} />
      {participants.data && <><p>{participants.data.total} pendaftaran (termasuk nonaktif).</p><ul>{participants.data.data.map(p => <li key={p.id}>{p.identity.fullName} · {p.identity.identifier} {p.identity.active === false && "(identitas Master Data nonaktif)"} · {p.active ? "Aktif" : "Nonaktif"}{manage && period.status === "OPEN" && <button className="text-button" type="button" onClick={() => { setNotice(""); void save(`/periods/${encodeURIComponent(period.id)}/participants`, { identityId: p.identityId, active: !p.active }).then(() => setNotice("Peserta diperbarui.")).catch(c => setNotice(cateringError(c))); }}>{p.active ? "Nonaktifkan peserta" : "Aktifkan peserta"}</button>}</li>)}</ul><div className="form-pair"><button type="button" className="secondary" disabled={participantPage <= 1} onClick={() => setParticipantPage(p => p - 1)}>Peserta sebelumnya</button><button type="button" className="secondary" disabled={participantPage * participants.data.pageSize >= participants.data.total} onClick={() => setParticipantPage(p => p + 1)}>Peserta berikutnya</button></div></>}
      {manage && period.status === "OPEN" && <><Label title="Cari identitas peserta aktif"><input value={identitySearch} onChange={e => setIdentitySearch(e.target.value)} /></Label><QueryState pending={identities.isPending} error={identities.error} retry={() => void identities.refetch()} />
        <ActionForm title="Daftarkan peserta" action={(f, signal) => save(`/periods/${encodeURIComponent(period.id)}/participants`, { identityId: val(f, "identityId"), active: true }, signal)}><Label title="Identitas dari Master Data"><select name="identityId" required defaultValue=""><option value="" disabled>Pilih identitas</option>{identities.data?.data.map(i => <option key={i.id} value={i.id}>{i.fullName} · {i.type} · {i.identifier}</option>)}</select></Label><p>Gunakan pencarian untuk memilih dari Master Data aktif pada workspace ini. Peserta tidak harus anggota koperasi; siswa tetap dapat ikut Catering.</p></ActionForm></>}
      {period.invoice ? <><CateringInvoiceView invoice={period.invoice} />{finance && <PaymentForm key={period.invoice.id} invoice={period.invoice} save={save} />}</>
        : finance && period.status === "OPEN" && <ActionForm title="Terbitkan invoice fee vendor" action={(_f, signal) => save(`/periods/${encodeURIComponent(period.id)}/invoice`, {}, signal)}><p>Invoice mengunci daftar peserta serta salinan harga dan sharing. Koreksi/pembatalan setelah itu memerlukan kebijakan terpisah; tidak ada penghapusan histori.</p><label className="catering-confirm"><input type="checkbox" required />Saya sudah memeriksa peserta aktif dan persyaratan fee.</label></ActionForm>}
    </section>}
    <section className="card"><p>Laporan: {periodId ? "periode yang dipilih" : "semua periode pada workspace ini"}.</p><QueryState pending={report.isPending} error={report.error} retry={() => void report.refetch()} />{report.data && <CateringReconciliation report={report.data} />}</section>
  </section>;
}
