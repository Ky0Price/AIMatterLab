"""Observe SQLite and its WAL without creating journals in the original service directory."""
import os
import stat
import tempfile
from pathlib import Path


def database_stamp(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise PermissionError('Unverified service database')
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def wal_stamp(path):
    try:
        return database_stamp(path)
    except FileNotFoundError:
        return None


def copy_database(path, target, size):
    # Private, size-bounded snapshots keep SQLite WAL-index writes away from live paths.
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as source, target.open('wb') as output:
        for offset in range(0, size, 1024 * 1024):
            output.write(source.read(min(size - offset, 1024 * 1024)))
        if output.tell() != size or source.read(1):
            raise OSError('Service database changed during discovery')


def observe_database(database, query):
    wal = database.with_name(database.name + '-wal')
    db_before, wal_before = database_stamp(database), wal_stamp(wal)
    if wal_before and wal_before[2]:
        if db_before[2] + wal_before[2] > 256 * 1024 ** 2:
            raise OSError('Service database snapshot exceeds the discovery limit')
        with tempfile.TemporaryDirectory(prefix='aimatterlab-discovery-') as temporary:
            snapshot = Path(temporary) / database.name
            copy_database(database, snapshot, db_before[2])
            copy_database(wal, snapshot.with_name(wal.name), wal_before[2])
            if (db_before, wal_before) != (database_stamp(database), wal_stamp(wal)):
                raise OSError('Service database changed during discovery')
            return query(snapshot, '?mode=ro')
    rows = query(database, '?mode=ro&immutable=1')
    if (db_before, wal_before) != (database_stamp(database), wal_stamp(wal)):
        raise OSError('Service database changed during discovery')
    return rows
