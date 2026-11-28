"""SQ-18: offline development study; no serving models, artifact I/O, or F4 data."""
from __future__ import annotations

import hashlib
import json
import platform
from importlib.metadata import version
from dataclasses import dataclass

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold, cross_validate, train_test_split
from sklearn.pipeline import Pipeline

from .training import intent_frame


@dataclass(frozen=True)
class Configuration:
    c: float
    ngram_max: int


BASELINE = Configuration(1.0, 2)  # Existing legacy intent LR configuration, not F4.
CONFIGURATIONS = tuple(Configuration(c, n) for c in (0.1, 1.0, 10.0) for n in (1, 2))


def run_intent_study(configurations: tuple[Configuration, ...] = CONFIGURATIONS) -> dict:
    """Compare train-partition CV, never select using the legacy test partition.

    Small synthetic CV scores are development measurements, not unseen-test quality.
    No final model is refit, serialized, loaded or replaced by this function.
    """
    if not configurations or len(configurations) > 12 or BASELINE not in configurations:
        raise ValueError("A bounded study including the baseline is required")
    if len(set(configurations)) != len(configurations):
        raise ValueError("Duplicate configurations")
    if any(not np.isfinite(c.c) or c.c <= 0 or c.ngram_max not in (1, 2) for c in configurations):
        raise ValueError("Invalid hyperparameters")
    frame = intent_frame()
    normalized = frame["text"].str.strip().str.lower().str.replace(r"\s+", " ", regex=True)
    if normalized.duplicated().any() or (normalized.str.len() < 3).any():
        raise ValueError("Duplicate/invalid synthetic samples must be reviewed before CV")
    if set(frame["intent"]) != {"PRODUCT", "BOOKING", "COMPLAINT", "PAYMENT"}:
        raise ValueError("Unexpected legacy intent labels")
    # Match train_all's seed/split to exclude the existing legacy test partition too.
    training_ids, excluded_test_ids = train_test_split(
        np.arange(len(frame)), test_size=0.25, random_state=42, stratify=frame["intent"]
    )
    train = frame.iloc[training_ids]
    folds = list(StratifiedKFold(n_splits=3, shuffle=True, random_state=42).split(train["text"], train["intent"]))
    fold_evidence = [
        {"train_ids": training_ids[a].tolist(), "validation_ids": training_ids[b].tolist()}
        for a, b in folds
    ]
    results = []
    for config in configurations:
        pipeline = Pipeline([
            ("tfidf", TfidfVectorizer(ngram_range=(1, config.ngram_max), min_df=1)),
            ("model", LogisticRegression(C=config.c, max_iter=2000, class_weight="balanced", random_state=42)),
        ])
        # TF-IDF vocabulary/IDF are fit inside each fold, never on validation rows.
        scores = cross_validate(pipeline, train["text"], train["intent"], cv=folds,
                                scoring="f1_macro", n_jobs=1, error_score="raise")["test_score"]
        if not np.isfinite(scores).all():
            raise ValueError("Non-finite CV scores")
        results.append({"c": config.c, "ngram_max": config.ngram_max,
                        "fold_macro_f1": scores.tolist(), "mean_macro_f1": float(scores.mean()),
                        "std_macro_f1": float(scores.std()), "baseline": config == BASELINE})
    # Deterministic ties prefer lower C, then fewer ngrams. No holdout selection.
    best = sorted(results, key=lambda r: (-r["mean_macro_f1"], r["c"], r["ngram_max"]))[0]
    baseline = next(row for row in results if row["baseline"])
    return {
        "protocol": "legacy-intent-training-partition-stratified-3fold-v1",
        "source": "Synthetic INTENT_CORPUS in services/ml/app/training.py; not cooperative records",
        "source_sha256": hashlib.sha256(frame.to_json(orient="records").encode()).hexdigest(),
        "seed": 42, "training_rows": len(training_ids), "excluded_legacy_test_rows": len(excluded_test_ids),
        "environment": {"python": platform.python_version(), "scikit_learn": version("scikit-learn"), "numpy": version("numpy")},
        "excluded_test_ids": excluded_test_ids.tolist(), "folds": fold_evidence,
        "metric": "macro_f1", "results": results,
        "selected_development_configuration": {"c": best["c"], "ngram_max": best["ngram_max"]},
        "cv_delta_from_baseline": best["mean_macro_f1"] - baseline["mean_macro_f1"],
        "serving_model_changed": False,
        "limitations": ["24 synthetic development rows only; no production accuracy claim",
                         "Selection and comparison share CV folds: selection bias, not a final test estimate",
                         "Existing legacy test partition excluded; F4 data/artifacts/holdout not used",
                         "No final refit, model serialization, provider call or deployment"],
    }


if __name__ == "__main__":
    print(json.dumps(run_intent_study(), indent=2, allow_nan=False))
