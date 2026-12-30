"""Where the files are. Nothing in private-data/ ever goes to git."""

from pathlib import Path

ML = Path(__file__).resolve().parents[1]
PRIVATE = ML.parent / "private-data" / "phase-9"
RAW = PRIVATE / "raw"
CLEAN = PRIVATE / "clean"
RESULTS = ML / "results"
CHARTS = RESULTS / "charts"
STEPS_FILE = RESULTS / "data-steps.json"
MODEL_STEPS_FILE = RESULTS / "model-steps.json"
MODELS = ML / "models"
