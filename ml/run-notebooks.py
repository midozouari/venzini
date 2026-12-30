"""Runs both notebooks from start to end and keeps their outputs: python ml/run-notebooks.py"""

from pathlib import Path

import nbformat
from nbclient import NotebookClient

FOLDER = Path(__file__).parent / "notebooks"

for file in sorted(FOLDER.glob("*.ipynb")):
    notebook = nbformat.read(file, as_version=4)
    NotebookClient(notebook, timeout=900, kernel_name="python3", resources={"metadata": {"path": str(FOLDER)}}).execute()
    for cell in notebook.cells:
        cell.metadata.pop("execution", None)  # the hours of the run: they would change each time
    nbformat.write(notebook, file)
    print(f"{file.name}: done")
