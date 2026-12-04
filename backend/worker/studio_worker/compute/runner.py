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
from studio_worker.tools import magus_adapter as magus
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

    magus_output = None
    forced_cleanup = False
    capture_stderr = False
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
            magus_run = launch.get("magus_run")
            if magus_run is not None:
                magus.verify_runtime(magus_run)
                magus.verify_staged_inputs(magus_run, directory / "results")
                if magus_run['engine']=='magus.update':
                    from studio_worker.tools import magus_update
                    from studio_worker.infrastructure.util import stable_file_snapshot
                    expected=magus_run['update_build'];python,script=launch['command'][0],Path(launch['command'][3]);tool=magus_update.sandbox_tool(python)
                    if script!=Path(magus_update.__file__) or stable_file_snapshot(script)['sha256']!=expected['driver_sha256'] or stable_file_snapshot(tool)['sha256']!=expected['isolation_sha256']:
                        raise ValueError('Isolated update tools changed after review; prepare a new attempt')
                if magus_run['engine']=='magus.test':
                    from studio_worker.tools.magus_selftest import verify_suite_tree
                    verify_suite_tree(Path(magus_run['environment_snapshot']['repositories']['magus']))
                if magus_run["engine"] in magus.DIAGNOSTICS:
                    magus_output = (directory / "results" / "report.json").open("xb")
                elif magus_run['engine']=='magus.tool' and launch['command'][1:5]==['tool','--analyze','--filename','results']:
                    magus_output=(directory/'results'/'generation-native.txt').open('xb')
                elif magus_run['engine']=='magus.tool' and launch['command'][1:]==['tool','--mine-substrate','--filename','Ref/layerslices.traj']:
                    magus_output=(directory/'results'/'substrate-native.log').open('xb')
                    capture_stderr=True  # The native command writes its scientific report through logging.
                elif magus_run['engine']!='magus.test' and magus_run['engine'].split('.',1)[1] in magus.utilities.COMMANDS:
                    forced_cleanup = magus.utilities.force_cleanup(launch['command'][1:])
                    # Capture outside the disposable working copy until native --force finishes.
                    magus_output = ((directory if forced_cleanup else directory/'results') / magus.utilities.OUT).open('xb')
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
                                         env=environment, stdout=magus_output or output, stderr=subprocess.STDOUT if capture_stderr else output,
                                         stdin=subprocess.PIPE if forced_cleanup else subprocess.DEVNULL, start_new_session=True)
                if forced_cleanup:
                    child.stdin.write(b'y\n'); child.stdin.close()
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
        if magus_output is not None:
            magus_output.close()
            if forced_cleanup and code==0:
                try:
                    with open(magus_output.name,'rb') as captured, (directory/'results'/magus.utilities.OUT).open('xb') as out:
                        from shutil import copyfileobj
                        copyfileobj(captured,out)
                except OSError as error:
                    code,reason=-1,'Could not record the native cleanup report: '+str(error)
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
