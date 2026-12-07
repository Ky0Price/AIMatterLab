"""Standalone ownership check used before either SSH transport accesses its workspace cache."""
import json
import os
from pathlib import Path
import pwd
import socket
import stat


def verified_physical_service_root(workspace, namespace):
    if (not isinstance(workspace, str) or len(workspace) > 4096 or workspace == '/' or
            any(ord(char) < 32 or ord(char) == 127 for char in workspace)):
        raise ValueError('Invalid physical workspace')
    directory = Path(workspace)
    if not directory.is_absolute() or str(directory.resolve(strict=True)) != workspace or not directory.is_dir():
        raise ValueError('Unverified physical workspace')
    root = directory / '.aimatterlab' / 'job-service'
    descriptor = os.open(directory / '.aimatterlab-job-service.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 8192:
            raise PermissionError('Workspace owner unavailable')
        owner = json.loads(stream.read(8193))
    identity = {'account': pwd.getpwuid(os.getuid()).pw_name, 'uid': os.getuid(),
                'hostname': socket.gethostname(), 'machineId': Path('/etc/machine-id').read_text().strip()}
    if (not isinstance(owner, dict) or owner.get('schema') != 1 or owner.get('state') not in ('reserved', 'registered')
            or owner.get('namespace') != namespace or owner.get('service_root') != str(root)
            or owner.get('identity') != identity):
        raise PermissionError('Workspace service owner changed')
    for path in (root.parent, root):
        try:
            item = path.lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISDIR(item.st_mode) or item.st_uid != os.getuid() or item.st_mode & 0o022:
            raise PermissionError('Unsafe workspace service directory')
    return root
