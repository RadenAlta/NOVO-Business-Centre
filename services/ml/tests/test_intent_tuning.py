import json

import numpy as np
import pytest
from sklearn.pipeline import Pipeline

from app import intent_tuning
from app.intent_tuning import BASELINE, Configuration, run_intent_study


def test_real_cv_is_training_only_fold_local_and_writes_no_models(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    fits = []
    original = Pipeline.fit

    def track(self, x, y, **kwargs):
        fits.append(set(x.index))
        return original(self, x, y, **kwargs)

    monkeypatch.setattr(Pipeline, "fit", track)
    report = run_intent_study()
    excluded = set(report["excluded_test_ids"])
    assert report["training_rows"] == 24
    assert report["excluded_legacy_test_rows"] == 8
    assert len(report["results"]) == 6
    assert len(fits) == 18
    assert all(not ids.intersection(excluded) for ids in fits)
    expected_training = [set(f["train_ids"]) for f in report["folds"]]
    assert fits == expected_training * 6
    for fold in report["folds"]:
        assert not set(fold["train_ids"]).intersection(fold["validation_ids"])
        assert not set(fold["validation_ids"]).intersection(excluded)
    for row in report["results"]:
        assert len(row["fold_macro_f1"]) == 3
        assert all(0 <= score <= 1 for score in row["fold_macro_f1"])
    assert report["serving_model_changed"] is False
    assert "selection bias" in " ".join(report["limitations"])
    assert not list(tmp_path.iterdir())
    json.dumps(report, allow_nan=False)


def test_study_reproducible_and_does_not_promote_final_model():
    a = run_intent_study((BASELINE, Configuration(0.1, 1)))
    b = run_intent_study((Configuration(0.1, 1), BASELINE))
    assert a["selected_development_configuration"] == b["selected_development_configuration"]
    assert a["cv_delta_from_baseline"] == b["cv_delta_from_baseline"]
    assert a["folds"] == b["folds"]


@pytest.mark.parametrize("configs", [(), (Configuration(0.1, 1),), (BASELINE, BASELINE),
                                      (BASELINE, Configuration(-1, 1)),
                                      (BASELINE, Configuration(np.nan, 1)),
                                      (BASELINE, Configuration(1, 3))])
def test_invalid_experiments_rejected(configs):
    with pytest.raises(ValueError):
        run_intent_study(configs)


def test_duplicate_text_fails_before_any_fit(monkeypatch):
    frame = intent_tuning.intent_frame()
    frame.loc[1, "text"] = " " + frame.loc[0, "text"].upper() + " "
    monkeypatch.setattr(intent_tuning, "intent_frame", lambda: frame)
    with pytest.raises(ValueError, match="Duplicate"):
        run_intent_study()


def test_failed_fit_not_silently_turned_into_success(monkeypatch):
    def fail(*_args, **_kwargs):
        raise RuntimeError("synthetic fit failure")
    monkeypatch.setattr(Pipeline, "fit", fail)
    with pytest.raises(RuntimeError, match="synthetic fit failure"):
        run_intent_study((BASELINE,))
