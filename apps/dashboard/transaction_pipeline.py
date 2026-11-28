"""PROPOSED offline dashboard contract v1. No database, network, ML or file writes."""
from __future__ import annotations

import csv
import hashlib
import io
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP, localcontext

FIELDS = ("occurred_at", "product_name", "category", "quantity", "total")
WIB = timezone(timedelta(hours=7))
MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 10_000
MAX_QUANTITY = 1_000_000_000
MAX_TOTAL = Decimal("1000000000000.00")


@dataclass(frozen=True)
class Transaction:
    occurred_at: datetime
    product_name: str
    category: str
    quantity: int
    total: Decimal


@dataclass(frozen=True)
class Loaded:
    rows: tuple[Transaction, ...]
    quality: dict


class CSVValidationError(ValueError):
    def __init__(self, code: str, issues: tuple[dict, ...] = (), input_rows: int | None = None):
        self.code = code
        self.issues = issues  # row/code only; never echo raw cells or CSV content.
        self.quality = {"input_rows": input_rows, "invalid_rows": len(issues), "accepted_rows": 0,
                        "status": "REJECTED_ALL", "code": code}
        super().__init__(f"CSV ditolak: {code}; baris bermasalah: {len(issues)}. Tidak ada baris dipakai.")


def _text(value: str) -> str:
    value = value.strip()
    if not value or len(value) > 160 or any(ord(c) < 32 for c in value):
        raise ValueError("INVALID_LABEL")
    return value


def _row(values: list[str]) -> Transaction:
    stamp, product, category, quantity, total = values
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})", stamp.strip()):
        raise ValueError("INVALID_TIMESTAMP")
    try:
        at = datetime.fromisoformat(stamp.strip().replace("Z", "+00:00")).astimezone(timezone.utc)
    except (ValueError, OverflowError):
        raise ValueError("INVALID_TIMESTAMP") from None
    quantity, total = quantity.strip(), total.strip()
    if not re.fullmatch(r"\d{1,10}", quantity) or int(quantity) > MAX_QUANTITY:
        raise ValueError("INVALID_QUANTITY")
    if not re.fullmatch(r"\d{1,13}(?:\.\d{1,2})?", total) or Decimal(total) > MAX_TOTAL:
        raise ValueError("INVALID_TOTAL")
    return Transaction(at, _text(product), _text(category), int(quantity), Decimal(total))


def load_transactions(data: bytes) -> Loaded:
    """All-or-nothing import. Duplicates retained: five fields cannot prove identity."""
    if not isinstance(data, bytes) or len(data) > MAX_BYTES:
        raise CSVValidationError("INVALID_SIZE")
    try:
        text = data.decode("utf-8-sig", errors="strict")
        reader = csv.reader(io.StringIO(text, newline=""), strict=True)
        header = next(reader)
    except (UnicodeError, csv.Error, StopIteration):
        raise CSVValidationError("INVALID_CSV") from None
    if len(header) != len(FIELDS) or len(set(header)) != len(FIELDS) or set(header) != set(FIELDS):
        raise CSVValidationError("INVALID_COLUMNS")
    order = [header.index(field) for field in FIELDS]
    rows, issues = [], []
    count = 0
    try:
        for count, cells in enumerate(reader, 1):
            if count > MAX_ROWS:
                raise CSVValidationError("TOO_MANY_ROWS")
            if len(cells) != len(FIELDS):
                issues.append({"record": count, "code": "INVALID_WIDTH"})
                continue
            try:
                rows.append(_row([cells[i] for i in order]))
            except ValueError as error:
                issues.append({"record": count, "code": str(error)})
    except csv.Error:
        raise CSVValidationError("INVALID_CSV") from None
    if issues:
        raise CSVValidationError("INVALID_ROWS", tuple(issues), count)
    repeats = sum(n - 1 for n in Counter(rows).values())
    return Loaded(tuple(rows), {"contract": "dashboard-transactions-v1", "sha256": hashlib.sha256(data).hexdigest(),
        "input_rows": count, "accepted_rows": count, "rejected_rows": 0, "duplicate_rows": repeats,
        "duplicate_policy": "RETAIN_AND_WARN", "timezone": "Asia/Jakarta", "source": "USER_CSV_UNVERIFIED"})


def reconcile(rows: tuple[Transaction, ...], start: date, end_exclusive: date,
              categories: tuple[str, ...] | None = None) -> dict:
    """Pure half-open WIB filter and exact Decimal reconciliation; JSON-safe totals."""
    if type(start) is not date or type(end_exclusive) is not date or end_exclusive <= start:
        raise ValueError("INVALID_RANGE")
    start_at, end_at = (datetime.combine(d, time.min, WIB) for d in (start, end_exclusive))
    selected = tuple(row for row in rows if start_at <= row.occurred_at < end_at and (categories is None or row.category in categories))
    with localcontext() as context:
        context.prec = 40
        revenue = sum((r.total for r in selected), Decimal(0))
        daily, by_category, by_product = defaultdict(Decimal), defaultdict(Decimal), defaultdict(Decimal)
        for row in selected:
            daily[row.occurred_at.astimezone(WIB).date().isoformat()] += row.total
            by_category[row.category] += row.total
            by_product[(row.product_name, row.category)] += row.total
        if not revenue == sum(daily.values(), Decimal(0)) == sum(by_category.values(), Decimal(0)) == sum(by_product.values(), Decimal(0)):
            raise ValueError("RECONCILIATION_FAILED")
        amount = lambda n: format(n.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), "f")
        return {"contract": "dashboard-summary-v1", "from": start.isoformat(), "to_exclusive": end_exclusive.isoformat(),
            "timezone": "Asia/Jakarta", "row_count": len(selected), "quantity": sum(r.quantity for r in selected),
            "revenue": amount(revenue), "average_row_value": amount(revenue / len(selected)) if selected else "0.00",
            "daily": [{"date": key, "total": amount(value)} for key, value in sorted(daily.items())],
            "categories": [{"category": key, "total": amount(value)} for key, value in sorted(by_category.items())],
            "products": [{"product_name": key[0], "category": key[1], "total": amount(value)} for key, value in sorted(by_product.items())],
            "reconciled": True}
