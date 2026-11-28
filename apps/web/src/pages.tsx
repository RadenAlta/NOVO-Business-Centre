import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, Bot, CheckCircle2, PackagePlus, Plus, Send, Sparkles, Store } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { api, ApiError, type Session } from "./api";
import { protectedQueryKey, protectedQueryPrefix } from "./session-cache";
import { ActivityInsightsCard } from "./activity-insights-card";
import { FinancingManagementPage } from "./financing-page";
import { FundingManagementPage } from "./funding-page";
import { CateringFeePage } from "./catering-page";


type Product = { id: string; sku: string; name: string; unitPrice: number; reorderLevel: number; stock: number };
type Member = { id: string; memberNo: string; name: string };
type Route = { id: string; code: string; name: string; monthlyRate: number; stops: string[] };
type Dashboard = { salesRevenue: number; salesCount: number; openCateringOrders: number; activeShuttleSubscriptions: number; outstandingInvoices: number; lowStock: { id: string; name: string; sku: string; stock: number; reorderLevel: number }[] };
type QueryList<T> = { data: T[] };


const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const money = (value: number) => rupiah.format(value ?? 0);
const err = (cause: unknown) => cause instanceof ApiError ? cause.message : "Layanan tidak dapat diproses. Coba lagi.";
const formValue = (form: FormData, name: string) => String(form.get(name) ?? "");

function useGet<T>(key: string, path: string, session: Session) {
  return useQuery({ queryKey: protectedQueryKey(key, session), queryFn: ({ signal }) => api<T>(path, { signal }) });
}

function Page({ title, subtitle, children, action }: { title: string; subtitle: string; children: ReactNode; action?: ReactNode }) {
  return <section className="page"><header className="page-header"><div><p className="eyebrow">{new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long" })}</p><h1>{title}</h1><p>{subtitle}</p></div>{action}</header>{children}</section>;
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) { return <section className={`card ${className}`}>{children}</section>; }
function Message({ children }: { children: ReactNode }) { return <p className="form-message">{children}</p>; }
function Load({ loading, children }: { loading: boolean; children: ReactNode }) { return loading ? <Card><p className="muted">Memuat data…</p></Card> : <>{children}</>; }

export function DashboardPage({ session }: { session: Session }) {
  const dashboard = useGet<Dashboard>("dashboard", "/dashboard", session);
  const data = dashboard.data;
  if (dashboard.isError) return <Page title="Ringkasan bisnis" subtitle={`Workspace ${session.tenant.name}.`}><Card><p role="alert">Ringkasan belum dapat dimuat. Angka bisnis belum tersedia.</p><button type="button" className="secondary" onClick={() => void dashboard.refetch()} disabled={dashboard.isFetching}>Muat ulang ringkasan</button></Card></Page>;
  return <Page title="Ringkasan bisnis" subtitle={`Selamat datang di ${session.tenant.name}.`}>
    <Load loading={dashboard.isLoading}><div className="metrics">
      <Metric label="Penjualan tercatat" value={money(data?.salesRevenue ?? 0)} note={`${data?.salesCount ?? 0} transaksi`} />
      <Metric label="Tagihan berjalan" value={money(data?.outstandingInvoices ?? 0)} note="Invoice belum dibayar" tone="amber" />
      <Metric label="Langganan shuttle" value={String(data?.activeShuttleSubscriptions ?? 0)} note="Sedang aktif" tone="blue" />
      <Metric label="Pesanan catering" value={String(data?.openCateringOrders ?? 0)} note="Perlu dipersiapkan" tone="violet" />
    </div>
    <div className="grid-two"><Card><div className="card-heading"><div><h2>Stok perlu perhatian</h2><p>Produk pada atau di bawah batas pemesanan ulang.</p></div><AlertTriangle size={20} /></div>{data?.lowStock.length ? <div className="list">{data.lowStock.map((item) => <div key={item.id} className="list-row"><div><strong>{item.name}</strong><small>{item.sku}</small></div><span className="danger-badge">{item.stock} / min {item.reorderLevel}</span></div>)}</div> : <Empty label="Tidak ada stok rendah saat ini." />}</Card>
    <Card className="insight"><Sparkles size={24} /><h2>Data bersih, keputusan lebih cepat</h2><p>Gunakan modul masing-masing untuk memasukkan transaksi. Dashboard data science membaca data operasional tanpa menyalin data sensitif ke layanan AI.</p><a href="http://localhost:8501" target="_blank" rel="noreferrer">Buka dashboard analitik <ArrowUpRight size={16} /></a></Card></div><DemandForecast activeSubscriptions={data?.activeShuttleSubscriptions ?? 0} /><ActivityInsightsCard key={JSON.stringify([session.tenant.id, session.user.id, session.user.role])} session={session} /></Load>
  </Page>;
}
function Metric({ label, value, note, tone = "green" }: { label: string; value: string; note: string; tone?: string }) { return <Card className={`metric ${tone}`}><p>{label}</p><strong>{value}</strong><small>{note}</small></Card>; }
function Empty({ label }: { label: string }) { return <p className="empty">{label}</p>; }

export { MasterDataPage } from "./master-data-page";

export function PosPage({ session }: { session: Session }) {
  const client = useQueryClient(); const products = useGet<QueryList<Product>>("products", "/products", session);
  const [cart, setCart] = useState<Record<string, number>>({}); const [notice, setNotice] = useState("");
  const checkout = useMutation({ mutationFn: (items: { productId: string; quantity: number }[]) => api("/sales", { method: "POST", body: JSON.stringify({ paymentMethod: "CASH", items }) }), onSuccess: () => { setCart({}); setNotice("Transaksi berhasil disimpan dan stok telah diperbarui."); void client.invalidateQueries({ queryKey: protectedQueryPrefix("products") }); }, onError: (cause) => setNotice(err(cause)) });
  const createProduct = useMutation({ mutationFn: (body: unknown) => api("/products", { method: "POST", body: JSON.stringify(body) }), onSuccess: () => { setNotice("Produk berhasil ditambahkan."); void client.invalidateQueries({ queryKey: protectedQueryPrefix("products") }); }, onError: (cause) => setNotice(err(cause)) });
  const list = products.data?.data ?? []; const lines = list.filter((product) => cart[product.id]); const total = lines.reduce((sum, item) => sum + item.unitPrice * (cart[item.id] ?? 0), 0);
  return <Page title="SO Store" subtitle="POS dan persediaan pada satu alur transaksi."><div className="grid-two wide-left"><Card><div className="card-heading"><div><h2>Kasir</h2><p>Pilih produk, lalu selesaikan transaksi tunai.</p></div><Store size={20} /></div><Load loading={products.isLoading}>{list.length ? <div className="product-grid">{list.map((product) => <button key={product.id} className={`product ${cart[product.id] ? "selected" : ""}`} disabled={product.stock < 1} onClick={() => setCart((old) => ({ ...old, [product.id]: Math.min((old[product.id] ?? 0) + 1, product.stock) }))}><strong>{product.name}</strong><small>{product.sku} · Stok {product.stock}</small><span>{money(product.unitPrice)}</span></button>)}</div> : <Empty label="Belum ada produk. Tambahkan produk di panel kanan." />}</Load></Card><Card><h2>Keranjang</h2>{lines.length ? <div className="list">{lines.map((item) => <div className="list-row" key={item.id}><div><strong>{item.name}</strong><small>{money(item.unitPrice)} × {cart[item.id]}</small></div><div className="quantity"><button onClick={() => setCart((old) => ({ ...old, [item.id]: Math.max(0, (old[item.id] ?? 1) - 1) }))}>−</button><strong>{cart[item.id]}</strong><button onClick={() => setCart((old) => ({ ...old, [item.id]: Math.min(item.stock, (old[item.id] ?? 0) + 1) }))}>+</button></div></div>)}</div> : <Empty label="Pilih produk untuk memulai transaksi." />}<div className="total"><span>Total</span><strong>{money(total)}</strong></div><button className="primary" disabled={!lines.length || checkout.isPending} onClick={() => checkout.mutate(lines.map((item) => ({ productId: item.id, quantity: cart[item.id] ?? 0 })))}>{checkout.isPending ? "Menyimpan…" : "Selesaikan transaksi"}</button>{notice && <Message>{notice}</Message>}</Card></div>
    <Card><div className="card-heading"><div><h2>Tambah produk</h2><p>Produk baru akan tersimpan persisten pada katalog.</p></div><PackagePlus size={20} /></div><form className="inline-form" onSubmit={(event) => { event.preventDefault(); const f = new FormData(event.currentTarget); createProduct.mutate({ sku: formValue(f, "sku"), name: formValue(f, "name"), unitPrice: Number(f.get("price")), reorderLevel: Number(f.get("reorder")), initialStock: Number(f.get("stock")) }); event.currentTarget.reset(); }}><input name="sku" required placeholder="SKU"/><input name="name" required placeholder="Nama produk"/><input name="price" required type="number" min="1" placeholder="Harga"/><input name="stock" required type="number" min="0" placeholder="Stok awal"/><input name="reorder" required type="number" min="0" placeholder="Batas stok"/><button className="secondary"><Plus size={16}/>Tambah</button></form></Card>
  </Page>;
}

export function LegacyShuttleFoundationPage({ session }: { session: Session }) {
  const client = useQueryClient(); const routes = useGet<QueryList<Route>>("routes", "/shuttle/routes", session); const members = useGet<QueryList<Member>>("members", "/members", session); const [notice, setNotice] = useState("");
  const createRoute = useMutation({ mutationFn: (body: unknown) => api("/shuttle/routes", { method: "POST", body: JSON.stringify(body) }), onSuccess: () => { setNotice("Rute dibuat."); void client.invalidateQueries({ queryKey: protectedQueryPrefix("routes") }); }, onError: (cause) => setNotice(err(cause)) });
  const createSubscription = useMutation({ mutationFn: (body: unknown) => api("/shuttle/subscriptions", { method: "POST", body: JSON.stringify(body) }), onSuccess: () => setNotice("Langganan shuttle aktif."), onError: (cause) => setNotice(err(cause)) });
  return <Page title="Shuttle" subtitle="Rute, langganan, penagihan, dan pembayaran terhubung."><div className="grid-two"><Card><h2>Rute aktif</h2><Load loading={routes.isLoading}>{routes.data?.data.length ? <div className="list">{routes.data.data.map((route) => <div className="list-row" key={route.id}><div><strong>{route.name}</strong><small>{route.code} · {route.stops.join(" → ")}</small></div><span>{money(route.monthlyRate)}/bln</span></div>)}</div> : <Empty label="Belum ada rute." />}</Load></Card><Card><h2>Langganan baru</h2><form className="stack-form" onSubmit={(event) => { event.preventDefault(); const f = new FormData(event.currentTarget); createSubscription.mutate({ memberId: formValue(f, "memberId"), routeId: formValue(f, "routeId"), startDate: formValue(f, "startDate") }); }}><select name="memberId" required defaultValue=""><option value="" disabled>Pilih anggota</option>{members.data?.data.map((member) => <option key={member.id} value={member.id}>{member.memberNo} — {member.name}</option>)}</select><select name="routeId" required defaultValue=""><option value="" disabled>Pilih rute</option>{routes.data?.data.map((route) => <option key={route.id} value={route.id}>{route.name}</option>)}</select><input name="startDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} /><button className="primary" disabled={createSubscription.isPending}>Aktifkan langganan</button></form>{notice && <Message>{notice}</Message>}</Card></div><Card><h2>Tambah rute</h2><form className="inline-form" onSubmit={(event) => { event.preventDefault(); const f = new FormData(event.currentTarget); createRoute.mutate({ code: formValue(f, "code"), name: formValue(f, "name"), monthlyRate: Number(f.get("rate")), stops: formValue(f, "stops").split(",").map((item) => item.trim()).filter(Boolean) }); event.currentTarget.reset(); }}><input name="code" required placeholder="Kode rute"/><input name="name" required placeholder="Nama rute"/><input name="stops" required placeholder="Halte 1, Halte 2, Sekolah"/><input name="rate" type="number" min="1" required placeholder="Tarif bulanan"/><button className="secondary">Simpan rute</button></form></Card></Page>;
}

export { ShuttlePage } from "./shuttle-page";

export function CateringPage({ session }: { session: Session }) {
  return <><CateringFeePage key={JSON.stringify([session.tenant.id, session.user.id, session.user.role])} session={session} /><details className="page"><summary>Pesanan langsung lama (bukan invoice fee vendor)</summary><LegacyCateringOrdersPage session={session} /></details></>;
}

export function LegacyCateringOrdersPage({ session }: { session: Session }) {
  const client = useQueryClient(); const orders = useGet<QueryList<{ id: string; orderNo: string; customerName: string; deliveryAt: string; total: number; status: string }>>("orders", "/catering/orders", session); const [notice, setNotice] = useState("");
  const create = useMutation({ mutationFn: (body: unknown) => api("/catering/orders", { method: "POST", body: JSON.stringify(body) }), onSuccess: () => { setNotice("Pesanan catering dikonfirmasi."); void client.invalidateQueries({ queryKey: protectedQueryPrefix("orders") }); }, onError: (cause) => setNotice(err(cause)) });
  return <Page title="Catering" subtitle="Pesanan dibuat, dipersiapkan, dan dilacak dalam satu daftar."><div className="grid-two"><Card><h2>Pesanan terjadwal</h2><Load loading={orders.isLoading}>{orders.data?.data.length ? <div className="list">{orders.data.data.map((order) => <div className="list-row" key={order.id}><div><strong>{order.customerName}</strong><small>{order.orderNo} · {new Date(order.deliveryAt).toLocaleString("id-ID")}</small></div><div><span className="status">{order.status}</span><strong>{money(order.total)}</strong></div></div>)}</div> : <Empty label="Belum ada pesanan catering." />}</Load></Card><Card><h2>Buat pesanan</h2><form className="stack-form" onSubmit={(event) => { event.preventDefault(); const f = new FormData(event.currentTarget); const unitPrice = Number(f.get("unitPrice")); create.mutate({ customerName: formValue(f, "customer"), deliveryAt: formValue(f, "deliveryAt"), items: [{ name: formValue(f, "item"), quantity: Number(f.get("quantity")), unitPrice }], notes: formValue(f, "notes") }); event.currentTarget.reset(); }}><input name="customer" required placeholder="Nama pelanggan"/><input name="deliveryAt" required type="datetime-local"/><input name="item" required placeholder="Menu / paket"/><div className="form-pair"><input name="quantity" required type="number" min="1" placeholder="Jumlah"/><input name="unitPrice" required type="number" min="1" placeholder="Harga per unit"/></div><textarea name="notes" placeholder="Catatan pesanan"/><button className="primary" disabled={create.isPending}>Konfirmasi pesanan</button></form>{notice && <Message>{notice}</Message>}</Card></div></Page>;
}

export function FundingPage({ session }: { session: Session }) {
  return <FundingManagementPage key={JSON.stringify([session.tenant.id, session.user.id, session.user.role])} session={session} />;
}

export function FinancingPage({ session }: { session: Session }) {
  return <FinancingManagementPage key={JSON.stringify([session.tenant.id, session.user.id, session.user.role])} session={session} />;
}

export function PurchasingPage({ session }: { session: Session }) {
  const client = useQueryClient(); const requests = useGet<QueryList<{ id: string; requestNo: string; supplier?: string; description: string; amount: number; status: string }>>("purchasing", "/purchasing/requests", session); const [notice, setNotice] = useState("");
  const create = useMutation({ mutationFn: (body: unknown) => api("/purchasing/requests", { method: "POST", body: JSON.stringify(body) }), onSuccess: () => { setNotice("Permintaan pembelian dibuat."); void client.invalidateQueries({ queryKey: protectedQueryPrefix("purchasing") }); }, onError: (cause) => setNotice(err(cause)) });
  return <Page title="Purchasing" subtitle="Ekstensi procurement untuk kebutuhan stok dan operasional."><div className="grid-two"><Card><h2>Permintaan pembelian</h2><Load loading={requests.isLoading}>{requests.data?.data.length ? <div className="list">{requests.data.data.map((item) => <div key={item.id} className="list-row"><div><strong>{item.requestNo}</strong><small>{item.supplier ?? "Belum ada supplier"} · {item.description}</small></div><div><span className="status">{item.status}</span><strong>{money(item.amount)}</strong></div></div>)}</div> : <Empty label="Belum ada permintaan pembelian." />}</Load></Card><Card><h2>Permintaan baru</h2><form className="stack-form" onSubmit={(event) => { event.preventDefault(); const f = new FormData(event.currentTarget); create.mutate({ supplier: formValue(f, "supplier") || undefined, description: formValue(f, "description"), amount: Number(f.get("amount")) }); event.currentTarget.reset(); }}><input name="supplier" placeholder="Supplier (opsional)"/><textarea name="description" required minLength={8} placeholder="Kebutuhan pembelian"/><input name="amount" required type="number" min="1" placeholder="Estimasi nilai"/><button className="primary" disabled={create.isPending}>Kirim permintaan</button></form>{notice && <Message>{notice}</Message>}</Card></div></Page>;
}

export function AssistantPage({ session }: { session: Session }) {
  const client = useQueryClient(); const docs = useGet<QueryList<{ id: string; title: string; source?: string }>>("knowledge", "/knowledge-documents", session); const [question, setQuestion] = useState(""); const [answer, setAnswer] = useState(""); const [notice, setNotice] = useState("");
  const chat = useMutation({ mutationFn: () => api<{ answer: string; sources: string[]; intent?: string; retrievalMode: string }>("/assistant/chat", { method: "POST", body: JSON.stringify({ question }) }), onSuccess: (data) => { setAnswer(data.answer); setNotice(`Mode: ${data.retrievalMode}${data.intent ? ` · intent ${data.intent}` : ""}`); }, onError: (cause) => setNotice(err(cause)) });
  const addDoc = useMutation({ mutationFn: (body: unknown) => api("/knowledge-documents", { method: "POST", body: JSON.stringify(body) }), onSuccess: () => { setNotice("Dokumen pengetahuan tersimpan."); void client.invalidateQueries({ queryKey: protectedQueryPrefix("knowledge") }); }, onError: (cause) => setNotice(err(cause)) });
  const canAsk = useMemo(() => question.trim().length >= 3 && !chat.isPending, [question, chat.isPending]);
  return <Page title="Asisten pengetahuan" subtitle="Chatbot RAG dan generative AI berjalan lewat backend, bukan langsung dari browser."><div className="grid-two"><Card className="assistant"><div className="card-heading"><div><h2>Tanya NOVO</h2><p>Jawaban dibatasi pada dokumen operasional yang Anda kelola.</p></div><Bot size={20}/></div><textarea value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Contoh: bagaimana prosedur pembayaran shuttle?"/><button className="primary" disabled={!canAsk} onClick={() => chat.mutate()}><Send size={16}/>{chat.isPending ? "Mencari…" : "Kirim pertanyaan"}</button>{answer && <div className="answer"><CheckCircle2 size={18}/><p>{answer}</p></div>}{notice && <Message>{notice}</Message>}</Card><Card><h2>Basis pengetahuan</h2><Load loading={docs.isLoading}>{docs.data?.data.length ? <div className="list">{docs.data.data.map((doc) => <div className="list-row" key={doc.id}><div><strong>{doc.title}</strong><small>{doc.source ?? "Dokumen internal"}</small></div></div>)}</div> : <Empty label="Tambahkan dokumen agar chatbot memiliki konteks." />}</Load></Card></div><Card><h2>Tambah dokumen pengetahuan</h2><form className="stack-form" onSubmit={(event) => { event.preventDefault(); const f = new FormData(event.currentTarget); addDoc.mutate({ title: formValue(f, "title"), content: formValue(f, "content"), source: formValue(f, "source") || undefined }); event.currentTarget.reset(); }}><input name="title" required placeholder="Judul dokumen"/><textarea name="content" required minLength={30} placeholder="Isi kebijakan, layanan, atau FAQ operasional"/><input name="source" type="url" placeholder="Tautan sumber (opsional)"/><button className="secondary" disabled={addDoc.isPending}><Plus size={16}/>Tambahkan ke basis pengetahuan</button></form></Card></Page>;
}
function DemandForecast({ activeSubscriptions }: { activeSubscriptions: number }) {
  const [prediction, setPrediction] = useState("");
  const [message, setMessage] = useState("");
  const forecast = useMutation({ mutationFn: () => api<{ predicted_daily_demand: number; caveat: string }>("/analytics/demand-forecast", { method: "POST", body: JSON.stringify({ day_of_week: new Date().getDay(), month: new Date().getMonth() + 1, active_subscriptions: activeSubscriptions, promotion: 0 }) }), onSuccess: (data) => { setPrediction(`${data.predicted_daily_demand} unit proxy/hari`); setMessage(data.caveat); }, onError: (cause) => setMessage(err(cause)) });
  return <Card className="forecast"><div><h2>Proyeksi demand shuttle</h2><p>Eksplorasi kapasitas berbasis model pengembangan, bukan keputusan otomatis.</p></div><strong>{prediction || "Belum dihitung"}</strong><button className="secondary" disabled={forecast.isPending} onClick={() => forecast.mutate()}>{forecast.isPending ? "Menghitung…" : "Hitung proyeksi"}</button>{message && <Message>{message}</Message>}</Card>;
}
