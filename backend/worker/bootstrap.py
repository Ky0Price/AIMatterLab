"""Launch or reconnect to the detached local Linux service; stdout is private JSON."""
import argparse
import errno
import json
import os
import subprocess
import signal
import sys
import time
import http.client
import socket
import stat
import threading
from contextlib import ExitStack, nullcontext
from pathlib import Path
from studio_worker.infrastructure.job_compatibility import (
    CONTROLLER_LOCK, CONTROLLER_LOCK_FD, JOB_RECORD_SCHEMA, REVIEW_CHANGED, UPGRADE_REVIEW_ENV, WORKER_START_FAILED,
    controller_receipt, has_staged_update, persisted_format, remember_format, reserve_reviewed_update, reserve_update,
    rollback_staged_update, service_lock,
)
from studio_worker.workspace.service_authority import (
    controller_argv, matches_controller, protect_ssh_service_authority, read_ssh_service_authority, service_endpoint,
    stage_ssh_service_authority,
)

parser = argparse.ArgumentParser()
parser.add_argument("--root", default="~/.local/state/gpu-sampling-studio")
parser.add_argument("--port", type=int, default=8767)
args = parser.parse_args()
root = Path(args.root).expanduser().resolve()
root.mkdir(parents=True, exist_ok=True)
connection = root / "connection.json"


class BootstrapIdentityError(RuntimeError):
    """Fixed private failures; never include credentials or response bodies."""


def _process_record(process):
    try:
        if process.stat().st_uid != os.getuid():
            return None
        with (process / "cmdline").open("rb") as stream:
            command = stream.read(65537)
        with (process / "stat").open("rb") as stream:
            state = stream.read(8193)
        if len(command) > 65536 or len(state) > 8192:
            return None
        argv = command.decode().rstrip("\0").split("\0")
        start = state.decode().rsplit(")", 1)[1].split()[19]
        return argv, start
    except (OSError, UnicodeError, IndexError):
        return None


def owns_stream(expected_root, port, stream):
    """Prove the accepted peer socket belongs to this UID/root/port controller."""
    deadline = time.monotonic() + 1.0
    try:
        if stream.getpeername() != ("127.0.0.1", port):
            return False
        local = "0100007F:" + format(port, "04X")
        peer = "0100007F:" + format(stream.getsockname()[1], "04X")
        candidates = []
        for index, process in enumerate(Path("/proc").iterdir()):
            if index >= 4096 or time.monotonic() >= deadline:
                return False
            if not process.name.isdigit():
                continue
            record = _process_record(process)
            if record and matches_controller(record[0], expected_root, port):
                candidates.append((process, record))
        if not candidates:
            return False
        for _attempt in range(6):
            if time.monotonic() >= deadline:
                return False
            with Path("/proc/net/tcp").open("rb") as source:
                content = source.read(1048577)
            if len(content) > 1048576:
                return False
            inodes = set()
            for row in content.decode("ascii").splitlines()[1:]:
                fields = row.split()
                if (len(fields) > 9 and fields[1] == local and fields[2] == peer and
                        fields[3] == "01" and fields[7] == str(os.getuid()) and fields[9] != "0"):
                    inodes.add("socket:[" + fields[9] + "]")
            for process, record in candidates:
                try:
                    for index, descriptor in enumerate((process / "fd").iterdir()):
                        if index >= 4096 or time.monotonic() >= deadline:
                            return False
                        if os.readlink(descriptor) in inodes and _process_record(process) == record:
                            return True
                except OSError:
                    continue
            time.sleep(.05)
    except (OSError, UnicodeError, ValueError):
        return False
    return False


def verified_connection(expected_root, port, timeout=1.5):
    if type(port) is not int or not 1 <= port <= 65535:
        raise BootstrapIdentityError("Worker controller ownership unavailable")
    controller = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    controller.auto_open = 0  # A closed verified socket must never reconnect to a replacement listener.
    try:
        controller.sock = socket.create_connection(("127.0.0.1", port), timeout=timeout)
        controller.sock.settimeout(timeout)
        if not owns_stream(expected_root, port, controller.sock):
            raise BootstrapIdentityError("Worker controller ownership unavailable")
        return controller
    except BaseException:
        controller.close()
        raise


def _close_owned_socket(stream):
    try:
        stream.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass


def health():
    if not connection.exists():
        return None
    controller = None
    timer = None
    try:
        # Ownership is proven before reading a descriptor or sending Authorization.
        controller = verified_connection(root, args.port)
        timer = threading.Timer(2, _close_owned_socket, args=(controller.sock,))
        timer.daemon = True
        timer.start()
        if not connection.is_file() or connection.is_symlink():
            raise BootstrapIdentityError("Worker descriptor unavailable")
        with connection.open("rb") as descriptor:
            content = descriptor.read(65537)
        if len(content) > 65536:
            raise BootstrapIdentityError("Worker descriptor unavailable")
        tokens = json.loads(content)
        if not isinstance(tokens, dict) or not all(
                isinstance(tokens.get(key), str) and tokens[key] for key in ("admin", "mcp")):
            raise BootstrapIdentityError("Worker descriptor unavailable")
        controller.request("GET", "/api/health", headers={"Authorization": "Bearer " + tokens["admin"]})
        response = controller.getresponse()
        if response.status != 200:
            raise BootstrapIdentityError("Worker health unavailable")
        content = response.read(1048577)
        if len(content) > 1048576:
            raise BootstrapIdentityError("Worker health unavailable")
        report = json.loads(content)
        if not isinstance(report, dict) or report.get("name") != "gpu-sampling-studio" or report.get("root") != str(root):
            raise BootstrapIdentityError("Port belongs to another service/root")
        return {"url": f"http://127.0.0.1:{args.port}", "tokens": tokens, "health": report}
    except ConnectionRefusedError:
        if controller is None:
            return None  # Only an absent initial listener permits ordinary startup.
        raise BootstrapIdentityError("Worker health unavailable") from None
    except BootstrapIdentityError:
        raise
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, RecursionError):
        raise BootstrapIdentityError("Worker health unavailable") from None
    finally:
        if timer is not None:
            timer.cancel()
            timer.join(timeout=.1)
        if controller is not None:
            controller.close()


def stop_old_controller(expected_runtime=None):
    # Replace only the authenticated, same-root controller. Detached runners survive.
    candidates = []
    for process in Path('/proc').iterdir():
        if not process.name.isdigit():
            continue
        record = _process_record(process)
        if record and matches_controller(record[0], root, args.port):
            candidates.append((process, record))
    if len(candidates) != 1:
        raise RuntimeError(REVIEW_CHANGED if expected_runtime else 'Cannot verify old worker controller identity; upgrade blocked')
    process, record = candidates[0]
    if expected_runtime and (process / 'cwd').resolve(strict=True) != expected_runtime:
        raise RuntimeError(REVIEW_CHANGED)
    if _process_record(process) != record:
        raise RuntimeError(REVIEW_CHANGED if expected_runtime else 'Old worker controller changed; upgrade blocked')
    os.kill(int(process.name), signal.SIGTERM)
    for _ in range(50):
        time.sleep(.1)
        try:
            state = (process / 'stat').read_bytes().decode().rsplit(')', 1)[1].split()
            stopped = state[19] != record[1] or state[0] in ('X', 'Z')
        except FileNotFoundError:
            stopped = True
        except (OSError, UnicodeError, IndexError):
            stopped = False
        if stopped and not health():
            return
    raise RuntimeError('Old worker controller did not stop; upgrade blocked')


def open_service_log():
    fd = os.open(root / 'service.log', os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise RuntimeError(WORKER_START_FAILED)
        return os.fdopen(fd, 'ab')
    except BaseException:
        os.close(fd)
        raise


def start_controller(runtime, log, lock_fd=None, *, protected=False, listener=None):
    env = os.environ.copy()
    env.pop(UPGRADE_REVIEW_ENV, None)
    env.pop(CONTROLLER_LOCK_FD, None)
    env.pop('STUDIO_SSH_LISTENER_FD', None)
    env['PYTHONPATH'] = str(runtime)
    env.setdefault('STUDIO_REQUIRE_TOOL_DECLARATIONS', '0')
    if lock_fd is not None:
        env[CONTROLLER_LOCK_FD] = str(lock_fd)
    descriptors = [] if lock_fd is None else [lock_fd]
    if listener is not None:
        descriptors.append(listener.fileno())
        env['STUDIO_SSH_LISTENER_FD'] = str(listener.fileno())
    return subprocess.Popen([sys.executable, *controller_argv(root, args.port, protected=protected)],
                            env=env, cwd=runtime, stdin=subprocess.DEVNULL,
                            stdout=log, stderr=log, start_new_session=True,
                            pass_fds=tuple(descriptors))


def await_controller(process):
    for _ in range(50):
        time.sleep(.1)
        if process.poll() is not None:
            break
        value = health()
        if value:
            return value
    raise RuntimeError(WORKER_START_FAILED if process.poll() is not None else 'worker_start_timeout')


def reviewed_source(review, runtime, value, receipt):
    if (not isinstance(review, dict) or review.get('source_root') != str(root) or
            type(review.get('source_port')) is not int or review['source_port'] != args.port or
            review.get('target_runtime_id') != runtime.name):
        raise RuntimeError(REVIEW_CHANGED)
    source_id = review.get('source_runtime_id')
    if not isinstance(source_id, str) or len(source_id) != 20 or any(c not in '0123456789abcdef' for c in source_id):
        raise RuntimeError(REVIEW_CHANGED)
    source = runtime.parent / source_id
    if not source.is_dir() or source.resolve() != source or source == runtime:
        raise RuntimeError(REVIEW_CHANGED)
    if receipt and (receipt['runtime_id'] != source_id or receipt['port'] != args.port):
        raise RuntimeError(REVIEW_CHANGED)
    if value and (value['health'].get('runtime') != str(source) or value['health'].get('port', args.port) != args.port):
        raise RuntimeError(REVIEW_CHANGED)
    return source


def switch_reviewed_controller(runtime, value, previous_format, review, protected, desired):
    source = reviewed_source(review, runtime, value, controller_receipt(root))
    source_endpoint = service_endpoint(source.name, args.port)
    if protected and protected not in (source_endpoint, desired):
        raise RuntimeError(REVIEW_CHANGED)
    try:
        # Preload the candidate's entry point and real host identity while the original still serves requests.
        from studio_worker.transport.server import main as worker_entry
        from studio_worker.compute.ssh_service import identity
        if not callable(worker_entry):
            raise RuntimeError(WORKER_START_FAILED)
        identity(root)
        log = open_service_log()
    except (OSError, ImportError, ValueError, RuntimeError, SyntaxError) as exc:
        raise RuntimeError(WORKER_START_FAILED) from exc
    with log, ExitStack() as handoff:
        try:
            install = handoff.enter_context(stage_ssh_service_authority(root, desired))
            restore = handoff.enter_context(stage_ssh_service_authority(root, protected))
        except (OSError, ValueError) as exc:
            raise RuntimeError(WORKER_START_FAILED) from exc
        lock_fd = None
        if not value:
            lock_fd = handoff.enter_context(service_lock(root / CONTROLLER_LOCK))
        staged = not value and has_staged_update(root, review)
        if not staged:
            with reserve_reviewed_update(root, previous_format, source.name, args.port, runtime.name, review, stage=True):
                if value:
                    stop_old_controller(source)
                    lock_fd = handoff.enter_context(service_lock(root / CONTROLLER_LOCK))
        process = None
        try:
            install()
            process = start_controller(runtime, log, lock_fd, protected=True)
            return await_controller(process)
        except (OSError, RuntimeError) as exc:
            # A live or already enabled candidate may have observed original work. It owns recovery.
            # A provably exited, unused candidate cannot have dispatched or changed a job row.
            if process is not None and process.poll() is None:
                raise
            if not staged:
                try:
                    if read_ssh_service_authority(root) in (protected, desired):
                        rollback_staged_update(root, review, restore)
                except (OSError, RuntimeError, ValueError) as rollback_error:
                    raise RuntimeError(WORKER_START_FAILED) from rollback_error
            raise RuntimeError(WORKER_START_FAILED) from exc


def reserve_controller_port(preferred):
    for port in (preferred, 0):
        listener = socket.socket()
        try:
            # Keep exclusive ownership from selection through controller initialization.
            # A listening socket here would accept handshakes before the worker can own
            # the accepted stream used by the authenticated health probe.
            listener.bind(('127.0.0.1', port))
            return listener
        except OSError as exc:
            listener.close()
            if exc.errno != errno.EADDRINUSE or port == 0:
                raise


def start_or_reuse():
    runtime = Path(__file__).resolve().parent
    ssh = runtime.parent == root / 'runtimes' and os.environ.get('STUDIO_SSH_SERVICE_ROOT') == str(root)
    raw_review = os.environ.get(UPGRADE_REVIEW_ENV) if ssh else None
    try:
        review = json.loads(raw_review) if raw_review is not None else None
    except ValueError as exc:
        raise RuntimeError(REVIEW_CHANGED) from exc
    # Concurrent maintenance attempts at the same source must observe each other.
    maintenance = service_lock(root / 'service-bootstrap.lock', timeout=5) if ssh else nullcontext()
    with maintenance, ExitStack() as handoff:
        protected = read_ssh_service_authority(root) if ssh else None
        listener = None
        if ssh and root.parent.name == '.aimatterlab' and root.name == 'job-service' and raw_review is None:
            if protected and protected['runtimeId'] == runtime.name:
                # A simultaneous first attach may have suggested a different port.
                args.port = protected['port']
            elif not protected and not (root / 'worker.sqlite').exists():
                listener = handoff.enter_context(reserve_controller_port(args.port))
                args.port = listener.getsockname()[1]
        desired = service_endpoint(runtime.name, args.port) if ssh else None
        if protected and raw_review is None and protected != desired:
            raise RuntimeError(REVIEW_CHANGED)
        value = health()
        previous_format = value['health'].get('job_record_schema', 1) if value else persisted_format(root)
        replacing = bool(value and value['health'].get('runtime') != str(runtime))
        lock_fd = None
        if ssh and (replacing or not value):
            receipt = controller_receipt(root)
            if raw_review is not None:
                value = switch_reviewed_controller(runtime, value, previous_format, review, protected, desired)
            else:
                registered = protected == desired or receipt and (receipt['runtime_id'], receipt['port']) == (runtime.name, args.port)
                if replacing or (receipt or (root / 'worker.sqlite').exists()) and not registered:
                    raise RuntimeError(REVIEW_CHANGED)
        elif not ssh:
            # Keep the released local-worker behavior for callers without SSH review.
            with reserve_update(root, previous_format, live_controller=bool(value)):
                if replacing or not value:
                    log = handoff.enter_context(open_service_log())
                if replacing:
                    stop_old_controller()
                    value = None
                if not value:
                    process = start_controller(runtime, log)
        if ssh and not value:
            log = handoff.enter_context(open_service_log())
            if lock_fd is None:
                lock_fd = handoff.enter_context(service_lock(root / CONTROLLER_LOCK))
            if not protected and not (root / 'worker.sqlite').exists():
                protect_ssh_service_authority(root, runtime.name, args.port)
                protected = desired
            process = start_controller(runtime, log, lock_fd, protected=protected == desired, listener=listener)
        if not value:
            value = await_controller(process)
        if value['health'].get('execution_policy') != 'desktop-review-v1' or value['health'].get('runtime') != str(runtime):
            raise RuntimeError('Worker does not enforce desktop review; reconnect after upgrade')
        if value['health'].get('job_record_schema', 1) == JOB_RECORD_SCHEMA:
            remember_format(root)
        return value


print(json.dumps(start_or_reuse()))
