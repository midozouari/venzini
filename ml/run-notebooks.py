"""Runs the notebooks from start to end and keeps their outputs: python ml/run-notebooks.py [03 04]

With numbers, only those notebooks. Without, all of them.
With VENZINI_REHEARSAL=1, the notebooks 5 and 6 test the year 2025 and write only in the private folder.
"""

import sys
from pathlib import Path

import nbformat
from nbclient import NotebookClient

sys.path.insert(0, str(Path(__file__).parent / "src"))

from paths import PRIVATE, REHEARSAL  # noqa: E402

FOLDER = Path(__file__).parent / "notebooks"

OUT = PRIVATE / "rehearsal" if REHEARSAL else FOLDER  # the rehearsal of the final test never changes a notebook of git
OUT.mkdir(parents=True, exist_ok=True)

for file in sorted(FOLDER.glob("*.ipynb")):
    if sys.argv[1:] and file.name[:2] not in sys.argv[1:]:
        continue
    notebook = nbformat.read(file, as_version=4)
    NotebookClient(notebook, timeout=1800, kernel_name="python3", resources={"metadata": {"path": str(FOLDER)}}).execute()
    for cell in notebook.cells:
        cell.metadata.pop("execution", None)  # the hours of the run: they would change each time
    nbformat.write(notebook, OUT / file.name)
    print(f"{file.name}: done", flush=True)
