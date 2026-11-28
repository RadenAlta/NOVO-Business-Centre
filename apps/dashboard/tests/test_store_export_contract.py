"""Synthetic-only tests; baseline bytes copied exactly from preserved Task1 output."""
import copy
import hashlib
import json
import socket
import subprocess
import unittest
from dataclasses import replace
from datetime import datetime
from decimal import Decimal
from unittest.mock import patch

import store_export_contract as contract
from store_export_contract import ExpectedSourceRow, StoreExportContext, validate_store_export

CSV = (b"occurred_at,product_name,category,quantity,total\n"
       b"2026-10-31T17:00:00.000000Z,Synthetic First,A,1,0.10\n"
       b"2026-10-31T17:00:00.000000Z,Synthetic Second,B,4,0.20\n")
SIDECAR = b'{"contract":"store-completed-lines-v1","source":"STORE_SYNTHETIC_FIXTURE","tenantId":"synthetic-tenant-a","snapshotAt":"2026-11-03T00:00:00.000000Z","exportedAt":"2026-11-03T01:00:00.000000Z","period":{"fromWib":"2026-11-01","toExclusiveWib":"2026-11-02","timezone":"Asia/Jakarta"},"currency":"IDR","statusPolicy":"CURRENT_COMPLETED_SNAPSHOT_NOT_EVENT_LEDGER","categoryPolicy":"EXPLICIT_SYNTHETIC_MAPPING","categoryVersion":"synthetic-taxonomy-v1","categoryMapSha256":"C836A4FAD88237A2342C8F4A04D6D4D107339BB24CBB2DA4ECEEE9F819534F54","sourceSnapshotSha256":"508B03C93A065C66BD6A57E5FA476E10B6EDAEECAD19685CCE1D2D7C38AC1ABD","csvSha256":"3929BF99E467D4040E320F8FFE1EF814717C76B0CA88CC231FF2A411F9546B7E","complete":true,"summary":{"saleCount":1,"rowCount":2,"quantityTotal":"5","revenue":"0.30"},"excluded":{"voidedSaleCount":0,"outsideWindowSaleCount":0},"rows":[{"record":1,"saleId":"sale-private","itemId":"item-private-a","productId":"product-private-a"},{"record":2,"saleId":"sale-private","itemId":"item-private-b","productId":"product-private-b"}]}'
PROVENANCE_HASH = "A01B8A8D173EE5B2A53A6659CC26014579E627CBB505D1E3BBFB51F0C95327D9"
ROWS = (ExpectedSourceRow(1, "sale-private", "item-private-a", "product-private-a"),
        ExpectedSourceRow(2, "sale-private", "item-private-b", "product-private-b"))


def context(pinned=False, references=False):
    return StoreExportContext("synthetic-tenant-a", "synthetic-taxonomy-v1", ("2026-11-01", "2026-11-02"),
                              provenance_sha256=PROVENANCE_HASH if pinned else None,
                              expected_rows=ROWS if references else None)


def doc():
    return json.loads(SIDECAR)


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def paired(data=CSV, metadata=None):
    metadata = copy.deepcopy(metadata if metadata is not None else doc())
    metadata["csvSha256"] = hashlib.sha256(data).hexdigest().upper()
    return data, encoded(metadata)


class StoreExportContractTests(unittest.TestCase):
    def rejected(self, data=CSV, metadata=None, reason=None, ctx=None, sidecar=None):
        result = validate_store_export(data, sidecar if sidecar is not None else encoded(metadata if metadata is not None else doc()),
                                       ctx if ctx is not None else context())
        self.assertFalse(result["accepted"], result)
        self.assertEqual(result["status"], "REJECTED")
        self.assertNotIn("summary", result)
        self.assertNotIn("daily", result)
        if reason is not None:
            self.assertEqual(result["reason"], reason)
        output = json.dumps(result)
        for private in ("sale-private", "item-private", "product-private", "PRIVATE_CANARY", "Traceback"):
            self.assertNotIn(private, output)
        return result

    def test_actual_task1_bytes_match_preserved_hashes(self):
        self.assertEqual(hashlib.sha256(CSV).hexdigest().upper(), "3929BF99E467D4040E320F8FFE1EF814717C76B0CA88CC231FF2A411F9546B7E")
        self.assertEqual(hashlib.sha256(SIDECAR).hexdigest().upper(), PROVENANCE_HASH)
        self.assertEqual(len(CSV), 156)

    def test_valid_actual_pair_exact_counts_money_and_reference_mapping(self):
        result = validate_store_export(CSV, SIDECAR, context(pinned=True, references=True))
        self.assertTrue(result["accepted"], result)
        self.assertEqual(result["summary"], {"saleCount": 1, "rowCount": 2, "quantityTotal": "5", "revenue": "0.30"})
        self.assertTrue(result["trust"]["externalRowReferenceMatched"])
        self.assertFalse(result["trust"]["producerAuthenticated"])

    def test_independent_day_category_product_reconciliation(self):
        result = validate_store_export(CSV, SIDECAR, context())
        self.assertEqual(result["daily"], [{"date": "2026-11-01", "revenue": "0.30"}])
        for groups in (result["categories"], result["products"]):
            self.assertEqual(sum((Decimal(x["revenue"]) for x in groups), Decimal(0)), Decimal("0.30"))
            self.assertEqual(sum(int(x["quantityTotal"]) for x in groups), 5)
        output = json.dumps(result)
        for value in ("Synthetic First", "synthetic-tenant-a", "sale-private", "item-private", "product-private"):
            self.assertNotIn(value, output)

    def test_deterministic_report_and_immutable_bytes(self):
        before = (CSV, SIDECAR)
        self.assertEqual(validate_store_export(CSV, SIDECAR, context()), validate_store_export(CSV, SIDECAR, context()))
        self.assertEqual((CSV, SIDECAR), before)

    def test_hash_is_raw_sidecar_bytes_not_python_json_canonicalization(self):
        changed = json.dumps(doc(), indent=2, sort_keys=True).encode()
        self.rejected(sidecar=changed, ctx=context(pinned=True), reason="PROVENANCE_HASH_MISMATCH")
        result = validate_store_export(CSV, changed, context())
        self.assertTrue(result["accepted"])
        self.assertFalse(result["trust"]["externalProvenanceDigestMatched"])

    def test_csv_byte_tampering(self):
        self.rejected(data=CSV.replace(b"0.10", b"0.11"), reason="CSV_HASH_MISMATCH")

    def test_wrong_declared_csv_hash(self):
        metadata = doc(); metadata["csvSha256"] = "0" * 64
        self.rejected(metadata=metadata, reason="CSV_HASH_MISMATCH")

    def test_optional_external_hash_pins(self):
        self.rejected(ctx=replace(context(), csv_sha256="0" * 64), reason="EXPECTED_CSV_HASH_MISMATCH")
        self.rejected(ctx=replace(context(), source_snapshot_sha256="0" * 64), reason="EXPECTED_SOURCE_HASH_MISMATCH")
        self.rejected(ctx=replace(context(), category_map_sha256="0" * 64), reason="EXPECTED_CATEGORY_HASH_MISMATCH")

    def test_source_and_category_hash_limitations_honestly_reported(self):
        result = validate_store_export(CSV, SIDECAR, context())
        self.assertEqual(result["trust"]["sourceSnapshotHash"], "DECLARED_ONLY_NOT_RECOMPUTABLE")
        self.assertFalse(result["trust"]["databaseCompletenessVerified"])

    def test_wrong_contract_source_status_currency_category_policies(self):
        cases = [("contract", "v2", "CONTRACT_UNSUPPORTED"), ("source", "PRODUCTION", "SOURCE_SCOPE_UNSUPPORTED"),
                 ("statusPolicy", "REFUND_LEDGER", "STATUS_POLICY_UNSUPPORTED"), ("currency", "USD", "CURRENCY_UNSUPPORTED"),
                 ("categoryPolicy", "HISTORICAL_GUESSED", "CATEGORY_POLICY_UNSUPPORTED"),
                 ("categoryVersion", "v2", "CATEGORY_VERSION_MISMATCH")]
        for key, value, reason in cases:
            with self.subTest(key=key):
                metadata = doc(); metadata[key] = value
                self.rejected(metadata=metadata, reason=reason)

    def test_incomplete_and_missing_metadata(self):
        metadata = doc(); metadata["complete"] = False
        self.rejected(metadata=metadata, reason="COMPLETENESS_DECLARATION_REQUIRED")
        for key in ("complete", "rows", "exportedAt", "sourceSnapshotSha256"):
            with self.subTest(key=key):
                metadata = doc(); del metadata[key]
                self.rejected(metadata=metadata, reason="SIDECAR_SCHEMA_INVALID")

    def test_extra_refund_or_pii_fields_not_silently_accepted(self):
        for key in ("refundSemantics", "customerEmail", "password", "hpp"):
            with self.subTest(key=key):
                metadata = doc(); metadata[key] = "PRIVATE_CANARY"
                self.rejected(metadata=metadata, reason="SIDECAR_SCHEMA_INVALID")

    def test_wrong_tenant(self):
        metadata = doc(); metadata["tenantId"] = "foreign-tenant"
        self.rejected(metadata=metadata, reason="TENANT_MISMATCH")

    def test_expected_context_required(self):
        result = validate_store_export(CSV, SIDECAR, None)
        self.assertEqual(result["reason"], "EXPECTED_CONTEXT_REQUIRED")
        self.rejected(ctx=replace(context(), tenant_id=""), reason="EXPECTED_TENANT_INVALID")
        self.rejected(ctx=replace(context(), tenant_id=None), reason="EXPECTED_TENANT_INVALID")

    def test_wrong_counts_and_exact_summary(self):
        for key, value, reason in [("rowCount", 1, "ROW_COUNT_MISMATCH"), ("saleCount", 2, "SALE_COUNT_MISMATCH"),
                                   ("revenue", "0.31", "REVENUE_MISMATCH"), ("quantityTotal", "6", "QUANTITY_MISMATCH")]:
            with self.subTest(key=key):
                metadata = doc(); metadata["summary"][key] = value
                self.rejected(metadata=metadata, reason=reason)

    def test_mapping_truncation_sequence_and_duplicate_item(self):
        metadata = doc(); metadata["rows"].pop()
        self.rejected(metadata=metadata, reason="ROW_COUNT_MISMATCH")
        metadata = doc(); metadata["rows"][0]["record"] = True
        self.rejected(metadata=metadata, reason="RECORD_SEQUENCE_INVALID")
        metadata = doc(); metadata["rows"][1]["itemId"] = metadata["rows"][0]["itemId"]
        self.rejected(metadata=metadata, reason="DUPLICATE_SOURCE_ITEM")

    def test_mismatched_expected_private_source_ids(self):
        for key in ("saleId", "itemId", "productId"):
            with self.subTest(key=key):
                metadata = doc(); metadata["rows"][0][key] = "another-id"
                self.rejected(metadata=metadata, ctx=context(references=True), reason="SOURCE_MAPPING_MISMATCH")

    def test_forged_self_consistent_pair_is_never_authenticated(self):
        data = CSV.replace(b"Synthetic First", b"Synthetic Forged")
        data, sidecar = paired(data)
        result = validate_store_export(data, sidecar, context())
        self.assertTrue(result["accepted"], result)
        for key in ("producerAuthenticated", "userAuthorized", "tenantAuthorized", "consentVerified", "databaseCompletenessVerified"):
            self.assertFalse(result["trust"][key])
        self.rejected(data=data, sidecar=sidecar, ctx=context(pinned=True), reason="PROVENANCE_HASH_MISMATCH")

    def test_invalid_and_naive_times(self):
        for stamp in ("bad", "2026-02-30T00:00:00Z", "2026-11-01T00:00:00"):
            with self.subTest(stamp=stamp):
                metadata = doc(); metadata["snapshotAt"] = stamp
                self.rejected(metadata=metadata, reason="TIMESTAMP_INVALID")
        metadata = doc(); metadata["exportedAt"] = "2026-01-01T00:00:00Z"
        self.rejected(metadata=metadata, reason="EXPORT_BEFORE_SNAPSHOT")

    def test_period_and_timezone_policy(self):
        metadata = doc(); metadata["period"]["timezone"] = "UTC"
        self.rejected(metadata=metadata, reason="TIMEZONE_UNSUPPORTED")
        metadata = doc(); metadata["period"]["toExclusiveWib"] = "2026-11-01"
        self.rejected(metadata=metadata, reason="PERIOD_INVALID")
        metadata = doc(); metadata["period"]["fromWib"] = "2026-10-31"
        self.rejected(metadata=metadata, reason="PERIOD_MISMATCH")

    def test_wib_day_crossing_with_offsets(self):
        data = CSV.replace(b"2026-10-31T17:00:00.000000Z,Synthetic First", b"2026-10-31T16:59:59.999999Z,Synthetic First")
        metadata = doc(); metadata["period"]["fromWib"] = "2026-10-31"
        data, sidecar = paired(data, metadata)
        result = validate_store_export(data, sidecar, replace(context(), expected_period=("2026-10-31", "2026-11-02")))
        self.assertTrue(result["accepted"], result)
        self.assertEqual(result["daily"], [{"date": "2026-10-31", "revenue": "0.10"}, {"date": "2026-11-01", "revenue": "0.20"}])
        data, sidecar = paired(CSV.replace(b"2026-10-31T17:00:00.000000Z", b"2026-11-01T00:00:00+07:00"))
        self.assertTrue(validate_store_export(data, sidecar, context())["accepted"])

    def test_half_open_period_does_not_silently_drop_rows(self):
        data, sidecar = paired(CSV.replace(b"2026-10-31T17:00:00.000000Z", b"2026-11-01T17:00:00Z"))
        self.rejected(data=data, sidecar=sidecar, reason="ROW_OUTSIDE_WIB_PERIOD")

    def test_row_must_not_be_after_declared_snapshot(self):
        metadata = doc(); metadata["snapshotAt"] = "2026-10-31T16:00:00Z"
        self.rejected(metadata=metadata, reason="ROW_AFTER_SNAPSHOT")

    def test_wrong_consumer_group_results_fail_independent_oracle(self):
        original = contract.reconcile
        for key, reason in (("daily", "CONSUMER_DAY_MISMATCH"), ("categories", "CONSUMER_CATEGORY_MISMATCH"), ("products", "CONSUMER_PRODUCT_MISMATCH")):
            def broken(*args, group=key, **kwargs):
                result = original(*args, **kwargs); result[group][0]["total"] = "999.00"; return result
            with self.subTest(key=key), patch.object(contract, "reconcile", side_effect=broken):
                self.rejected(reason=reason)

    def test_consumer_float_money_or_wrong_contract_is_not_accepted(self):
        original = contract.reconcile
        for key, value in (("revenue", 0.30), ("quantity", True), ("timezone", "UTC"), ("contract", "v2")):
            def broken(*args, field=key, replacement=value, **kwargs):
                result = original(*args, **kwargs); result[field] = replacement; return result
            with self.subTest(key=key), patch.object(contract, "reconcile", side_effect=broken):
                self.rejected(reason="CONSUMER_CONTRACT_INVALID")

    def test_accepts_exactly_ten_thousand_distinct_source_items(self):
        data = CSV.splitlines(keepends=True)[0] + b"2026-10-31T17:00:00Z,Synthetic Many,A,1,0.01\n" * 10000
        metadata = doc()
        metadata["rows"] = [{"record": i + 1, "saleId": f"sale-{i:05}", "itemId": f"item-{i:05}", "productId": "product-a"} for i in range(10000)]
        metadata["summary"] = {"saleCount": 10000, "rowCount": 10000, "quantityTotal": "10000", "revenue": "100.00"}
        data, sidecar = paired(data, metadata)
        result = validate_store_export(data, sidecar, context())
        self.assertTrue(result["accepted"], result)
        self.assertEqual(result["summary"]["rowCount"], 10000)

    def test_nonnegative_money_policy_and_source_bounds(self):
        for value in (b"-0.10", b"NaN", b"1e2", b"0.001", b"1000000000000.00", b"0.00"):
            with self.subTest(value=value):
                data, sidecar = paired(CSV.replace(b",0.10\n", b"," + value + b"\n"))
                self.rejected(data=data, sidecar=sidecar)

    def test_fractional_and_zero_quantity_rejected(self):
        for value in (b"1.5", b"0", b"1000"):
            data, sidecar = paired(CSV.replace(b",A,1,", b",A," + value + b","))
            self.rejected(data=data, sidecar=sidecar)

    def test_empty_complete_export(self):
        metadata = doc(); metadata["rows"] = []; metadata["summary"] = {"saleCount": 0, "rowCount": 0, "quantityTotal": "0", "revenue": "0.00"}
        data, sidecar = paired(CSV.splitlines(keepends=True)[0], metadata)
        result = validate_store_export(data, sidecar, context())
        self.assertTrue(result["accepted"], result)
        self.assertEqual(result["summary"]["revenue"], "0.00")

    def test_duplicate_projected_rows_retained_for_distinct_items(self):
        data = CSV.splitlines(keepends=True)[0] + CSV.splitlines(keepends=True)[1] * 2
        metadata = doc(); metadata["rows"][1]["productId"] = "product-private-a"
        metadata["summary"]["revenue"] = "0.20"; metadata["summary"]["quantityTotal"] = "2"
        data, sidecar = paired(data, metadata)
        result = validate_store_export(data, sidecar, context())
        self.assertTrue(result["accepted"], result)
        self.assertEqual(result["summary"]["rowCount"], 2)

    def test_source_order_not_inferred_from_identical_payload(self):
        metadata = doc(); metadata["rows"][0]["itemId"] = "z-item"; metadata["rows"][1]["itemId"] = "a-item"
        self.rejected(metadata=metadata, reason="SOURCE_ROW_ORDER_INVALID")

    def test_output_limit_csv_and_sidecar(self):
        self.rejected(data=b"x" * (contract.MAX_BYTES + 1), reason="CSV_SIZE_INVALID")
        self.rejected(sidecar=b" " * (contract.MAX_SIDECAR_BYTES + 1), reason="SIDECAR_SIZE_INVALID")

    def test_expected_byte_length_and_strict_integer_types(self):
        self.assertTrue(validate_store_export(CSV, SIDECAR, replace(context(), expected_csv_bytes=156))["accepted"])
        self.rejected(ctx=replace(context(), expected_csv_bytes=155), reason="CSV_BYTE_LENGTH_MISMATCH")
        self.rejected(ctx=replace(context(), expected_csv_bytes=True), reason="EXPECTED_CSV_SIZE_INVALID")
        for key in ("rowCount", "saleCount"):
            metadata = doc(); metadata["summary"][key] = True
            self.rejected(metadata=metadata, reason="COUNT_INVALID")

    def test_invalid_hash_formats_and_excluded_counts(self):
        for key in ("csvSha256", "sourceSnapshotSha256", "categoryMapSha256"):
            with self.subTest(key=key):
                metadata = doc(); metadata[key] = "PRIVATE_CANARY"
                self.rejected(metadata=metadata, reason="HASH_FORMAT_INVALID")
        metadata = doc(); metadata["excluded"]["voidedSaleCount"] = -1
        self.rejected(metadata=metadata, reason="COUNT_INVALID")

    def test_more_than_ten_thousand_mapping_records_rejected(self):
        metadata = doc(); metadata["rows"] = metadata["rows"][:1] * 10001
        self.rejected(metadata=metadata, reason="MAPPING_INVALID")

    def test_nested_json_duplicate_keys_rejected(self):
        modified = SIDECAR.replace(b'"saleCount":1', b'"saleCount":1,"saleCount":2')
        self.rejected(sidecar=modified, reason="JSON_DUPLICATE_KEY")

    def test_excessive_csv_row_count(self):
        data = CSV.splitlines(keepends=True)[0] + CSV.splitlines(keepends=True)[1] * 10001
        data, sidecar = paired(data)
        self.rejected(data=data, sidecar=sidecar, reason="CSV_VALIDATION_FAILED")

    def test_utf8_json_columns_truncation_and_malformed_csv(self):
        self.rejected(sidecar=b"\xff", reason="SIDECAR_UTF8_INVALID")
        self.rejected(sidecar=b'{"contract":', reason="SIDECAR_JSON_INVALID")
        for data in (b"\xff", b"a,b\n1,2\n", CSV.replace(b"Synthetic First", b'"unterminated'), CSV[:-1]):
            data, sidecar = paired(data)
            self.rejected(data=data, sidecar=sidecar)

    def test_duplicate_json_keys_and_nonfinite_or_float_json(self):
        self.rejected(sidecar=SIDECAR.replace(b'"complete":true', b'"complete":true,"complete":false'), reason="JSON_DUPLICATE_KEY")
        for value in (b"1.0", b"NaN", b"Infinity", b"100000000000000000000000000"):
            self.rejected(sidecar=SIDECAR.replace(b'"saleCount":1', b'"saleCount":' + value), reason="JSON_NUMBER_INVALID")

    def test_sensitive_errors_have_no_partial_metrics(self):
        metadata = doc(); metadata["rows"][0]["itemId"] = "PRIVATE_CANARY\nsecret"
        result = self.rejected(metadata=metadata, reason="SOURCE_ID_INVALID")
        self.assertEqual(set(result), {"accepted", "status", "reason", "producerAuthenticated"})

    def test_unexpected_consumer_error_still_fails_without_secret_traceback(self):
        with patch.object(contract, "reconcile", side_effect=RuntimeError("PRIVATE_CANARY internal source values")):
            self.rejected(reason="INTERNAL_VALIDATION_FAILURE")

    def test_no_network_process_or_wall_clock(self):
        class NoClock(datetime):
            @classmethod
            def now(cls, *args, **kwargs):
                raise AssertionError("clock forbidden")
            @classmethod
            def today(cls):
                raise AssertionError("clock forbidden")
        with patch.object(contract, "datetime", NoClock), patch.object(socket, "socket", side_effect=AssertionError("network forbidden")), \
                patch.object(subprocess, "Popen", side_effect=AssertionError("process forbidden")):
            result = validate_store_export(CSV, SIDECAR, context(pinned=True))
        self.assertTrue(result["accepted"], result)


if __name__ == "__main__":
    unittest.main()
