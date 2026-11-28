# Dashboard data dictionary

| Field | Type | Definition |
| --- | --- | --- |
| `occurred_at` | datetime | Waktu transaksi terjadi, used for date filtering. |
| `product_name` | string | Nama produk seperti dicatat pada transaksi. |
| `category` | string | Kategori produk untuk breakdown dashboard. |
| `quantity` | integer | Jumlah unit pada baris transaksi. Must be non-negative. |
| `total` | decimal IDR | Nilai total baris transaksi. Must be non-negative. |

The Streamlit dashboard accepts a CSV using exactly these required fields. Synthetic records are clearly labelled and serve only as a development/demo dataset. They must not be reported as school or customer observations.


## Proposed dashboard-transactions-v1 (CP2-DS1)

CSV is UTF-8 (optional BOM), exactly the five named columns; column order may vary.
Maximum2MiB/10,000 records; these are reviewed technical demo bounds, not business policy.
occurred_at requires an ISO timestamp with Z or explicit offset; display/filter uses Asia/Jakarta.
product_name/category are nonempty trimmed labels up to160 characters, without control characters.
quantity is a nonnegative integer up to1,000,000,000; total is a nonnegative IDR decimal
up to1,000,000,000,000.00, with at most2 decimal places. No float/NaN/Infinity/exponent input.
Invalid rows reject the entire input: row/code diagnostics only, accepted_rows=0, no silent drop.
Identical normalized rows are retained and counted as duplicate warnings; no transaction ID means
there is no authority to delete a repeated financial row. Zero rows is valid but produces empty UI.

Pure summary uses half-open WIB [from,to_exclusive), exact Decimal totals, stable sorted groups,
and JSON-safe2-decimal strings; average_row_value uses half-up2-decimal rounding and is NOT an
average receipt/customer basket. Daily/category/all-product totals must equal selected revenue.
Dashboard presentation preserves integral IDR as whole Rupiah and fractional amounts with two digits
using Decimal ROUND_HALF_UP. Exact summary/exports remain authoritative; no transaction totals change.
Charts use explicit quantitative money positions converted to binary64 only in chart-local rows;
exact Decimal-formatted tooltip strings remain available. Chart geometry is approximate, especially
near the1e16 aggregate bound, and must not be used for cent-level reconciliation. Missing days are
not zero-filled; date axes preserve WIB day labels using a UTC temporal scale. Category ranking uses
exact Decimal amounts, including ties broken by category label. CSV provenance is USER_CSV_UNVERIFIED, never proof that a file is synthetic or consented.
Only synthetic inputs are authorized for CP2-DS1. No network, DB, provider or model is invoked.
Synthetic demo uses seed42 and fixed90-day WIB range2026-08-04 through2026-11-01. Reproducibility
is tied to the reviewed environment; replay uploaded input bytes/hash for CSV reproducibility.
Final F4 artifacts and frozen evaluation remain untouched.
