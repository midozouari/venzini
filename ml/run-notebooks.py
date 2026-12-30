"""Runs the notebooks from start to end and keeps their outputs: python ml/run-notebooks.py [03 04]

With numbers, only those notebooks. Without, all of them.
"""

import sys
from pathlib import Path

import nbformat
from nbclient import NotebookClient

FOLDER = Path(__file__).parent / "notebooks"

for file in sorted(FOLDER.glob("*.ipynb")):
    if sys.argv[1:] and file.name[:2] not in sys.argv[1:]:
        continue
    notebook = nbformat.read(file, as_version=4)
    NotebookClient(notebook, timeout=1800, kernel_name="python3", resources={"metadata": {"path": str(FOLDER)}}).execute()
    for cell in notebook.cells:
        cell.metadata.pop("execution", None)  # the hours of the run: they would change each time
    nbformat.write(notebook, file)
    print(f"{file.name}: done", flush=True)
