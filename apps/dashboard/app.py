from __future__ import annotations

from io import BytesIO
from datetime import timedelta
from decimal import Decimal, ROUND_HALF_UP

from transaction_pipeline import CSVValidationError, FIELDS, Transaction, load_transactions, reconcile

import altair as alt
import numpy as np
import pandas as pd
import streamlit as st

st.set_page_config(page_title="NOVO Business Dashboard", page_icon="N", layout="wide")

REQUIRED_COLUMNS = {"occurred_at", "product_name", "category", "quantity", "total"}

@st.cache_data
def synthetic_transactions() -> pd.DataFrame:
    """Explicitly synthetic records for local development and UI validation."""
    rng = np.random.default_rng(42)
    dates = pd.date_range(end=pd.Timestamp("2026-11-01", tz="Asia/Jakarta"), periods=90, freq="D")
    rows = []
    products = [("Snack Box Demo", "Makanan", 15000), ("Air Mineral", "Minuman", 5000), ("Buku Tulis", "ATK", 7000)]
    for day in dates:
        for product, category, price in products:
            for _ in range(int(rng.integers(0, 6))):
                quantity = int(rng.integers(1, 5))
                rows.append({"occurred_at": day + timedelta(hours=int(rng.integers(7, 17))), "product_name": product, "category": category, "quantity": quantity, "total": quantity * price})
    return pd.DataFrame(rows)

def format_idr(value: Decimal) -> str:
    """Dashboard presentation only: whole IDR or two decimals when fractional."""
    if not value.is_finite():
        raise ValueError("INVALID_DISPLAY_AMOUNT")
    rounded = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if rounded == 0:
        rounded = abs(rounded)
    digits = 0 if rounded == rounded.to_integral_value() else 2
    return "Rp" + format(rounded, f",.{digits}f").translate(str.maketrans({",": ".", ".": ","}))


def money_chart(rows: list[dict], key: str, *, daily: bool):
    """Only mark positions use binary64; exact IDR strings remain in tooltips."""
    chart_rows = [{key: row[key], "chart_total": float(Decimal(row["total"])),
                   "exact_idr": format_idr(Decimal(row["total"]))} for row in rows]
    chart = alt.Chart(alt.Data(values=chart_rows))
    order = [row[key] for row in sorted(rows, key=lambda row: (-Decimal(row["total"]), row[key]))]
    x = alt.X(f"{key}:T", title="Tanggal (WIB)", scale=alt.Scale(type="utc"),
              axis=alt.Axis(format="%d/%m/%Y")) if daily else alt.X(f"{key}:N", title="Kategori", sort=order)
    return (chart.mark_line() if daily else chart.mark_bar()).encode(
        x=x, y=alt.Y("chart_total:Q", title="Revenue (IDR)", scale=alt.Scale(zero=True)),
        tooltip=[alt.Tooltip(f"{key}:N", title="Tanggal (WIB)" if daily else "Kategori"),
                 alt.Tooltip("exact_idr:N", title="Revenue (eksak)")])


def load_csv(uploaded: BytesIO) -> pd.DataFrame:
    loaded = load_transactions(uploaded.getvalue())
    frame = pd.DataFrame([
        {"occurred_at": row.occurred_at, "product_name": row.product_name, "category": row.category,
         "quantity": row.quantity, "total": row.total} for row in loaded.rows
    ], columns=list(FIELDS))
    frame["occurred_at"] = pd.to_datetime(frame["occurred_at"], utc=True).dt.tz_convert("Asia/Jakarta")
    frame.attrs["quality"] = loaded.quality
    return frame


def dashboard_summary(frame: pd.DataFrame, start, end_exclusive) -> dict:
    rows = tuple(Transaction(row.occurred_at.to_pydatetime(), str(row.product_name), str(row.category),
                             int(row.quantity), Decimal(str(row.total))) for row in frame.itertuples(index=False))
    return reconcile(rows, start, end_exclusive)

st.title("Dashboard operasi NOVO")
st.caption("Untuk pemantauan transaksi toko. Data yang ditampilkan mengikuti sumber yang dipilih, bukan data sekolah nyata.")

with st.sidebar:
    st.header("Sumber data")
    source = st.radio("Pilih sumber", ["Demo sintetis", "Unggah CSV"], label_visibility="collapsed")
    uploaded = st.file_uploader("CSV transaksi", type="csv", help="Kolom: occurred_at, product_name, category, quantity, total") if source == "Unggah CSV" else None
    st.divider()
    st.caption("Definisi: revenue = jumlah total transaksi setelah filter. Average basket = revenue dibagi jumlah baris transaksi, bukan jumlah pelanggan unik.")

if source == "Demo sintetis":
    records = synthetic_transactions()
    st.info("Mode demo sintetis tetap: 2026-08-04 sampai 2026-11-01 (WIB). Jangan gunakan angka ini untuk keputusan bisnis nyata.")
elif uploaded is None:
    st.warning("Unggah CSV untuk mulai menganalisis data operasional.")
    st.stop()
else:
    try:
        records = load_csv(uploaded)
    except ValueError as error:
        message = str(error)
        if isinstance(error, CSVValidationError):
            details = "\n".join(f"Baris {issue['record']}: {issue['code']}" for issue in error.issues[:20])
            message = f"{message}\n{details}"
        st.error(message)
        st.stop()
    quality = records.attrs["quality"]
    st.caption(f"Kualitas CSV: {quality['accepted_rows']} diterima, {quality['rejected_rows']} ditolak; timezone Asia/Jakarta.")
    if quality["duplicate_rows"]:
        st.warning(f"{quality['duplicate_rows']} baris identik dipertahankan; lima kolom CSV tidak membuktikan identitas transaksi.")

if records.empty:
    st.warning("Sumber data tidak memiliki baris transaksi yang dapat dianalisis.")
    st.stop()

min_date, max_date = records["occurred_at"].dt.date.min(), records["occurred_at"].dt.date.max()
left, right = st.columns([1, 1])
with left:
    selected_dates = st.date_input("Rentang tanggal", value=(min_date, max_date), min_value=min_date, max_value=max_date)
with right:
    categories = sorted(records["category"].dropna().unique().tolist())
    selected_categories = st.multiselect("Kategori", categories, default=categories)

if isinstance(selected_dates, tuple) and len(selected_dates) == 2:
    start_date, end_date = selected_dates
else:
    start_date = end_date = selected_dates
filtered = records[(records["occurred_at"].dt.date >= start_date) & (records["occurred_at"].dt.date <= end_date) & (records["category"].isin(selected_categories))].copy()

if filtered.empty:
    st.warning("Tidak ada transaksi pada filter tersebut. Ubah rentang tanggal atau kategori.")
    st.stop()

summary = dashboard_summary(filtered, start_date, end_date + timedelta(days=1))
revenue = Decimal(summary["revenue"])
transactions = summary["row_count"]
quantity = summary["quantity"]
avg_basket = Decimal(summary["average_row_value"])
m1, m2, m3, m4 = st.columns(4)
m1.metric("Revenue", format_idr(revenue))
m2.metric("Baris transaksi", f"{transactions:,}".replace(",", "."))
m3.metric("Unit terjual", f"{quantity:,}".replace(",", "."))
m4.metric("Rata-rata basket", format_idr(avg_basket))

st.subheader("Trend revenue harian")
st.caption("Posisi grafik memakai pendekatan numerik; tooltip menampilkan IDR eksak. Tanggal tanpa data tidak diisi nol.")
st.altair_chart(money_chart(summary["daily"], "date", daily=True), width="stretch")

chart_col, table_col = st.columns([1.1, .9])
with chart_col:
    st.subheader("Revenue menurut kategori")
    st.altair_chart(money_chart(summary["categories"], "category", daily=False), width="stretch")
with table_col:
    st.subheader("Produk dengan revenue tertinggi")
    by_product = filtered.groupby(["product_name", "category"], as_index=False).agg(revenue=("total", "sum"), units=("quantity", "sum")).sort_values("revenue", ascending=False).head(10)
    by_product["revenue"] = by_product["revenue"].map(lambda value: format_idr(Decimal(str(value))))
    st.dataframe(by_product, use_container_width=True, hide_index=True, column_config={"revenue": st.column_config.TextColumn("Revenue (IDR)"), "units": st.column_config.NumberColumn("Unit")})

with st.expander("Data setelah filter"):
    st.dataframe(filtered.sort_values("occurred_at", ascending=False), use_container_width=True, hide_index=True)
    st.download_button("Unduh data terfilter", filtered.to_csv(index=False).encode("utf-8"), file_name="novo-transaksi-terfilter.csv", mime="text/csv")
