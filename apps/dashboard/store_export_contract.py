"""Bounded synthetic Store CSV/sidecar verification. No IO, auth, DB or clock.

Hashes bind bytes to a supplied digest, never authenticate the producer. Source
snapshot/category hashes cannot be rebuilt from a sidecar lacking those inputs.
Public reports deliberately replace product/category labels with opaque keys.
"""
from __future__ import annotations

import csv
import hashlib
import hmac
import io
import json
import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timezone
from decimal import Decimal, DecimalException, localcontext

from transaction_pipeline import CSVValidationError, FIELDS, MAX_BYTES, MAX_ROWS, WIB
from transaction_pipeline import load_transactions, reconcile

MAX_SIDECAR_BYTES = 8 * 1024 * 1024  # Technical parser bound; not a retention policy.
MAX_SAFE_INTEGER = 9_007_199_254_740_991
SOURCE_MAX = Decimal("999999999999.99")
CONTRACT = "store-completed-lines-v1"
TOP_FIELDS = {"contract", "source", "tenantId", "snapshotAt", "exportedAt", "period",
              "currency", "statusPolicy", "categoryPolicy", "categoryVersion",
              "categoryMapSha256", "sourceSnapshotSha256", "csvSha256", "complete",
              "summary", "excluded", "rows"}


@dataclass(frozen=True)
class ExpectedSourceRow:
    record: int
    sale_id: str = field(repr=False)
    item_id: str = field(repr=False)
    product_id: str = field(repr=False)


@dataclass(frozen=True)
class StoreExportContext:
    """Trusted caller's expectations, not values inferred as authority from JSON.

    Optional pins/reference rows strengthen consistency evidence, NOT auth. Without
    reference rows we check only declared mapping structure/count/order/uniqueness.
    """
    tenant_id: str = field(repr=False)
    category_version: str
    expected_period: tuple[str, str] | None = None
    provenance_sha256: str | None = None
    csv_sha256: str | None = None
    source_snapshot_sha256: str | None = None
    category_map_sha256: str | None = None
    expected_csv_bytes: int | None = None
    expected_rows: tuple[ExpectedSourceRow, ...] | None = field(default=None, repr=False)


class _Reject(ValueError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def _require(condition: bool, code: str) -> None:
    if not condition:
        raise _Reject(code)


def _shape(value, keys, code="SIDECAR_SCHEMA_INVALID"):
    _require(type(value) is dict and set(value) == set(keys), code)


def _identifier(value, code="SOURCE_ID_INVALID"):
    _require(type(value) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", value) is not None, code)
    return value


def _digest(value):
    _require(type(value) is str and re.fullmatch(r"[0-9A-F]{64}", value) is not None, "HASH_FORMAT_INVALID")
    return value


def _count(value, limit=MAX_SAFE_INTEGER):
    _require(type(value) is int and 0 <= value <= limit, "COUNT_INVALID")
    return value


def _timestamp(value):
    _require(type(value) is str and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})", value) is not None,
        "TIMESTAMP_INVALID")
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
        _require(result.utcoffset() is not None, "TIMESTAMP_INVALID")
        return result.astimezone(timezone.utc)
    except (ValueError, OverflowError):
        raise _Reject("TIMESTAMP_INVALID") from None


def _day(value):
    _require(type(value) is str and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) is not None, "PERIOD_INVALID")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise _Reject("PERIOD_INVALID") from None


def _pairs(items):
    result = {}
    for key, value in items:
        _require(key not in result, "JSON_DUPLICATE_KEY")
        result[key] = value
    return result


def _integer(value):
    _require(len(value.lstrip("-")) <= 16, "JSON_NUMBER_INVALID")
    result = int(value)
    _require(abs(result) <= MAX_SAFE_INTEGER, "JSON_NUMBER_INVALID")
    return result


def _no_json_float(_value):
    raise _Reject("JSON_NUMBER_INVALID")


def _match(actual, expected, code):
    if expected is not None:
        _require(hmac.compare_digest(_digest(actual), _digest(expected)), code)


def _opaque(parts):
    # This is a public-report label alias, NOT Task1 source/provenance hashing.
    return hashlib.sha256(json.dumps(parts, ensure_ascii=True, separators=(",", ":")).encode("ascii")).hexdigest().upper()


def _amount(value):
    return format(value, ".2f")  # Inputs have <=2 places; no silent rounding needed.


def _validate(csv_bytes, sidecar_bytes, context):
    _require(type(context) is StoreExportContext, "EXPECTED_CONTEXT_REQUIRED")
    _identifier(context.tenant_id, "EXPECTED_TENANT_INVALID")
    _identifier(context.category_version, "EXPECTED_CATEGORY_VERSION_INVALID")
    _require(type(csv_bytes) is bytes and len(csv_bytes) <= MAX_BYTES, "CSV_SIZE_INVALID")
    _require(type(sidecar_bytes) is bytes and len(sidecar_bytes) <= MAX_SIDECAR_BYTES, "SIDECAR_SIZE_INVALID")
    if context.expected_csv_bytes is not None:
        _require(type(context.expected_csv_bytes) is int and 0 <= context.expected_csv_bytes <= MAX_BYTES, "EXPECTED_CSV_SIZE_INVALID")
        _require(len(csv_bytes) == context.expected_csv_bytes, "CSV_BYTE_LENGTH_MISMATCH")
    try:
        doc = json.loads(sidecar_bytes.decode("utf-8", errors="strict"), object_pairs_hook=_pairs,
                         parse_int=_integer, parse_float=_no_json_float, parse_constant=_no_json_float)
    except UnicodeError:
        raise _Reject("SIDECAR_UTF8_INVALID") from None
    except (json.JSONDecodeError, RecursionError):
        raise _Reject("SIDECAR_JSON_INVALID") from None
    _shape(doc, TOP_FIELDS)
    _require(doc["contract"] == CONTRACT, "CONTRACT_UNSUPPORTED")
    _require(doc["source"] == "STORE_SYNTHETIC_FIXTURE", "SOURCE_SCOPE_UNSUPPORTED")
    _require(doc["currency"] == "IDR", "CURRENCY_UNSUPPORTED")
    _require(doc["statusPolicy"] == "CURRENT_COMPLETED_SNAPSHOT_NOT_EVENT_LEDGER", "STATUS_POLICY_UNSUPPORTED")
    _require(doc["categoryPolicy"] == "EXPLICIT_SYNTHETIC_MAPPING", "CATEGORY_POLICY_UNSUPPORTED")
    _require(_identifier(doc["tenantId"]) == context.tenant_id, "TENANT_MISMATCH")
    _require(_identifier(doc["categoryVersion"]) == context.category_version, "CATEGORY_VERSION_MISMATCH")
    _require(doc["complete"] is True, "COMPLETENESS_DECLARATION_REQUIRED")
    snapshot, exported = _timestamp(doc["snapshotAt"]), _timestamp(doc["exportedAt"])
    _require(exported >= snapshot, "EXPORT_BEFORE_SNAPSHOT")
    _shape(doc["period"], {"fromWib", "toExclusiveWib", "timezone"})
    _require(doc["period"]["timezone"] == "Asia/Jakarta", "TIMEZONE_UNSUPPORTED")
    start, end = _day(doc["period"]["fromWib"]), _day(doc["period"]["toExclusiveWib"])
    _require(end > start, "PERIOD_INVALID")
    if context.expected_period is not None:
        _require(type(context.expected_period) is tuple and len(context.expected_period) == 2, "EXPECTED_PERIOD_INVALID")
        _require((start, end) == tuple(_day(v) for v in context.expected_period), "PERIOD_MISMATCH")
    csv_hash = hashlib.sha256(csv_bytes).hexdigest().upper()
    provenance_hash = hashlib.sha256(sidecar_bytes).hexdigest().upper()
    _require(hmac.compare_digest(csv_hash, _digest(doc["csvSha256"])), "CSV_HASH_MISMATCH")
    _digest(doc["sourceSnapshotSha256"])
    _digest(doc["categoryMapSha256"])
    _match(csv_hash, context.csv_sha256, "EXPECTED_CSV_HASH_MISMATCH")
    _match(provenance_hash, context.provenance_sha256, "PROVENANCE_HASH_MISMATCH")
    _match(doc["sourceSnapshotSha256"], context.source_snapshot_sha256, "EXPECTED_SOURCE_HASH_MISMATCH")
    _match(doc["categoryMapSha256"], context.category_map_sha256, "EXPECTED_CATEGORY_HASH_MISMATCH")

    _shape(doc["summary"], {"saleCount", "rowCount", "quantityTotal", "revenue"})
    declared = doc["summary"]
    _count(declared["saleCount"], MAX_ROWS)
    _count(declared["rowCount"], MAX_ROWS)
    _require(type(declared["quantityTotal"]) is str and re.fullmatch(r"(?:0|[1-9]\d{0,6})", declared["quantityTotal"]) is not None,
             "QUANTITY_TOTAL_INVALID")
    _require(type(declared["revenue"]) is str and re.fullmatch(r"(?:0|[1-9]\d{0,16})\.\d{2}", declared["revenue"]) is not None,
             "REVENUE_TOTAL_INVALID")
    _shape(doc["excluded"], {"voidedSaleCount", "outsideWindowSaleCount"})
    for count in doc["excluded"].values():
        _count(count)
    _require(type(doc["rows"]) is list and len(doc["rows"]) <= MAX_ROWS, "MAPPING_INVALID")
    mapping, item_ids, sale_ids = [], set(), set()
    for index, row in enumerate(doc["rows"], 1):
        _shape(row, {"record", "saleId", "itemId", "productId"}, "MAPPING_INVALID")
        _require(type(row["record"]) is int and row["record"] == index, "RECORD_SEQUENCE_INVALID")
        sale_id, item_id, product_id = (_identifier(row[k]) for k in ("saleId", "itemId", "productId"))
        _require(item_id not in item_ids, "DUPLICATE_SOURCE_ITEM")
        item_ids.add(item_id)
        sale_ids.add(sale_id)
        mapping.append(ExpectedSourceRow(index, sale_id, item_id, product_id))
    if context.expected_rows is not None:
        _require(type(context.expected_rows) is tuple and all(type(v) is ExpectedSourceRow for v in context.expected_rows), "EXPECTED_MAPPING_INVALID")
        _require(tuple(mapping) == context.expected_rows, "SOURCE_MAPPING_MISMATCH")

    # Existing loader remains unchanged. Raw oracle below does NOT use its parsed
    # Transaction objects or the producer's declared totals as calculation inputs.
    try:
        loaded = load_transactions(csv_bytes)
    except CSVValidationError:
        raise _Reject("CSV_VALIDATION_FAILED") from None
    _require(csv_bytes.endswith(b"\n"), "STORE_CSV_TRUNCATED")  # Task1 always emits LF.
    try:
        reader = csv.reader(io.StringIO(csv_bytes.decode("utf-8-sig"), newline=""), strict=True)
        _require(tuple(next(reader)) == FIELDS, "STORE_CSV_HEADER_INVALID")
        raw = []
        for row in reader:
            _require(len(raw) < MAX_ROWS, "CSV_TOO_MANY_ROWS")
            _require(len(row) == 5, "CSV_WIDTH_INVALID")
            raw.append(row)
    except (UnicodeError, csv.Error, StopIteration):
        raise _Reject("CSV_PARSE_INVALID") from None
    _require(len(raw) == len(mapping) == declared["rowCount"], "ROW_COUNT_MISMATCH")
    _require(len(sale_ids) == declared["saleCount"], "SALE_COUNT_MISMATCH")
    start_at, end_at = (datetime.combine(d, time.min, WIB) for d in (start, end))
    daily, categories, products = defaultdict(Decimal), defaultdict(Decimal), defaultdict(Decimal)
    category_qty, product_qty = defaultdict(int), defaultdict(int)
    revenue, quantity, previous = Decimal(0), 0, None
    with localcontext() as precision:
        precision.prec = 40
        for values, identity in zip(raw, mapping):
            at_text, product, category, qty_text, total_text = values
            at = _timestamp(at_text.strip())
            _require(start_at <= at < end_at, "ROW_OUTSIDE_WIB_PERIOD")
            _require(at <= snapshot, "ROW_AFTER_SNAPSHOT")
            _require(re.fullmatch(r"\d{1,3}", qty_text) is not None and 1 <= int(qty_text) <= 999, "STORE_QUANTITY_INVALID")
            _require(re.fullmatch(r"\d{1,12}(?:\.\d{1,2})?", total_text) is not None, "STORE_MONEY_INVALID")
            amount = Decimal(total_text)
            _require(0 < amount <= SOURCE_MAX, "STORE_MONEY_INVALID")
            count = int(qty_text)
            product, category = product.strip(), category.strip()
            order = (at, identity.sale_id, identity.item_id)
            _require(previous is None or previous < order, "SOURCE_ROW_ORDER_INVALID")
            previous = order
            revenue += amount
            quantity += count
            daily[at.astimezone(WIB).date().isoformat()] += amount
            categories[category] += amount
            products[(product, category)] += amount
            category_qty[category] += count
            product_qty[(product, category)] += count
        _require(revenue == Decimal(declared["revenue"]), "REVENUE_MISMATCH")
        _require(quantity == int(declared["quantityTotal"]), "QUANTITY_MISMATCH")
        consumer = reconcile(loaded.rows, start, end)
        _require(type(consumer) is dict and consumer.get("contract") == "dashboard-summary-v1"
                 and consumer.get("timezone") == "Asia/Jakarta" and consumer.get("from") == start.isoformat()
                 and consumer.get("to_exclusive") == end.isoformat(), "CONSUMER_CONTRACT_INVALID")
        _require(type(consumer["revenue"]) is str and re.fullmatch(r"\d+\.\d{2}", consumer["revenue"]) is not None
                 and type(consumer["row_count"]) is int and type(consumer["quantity"]) is int, "CONSUMER_CONTRACT_INVALID")
        _require(consumer["row_count"] == len(raw) and consumer["quantity"] == quantity and Decimal(consumer["revenue"]) == revenue,
                 "CONSUMER_TOTAL_MISMATCH")
        _require(consumer["daily"] == [{"date": k, "total": _amount(v)} for k, v in sorted(daily.items())], "CONSUMER_DAY_MISMATCH")
        _require(consumer["categories"] == [{"category": k, "total": _amount(v)} for k, v in sorted(categories.items())], "CONSUMER_CATEGORY_MISMATCH")
        _require(consumer["products"] == [{"product_name": k[0], "category": k[1], "total": _amount(v)} for k, v in sorted(products.items())],
                 "CONSUMER_PRODUCT_MISMATCH")
        _require(all(sum(group.values(), Decimal(0)) == revenue for group in (daily, categories, products)), "GROUP_RECONCILIATION_FAILED")
        # No private identity or raw product/category label escapes public report.
        return {"accepted": True, "status": "SYNTHETIC_CONSISTENCY_VALIDATED", "reason": "OK", "contract": CONTRACT,
                "source": "STORE_SYNTHETIC_FIXTURE", "csvBytes": len(csv_bytes), "sidecarBytes": len(sidecar_bytes),
                "csvSha256": csv_hash, "provenanceBytesSha256": provenance_hash,
                "summary": {"saleCount": len(sale_ids), "rowCount": len(raw), "quantityTotal": str(quantity), "revenue": _amount(revenue)},
                "daily": [{"date": k, "revenue": _amount(v)} for k, v in sorted(daily.items())],
                "categories": sorted([{"keySha256": _opaque([k]), "revenue": _amount(v), "quantityTotal": str(category_qty[k])}
                                      for k, v in categories.items()], key=lambda row: row["keySha256"]),
                "products": sorted([{"keySha256": _opaque(list(k)), "revenue": _amount(v), "quantityTotal": str(product_qty[k])}
                                    for k, v in products.items()], key=lambda row: row["keySha256"]),
                "trust": {"producerAuthenticated": False, "userAuthorized": False, "tenantAuthorized": False, "consentVerified": False,
                          "databaseCompletenessVerified": False, "expectedTenantClaimMatched": True,
                          "externalProvenanceDigestMatched": context.provenance_sha256 is not None,
                          "externalRowReferenceMatched": context.expected_rows is not None,
                          "sourceSnapshotHash": "EXPECTED_DIGEST_MATCH_ONLY" if context.source_snapshot_sha256 else "DECLARED_ONLY_NOT_RECOMPUTABLE",
                          "categoryMapHash": "EXPECTED_DIGEST_MATCH_ONLY" if context.category_map_sha256 else "DECLARED_ONLY_NOT_RECOMPUTABLE"}}


def validate_store_export(csv_bytes: bytes, sidecar_bytes: bytes, context: StoreExportContext) -> dict:
    """Return safe all-or-nothing consistency result; never return input or partial metrics on failure.

    Optional provenance pin hashes *original sidecar bytes*. Python reserialization
    is never used to reconstruct Task1 JSON.stringify/provenance hashes.
    """
    try:
        return _validate(csv_bytes, sidecar_bytes, context)
    except _Reject as error:
        return {"accepted": False, "status": "REJECTED", "reason": error.code, "producerAuthenticated": False}
    except (ValueError, TypeError, KeyError, OverflowError, DecimalException, RecursionError, UnicodeError):
        return {"accepted": False, "status": "REJECTED", "reason": "MALFORMED_CONTRACT", "producerAuthenticated": False}
    except Exception:
        # Public boundary: unexpected consumer defects are still failures, never
        # partial acceptance or raw exception/traceback disclosure.
        return {"accepted": False, "status": "REJECTED", "reason": "INTERNAL_VALIDATION_FAILURE", "producerAuthenticated": False}
