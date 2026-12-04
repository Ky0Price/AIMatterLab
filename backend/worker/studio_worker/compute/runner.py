"""Detached supervisor: completion receipts survive worker and desktop closure."""
import argparse
from contextlib import ExitStack
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from studio_worker.infrastructure.util import atomic_json, identity
from studio_worker.compute.local_resources import AllocationCleanupUnconfirmed
from studio_worker.compute.launch_protocol import (child_launch_gate, claim_supervisor, uses_launch_protocol,
                                                   CancellationPoll, CancellationUnavailable)


def supervise(directory, expected_launch=None):
    directory = Path(directory)
    launch = json.loads((directory / "launch.json").read_text())
    gated = uses_launch_protocol(launch, expected_launch)
    if gated and not claim_supervisor(directory, launch):
        # A second supervisor cannot overwrite identity/exit evidence or start
        # another child, even if the first supervisor crashed before Popen.
        return
    child, stopped, stopping_at = None, False, None
    cancelled = False
    def signal_group(sig):
        try:
            os.killpg(child.pid, sig)
        except ProcessLookupError:
            # The group exited after poll(). Reap the child for its actual status.
            return False
        return True

    def stop(_signal, _frame):
        nonlocal stopped, stopping_at, cancelled
        stopped = True
        if stopping_at is None and child is not None and child.poll() is None:
            stopping_at = time.monotonic()
            cancelled = signal_group(signal.SIGTERM)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    observed = identity(os.getpid())
    if gated and observed:
        observed = {**observed, "launch_claim": launch["claim"]}
    atomic_json(directory / "identity.json", observed)
    started, code, reason = time.time(), -1, None
    cleanup_unconfirmed = False
    try:
        if stopped:
            raise InterruptedError("Cancelled before child launch")
        with ExitStack() as scope, open(directory / "console.log", "ab", buffering=0) as output:
            command, environment = launch["command"], launch["environment"]
            with child_launch_gate(directory, launch) as connection:
                if stopped:
                    raise InterruptedError("Cancelled before child launch")
                if launch.get("local_compute"):
                    from studio_worker.compute.local_resources import confined_launch, resource_scope
                    from studio_worker.compute.launch_protocol import read_claimed_run
                    from studio_worker.tools.adapters import allocated_gpu
                    run = read_claimed_run(connection, directory, launch)
                    group = scope.enter_context(resource_scope(run, launch["store_root"], connection))
                    command, environment = scope.enter_context(confined_launch(
                        group, command, environment, directory / "results", allocated_gpu(run)))
                child = subprocess.Popen(command, cwd=directory / "results",
                                         env=environment, stdout=output, stderr=output,
                                         stdin=subprocess.DEVNULL, start_new_session=True)
                observed_child = identity(child.pid)
                if gated and observed_child:
                    observed_child = {**observed_child, "launch_claim": launch["claim"]}
                atomic_json(directory / "child.json", observed_child)
            if stopped:
                stop(signal.SIGTERM, None)
            deadline = time.monotonic() + launch["max_seconds"]
            cancellation = CancellationPoll()
            while child.poll() is None:
                if gated and not stopped:
                    try:
                        if cancellation.read(directory, launch, time.monotonic()):
                            stop(signal.SIGTERM, None)
                    except CancellationUnavailable:
                        reason = "cancellation_state_unavailable"
                        stop(signal.SIGTERM, None)
                    if cancellation.diagnostic:
                        try: atomic_json(directory / "supervisor-diagnostic.json", cancellation.diagnostic)
                        except OSError: pass
                        cancellation.diagnostic = None
                if time.monotonic() > deadline and not stopped:
                    reason = "time_limit"
                    stop(signal.SIGTERM, None)
                if stopping_at is not None and time.monotonic() - stopping_at >= 5:
                    cancelled = signal_group(signal.SIGKILL) or cancelled
                    child.wait()
                    break
                time.sleep(0.1)
            code = child.returncode
    except BaseException as exc:
        if child is None and isinstance(exc, InterruptedError):
            cancelled = True
        cleanup_unconfirmed = isinstance(exc, AllocationCleanupUnconfirmed)
        reason = str(exc)
        code = -1
        if child and child.poll() is None:
            signal_group(signal.SIGKILL)
            child.wait()
    finally:
        atomic_json(directory / "exit.json", {"exit_code": code, "cancelled": cancelled,
                    "reason": reason, "started_at": started, "ended_at": time.time(),
                    **({"local_allocation_cleanup":"unknown"} if cleanup_unconfirmed else {}),
                    **({"launch_claim": launch["claim"]} if gated else {})})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory")
    parser.add_argument("--store-root")
    parser.add_argument("--run-id")
    parser.add_argument("--launch-claim")
    arguments = parser.parse_args()
    supplied = (arguments.store_root, arguments.run_id, arguments.launch_claim)
    if any(value is not None for value in supplied) and not all(supplied):
        parser.error("A launch requires store-root, run-id and launch-claim together")
    expected = {"store_root": arguments.store_root, "run_id": arguments.run_id,
                "claim": arguments.launch_claim} if all(supplied) else None
    supervise(arguments.directory, expected)


if __name__ == "__main__":
    main()
