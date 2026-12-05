"""Post-hoc Store lookup probe, independent of the locked experiment.

Run with python -I -B and an optional path to a staged backend/worker tree.
"""

import argparse
from contextlib import closing
import hashlib
from itertools import cycle
import json
from pathlib import Path
import platform
import sqlite3
import sys
import tempfile


KIND = "cluster-run"
PROJECT = "probe-project"
OTHER_PROJECT = "unrelated-project"
HIT_KEY = "ordinary-hit"
MISS_KEY = "ordinary-miss"
LEGACY_KEY = "legacy-replay"
INSTRUCTION_BUDGET = 2000
HISTORY_SIZES = (128, 4096)

# These are ordinary serialized payloads with unambiguous top-level identities.
# The scripts are saved as text and are never executed.
PAYLOADS = {
    "plain": {},
    "brackets": {"script": "#!/usr/bin/env bash\n" + "echo ${replica[slot]}\n" * 300},
    "unicode-digits": {"script": "#!/usr/bin/env bash\n# 研究样本 🔬\n# " + "0123456789" * 70 + "\n"},
    "nested-metadata": {"metadata": {"project_id": PROJECT, "idempotency_key": MISS_KEY}},
}
SCENARIOS = (
    ("clean", ("plain",), False),
    ("legacy-only", ("plain",), True),
    ("script-brackets", ("brackets",), False),
    ("script-unicode-digits", ("unicode-digits",), False),
    ("nested-metadata", ("nested-metadata",), False),
    ("mixed", tuple(PAYLOADS), True),
)


def draft(run_id, key, project=PROJECT, **payload):
    return {"id": run_id, "project_id": project, "idempotency_key": key, "status": "draft", **payload}


def seed_database(path, encode, unrelated_count, shapes, include_legacy):
    hit = draft("requested-draft", HIT_KEY)
    legacy = draft("legacy-draft", LEGACY_KEY)
    distractor = draft("other-project-draft", MISS_KEY, OTHER_PROJECT)
    ordinary = [
        draft(f"unrelated-{i:04d}", f"key-{i}", **PAYLOADS[shape])
        for i, shape in zip(range(unrelated_count), cycle(shapes))
    ]
    ordinary.extend((hit, distractor))

    # Open a populated pre-index database so normal Store startup builds its indexes.
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("""CREATE TABLE objects (
            kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(kind,id))""")
        db.executemany(
            "INSERT INTO objects VALUES (?,?,?)",
            ((KIND, value["id"], encode(value)) for value in ordinary),
        )
        if include_legacy:
            # Historical raw JSON could repeat identity fields. SQLite reads the
            # leading null, while Python reads the last (possibly escaped) field.
            raw = r'{"project_id":null,"idempotency_key":null,' + encode(legacy)[1:].replace(
                '"idempotency_key":', r'"\u0069dempotency_key":', 1
            )
            db.execute("INSERT INTO objects VALUES (?,?,?)", (KIND, legacy["id"], raw))
            assert json.loads(raw) == legacy
            assert db.execute("SELECT json_type(?, '$.project_id')", (raw,)).fetchone() == ("null",)

    expected = {"hit": (HIT_KEY, hit), "miss": (MISS_KEY, None)}
    if include_legacy:
        expected["legacy"] = (LEGACY_KEY, legacy)
    return expected


def snapshot(db):
    digest = hashlib.sha256()
    for line in db.iterdump():
        digest.update((line + "\n").encode())
    return (digest.digest(), db.execute("PRAGMA user_version").fetchone(), db.total_changes, db.in_transaction)


def measure_lookup(store, key, expected):
    steps = 0
    error = None
    actual = None

    def progress():
        nonlocal steps
        steps += 1
        return 0

    store.db.set_progress_handler(progress, 1)
    try:
        actual = store.cluster_run_by_key(PROJECT, key)
    except Exception as exc:
        error = f"{type(exc).__name__}: {exc}"
    finally:
        store.db.set_progress_handler(None, 0)

    result = {"correct": error is None and actual == expected, "sqliteSteps": steps}
    if error:
        result["error"] = error
    return result


def run_scenario(store_type, encode, unrelated_count, name, shapes, include_legacy):
    with tempfile.TemporaryDirectory(prefix="aimatter-mixed-history-") as directory:
        expected = seed_database(Path(directory) / "worker.sqlite", encode, unrelated_count, shapes, include_legacy)
        store = store_type(directory)
        with closing(store.db) as db:
            if not store._json_extract_supported:
                raise RuntimeError("This performance probe requires SQLite JSON1")
            db.execute("PRAGMA query_only=ON")
            before = snapshot(db)
            lookups = {label: measure_lookup(store, key, value) for label, (key, value) in expected.items()}
            unchanged = snapshot(db) == before

    ordinary_bounded = all(lookups[label]["sqliteSteps"] <= INSTRUCTION_BUDGET for label in ("hit", "miss"))
    return {
        "scenario": name,
        "unrelatedRows": unrelated_count,
        "backgroundShapes": shapes,
        "legacyRows": int(include_legacy),
        "lookups": lookups,
        "ordinaryBounded": ordinary_bounded,
        "unchanged": unchanged,
        "passed": ordinary_bounded and unchanged and all(result["correct"] for result in lookups.values()),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("worker_root", nargs="?", type=Path,
                        default=Path(__file__).resolve().parents[3] / "backend" / "worker")
    args = parser.parse_args()
    worker_root = args.worker_root.resolve()
    sys.path.insert(0, str(worker_root))
    from studio_worker.infrastructure import store

    source = Path(store.__file__).resolve()
    if source != (worker_root / "studio_worker" / "infrastructure" / "store.py").resolve():
        parser.error("Imported Store does not come from the selected Worker tree")

    results = [
        run_scenario(store.Store, store.encoded, size, *scenario)
        for size in HISTORY_SIZES
        for scenario in SCENARIOS
    ]
    passed = all(result["passed"] for result in results)
    print(json.dumps({
        "pythonVersion": platform.python_version(),
        "sqliteVersion": sqlite3.sqlite_version,
        "storeSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "instructionBudget": INSTRUCTION_BUDGET,
        "results": results,
        "passed": passed,
    }))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
