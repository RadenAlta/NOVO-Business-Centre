import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { activityCategories, activityUnits, canManageActivity, type ActivityAggregate, type ActivityCategory, type ActivityRecord } from "@novo/contracts/activity";
import { api, ApiError, type Session } from "./api";
import { activityClassificationErrorMessage, canUseActivityClassification, type ActivityClassification } from "./activity-classification";
import { protectedQueryKey, protectedQueryPrefix } from "./session-cache";

const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" });
const asTimestamp = (date: string) => `${date}T00:00:00+07:00`;

function ActivityRow({ record, editable, update }: {
  record: ActivityRecord; editable: boolean; update: (record: ActivityRecord, category: ActivityCategory) => Promise<void>;
}) {
  const [category, setCategory] = useState(record.category);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save() {
    setMessage("");
    setBusy(true);
    try { await update(record, category); }
    catch (error) {
      setMessage(error instanceof ApiError && error.status === 409
        ? "Catatan sudah berubah. Muat ulang histori sebelum mengoreksi."
        : "Koreksi gagal disimpan.");
    } finally { setBusy(false); }
  }
  return <li>
    <p>{record.unitCode} · {localDate.format(new Date(record.occurredAt))} · {record.category} · Revisi {record.revision}</p>
    <p>{record.noteDeidentified}</p>
    {editable && <div>
      <select aria-label={`Koreksi kategori ${record.id}`} value={category} onChange={(e) => setCategory(e.target.value as ActivityCategory)} disabled={busy}>
        {activityCategories.map((value) => <option key={value}>{value}</option>)}
      </select>
      <button type="button" disabled={busy || category === record.category} onClick={() => void save()}>Simpan koreksi</button>
    </div>}
    {message && <p role="alert">{message}</p>}
  </li>;
}

export function ActivityHistoryPage({ session }: { session: Session }) {
  const role = session.user.role;
  const client = useQueryClient();
  const [note, setNote] = useState("");
  const [unit, setUnit] = useState<(typeof activityUnits)[number]>("STORE");
  const [category, setCategory] = useState<ActivityCategory>("INVENTORY");
  const [occurred, setOccurred] = useState(() => localDate.format(new Date()));
  const [cursor, setCursor] = useState<string | null>(null);
  const [filterUnit, setFilterUnit] = useState("");
  const [from, setFrom] = useState(() => localDate.format(new Date(Date.now() - 29 * 86400000)));
  const [to, setTo] = useState(() => localDate.format(new Date(Date.now() + 86400000)));
  const [busy, setBusy] = useState(false);
  const [formMessage, setFormMessage] = useState("");
  const canCreate = canManageActivity(role, "create");
  const canRead = canManageActivity(role, "history");
  const canCorrect = canManageActivity(role, "correct");
  const canReadAggregate = canManageActivity(role, "aggregate");
  const historyQuery = new URLSearchParams();
  if (cursor) historyQuery.set("cursor", cursor);
  if (filterUnit) historyQuery.set("unitCode", filterUnit);
  const aggregateQuery = new URLSearchParams({ from: asTimestamp(from), to: asTimestamp(to) });
  if (filterUnit) aggregateQuery.set("unitCode", filterUnit);
  const history = useQuery({
    queryKey: protectedQueryKey("activity-history", session, historyQuery.toString()), enabled: canRead,
    queryFn: ({ signal }) => api<{ data: ActivityRecord[]; nextCursor: string | null }>(`/activities?${historyQuery}`, { signal }),
  });
  const aggregate = useQuery({
    queryKey: protectedQueryKey("activity-aggregate", session, aggregateQuery.toString()),
    enabled: canReadAggregate && Boolean(from && to && from < to),
    queryFn: ({ signal }) => api<ActivityAggregate>(`/activities/aggregate?${aggregateQuery}`, { signal }),
  });
  async function refresh() {
    await Promise.all(["activity-history", "activity-aggregate"].map((resource) =>
      client.invalidateQueries({ queryKey: protectedQueryPrefix(resource) })));
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormMessage("");
    try {
      await api<ActivityRecord>("/activities", {
        method: "POST", body: JSON.stringify({ noteDeidentified: note, unitCode: unit, category, occurredAt: asTimestamp(occurred) }),
      });
      setNote("");
      setCursor(null);
      setFormMessage("Aktivitas tersimpan.");
      await refresh();
    } catch { setFormMessage("Aktivitas gagal disimpan."); }
    finally { setBusy(false); }
  }
  async function suggest() {
    setBusy(true);
    setFormMessage("");
    try {
      const suggestion = await api<ActivityClassification>("/analytics/activity-classification", {
        method: "POST", body: JSON.stringify({ noteDeidentified: note }),
      });
      setCategory(suggestion.predictedCategory);
      setFormMessage(`Saran F4: ${suggestion.predictedCategory}. Periksa kategori sebelum menyimpan.`);
    } catch (error) { setFormMessage(activityClassificationErrorMessage(error)); }
    finally { setBusy(false); }
  }
  async function correct(record: ActivityRecord, category: ActivityCategory) {
    await api(`/activities/${encodeURIComponent(record.id)}/category`, {
      method: "PATCH", body: JSON.stringify({ category, expectedRevision: record.revision }),
    });
    await refresh();
  }
  if (!canRead && !canCreate && !canReadAggregate) return <p role="alert">Akun ini tidak memiliki akses aktivitas.</p>;
  return <section>
    <h1>Aktivitas Operasional</h1>
    {canCreate && <form className="stack-form" onSubmit={(e) => void submit(e)}>
      <label>Unit<select value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>{activityUnits.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label>Tanggal aktivitas<input type="date" required value={occurred} onChange={(e) => setOccurred(e.target.value)} /></label>
      <label>Catatan tanpa data pribadi<textarea required minLength={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} /></label>
      <label>Kategori akhir<select value={category} onChange={(e) => setCategory(e.target.value as ActivityCategory)} disabled={busy}>{activityCategories.map((value) => <option key={value}>{value}</option>)}</select></label>
      {canUseActivityClassification(role) && <button type="button" disabled={busy || note.trim().length < 3} onClick={() => void suggest()}>Minta saran F4</button>}
      <button disabled={busy}>Simpan aktivitas</button>
      {formMessage && <p role="status">{formMessage}</p>}
    </form>}
    <label>Filter unit<select value={filterUnit} onChange={(e) => { setFilterUnit(e.target.value); setCursor(null); }}>
      <option value="">Semua unit</option>{activityUnits.map((value) => <option key={value}>{value}</option>)}
    </select></label>
    {canRead && <section>
      <h2>Histori</h2>
      <button type="button" onClick={() => { setCursor(null); void history.refetch(); }}>Muat ulang histori</button>
      {history.isPending ? <p>Memuat histori…</p> : history.isError ? <p role="alert">Histori gagal dimuat.</p> : history.data.data.length === 0
        ? <p>Belum ada aktivitas.</p> : <ul>{history.data.data.map((record) =>
          <ActivityRow key={`${record.id}:${record.revision}`} record={record} editable={canCorrect} update={correct} />)}</ul>}
      {history.data?.nextCursor && <button type="button" onClick={() => setCursor(history.data.nextCursor)}>Halaman berikutnya</button>}
      {cursor && <button type="button" onClick={() => setCursor(null)}>Kembali ke awal</button>}
    </section>}
    {canReadAggregate && <section>
      <h2>Ringkasan Aktivitas</h2>
      <label>Dari (WIB)<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>Sebelum (WIB)<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      {!from || !to || from >= to ? <p>Pilih periode yang valid.</p>
        : aggregate.isPending ? <p>Memuat ringkasan…</p> : aggregate.isError ? <p role="alert">Ringkasan gagal dimuat.</p>
        : <><p>Total aktivitas: {aggregate.data.total}</p><h3>Distribusi kategori akhir</h3>
          <ul>{activityCategories.map((value) => <li key={value}>{value}: {aggregate.data.categories[value]}</li>)}</ul>
          <h3>Volume per hari</h3>{aggregate.data.days.length === 0 ? <p>Belum ada aktivitas pada periode ini.</p>
            : <ul>{aggregate.data.days.map(({ day, count }) => <li key={day}>{day}: {count}</li>)}</ul>}</>}
    </section>}
  </section>;
}
