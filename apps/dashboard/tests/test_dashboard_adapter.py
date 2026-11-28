"""PROPOSED adapter tests: extract pure functions, never execute Streamlit top-level."""
import ast
from datetime import date
from decimal import Decimal
from io import BytesIO
from pathlib import Path
import unittest
import pandas as pd
from transaction_pipeline import CSVValidationError, FIELDS, Transaction, load_transactions, reconcile
from test_transaction_pipeline import HEADER, SYNTHETIC

HERE = Path(__file__).resolve().parent
APP = HERE.parent / "app.py" if HERE.name == "tests" else HERE / "app.CANDIDATE.py"


def functions(source):
    nodes = [n for n in ast.parse(source).body if isinstance(n,ast.FunctionDef) and n.name in {"load_csv","dashboard_summary"}]
    namespace = dict(pd=pd,BytesIO=BytesIO,Decimal=Decimal,FIELDS=FIELDS,Transaction=Transaction,
                     load_transactions=load_transactions,reconcile=reconcile)
    exec(compile(ast.Module(body=nodes,type_ignores=[]),"review-functions-only","exec"),namespace)
    return namespace


class AdapterTests(unittest.TestCase):
    def test_proposed_loader_and_metrics_reconcile(self):
        candidate = functions(APP.read_text(encoding="utf-8"))
        frame = candidate["load_csv"](BytesIO(SYNTHETIC))
        self.assertEqual(str(frame["occurred_at"].dt.tz),"Asia/Jakarta")
        result = candidate["dashboard_summary"](frame,date(2026,11,1),date(2026,11,2))
        self.assertEqual(result["row_count"],2)
        self.assertEqual(result["revenue"],"0.30")
        self.assertEqual(frame.attrs["quality"]["accepted_rows"],4)

    def test_invalid_row_cannot_be_silently_dropped(self):
        candidate = functions(APP.read_text(encoding="utf-8"))
        with self.assertRaises(CSVValidationError):
            candidate["load_csv"](BytesIO(SYNTHETIC+b"invalid,Synthetic,A,1,1\n"))

    def test_empty_valid_header_preserves_schema(self):
        candidate = functions(APP.read_text(encoding="utf-8"))
        frame=candidate["load_csv"](BytesIO(HEADER.encode()))
        self.assertTrue(frame.empty)
        self.assertEqual(tuple(frame.columns),FIELDS)


if __name__ == "__main__": unittest.main()
