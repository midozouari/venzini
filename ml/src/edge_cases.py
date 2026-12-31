"""20 rows with missing and extreme values, and the answers of the saved model: python ml/src/edge_cases.py

They check the TypeScript version where the 200 reference cases do not: a missing input, values far outside the training, and a
value exactly equal to the limit of a question. Each row starts from a reference case. Written to ml/models/edge-cases.json;
a missing value is null there, because JSON has no NaN.
"""

import json

import numpy as np

from paths import MODELS
from saved_model import PARTS, SavedModel, write_cases

FILE = MODELS / "edge-cases.json"
TEMPERATURE = "temperature_vs_28_days"
WEEKDAYS = [f"same_weekday_{k}" for k in range(1, 5)]
SALES = [*WEEKDAYS, "last_7_days", "last_day"]


def first_questions(model, count):
    """The first question of the first trees: the model always asks it, so its limit always matters."""
    trees = model.trees["middle"].dump_model(num_iteration=count)["tree_info"]
    return [(model.inputs[t["tree_structure"]["split_feature"]], t["tree_structure"]["threshold"]) for t in trees]


def changes(model):
    """What is changed in each row: a name and the new values."""
    yield from [("temperature missing", {TEMPERATURE: np.nan})] * 6
    yield "last day missing", {"last_day": np.nan}
    yield "four weekdays missing", dict.fromkeys(WEEKDAYS, np.nan)
    yield "every input missing", dict.fromkeys(model.inputs, np.nan)
    yield "every input 0", dict.fromkeys(model.inputs, 0.0)
    for ratio in (0.01, 5.0):
        yield f"all sales x {ratio}", dict.fromkeys(SALES, ratio)
    for degrees in (-30.0, 30.0):
        yield f"temperature {degrees:+.0f}", {TEMPERATURE: degrees}
    yield "sales x 5 and temperature missing", {**dict.fromkeys(SALES, 5.0), TEMPERATURE: np.nan}
    yield "variation 100", {"variation": 100.0}
    for name, limit in first_questions(model, 4):
        yield f"{name} equal to a limit", {name: limit}


def cases():
    model = SavedModel()
    rows = json.loads((MODELS / "reference-cases.json").read_text("utf-8"))["cases"]
    changed = list(changes(model))
    x = np.array([row["inputs"] for row in rows[:: len(rows) // len(changed)][: len(changed)]])
    for i, (_, values) in enumerate(changed):
        for name, value in values.items():
            x[i, model.inputs.index(name)] = value
    raw, final = model.raw(x), model.predict(x)
    return model.inputs, [
        {
            "what": what,
            "inputs": [None if np.isnan(v) else v for v in x[i].tolist()],
            "raw": {part: float(raw[part][i]) for part in PARTS},
            "output": {part: float(final[j][i]) for j, part in enumerate(PARTS)},
        }
        for i, (what, _) in enumerate(changed)
    ]


if __name__ == "__main__":
    inputs, all_cases = cases()
    write_cases(FILE.name, inputs, all_cases)
    print(len(all_cases), "cases")
