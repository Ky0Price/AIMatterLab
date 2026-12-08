"""Bounded IO and process identity helpers (Python 3.10+)."""
import hashlib
import json
import os
import secrets
import stat
import subprocess
from pathlib import Path


def atomic_json(path, value):
    path = Path(path)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temp, path)


def publish_new_file(destination, writer, *, directory=None, validate=None):
    """Publish a complete file without replacing an existing name."""
    staged = (directory or destination.parent) / ('.publish-' + secrets.token_hex(16))
    output = staged.open('xb')
    try:
        with output:
            writer(output)
            output.flush()
            os.fsync(output.fileno())
        if validate is not None:
            validate(staged)
        try:
            if os.name == 'nt':
                os.rename(staged, destination)  # Windows rename rejects existing targets.
            else:
                os.link(staged, destination)
        except FileExistsError:
            return False
        return True
    finally:
        staged.unlink(missing_ok=True)


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def read_bounded_unlinked(path, limit, *, scope_error, changed_error, require_regular=True):
    """Read the caller's prechecked path and verify the same file remains there."""
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
    try:
        before = os.fstat(descriptor)
        if before.st_size > limit or (require_regular and not stat.S_ISREG(before.st_mode)):
            raise ValueError(scope_error)
        with os.fdopen(descriptor, "rb", closefd=False) as stream:
            data = stream.read(limit + 1)
        after = os.fstat(descriptor)
        current = path.stat()
        observed = (after.st_dev, after.st_ino)
        if (len(data) > limit or path.is_symlink() or path.resolve() != path
                or (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns)
                != (*observed, after.st_size, after.st_mtime_ns)
                or observed != (current.st_dev, current.st_ino)):
            raise ValueError(changed_error)
        return data
    finally:
        os.close(descriptor)


def stable_file_snapshot(path, *, include_bytes=False, max_bytes=None, byte_range=None):
    """Hash one observed file, optionally retaining all bytes or a half-open range."""
    def file_version(info):
        return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns)

    def fingerprint(info):
        return (*file_version(info), info.st_ctime_ns, getattr(info, 'st_birthtime_ns', None))

    path = Path(path)
    if path.is_symlink():
        raise ValueError("Snapshot source must not be a symbolic link")
    changed = "File changed while creating its hash snapshot; retry explicitly"
    with path.open("rb") as stream:
        before = os.fstat(stream.fileno())
        named_before = path.stat()
        # Windows CPython with birthtime may report creation time as the path
        # ctime but the actual change time as the descriptor ctime. Compare
        # ctime within each source; match the open file to its name using the
        # common file identity, size, write time and creation time instead.
        windows_birthtime = (os.name == 'nt'
                             and hasattr(before, 'st_birthtime_ns')
                             and hasattr(named_before, 'st_birthtime_ns'))

        def named_version(info):
            if windows_birthtime:
                return (*file_version(info), info.st_birthtime_ns)
            return fingerprint(info)

        if path.is_symlink() or named_version(before) != named_version(named_before):
            raise ValueError(changed)
        if max_bytes is not None and before.st_size > max_bytes:
            raise ValueError("Snapshot exceeds the requested byte budget")
        if byte_range is not None and byte_range[0] > before.st_size:
            # Preserve the filesystem's seek/read behavior for requests past EOF.
            stream.seek(byte_range[0])
            stream.read(byte_range[1] - byte_range[0])
            stream.seek(0)
        hasher = hashlib.sha256()
        parts = []
        total = 0
        while True:
            block = stream.read(1024 * 1024)
            if not block:
                break
            block_start = total
            total += len(block)
            if max_bytes is not None and total > max_bytes:
                raise ValueError("Snapshot grew beyond the requested byte budget")
            hasher.update(block)
            if include_bytes:
                parts.append(block)
            elif byte_range is not None:
                start, end = byte_range
                if start < total and block_start < end:
                    parts.append(block[max(0, start - block_start):end - block_start])
        after = os.fstat(stream.fileno())
    named_after = path.stat()
    if (fingerprint(before) != fingerprint(after)
            or fingerprint(named_before) != fingerprint(named_after)
            or named_version(after) != named_version(named_after)
            or total != after.st_size or path.is_symlink()):
        raise ValueError(changed)
    result = {"size":total, "sha256":hasher.hexdigest(), "mtime_ns":after.st_mtime_ns, "hash_status":"snapshot"}
    return (result, b"".join(parts)) if include_bytes or byte_range is not None else result


def contained(path, roots):
    candidate = Path(path).expanduser().resolve()
    if not any(candidate == Path(root).expanduser().resolve() or
               Path(root).expanduser().resolve() in candidate.parents for root in roots):
        raise ValueError("Path is outside the authorized roots")
    return candidate


def leaf(name):
    if not isinstance(name, str) or not name or name in (".", "..") or "/" in name or "\\" in name:
        raise ValueError("Input names must be simple file names")
    return name


def identity(pid):
    if os.name != "posix" or not Path("/proc").exists():
        return None
    try:
        raw = Path(f"/proc/{int(pid)}/stat").read_text()
        fields = raw[raw.rfind(")") + 2:].split()
        if fields[0] == "Z":
            return None
        return {"pid": int(pid), "start": fields[19],
                "boot": Path("/proc/sys/kernel/random/boot_id").read_text().strip()}
    except (OSError, ValueError, IndexError):
        return None


def alive(expected):
    return bool(expected and identity(expected["pid"]) == expected)


def run_json(python, module_file, command, payload, env=None, timeout=90):
    try:
        result = subprocess.run([python, str(module_file), command], input=json.dumps(payload),
                                text=True, capture_output=True, env=env, timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        detail = exc.stderr or b""
        if isinstance(detail, bytes):
            detail = detail.decode("utf-8", errors="replace")
        raise ValueError(f"Scientific {command} timed out after {timeout}s; last diagnostics: {detail[-4000:]}") from exc
    if result.returncode:
        stderr = result.stderr if len(result.stderr) <= 6000 else result.stderr[:2000] + "\n... diagnostic tail ...\n" + result.stderr[-4000:]
        raise ValueError(f"Scientific {command} exited with code {result.returncode}; stderr: {stderr}\nstdout: {result.stdout[-2000:]}")
    lines = result.stdout.strip().splitlines()
    if not lines:
        raise ValueError("Scientific check returned no result")
    return json.loads(lines[-1])
