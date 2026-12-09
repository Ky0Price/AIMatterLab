"""Load the launcher's flat, local worker inventory and run it exactly once."""

import argparse
import fnmatch
import importlib
import importlib.util
import json
import re
import stat
import sys
import unittest
from pathlib import Path


def report_not_run(reason, message):
    print(json.dumps({"status": "not_run", "reason": reason, "message": message}), file=sys.stderr)
    return 2


def import_problem(test_file, error):
    # Keep loading the other selected modules; unittest reports skips or full
    # tracebacks from broken imports alongside normal test results.
    def test():
        raise error

    return unittest.FunctionTestCase(test, description=f"import {test_file}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("-s", "--start-directory", required=True, type=Path)
    parser.add_argument("-p", "--pattern", default="test_*.py")
    parser.add_argument("-v", "--verbose", action="store_true")
    parser.add_argument("files", nargs="+")
    args = parser.parse_args()

    start = args.start_directory
    if not all(stat.S_ISDIR(directory.lstat().st_mode) for directory in (start.parent.parent, start.parent, start)):
        return report_not_run("invalid_test_directory", "Worker test inventory must be in ordinary repository directories.")
    # Match the path setup of `python -m unittest discover` from backend/worker.
    if not getattr(sys.flags, "safe_path", False):
        sys.path[0] = str(Path.cwd())
    if str(start) not in sys.path:
        sys.path.insert(0, str(start))
    loader = unittest.TestLoader()
    suite = unittest.TestSuite()
    for name in args.files:
        if not re.fullmatch(r"test_\w*\.py", name) or not fnmatch.fnmatch(name, args.pattern):
            continue
        file = start / name
        if not stat.S_ISREG(file.lstat().st_mode):
            continue
        module_name = file.stem
        try:
            spec = importlib.util.find_spec(module_name)
            if spec is None or spec.origin is None or Path(spec.origin).resolve() != file.resolve():
                raise ImportError(f"Wrong import location for selected worker test {file}")
            module = importlib.import_module(module_name)
        except Exception as error:
            suite.addTest(import_problem(file, error))
        else:
            suite.addTest(loader.loadTestsFromModule(module, pattern=args.pattern))

    if not suite.countTestCases():
        return report_not_run("no_unittest_cases", f"No unittest cases loaded for pattern {args.pattern!r}.")
    result = unittest.TextTestRunner(verbosity=2 if args.verbose else 1).run(suite)
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    sys.exit(main())
