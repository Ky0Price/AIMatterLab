"""Build a private filesystem in an already unshared user, mount, network, IPC and PID namespace."""
import ctypes
import errno
import json
import os
import re
import stat
import subprocess
import sys

libc = ctypes.CDLL(None, use_errno=True)
libc.mount.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_ulong, ctypes.c_char_p]
BIND, REC, RDONLY, NOSUID, NODEV, NOEXEC = 4096, 16384, 1, 2, 4, 8
AT_RECURSIVE = 0x8000
PRIVATE_PARTS = {'.git','.studio','.ssh','.aws','.azure','.gnupg','.kube','.codex','.docker','custom-cv-library'}
PRIVATE_FILE = re.compile(r'^(?:credentials|secrets?|tokens?)(?:\.|$)|^\.env(?:\.|$)|^id_(?:rsa|ed25519|ecdsa)|\.(?:pem|key)$|^materials-project\.bin$', re.I)


def mount(source, target, kind=None, flags=0, data=None):
    encode = lambda value: os.fsencode(value) if value is not None else None
    if libc.mount(encode(source), encode(target), encode(kind), flags, encode(data)) != 0:
        raise OSError(ctypes.get_errno(), f'Workspace mount failed at {target} (flags={flags}, type={kind})')


def bind(source, target, readonly):
    fd = os.open(source, os.O_PATH | os.O_NOFOLLOW)
    try:
        mode = os.fstat(fd).st_mode
        if not (stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
            raise ValueError('Bind source must be a physical regular file or directory')
        if os.path.realpath(target) != target:
            raise ValueError('Namespace target changed before binding')
        dest = os.open(target, os.O_PATH | os.O_NOFOLLOW)
        try:
            pinned = '/proc/self/fd/' + str(dest)
            mount('/proc/self/fd/' + str(fd), pinned, flags=BIND | (REC if stat.S_ISDIR(mode) else 0))
        finally:
            os.close(dest)
        if os.uname().machine not in ('x86_64', 'aarch64'):
            raise ValueError('The local architecture does not support this sandbox backend')
        # mount_setattr applies read-only/nosuid/nodev to every submount as well.
        attrs=(ctypes.c_uint64*4)(NOSUID | NODEV | (RDONLY if readonly else 0),0,0,0)
        if libc.syscall(442,-100,ctypes.c_char_p(os.fsencode(target)),AT_RECURSIVE,ctypes.byref(attrs),ctypes.sizeof(attrs)) != 0:
            raise OSError(ctypes.get_errno(), 'Could not protect the mounted directory ' + target)
    finally:
        os.close(fd)


def disable_host_channels():
    # Named Unix sockets and VM sockets can cross a network namespace. WSL interop and
    # desktop services must not become a second execution channel. Keep only ordinary
    # file/process syscalls available to the confined program and its descendants.
    sc=ctypes.CDLL('libseccomp.so.2',use_errno=True)
    sc.seccomp_init.restype=ctypes.c_void_p
    sc.seccomp_rule_add.argtypes=[ctypes.c_void_p,ctypes.c_uint32,ctypes.c_int,ctypes.c_uint]
    sc.seccomp_load.argtypes=[ctypes.c_void_p]
    sc.seccomp_release.argtypes=[ctypes.c_void_p]
    context=sc.seccomp_init(0x7fff0000)
    if not context: raise OSError('Seccomp is unavailable')
    try:
        for name in ('socket','socketpair','socketcall','connect','io_uring_setup','io_uring_enter',
                     'io_uring_register','setns','unshare','mount','umount2','move_mount','open_tree',
                     'fsopen','fsmount','fspick','fsconfig','mount_setattr','chroot','pivot_root',
                     'keyctl','add_key','request_key','bpf','pidfd_getfd'):
            number=sc.seccomp_syscall_resolve_name(name.encode())
            if number>=0 and sc.seccomp_rule_add(context,0x50000|errno.EPERM,number,0)!=0:
                raise OSError('Unable to install local sandbox syscall restrictions')
        if libc.prctl(38,1,0,0,0)!=0 or sc.seccomp_load(context)!=0:
            raise OSError('Unable to apply local sandbox syscall restrictions')
    finally:
        sc.seccomp_release(context)


def run(req, jail):
    # These names must differ from the surrounding host's namespace IDs before we mount anything.
    for item, original in req['namespaces'].items():
        if os.readlink('/proc/self/ns/' + item) == original:
            raise ValueError('The requested kernel namespace is unavailable: ' + item)
    if os.getpid() != 1:
        raise ValueError('The new PID namespace was not established')
    def native(value):
        if req['windows']:
            value = subprocess.check_output(['/usr/bin/wslpath', '-a', '-u', value], text=True).rstrip('\n')
        return os.path.realpath(value)
    root = native(req['root'])
    if not os.path.isdir(root) or root == '/':
        raise ValueError('A physical workspace directory is required')
    mount('tmpfs', jail, 'tmpfs', NOSUID | NODEV, 'mode=0755,size=32m')
    def entry(name, directory=True):
        target = jail + name
        if directory:
            os.makedirs(target, exist_ok=True)
        else:
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, 'xb'):
                pass
        return target
    for runtime in ['/usr', '/bin', '/sbin', '/lib', '/lib64']:
        if os.path.isdir(runtime):
            bind(os.path.realpath(runtime), entry(runtime), True)
    entry('/tmp')
    os.chmod(jail + '/tmp', 0o1777)
    mount('proc', entry('/proc'), 'proc', RDONLY | NODEV | NOSUID | NOEXEC)
    entry('/dev')
    for device in ['null', 'zero', 'urandom', 'random']:
        target = entry('/dev/' + device, False)
        mount('/dev/' + device, target, flags=BIND)
    empty = entry('/.aimatterlab-mask', False)
    os.chmod(empty, 0o400)
    bind(root, entry('/workspace'), False)
    readonly = set(native(p) for p in req['readOnlyRoots'] if p)
    blocked = set(native(p) for p in req['protectedRoots'] if p)
    # A hard-linked workspace file may also have a name on the host outside the grant.
    # Mask credential directories, IPC endpoints and multi-name files before handing control to user code.
    def inaccessible(error):
        raise error
    for directory, subdirs, files in os.walk(root,followlinks=False,onerror=inaccessible):
        for name in subdirs[:]:
            candidate=os.path.join(directory,name)
            if name.lower() in PRIVATE_PARTS:
                if not os.path.islink(candidate): blocked.add(candidate)
                subdirs.remove(name)
            elif candidate in blocked:
                subdirs.remove(name)
        for name in files:
            candidate=os.path.join(directory,name)
            info=os.lstat(candidate)
            if stat.S_ISLNK(info.st_mode):
                continue
            if not stat.S_ISREG(info.st_mode) or PRIVATE_FILE.search(name):
                blocked.add(candidate)
            elif info.st_nlink!=1:
                readonly.add(candidate)
    masked_dirs=[]
    for target in sorted(readonly | blocked, key=len):
        if target == root or os.path.commonpath([root, target]) != root or not os.path.exists(target):
            if target == root:
                raise ValueError('The selected directory is reserved for the application')
            continue
        location = jail + '/workspace/' + os.path.relpath(target, root)
        if any(location.startswith(parent+'/') for parent in masked_dirs):
            continue
        if os.path.realpath(location) != location:
            raise ValueError('A protected workspace path changed')
        if target in blocked:
            if os.path.isdir(target):
                mount('tmpfs', location, 'tmpfs', RDONLY | NODEV | NOSUID | NOEXEC, 'size=4k,mode=000')
                masked_dirs.append(location)
            else:
                bind(empty, location, True)
        else:
            bind(target, location, True)

    arguments = list(req['args'])
    def file_binding(original, name, writable=False):
        if original in req.get('systemPrograms', []):
            actual = os.path.realpath(original)
            if not any(actual.startswith(prefix) for prefix in ['/bin/', '/usr/bin/', '/lib/', '/usr/lib/']):
                raise ValueError('This system program is outside the mounted runtime')
            return actual
        actual = native(original)
        if not os.path.isfile(actual):
            raise ValueError('The selected file is unavailable in the local Linux environment')
        if os.path.commonpath([root, actual]) == root:
            return '/workspace/' + os.path.relpath(actual, root)
        if writable and os.stat(actual).st_nlink != 1:
            raise ValueError('The reviewed output has another filesystem name')
        mounted = '/selected/' + name + '/' + os.path.basename(actual)
        bind(actual, entry(mounted, False), not writable)
        return mounted
    for i, item in enumerate(req['files']):
        mapped = file_binding(item['path'], str(i), item['write'])
        arguments = [mapped if arg in (item['path'], item['argument']) else arg for arg in arguments]
    program = file_binding(req['program'], 'program')
    os.chdir(jail)
    os.chroot('.')
    os.chdir('/workspace')
    disable_host_channels()
    # Restrict privileges across this exec and all later child processes. Verify from the child before the user program.
    verify = """import os,sys
state=dict(line.split(':',1) for line in open('/proc/self/status') if ':' in line)
assert all(int(state[k],16)==0 for k in ('CapEff','CapPrm','CapBnd','CapAmb')) and int(state['NoNewPrivs'])==1
assert not os.path.exists('/init') and not os.path.exists('/run/WSL')
print(sys.argv[1],flush=True)
try: os.execv(sys.argv[2],sys.argv[2:])
except OSError as error:
 print(error,file=sys.stderr);sys.exit(126)"""
    os.execv('/usr/bin/setpriv', ['setpriv','--bounding-set=-all','--inh-caps=-all','--ambient-caps=-all',
        '--securebits=+noroot,+noroot_locked,+no_setuid_fixup,+no_setuid_fixup_locked','--no-new-privs',
        '/usr/bin/python3','-I','-c',verify,req['marker'],program,*arguments])


try:
    run(json.load(sys.stdin), sys.argv[1])
except (OSError, ValueError, subprocess.SubprocessError) as error:
    print('AIMatterLab workspace isolation unavailable: ' + str(error), file=sys.stderr)
    sys.exit(125)
