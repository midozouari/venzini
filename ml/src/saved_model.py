"""The three final models as files: how they are written, read and used (ml/models)."""

import json

import lightgbm as lgb
import numpy as np

from models import put_in_order
from paths import MODELS

VERSION = "fc-ml-1.0.0"
PARTS = ("low", "middle", "high")


class SavedModel:
    """Reads the files, then gives the low, middle and high ratio. This is what TypeScript must do too (P9-T5)."""

    def __init__(self, folder=MODELS, version=VERSION):
        self.about = json.loads((folder / f"{version}.json").read_text("utf-8"))
        self.inputs = self.about["inputs"]
        self.trees = {part: lgb.Booster(model_file=str(folder / self.about["files"][part])) for part in PARTS}

    def raw(self, x):
        return {part: tree.predict(x, num_threads=1) for part, tree in self.trees.items()}

    def predict(self, x):
        raw, add = self.raw(x), self.about["range_adjustment"]
        return put_in_order(raw["low"] - add, raw["middle"], raw["high"] + add)


def write_models(trees, inputs, adjustment, **about):
    MODELS.mkdir(exist_ok=True)
    files = {part: f"{VERSION}-{part}.txt" for part in PARTS}
    for part, file in files.items():
        (MODELS / file).write_text(trees[part].model_to_string(), encoding="utf-8", newline="\n")
    content = {
        "version": VERSION,
        "inputs": list(inputs),
        "output": "sales of the target day / average sales of the 28 days up to the reference day",
        "range_adjustment": adjustment,
        "order_of_steps": [
            "low = low model - range_adjustment; middle = middle model; high = high model + range_adjustment",
            "middle = max(middle, 0); low = low limited to 0..middle; high = max(high, middle)",
            "litres = ratio x average of the 28 days",
        ],
        "files": files,
        **about,
    }
    (MODELS / f"{VERSION}.json").write_text(json.dumps(content, indent=2, ensure_ascii=False) + "\n", "utf-8", newline="\n")


def write_cases(name, inputs, cases):
    """A file of ml/models with one case per line."""
    head = json.dumps({"version": VERSION, "inputs": inputs}, indent=2)[:-2]
    lines = ",\n".join("    " + json.dumps(case) for case in cases)
    (MODELS / name).write_text(f'{head},\n  "cases": [\n{lines}\n  ]\n}}\n', "utf-8", newline="\n")


def write_reference_cases(rows, count=200, seed=42):
    """Real rows with their inputs and the exact outputs of the SAVED files, to check the TypeScript version."""
    model = SavedModel()
    chosen = np.sort(np.random.default_rng(seed).choice(len(rows.about), count, replace=False))
    x = rows.matrix(model.inputs)[chosen].astype("float64")
    raw, final = model.raw(x), model.predict(x)
    cases = [
        {
            "inputs": x[i].tolist(),
            "raw": {part: float(raw[part][i]) for part in PARTS},
            "output": {part: float(final[j][i]) for j, part in enumerate(PARTS)},
        }
        for i in range(count)
    ]
    write_cases("reference-cases.json", model.inputs, cases)
    return cases


def size_mb():
    return sum(file.stat().st_size for file in MODELS.glob(f"{VERSION}-*.txt")) / 1e6
