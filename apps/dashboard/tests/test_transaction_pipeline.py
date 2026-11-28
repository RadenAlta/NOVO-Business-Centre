"""PROPOSED standard-library regression; all inputs are in-memory synthetic bytes."""
import csv
import io
import json
import unittest
from datetime import date, datetime, timezone
from decimal import Decimal, localcontext
from unittest.mock import patch

from transaction_pipeline import CSVValidationError, MAX_BYTES, load_transactions, reconcile

HEADER = "occurred_at,product_name,category,quantity,total\n"
SYNTHETIC = (HEADER + "2026-10-31T16:59:59Z,Synthetic Before,A,1,99.00\n"
    "2026-10-31T17:00:00Z,Synthetic First,A,2,0.10\n"
    "2026-11-01T12:00:00+07:00,Synthetic Second,B,3,0.20\n"
    "2026-11-01T17:00:00Z,Synthetic After,A,9,88.00\n").encode()


class PipelineTests(unittest.TestCase):
    def test_independent_raw_row_reconciliation(self):
        result = reconcile(load_transactions(SYNTHETIC).rows, date(2026, 11, 1), date(2026, 11, 2))
        # Independent raw CSV oracle: no production filtering/aggregation function reused.
        raw = list(csv.DictReader(io.StringIO(SYNTHETIC.decode())))
        eligible = [r for r in raw if datetime(2026, 10, 31, 17, tzinfo=timezone.utc) <=
            datetime.fromisoformat(r["occurred_at"].replace("Z", "+00:00")) < datetime(2026, 11, 1, 17, tzinfo=timezone.utc)]
        self.assertEqual(Decimal(result["revenue"]), sum((Decimal(r["total"]) for r in eligible), Decimal(0)))
        self.assertEqual(result["row_count"], 2)
        self.assertEqual(result["quantity"], 5)
        self.assertEqual(result["revenue"], "0.30")
        for key in ("daily", "categories", "products"):
            self.assertEqual(sum((Decimal(r["total"]) for r in result[key]), Decimal(0)), Decimal("0.30"))

    def test_categories_and_empty_filter(self):
        rows = load_transactions(SYNTHETIC).rows
        self.assertEqual(reconcile(rows, date(2026,11,1), date(2026,11,2), ("B",))["revenue"], "0.20")
        self.assertEqual(reconcile(rows, date(2026,11,1), date(2026,11,2), ())["row_count"], 0)

    def test_duplicate_rows_preserved_with_warning(self):
        row = "2026-11-01T00:00:00Z,Synthetic Same,A,1,1.25\n"
        loaded = load_transactions((HEADER + row + row).encode())
        self.assertEqual(loaded.quality["duplicate_rows"], 1)
        self.assertEqual(loaded.quality["accepted_rows"], 2)
        self.assertEqual(reconcile(loaded.rows,date(2026,11,1),date(2026,11,2))["revenue"], "2.50")

    def test_invalid_rows_fail_closed_and_secret_safe(self):
        for cells in [("2026-11-01", "SYNTHETIC_CANARY", "A", "1", "2"),
                      ("2026-11-01T00:00:00Z", "", "A", "1", "2"),
                      ("2026-11-01T00:00:00Z", "SYNTHETIC_CANARY", "A", "1.5", "2"),
                      ("2026-11-01T00:00:00Z", "Synthetic", "A", "-1", "2"),
                      ("2026-11-01T00:00:00Z", "Synthetic", "A", "1", "NaN"),
                      ("2026-11-01T00:00:00Z", "Synthetic", "A", "1", "1.001"),
                      ("2026-11-01T00:00:00Z", "Synthetic", "A", "1", "Infinity")]:
            with self.subTest(cells=cells):
                with self.assertRaises(CSVValidationError) as error:
                    load_transactions((HEADER + ",".join(cells) + "\n").encode())
                self.assertNotIn("SYNTHETIC_CANARY", str(error.exception))
                self.assertEqual(error.exception.code, "INVALID_ROWS")

    def test_no_silent_drop_when_one_row_invalid(self):
        with self.assertRaises(CSVValidationError) as error:
            load_transactions(SYNTHETIC + b"bad,Synthetic,A,1,2\n")
        self.assertEqual(error.exception.issues, ({"record":5,"code":"INVALID_TIMESTAMP"},))

    def test_schema_width_encoding_and_size(self):
        for content in (b"", b"\xff", b"a,b\n1,2\n", b"occurred_at,product_name,category,quantity,quantity\n", (HEADER+"1,2\n").encode(), b"x"*(MAX_BYTES+1)):
            with self.subTest(size=len(content)), self.assertRaises(CSVValidationError): load_transactions(content)

    def test_empty_valid_file_and_bom(self):
        loaded = load_transactions(b"\xef\xbb\xbf" + HEADER.encode())
        self.assertEqual(loaded.rows, ())
        self.assertEqual(loaded.quality["input_rows"], 0)

    def test_determinism_and_decimal_context_independence(self):
        with localcontext() as context:
            context.prec = 2
            first = reconcile(load_transactions(SYNTHETIC).rows,date(2026,11,1),date(2026,11,2))
        second = reconcile(load_transactions(SYNTHETIC).rows,date(2026,11,1),date(2026,11,2))
        self.assertEqual(json.dumps(first, sort_keys=True), json.dumps(second, sort_keys=True))
        self.assertEqual(load_transactions(SYNTHETIC).quality, load_transactions(SYNTHETIC).quality)

    def test_row_limit_and_range_rejection(self):
        with patch("transaction_pipeline.MAX_ROWS", 1), self.assertRaises(CSVValidationError): load_transactions(SYNTHETIC)
        for start,end in [(date(2026,11,2),date(2026,11,1)),(date(2026,11,1),date(2026,11,1))]:
            with self.assertRaises(ValueError): reconcile((),start,end)

    def test_offline_execution(self):
        with patch("socket.socket",side_effect=AssertionError("network forbidden")), patch("builtins.open",side_effect=AssertionError("file I/O forbidden")):
            self.assertTrue(reconcile(load_transactions(SYNTHETIC).rows,date(2026,11,1),date(2026,11,2))["reconciled"])

    def test_bounds_and_zero(self):
        prefix=HEADER+"2026-11-01T00:00:00Z,Synthetic,A,"
        for numeric in ("1000000001,1", "1,1000000000000.01", "1,-1", "1,1e3"):
            with self.subTest(numeric=numeric), self.assertRaises(CSVValidationError):
                load_transactions((prefix+numeric+"\n").encode())
        self.assertEqual(load_transactions((prefix+"0,0\n").encode()).rows[0].total,Decimal(0))

    def test_column_reordering_but_no_unknown_fields(self):
        raw=b"total,quantity,category,product_name,occurred_at\n0.10,2,A,Synthetic,2026-11-01T00:00:00Z\n"
        self.assertEqual(load_transactions(raw).rows[0].quantity,2)
        with self.assertRaises(CSVValidationError):load_transactions((HEADER.rstrip()+",extra\n").encode())

    def test_blank_record_and_bad_quotes_rejected(self):
        for data in ((HEADER+"\n").encode(),(HEADER+'"unfinished').encode()):
            with self.assertRaises(CSVValidationError):load_transactions(data)

    def test_rounded_average_and_exact_large_total(self):
        raw=(HEADER+"2026-11-01T00:00:00Z,Synthetic,A,1,1000000000000.00\n"+
            "2026-11-01T00:00:01Z,Synthetic,B,1,0.01\n").encode()
        result=reconcile(load_transactions(raw).rows,date(2026,11,1),date(2026,11,2))
        self.assertEqual(result["revenue"],"1000000000000.01")
        self.assertEqual(result["average_row_value"],"500000000000.01")


if __name__ == "__main__": unittest.main()
