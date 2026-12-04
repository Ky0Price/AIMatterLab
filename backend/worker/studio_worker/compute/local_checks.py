"""Trusted worker entry point for preflight in a formal local compute allocation."""
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from studio_worker.tools.adapters import Adapter


def main():
    payload = json.load(sys.stdin)
    run, options = payload["run"], payload["options"]
    adapter = Adapter(run["engine"])
    environment = run["environment_snapshot"]
    directory = Path(run["directory"]) / "results"
    kind = sys.argv[1]
    if kind == "probe":
        result = adapter.probe(environment)
    elif kind == "validate":
        result = adapter.validate(run, environment, directory, **options)
    elif kind == "producer-observation":
        from studio_worker.infrastructure.util import run_json
        from studio_worker.tools.adapters import process_env, SCIENTIFIC
        operation = options['operation']
        if operation not in ('structure', 'render_pygas'):
            raise ValueError('Unknown producer observation')
        result = run_json(environment['executables']['python'], SCIENTIFIC, operation, options['payload'],
                          process_env(environment), timeout=options['timeout'])
    elif kind == "execution":
        result = adapter.execution_check(run, environment, directory)
    else:
        raise ValueError("Unknown compute preflight")
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(str(exc))
