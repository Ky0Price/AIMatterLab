"""Replay the graph-capable pyGAS source receipt used by both editor and worker tests."""
import json
from pathlib import Path

CATALOG = Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "pygas-catalog-2a5bf4e4.json"

def graph_catalog():
    return json.loads(CATALOG.read_text(encoding="utf-8"))
