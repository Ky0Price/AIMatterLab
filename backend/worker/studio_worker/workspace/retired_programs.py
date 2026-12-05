"""Remove only an installed SSH worker's verified program files after handoff."""
from contextlib import ExitStack, contextmanager
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import stat
from uuid import uuid4


_PENDING = '.aimatterlab-retired-programs.json'
_BUILD = re.compile('[0-9a-f]{20}')
_FILE_LIMIT = 2 * 1024 * 1024
_PACKAGE_LIMIT = 8 * 1024 * 1024


def _program_name(name):
    from ssh_service_bridge import JSON_FILES, TOP_LEVEL
    parts = name.split('/')
    return (all(part not in ('', '.', '..', '__pycache__', 'tests') for part in parts)
            and (name in TOP_LEVEL or name in JSON_FILES or
                 name.startswith('studio_worker/') and name.endswith('.py')))


@contextmanager
def _directory(path, *, parent=None, mount=None):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        info = os.fstat(fd)
        if info.st_uid != os.getuid() or info.st_mode & 0o022 or (mount is not None and _mount_id(fd) != mount):
            raise ValueError('Unverified retired program directory')
        yield fd
    finally:
        os.close(fd)


def _mount_id(fd):
    # st_dev alone cannot distinguish a bind mount of a different workspace.
    for line in Path(f'/proc/self/fdinfo/{fd}').read_text().splitlines():
        if line.startswith('mnt_id:'):
            return int(line.split()[1])
    raise ValueError('Retired program mount unavailable')


def _read_file(directory, name):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022
                or info.st_dev != os.fstat(directory).st_dev or info.st_nlink != 1 or info.st_size > _FILE_LIMIT):
            raise ValueError('Unverified retired program file')
        data = stream.read(_FILE_LIMIT + 1)
        if len(data) != info.st_size:
            raise ValueError('Retired program file changed')
        return data


def _program_files(directory):
    mount = _mount_id(directory)
    for prefix, dirs, names, fd in os.fwalk('.', dir_fd=directory):
        rel = Path(prefix)
        if _mount_id(fd) != mount:
            raise ValueError('Retired program directory crosses a mount')
        dirs[:] = [name for name in dirs if name not in ('__pycache__', 'tests') and
                   (rel.parts or name == 'studio_worker')]
        for name in names:
            key = (rel / name).as_posix()
            if _program_name(key):
                yield key, fd, name


def _inventory(directory, identifier, token):
    # Recompute the same ordered digest as ssh_service_bridge.stage_runtime.
    # Incidental files in the directory do not become deletion inputs.
    marker = _read_file(directory, 'runtime.json')
    receipt = json.loads(marker)
    payload, size = {}, 0
    for key, fd, name in _program_files(directory):
        payload[key] = _read_file(fd, name)
        size += len(payload[key])
        if size > _PACKAGE_LIMIT:
            raise ValueError('Invalid SSH program inventory')
    digest = hashlib.sha256()
    for key in sorted(payload, key=lambda name: name.encode()):
        digest.update(key.encode())
        digest.update(payload[key])
    if receipt != {'id':identifier, 'files':len(payload)} or digest.hexdigest()[:20] != identifier:
        raise ValueError('Retired program build does not match its runtime identity')
    payload['runtime.json'] = marker
    return {'token':token, 'runtime':identifier,
            'files':{key:hashlib.sha256(data).hexdigest() for key, data in payload.items()}}


def _rmdir(directory, name):
    try:
        os.rmdir(name, dir_fd=directory)
    except OSError as exc:
        if exc.errno not in (errno.ENOTEMPTY, errno.EEXIST, errno.ENOENT):
            raise


def _remove_verified(directory, name, expected, scratch):
    try:
        os.stat(scratch, dir_fd=directory, follow_symlinks=False)
    except FileNotFoundError:
        if hashlib.sha256(_read_file(directory, name)).hexdigest() != expected:
            raise ValueError('Retired program contents changed after review')
        # Move the name before committing deletion. A concurrent replacement
        # at the original name cannot be removed by the subsequent unlink.
        os.rename(name, scratch, src_dir_fd=directory, dst_dir_fd=directory)
    try:
        if hashlib.sha256(_read_file(directory, scratch)).hexdigest() != expected:
            raise ValueError('Retired program was replaced during cleanup')
    except (ValueError, OSError):
        # Restore without replacing anything newly put at the original name.
        # A conflict leaves both objects intact for a later review.
        os.link(scratch, name, src_dir_fd=directory, dst_dir_fd=directory, follow_symlinks=False)
        os.unlink(scratch, dir_fd=directory)
        raise
    os.unlink(scratch, dir_fd=directory)


def _clean_build(identifier, directory, token):
    # The receipt survives interruption between individual unlinks. On retry
    # each remaining file must still match the originally verified contents.
    try:
        plan = json.loads(_read_file(directory, _PENDING))
    except FileNotFoundError:
        try:
            plan = _inventory(directory, identifier, token)
        except FileNotFoundError:
            if next(_program_files(directory), None) is None:
                return  # Only unrelated files remain after a previous cleanup.
            raise
        plan['nonce'] = uuid4().hex
        temporary = _PENDING + '.' + uuid4().hex
        writer = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory)
        try:
            with os.fdopen(writer, 'w', encoding='utf-8') as output:
                json.dump(plan, output)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, _PENDING, src_dir_fd=directory, dst_dir_fd=directory)
        finally:
            try:
                os.unlink(temporary, dir_fd=directory)
            except FileNotFoundError:
                pass
        os.fsync(directory)
    if (not isinstance(plan, dict) or plan.get('token') != token or plan.get('runtime') != identifier
            or not re.fullmatch('[0-9a-f]{32}', str(plan.get('nonce')))
            or not isinstance(plan.get('files'), dict) or 'runtime.json' not in plan['files']
            or not all((key == 'runtime.json' or _program_name(key)) and
                       isinstance(value, str) and re.fullmatch('[0-9a-f]{64}',value)
                       for key, value in plan['files'].items())):
        raise ValueError('Retired program cleanup receipt unavailable')
    # Pin every parent before removing its children: a link or conflicting
    # mount cannot redirect an unlink to a different workspace.
    with ExitStack() as stack:
        directories = {Path('.'):directory}
        mount = _mount_id(directory)
        for key, expected in sorted(plan['files'].items()):
            entry = Path(key)
            try:
                for parent in reversed(entry.parents):
                    if parent not in directories:
                        directories[parent] = stack.enter_context(_directory(
                            parent.name, parent=directories[parent.parent], mount=mount))
                fd = directories[entry.parent]
                scratch = '.retiring-' + plan['nonce'] + '-' + hashlib.sha256(key.encode()).hexdigest()
                _remove_verified(fd, entry.name, expected, scratch)
            except FileNotFoundError:
                continue
        for parent in sorted(directories, key=lambda value: len(value.parts), reverse=True):
            os.fsync(directories[parent])
            if parent.parts:
                _rmdir(directories[parent.parent], parent.name)
    os.unlink(_PENDING, dir_fd=directory)


def clean_retired_programs(root, token):
    """Return False if a checked program build still needs a later retry."""
    root = Path(root)
    if root.resolve(strict=True) != root:
        return False
    complete = True
    with _directory(root) as source:
        mount = _mount_id(source)
        for cache in ('runtimes', '.retired-runtimes'):
            try:
                with _directory(cache, parent=source, mount=mount) as directory:
                    for identifier in os.listdir(directory):
                        if not _BUILD.fullmatch(identifier):
                            continue
                        try:
                            with _directory(identifier, parent=directory, mount=mount) as build:
                                if not os.listdir(build):
                                    _rmdir(directory, identifier)
                                    continue
                                _clean_build(identifier, build, token)
                            _rmdir(directory, identifier)
                        except (OSError, ValueError, TypeError):
                            complete = False
                _rmdir(source, cache)
            except FileNotFoundError:
                continue
            except (OSError, ValueError):
                complete = False
    return complete
