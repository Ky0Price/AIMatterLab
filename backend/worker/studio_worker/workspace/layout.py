"""No-follow worker-generated directories and reconstructible metadata mirrors."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import stat


def parts(relative):
    if type(relative) is not str or not relative or Path(relative).is_absolute() or '\\' in relative or any(part in ('', '.', '..') for part in relative.split('/')):
        raise ValueError('Owned relative workflow path required')
    return relative.split('/')


def file_identity(info):
    return info.st_dev, info.st_ino


@contextmanager
def pinned_directory(root, relative_parts, invalid, changed, *, recheck_handles=False):
    """Pin a validated directory chain and let the caller choose when to recheck it."""
    ancestors = root.parts[1:]
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    handles, chain = [], []

    def check():
        for parent, name, fd, expected in chain:
            current = os.stat(name, dir_fd=parent, follow_symlinks=False)
            if (not stat.S_ISDIR(current.st_mode) or file_identity(current) != expected
                    or recheck_handles and file_identity(os.fstat(fd)) != expected):
                raise ValueError(changed)

    try:
        parent = os.open('/', flags)
        handles.append(parent)
        for index, name in enumerate((*ancestors, *relative_parts)):
            if index >= len(ancestors):
                try:
                    os.mkdir(name, 0o700, dir_fd=parent)
                except FileExistsError:
                    pass
            fd = os.open(name, flags, dir_fd=parent)
            handles.append(fd)
            observed = os.fstat(fd)
            if not stat.S_ISDIR(observed.st_mode):
                raise ValueError(invalid)
            chain.append((parent, name, fd, file_identity(observed)))
            parent = fd
        yield parent, check
    finally:
        for fd in reversed(handles):
            os.close(fd)


@contextmanager
def opened_directory(root, relative):
    root = Path(root)
    if os.name != 'posix' or not root.is_absolute(): raise ValueError('POSIX owned workflow directories required')
    with pinned_directory(root, parts(relative), 'Regular workflow directory required',
                          'Workflow directory was replaced or linked') as (parent, check):
        yield parent
        check()


def directory(root, relative):
    with opened_directory(root, relative): pass
    return Path(root) / relative


def new_run_directory(root, relative, run_id):
    if len(parts(run_id)) != 1: raise ValueError('Worker-generated run identity required')
    with opened_directory(root, relative) as parent: os.mkdir(run_id, 0o700, dir_fd=parent)
    return Path(root) / relative / run_id


def write_and_sync(fd, contents, incomplete):
    offset = 0
    while offset < len(contents):
        count = os.write(fd, contents[offset:])
        if count <= 0:
            raise OSError(incomplete)
        offset += count
    os.fsync(fd)


def mirror(root, relative, value):
    names = parts(relative); filename = names[-1]
    with opened_directory(root, '/'.join(names[:-1])) as parent:
        temporary = '.workflow-mirror-' + secrets.token_hex(12)
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
        try:
            contents = (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode('utf-8')
            write_and_sync(fd, contents, 'Incomplete workflow mirror write')
            os.replace(temporary, filename, src_dir_fd=parent, dst_dir_fd=parent)
        finally:
            os.close(fd)
            try: os.unlink(temporary, dir_fd=parent)
            except FileNotFoundError: pass
