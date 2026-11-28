from pathlib import Path
from shutil import copy2

import pytest

from app.activity_dataset import ACTIVITY_CATEGORIES, generate_synthetic_activity_records
from app import activity_training
from app.activity_training import ActivityArtifactUnavailable, load_activity_model, load_final_activity_model, predict_activity_category, train_activity_models


def test_activity_training_compares_two_models_and_writes_reproducible_evidence(tmp_path: Path) -> None:
    result = train_activity_models(tmp_path, records=generate_synthetic_activity_records(seed=123), seed=123)

    assert set(result.report["candidates"]) == {"dummy_most_frequent", "tfidf_logistic_regression", "tfidf_linear_svc"}
    assert result.report["selected_model"] in result.report["candidates"]
    assert result.report["dataset_sha256"]
    assert result.report["class_distribution"]["TEST"] == {label: 9 for label in ACTIVITY_CATEGORIES}
    assert result.report["final_holdout"]["status"] == "WAITING_INTERNAL_REVIEW"
    assert result.report["final_holdout"]["metrics"] is None
    assert result.report["candidates"]["dummy_most_frequent"]["development_group_cv"]["macro_f1"]["folds"]
    assert (tmp_path / "activity_category_v02.joblib").exists()
    assert (tmp_path / "activity_category_v02_evaluation.json").exists()
    assert load_activity_model(tmp_path).report["model_version"] == result.report["model_version"]


def test_activity_inference_returns_a_score_or_probability_with_version_metadata(tmp_path: Path) -> None:
    trained = train_activity_models(tmp_path, records=generate_synthetic_activity_records(seed=321), seed=321)
    result = predict_activity_category("Catatan gudang menunjukkan barang perlu diperiksa sebelum toko buka.", trained)

    assert result["predicted_category"] in ACTIVITY_CATEGORIES
    assert result["inference_status"] == "ok"
    assert result["model_version"] == trained.report["model_version"]
    assert result["label_version"] == trained.report["label_version"]
    assert (result["confidence"] is None) != (result["decision_score"] is None)
    with pytest.raises(ValueError, match="non-whitespace"):
        predict_activity_category("   ", trained)


def test_loading_fails_explicitly_when_activity_artifacts_are_unavailable(tmp_path: Path) -> None:
    with pytest.raises(ActivityArtifactUnavailable, match="unavailable"):
        load_activity_model(tmp_path)


def test_final_holdout_cannot_run_without_explicit_internal_review_approval(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="INTERNAL_REVIEW_APPROVED"):
        train_activity_models(tmp_path, final_holdout_permitted=True)


@pytest.mark.parametrize(
    ("invalid_input", "message"),
    [
        ("source", "approved final directory"),
        ("version", "configured final model version"),
        ("metadata", "evaluation checksum"),
        ("binary", "artifact checksum"),
    ],
)
def test_final_serving_guard_rejects_before_deserialization(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, invalid_input: str, message: str,
) -> None:
    approved_dir = activity_training.FINAL_ARTIFACT_DIR
    for filename in (activity_training.ACTIVITY_ARTIFACT, activity_training.ACTIVITY_EVALUATION):
        copy2(approved_dir / filename, tmp_path)
    if invalid_input != "source":
        monkeypatch.setattr(activity_training, "FINAL_ARTIFACT_DIR", tmp_path.resolve())
    if invalid_input == "metadata":
        (tmp_path / activity_training.ACTIVITY_EVALUATION).write_bytes(b"{}")
    if invalid_input == "binary":
        (tmp_path / activity_training.ACTIVITY_ARTIFACT).write_bytes(b"untrusted artifact")

    def unexpected_load(*args: object) -> None:
        pytest.fail("joblib.load was called before the final artifact was verified")

    monkeypatch.setattr(activity_training.joblib, "load", unexpected_load)
    expected_version = "unapproved" if invalid_input == "version" else activity_training.FINAL_MODEL_VERSION
    with pytest.raises(ActivityArtifactUnavailable, match=message):
        load_final_activity_model(tmp_path, expected_version)


def test_final_serving_guard_passes_the_verified_bytes_to_joblib(monkeypatch: pytest.MonkeyPatch) -> None:
    directory = activity_training.FINAL_ARTIFACT_DIR
    expected = (directory / activity_training.ACTIVITY_ARTIFACT).read_bytes()
    model = object()

    def check_bytes(stream: object) -> object:
        from io import BytesIO

        assert isinstance(stream, BytesIO)
        assert stream.read() == expected
        return model

    monkeypatch.setattr(activity_training.joblib, "load", check_bytes)
    assert load_final_activity_model(directory).model is model
