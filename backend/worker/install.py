"""Deploy worker source to an immutable Linux runtime before starting a daemon."""
import argparse
import errno
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from runtime_resources import runtime_content_identity, verify_tool_contract, worker_files


def verify_runtime(runtime, files, receipt):
    marker = runtime / 'runtime.json'
    try:
        if (not runtime.is_symlink() and worker_files(runtime) == list(files)
                and not marker.is_symlink() and marker.is_file() and marker.stat().st_size <= 1024
                and json.loads(marker.read_text(encoding='utf-8')) == receipt):
            for name, content in files.items():
                installed = runtime / name
                if installed.stat().st_size != len(content) or installed.read_bytes() != content:
                    break
            else:
                return
    except (OSError, ValueError):
        pass
    raise ValueError('Worker runtime does not match the bundled release')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', required=True)
    parser.add_argument('--root', required=True)
    args = parser.parse_args()
    source = Path(args.source).resolve()
    root = Path(args.root).expanduser().resolve()
    verify_tool_contract(source)
    files = {name: (source / name).read_bytes() for name in worker_files(source)}
    version = runtime_content_identity(files)
    receipt = {'id': version, 'files': len(files)}
    parent = root / 'runtimes'
    runtime = parent / version
    root.mkdir(parents=True, exist_ok=True)
    root.chmod(0o700)
    parent.mkdir(exist_ok=True)
    if parent.is_symlink():
        raise ValueError('Worker runtime does not match the bundled release')

    if not runtime.exists() and not runtime.is_symlink():
        with TemporaryDirectory(prefix='staging-', dir=parent) as folder:
            staging = Path(folder)
            for name, content in files.items():
                target = staging / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
            (staging / 'runtime.json').write_text(json.dumps(receipt), encoding='utf-8')
            verify_runtime(staging, files, receipt)
            try:
                staging.rename(runtime)
            except OSError as error:
                if error.errno not in (errno.EEXIST, errno.ENOTEMPTY):
                    raise
                # Another installer published while this one staged. Check its release below.

    verify_runtime(runtime, files, receipt)
    print(json.dumps({'path': str(runtime), 'id': version}))


if __name__ == '__main__':
    main()
