"""Regenerate or verify the shared graph fixture from immutable upstream Git blobs.

Run python scripts/pygas-catalog-fixture.py PATH_TO_PYGAS_GIT --check. This reads
only the public files used by the AST catalogue. No checkout or import of pyGAS.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REVISION = "2a5bf4e42a0dc7fc5d1c0a1c7afd76c2f1f3edf8"
SNAPSHOT = ROOT / "tests" / "fixtures" / "pygas-catalog-2a5bf4e4.json"
sys.path.insert(0, str(ROOT / "backend" / "worker"))
from studio_worker.tools.pygas_catalog import catalog


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repository", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    repo = args.repository.resolve()
    hints = json.loads((ROOT / "backend/worker/studio_worker/pygas-editor-hints.json").read_text(encoding="utf-8"))
    files = set(hints["source_files"]) | set(hints["settings_schema"]["source_files"]) | {"tools/cv_bias_gui_server.py"}
    revision = next(row for row in hints["reviewed_revisions"] if row["commit"] == REVISION)
    for dependencies in revision.get("required_helpers", {}).values():
        files.update(dependencies)
    with tempfile.TemporaryDirectory() as folder:
        for name in sorted(files):
            contents = subprocess.check_output(["git", "-c", "safe.directory="+repo.as_posix(), "-C", str(repo), "cat-file", "blob", REVISION+":"+name])
            destination = Path(folder) / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(contents)
        snapshot = catalog({"id": "pygas", "root": folder, "commit": REVISION, "dirty": False})
    if args.check:
        if json.loads(SNAPSHOT.read_text(encoding="utf-8")) != snapshot:
            raise SystemExit("The versioned catalogue fixture differs from the parsed upstream revision.")
    else:
        SNAPSHOT.write_bytes((json.dumps(snapshot, ensure_ascii=False, indent=2)+"\n").encode("utf-8"))
    print(REVISION, SNAPSHOT.name)


if __name__ == "__main__":
    main()
