"""Run or preview the versioned two-rule example inside one CPU allocation."""
import argparse
from importlib.metadata import PackageNotFoundError, version
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("preview", "run"))
    parser.add_argument("series", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("The selected output already exists. Inspect the original run or select a fresh output.")
    try:
        installed = version("snakemake")
    except PackageNotFoundError:
        parser.error("Snakemake is missing from the selected Python environment")
    if installed != "9.27.2":
        print(f"Reference environment uses Snakemake 9.27.2; running the selected {installed} CLI.", file=sys.stderr)

    snakefile = Path(__file__).resolve().with_name("Snakefile")
    with TemporaryDirectory(prefix=".snakemake-series-", dir=Path.cwd()) as work:
        root = Path(work)
        shutil.copyfile(args.series, root / "series.txt")
        env = os.environ.copy()
        env.pop("SNAKEMAKE_PROFILE", None)
        env["XDG_CACHE_HOME"] = str(root / "cache")
        env["TMPDIR"] = str(root)
        env["PATH"] = os.pathsep.join((str(Path(sys.executable).parent), env.get("PATH", "")))
        command = [sys.executable, "-m", "snakemake", "--snakefile", str(snakefile),
                   "--workflow-profile", "none", "--executor", "local", "--cores", "1",
                   "--retries", "0", "--nocolor"]
        if args.action == "preview":
            command.append("--dry-run")
        command.append("summary.json")
        with (root / "plan.log").open("wb") as log:
            run = subprocess.run(command, cwd=root, env=env,
                                 stdout=log if args.action == "preview" else None,
                                 stderr=subprocess.STDOUT if args.action == "preview" else None)
        if run.returncode:
            if args.action == "preview":
                with (root / "plan.log").open("rb") as log:
                    shutil.copyfileobj(log, sys.stderr.buffer)
            return run.returncode
        result = root / ("plan.log" if args.action == "preview" else "summary.json")
        with result.open("rb") as source, args.output.open("xb") as output:
            shutil.copyfileobj(source, output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
