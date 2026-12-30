"""Where the files are. Nothing in private-data/ ever goes to git."""

import os
from pathlib import Path

ML = Path(__file__).resolve().parents[1]
PRIVATE = ML.parent / "private-data" / "phase-9"
RAW = PRIVATE / "raw"
CLEAN = PRIVATE / "clean"
# The rehearsal of the final test (P9-T4): the same code on 2025, with its results in the private folder.
REHEARSAL = os.environ.get("VENZINI_REHEARSAL") == "1"
RESULTS = PRIVATE / "rehearsal" if REHEARSAL else ML / "results"
CHARTS = RESULTS / "charts"
STEPS_FILE = RESULTS / "data-steps.json"
MODEL_STEPS_FILE = RESULTS / "model-steps.json"
TEST_STEPS_FILE = RESULTS / "test-steps.json"
FORMULA_FILE = RESULTS / "formula-forecasts.parquet"
MODELS = ML / "models"
