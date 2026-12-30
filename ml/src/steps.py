"""Keeps the numbers of every step, for the report: data-steps.json and model-steps.json in ml/results."""

import json

from paths import STEPS_FILE


class Steps:
    """One section of the file (for example "uk"). Each step says what came in, what went out, and why."""

    def __init__(self, section, file=STEPS_FILE):
        self.section, self.file = section, file
        self.rows = []

    def add(self, step, why, rows_in=None, removed=None, marked=None, rows_out=None, **more):
        row = {"step": step, "rows_in": rows_in, "removed": removed, "marked": marked, "rows_out": rows_out}
        row = {k: int(v) for k, v in row.items() if v is not None and k != "step"}
        self.rows.append({"step": step, **row, **more, "why": why})

    def save(self):
        everything = json.loads(self.file.read_text(encoding="utf-8")) if self.file.exists() else {}
        everything[self.section] = self.rows
        self.file.parent.mkdir(parents=True, exist_ok=True)
        text = json.dumps(everything, indent=2, ensure_ascii=False, sort_keys=False)
        self.file.write_text(text + "\n", encoding="utf-8")
