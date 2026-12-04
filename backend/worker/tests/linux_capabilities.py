"""Host prerequisites for tests that exercise actual Linux OS behavior."""
import ctypes
import errno
import os
from functools import lru_cache
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def fixture_ssh_identity(root):
    return {'root': str(root), 'hostname': 'fixture', 'uid': os.getuid(), 'machineId': 'worker-test'}


@lru_cache(maxsize=1)
def workspace_isolation_limitation():
    """Independently query the OS, never the workspace launcher under test."""
    if sys.platform != 'linux':
        return 'A Linux kernel is required for this scheduler execution'
    landlock = 'unsupported architecture'
    if os.uname().machine in ('x86_64', 'aarch64'):
        libc = ctypes.CDLL(None, use_errno=True)
        abi = libc.syscall(444, None, 0, 1)  # LANDLOCK_CREATE_RULESET_VERSION
        if abi < 0 and ctypes.get_errno() not in (errno.ENOSYS, errno.EOPNOTSUPP, errno.EPERM, errno.EACCES):
            raise OSError(ctypes.get_errno(), 'Unexpected Landlock ABI probe failure')
        landlock = errno.errorcode[ctypes.get_errno()] if abi < 0 else f'ABI {abi}'
        if abi >= 3:
            try:
                ctypes.CDLL('libseccomp.so.2')
            except OSError:
                landlock += ', libseccomp unavailable'
            else:
                if libc.prctl(21, 0, 0, 0, 0) >= 0:  # PR_GET_SECCOMP
                    return None
                landlock += ', seccomp unavailable'
    bwrap = shutil.which('bwrap')
    if bwrap:
        probe = subprocess.run([bwrap, '--unshare-user', '--unshare-pid', '--unshare-ipc', '--disable-userns',
                                '--ro-bind', '/', '/', '--proc', '/proc', '--dev', '/dev', '--', '/bin/true'],
                               capture_output=True, stdin=subprocess.DEVNULL, timeout=10)
        if probe.returncode == 0:
            return None
    return f'Confined allocation requires Landlock ABI >= 3 with seccomp or usable Bubblewrap namespaces (host Landlock: {landlock})'


def open_directory_rename_limitation(root):
    """Check the filesystem on which the specific materialization race will run."""
    with tempfile.TemporaryDirectory(dir=root) as folder:
        directory = Path(folder) / 'parent' / 'before'
        directory.mkdir(parents=True)
        descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        try:
            with (directory / 'pending').open('xb') as pending:
                pending.write(b'probe')
                pending.flush()
                directory.rename(Path(folder) / 'after')
        except OSError as error:
            if error.errno in (errno.EACCES, errno.EBUSY, errno.EPERM):
                return f'This filesystem denies moving a directory with an open child file ({errno.errorcode[error.errno]})'
            raise
        finally:
            os.close(descriptor)
    return None
