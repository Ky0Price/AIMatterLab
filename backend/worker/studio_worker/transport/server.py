"""Stable worker CLI and HTTP service assembly; router/MCP/HTTP own their policies."""
from studio_worker.infrastructure.paths import WORKER_ROOT
import re
import argparse
import hmac
import json
import os
import secrets
import socket
import sys
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from studio_worker.tools.adapters import Adapter, ENGINES
from studio_worker.compute.service import Service
from studio_worker.transport.runtime_projection import result_for_agent
from studio_worker.tools.templates import build_bias
from studio_worker.transport.task_schema import STEP_SCHEMA, validate_task
from studio_worker.infrastructure.util import leaf, atomic_json, digest, contained
from studio_worker.infrastructure.job_compatibility import (
    CONTROLLER_LOCK, CONTROLLER_LOCK_FD, CONTROLLER_RECEIPT, finish_reviewed_update, service_lock,
)
from studio_worker.workspace.service_authority import (
    PROTECTED_CONTROLLER_FLAG, read_ssh_service_authority, service_endpoint,
)

from .routes import dispatch
from .mcp import TOOL_ROUTES, DESCRIPTIONS, tools
from . import mcp as _mcp
from .http_handler import handler_factory

def mcp_tool_call(service, params):
    # Preserve the old public namespace hook instead of capturing its dispatcher.
    return _mcp.mcp_tool_call(service, params, dispatch=dispatch)

CONNECTION_TOKEN_KEYS = ("admin", "mcp")


def load_tokens(root):
    """Load or create worker credentials; a malformed file fails fast instead of booting half-valid."""
    path = Path(root) / "connection.json"
    if not path.exists():
        atomic_json(path, {"schema_version": 1, **{key: secrets.token_urlsafe(32) for key in CONNECTION_TOKEN_KEYS}})
    try:
        path.chmod(0o600)
    except OSError:
        pass
    try:
        value = json.loads(path.read_text())
    except ValueError as exc:
        raise RuntimeError("Worker connection credentials are not valid JSON; preserve the file for diagnosis") from exc
    if not isinstance(value, dict):
        raise RuntimeError("Worker connection credentials must be a JSON object")
    tokens = {key: value.get(key) for key in CONNECTION_TOKEN_KEYS}
    for key, token in tokens.items():
        if not isinstance(token, str) or len(token) < 16:
            raise RuntimeError("Worker connection credentials are incomplete; remove connection.json to regenerate both tokens")
    if value.get("schema_version") != 1:
        # Legacy token files are stamped only after validation, so a broken file never boots.
        atomic_json(path, {"schema_version": 1, **tokens})
    return tokens

def serve(root, port, http, *, protected_ssh=False, listener_fd=None):
    # Bind before starting the dispatcher; an occupied port cannot leave a
    # partially started controller writing to the original service database.
    if listener_fd is None:
        http.server_bind()
    else:
        # Bootstrap reserved this socket while publishing the first endpoint.
        # Keep the port bound throughout the handoff, including parallel starts.
        http.socket.close()
        http.socket = socket.socket(fileno=listener_fd)
        if http.socket.family != socket.AF_INET or http.socket.getsockname() != ('127.0.0.1', port):
            raise RuntimeError('Unexpected SSH controller socket')
        http.server_name, http.server_port = 'localhost', port
    tokens = load_tokens(root)
    service = Service(root, schedule=False, protected_ssh=protected_ssh, recover_validations=False)
    service.listen_port = port
    # Generated inputs are intrinsically owned by each project, not user-grantable cross-project paths.
    original_authorize = service.authorize
    def authorize(spec, *, execution=True):
        project, environment = original_authorize(spec, execution=execution)
        policy = dict(project["policy"])
        policy["input_roots"] = policy["input_roots"] + [str(root / "projects" / project["id"] / "inputs")]
        return {**project, "policy": policy}, environment
    service.authorize = authorize

    try:
        http.RequestHandlerClass = handler_factory(service, tokens, dispatch=dispatch, mcp_tool_call=mcp_tool_call, tools=tools)
        if listener_fd is None:
            http.server_activate()
        if protected_ssh:
            # Validation recovery, dispatch and HTTP requests follow the durable handoff.
            finish_reviewed_update(service.store, WORKER_ROOT.name, port)
        if (service.ssh_service_mode and WORKER_ROOT.parent == root / 'runtimes' and
                re.fullmatch('[0-9a-f]{20}', WORKER_ROOT.name)):
            from studio_worker.workspace.migrated_jobs import MigratedJobs
            service.migrated_jobs = MigratedJobs.for_service(service)
            atomic_json(root / CONTROLLER_RECEIPT, {'schema': 1, 'runtime_id': WORKER_ROOT.name, 'port': port})
            from studio_worker.workspace.resource_workspace import publish_registered_endpoints
            publish_registered_endpoints(service)
        service.recover_validations()
        service.start_scheduling()
        if listener_fd is not None:
            # The inherited descriptor already reserves the exact port. Publish the
            # listener only when this controller can accept and prove a client stream.
            http.server_activate()
            http.socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        http.serve_forever()
    finally:
        service.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default="~/.local/state/gpu-sampling-studio")
    parser.add_argument("--port", type=int, default=8767)
    parser.add_argument(PROTECTED_CONTROLLER_FLAG, action='store_true')
    args = parser.parse_args()
    root = Path(args.root).expanduser().resolve()
    root.mkdir(parents=True, exist_ok=True)
    root.chmod(0o700)
    if os.name != "posix":
        raise RuntimeError("The job service requires Linux/WSL process identities")
    staged_ssh = os.environ.get('STUDIO_SSH_SERVICE_ROOT') == str(root) and WORKER_ROOT.parent == root / 'runtimes'
    if staged_ssh or args.ssh_authority_v2:
        authority = read_ssh_service_authority(root) if staged_ssh else None
        if bool(authority) != args.ssh_authority_v2 or authority and authority != service_endpoint(WORKER_ROOT.name, args.port):
            raise RuntimeError('SSH service namespace authority unavailable')
    inherited = os.environ.pop(CONTROLLER_LOCK_FD, None)
    listener = os.environ.pop('STUDIO_SSH_LISTENER_FD', None)
    if listener is not None and not (staged_ssh and args.ssh_authority_v2 and inherited is not None):
        raise RuntimeError('Unexpected SSH controller socket')
    with service_lock(root / CONTROLLER_LOCK, inherited=int(inherited) if inherited is not None else None):
        with ThreadingHTTPServer(('127.0.0.1', args.port), BaseHTTPRequestHandler, bind_and_activate=False) as http:
            serve(root, args.port, http, protected_ssh=args.ssh_authority_v2,
                  listener_fd=int(listener) if listener is not None else None)


if __name__ == "__main__":
    main()
