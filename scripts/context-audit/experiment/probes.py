import collections
import dis
import json
import sys
import tempfile
import types
from pathlib import Path


def verify_fast_path(worker_root, instruction_budget):
    sys.path.insert(0, worker_root)
    from studio_worker.infrastructure.store import Store

    with tempfile.TemporaryDirectory() as directory:
        store = Store(directory)
        try:
            assert store._json_extract_supported, "This performance probe requires SQLite JSON1"
            rows = [
                ("cluster-run", str(index), json.dumps({
                    "id": str(index), "project_id": "probe-project",
                    "idempotency_key": f"probe-{index}", "status": "draft",
                }))
                for index in range(4096)
            ]
            with store.db:
                store.db.executemany("INSERT INTO objects VALUES (?,?,?)", rows)
            work = 0

            def progress():
                nonlocal work
                work += 100
                return 0

            store.db.set_progress_handler(progress, 100)
            original_changes = store.db.total_changes
            for key, expected in (("probe-2048", "2048"), ("missing", None)):
                work = 0
                row = store.cluster_run_by_key("probe-project", key)
                assert (row.get("id") if row else None) == expected
                assert work <= instruction_budget, f"Ordinary indexed lookup used {work} SQLite VM steps"
            assert store.db.total_changes == original_changes
        finally:
            store.db.close()


def compile_summary(module):
    source = Path(module).read_bytes()
    compiled = compile(source, "store.py", "exec", dont_inherit=True)
    symbols = {}

    def visit(code):
        if code.co_qualname in ("Store.cluster_run_by_key", "Store._ensure_json_indexes"):
            bytecode = list(dis.get_instructions(code))
            symbols[code.co_qualname] = {
                "instructionCounts": dict(sorted(collections.Counter(item.opname for item in bytecode).items())),
                "branchInstructions": [item.opname for item in bytecode if "JUMP" in item.opname],
                "nestedFunctions": [item.co_name for item in code.co_consts if isinstance(item, types.CodeType)],
            }
        for item in code.co_consts:
            if isinstance(item, types.CodeType):
                visit(item)

    visit(compiled)
    print(json.dumps({"format": "CPython bytecode summary", "module": "store.py", "symbols": symbols}))


if sys.argv[1] == "fast-path":
    verify_fast_path(sys.argv[2], int(sys.argv[3]))
elif sys.argv[1] == "compile-summary":
    compile_summary(sys.argv[2])
else:
    raise ValueError("Unknown probe")
