import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { activityCategories, activityUnits, canManageActivity } from "@novo/contracts/activity";
import type { ActivityInsightRecord } from "@novo/contracts/activity-insights";
import { api, ApiError, type Session } from "./api";
import { protectedQueryKey } from "./session-cache";
import "./activity-insights.css";

const wib = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" });
const categoryNames = { INVENTORY: "Persediaan", SALES: "Penjualan", SERVICE: "Layanan", ADMINISTRATION: "Administrasi" };
const reasons = {
  DISABLED: "Provider AI belum diaktifkan. Ringkasan ini dihitung langsung dari data tercatat.",
  NOT_CONFIGURED: "Provider AI belum dikonfigurasi. Ringkasan data tetap tersedia.",
  EMPTY_DATA: "Belum ada data untuk dirangkum pada filter ini.",
  TIMEOUT: "Provider AI melewati batas waktu. Ringkasan data tetap tersedia.",
  UNAVAILABLE: "Provider AI sedang tidak tersedia. Ringkasan data tetap tersedia.",
  INVALID_RESPONSE: "Jawaban AI tidak lolos validasi sumber. Ringkasan data digunakan.",
};
export function insightWindow(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00+07:00`), end = Date.parse(`${to}T00:00:00+07:00`);
  return Number.isFinite(start) && Number.isFinite(end) && start < end && end - start <= 93 * 86400000;
}
export function ActivityInsightResult({ record }: { record: ActivityInsightRecord }) {
  const data = record.insight;
  if (!data) return <p role="status">Ringkasan lama tidak dapat ditampilkan. Buat ringkasan baru.</p>;
  return <section aria-label="Hasil insight aktivitas" className="activity-insight-result">
    <p><strong>{data.mode === "GENERATIVE" ? "Saran generative AI" : "Ringkasan data · tanpa generative AI"}</strong></p>
    {data.reason && <p>{reasons[data.reason]}</p>}
    <h3>{data.narrative.headline}</h3>
    <p>Periode WIB: {wib.format(new Date(data.aggregate.from))} sampai sebelum {wib.format(new Date(data.aggregate.to))} · Unit: {data.aggregate.unitCode ?? "Semua unit"}</p>
    <p>Total aktivitas tercatat: <strong>{data.aggregate.total}</strong></p>
    <dl className="activity-insight-counts">{activityCategories.map(category => <div key={category}><dt>{categoryNames[category]}</dt><dd>{data.aggregate.categories[category]}</dd></div>)}</dl>
    <h4>Saran tindak lanjut</h4>
    <ul>{data.narrative.recommendations.map((text, n) => <li key={n}>{text}</li>)}</ul>
    <p className="muted">Sumber angka: aktivitas persisten pada workspace ini, berdasarkan kategori terakhir. Jumlah aktivitas bukan pendapatan, laba, atau ukuran kinerja individu. Saran perlu ditinjau manusia.</p>
    {data.model && <p className="muted">Model: {data.model}</p>}
    <p className="muted">Disimpan: {new Date(record.createdAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</p>
  </section>;
}
export function ActivityInsightsCard({ session }: { session: Session }) {
  const allowed = canManageActivity(session.user.role, "aggregate");
  const id = useId();
  const [from, setFrom] = useState(() => wib.format(new Date(Date.now() - 29 * 86400000)));
  const [to, setTo] = useState(() => wib.format(new Date(Date.now() + 86400000)));
  const [unit, setUnit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalidRange, setInvalidRange] = useState(false);
  const [selected, setSelected] = useState<ActivityInsightRecord | null>(null);
  const pending = useRef<AbortController | null>(null);
  const history = useQuery({ queryKey: protectedQueryKey("activity-insights", session), enabled: allowed,
    queryFn: ({ signal }) => api<{ data: ActivityInsightRecord[] }>("/analytics/activity-insights", { signal }) });
  useEffect(() => () => pending.current?.abort(), []);
  if (!allowed) return null;

  function change() { setSelected(null); setError(""); setInvalidRange(false); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setSelected(null); setError("");
    if (!insightWindow(from, to)) { setInvalidRange(true); setError("Pilih periode berurutan dengan rentang maksimal 93 hari. Tanggal akhir tidak termasuk."); return; }
    setInvalidRange(false); setBusy(true);
    const controller = new AbortController(); pending.current = controller;
    try {
      const record = await api<ActivityInsightRecord>("/analytics/activity-insights", { method: "POST", signal: controller.signal,
        body: JSON.stringify({ from: `${from}T00:00:00+07:00`, to: `${to}T00:00:00+07:00`, ...(unit ? { unitCode: unit } : {}) }) });
      if (!controller.signal.aborted) { setSelected(record); void history.refetch(); }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof ApiError ? cause.message : "Ringkasan gagal disimpan. Periksa koneksi, lalu coba lagi.");
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <section className="card activity-insights" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>Insight aktivitas</h2>
    <p>Ringkasan dari data tersimpan, dengan saran AI hanya bila provider telah disetujui dan diaktifkan.</p>
    <form onSubmit={event => void submit(event)} className="stack-form" aria-busy={busy}>
      <div className="form-pair">
        <label htmlFor={`${id}-from`}>Dari tanggal (WIB)<input id={`${id}-from`} type="date" required value={from} disabled={busy} aria-invalid={invalidRange} aria-describedby={invalidRange ? `${id}-status` : undefined} onInvalid={() => { setInvalidRange(true); setError("Lengkapi tanggal awal dan akhir yang valid."); }} onChange={event => { change(); setFrom(event.target.value); }} /></label>
        <label htmlFor={`${id}-to`}>Sebelum tanggal (WIB)<input id={`${id}-to`} type="date" required value={to} disabled={busy} aria-invalid={invalidRange} aria-describedby={invalidRange ? `${id}-status` : undefined} onInvalid={() => { setInvalidRange(true); setError("Lengkapi tanggal awal dan akhir yang valid."); }} onChange={event => { change(); setTo(event.target.value); }} /></label>
      </div>
      <label htmlFor={`${id}-unit`}>Unit kegiatan<select id={`${id}-unit`} value={unit} disabled={busy} onChange={event => { change(); setUnit(event.target.value); }}>
        <option value="">Semua unit</option>{activityUnits.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <button className="secondary" type="submit" disabled={busy}>{busy ? "Membuat dan menyimpan…" : "Buat dan simpan ringkasan"}</button>
    </form>
    <p id={`${id}-status`} role="status" aria-live="polite" aria-atomic="true">{error || (busy ? "Ringkasan sedang diproses." : selected ? "Ringkasan tersimpan. Hasil ditampilkan di bawah." : "Rentang maksimal 93 hari; tanggal akhir tidak termasuk.")}</p>
    {selected && <ActivityInsightResult record={selected} />}
    <h3>Sepuluh ringkasan terakhir Anda</h3>
    {history.isPending && <p>Memuat histori…</p>}
    {history.isError && <p role="alert">Histori belum dapat dimuat. <button className="text-button" type="button" disabled={history.isFetching} onClick={() => void history.refetch()}>Coba lagi</button></p>}
    {history.data?.data.length === 0 && <p>Belum ada ringkasan tersimpan.</p>}
    <ul className="activity-insight-history">{history.data?.data.map(record => <li key={record.id}><button type="button" className="text-button" disabled={busy} onClick={() => { setSelected(record); setError(""); }}>
      {new Date(record.createdAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB · {record.insight?.aggregate.unitCode ?? "Semua unit"} · {record.insight?.mode === "GENERATIVE" ? "AI" : "Data"}
    </button></li>)}</ul>
  </section>;
}
