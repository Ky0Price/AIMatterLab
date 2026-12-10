"""Freeze a confirmed graph once and drive its invocation DAG on the worker."""
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import time

from studio_worker.compute.ssh_service import require_local_execution
from studio_worker.compute.bound_cluster import private_engine
from studio_worker.infrastructure.util import contained
from studio_worker.infrastructure.upgrade_inventory import INTERRUPTED
from studio_worker.tools.adapters import Adapter, ENGINES, run_process_env
from studio_worker.tools.preset_overlay import engine_overlay, provenance_record, validate_preset_overlay
from studio_worker.tools.package_contract import encoded, sha
from studio_worker.transport.roadmap import validate_roadmap
from studio_worker.transport.task_schema import field_key
from studio_worker.workspace.layout import directory, new_run_directory
from studio_worker.workspace.roadmap_tools import TOOLS, accept_goal, file_identity
from studio_worker.workspace.roadmap_outputs import collect_outputs, exact_file
from studio_worker.workspace.roadmap_group import bind_group, check_group_tool
from studio_worker.workspace.roadmap_invocation import freeze_invocation, legacy_parameters, output_format_matches, resolve_tool, unsupported_reason
from studio_worker.workspace import roadmap_cluster


def exact(data, keys):
    if type(data) is not dict or set(data) != set(keys):
        raise ValueError("Exact roadmap execution request required")


def token(value):
    if type(value) is not str or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}",value):
        raise ValueError("Invalid workflow identity")
    return value


def field(parameters, path):
    field_key(path)
    value = parameters
    for part in path.split("."):
        if isinstance(value, dict) and part in value:
            value = value[part]
        elif isinstance(value,list) and part.isascii() and part.isdecimal() and int(part)<len(value):
            value = value[int(part)]
        else:
            raise ValueError("Missing bound workflow parameter: "+path)
    return value


def bound_input_path(resource, parameters):
    value = field(parameters, resource.get("field",""))
    files = value if isinstance(value,list) else [value]
    if resource.get("file_name"):
        files = [name for name in files if isinstance(name,str) and Path(name).name==resource["file_name"]]
    if len(files)!=1 or not isinstance(files[0],str) or not Path(files[0]).is_absolute():
        raise ValueError("One exact file is required for "+resource["label"])
    return Path(files[0])


def bound_file(resource, parameters, roots):
    path = contained(bound_input_path(resource, parameters), roots)
    if not path.is_file():
        raise ValueError("Input is unavailable: "+resource["label"])
    return {"resource":resource["id"],"path":str(path),**file_identity(path)}


def freeze_file(asset, target):
    temp = target.with_name(".copy-"+secrets.token_hex(12))
    hasher = hashlib.sha256()
    try:
        path = exact_file(asset['path'])
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as source, temp.open('xb') as dest:
            if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
                raise ValueError('Original workflow input must be a regular file')
            while block := source.read(1024*1024):
                dest.write(block)
                hasher.update(block)
            dest.flush()
            os.fsync(dest.fileno())
        exact_file(path)
        if hasher.hexdigest()!=asset["sha256"] or temp.stat().st_size!=asset["size"]:
            raise ValueError("Input changed after review: "+asset["resource"])
        temp.chmod(0o444)
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)


def step_parameters(step, parameters, resources=None, initial=None, protected=()):
    if "parameter_field" in step:
        prefix = step["parameter_field"]
        value = field(parameters, prefix)
    else:
        prefix = None
        value = legacy_parameters(step['tool'], parameters)
    if not isinstance(value,dict):
        raise ValueError("Unsupported invocation parameters on "+step["id"])
    if prefix and step.get("tool") in TOOLS and resources and initial:
        inputs = {item.get("resource") for item in step.get("inputs", ()) if item.get("resource") in initial}
        bound_keys = set()
        for rid in inputs:
            resource = resources.get(rid) or {}
            path = resource.get("field")
            if resource.get("file_name") or not isinstance(path, str) or not path.startswith(prefix + "."):
                continue
            subkey = path[len(prefix) + 1:]
            if subkey and "." not in subkey and subkey not in protected:
                bound_keys.add(subkey)
        if bound_keys:
            return {key: item for key, item in value.items() if key not in bound_keys}
    return value


def compile_graph(service, data, *, discover=False):
    exact({key:value for key,value in data.items() if key not in ("node_environments","tool_group","workspace","preset_overlay")}, ("task_id","name","original_request","revision","roadmap","parameters","target"))
    overlay = data.get("preset_overlay")
    validate_preset_overlay(overlay)
    token(data["task_id"])
    if not isinstance(data["name"],str) or not isinstance(data["original_request"],str) or not isinstance(data["parameters"],dict):
        raise ValueError("Original workflow intent and parameter binding required")
    authored_graph, target = data["roadmap"], data["target"]
    validate_roadmap(authored_graph,field_key)
    # Validate the authored references, but freeze only the scientific graph.
    # Do not strip in place: the same draft may still be used for display.
    graph = {key: value for key, value in authored_graph.items() if key != 'display_groups'}
    remote = 'cluster_id' in target
    if remote:
        exact(target,('project_id','cluster_id','resources','conversation','gpu','max_seconds'))
        exact(target['conversation'], ('provider','thread_id'))
        if not all(isinstance(v,str) and v and len(v)<=512 for v in target['conversation'].values()):
            raise ValueError('A stable originating conversation is required')
    else:
        require_local_execution(service)
        exact({key: value for key, value in target.items() if key != "local_resources"},
              ("project_id","environment_id","gpu","max_seconds"))
    if type(target["gpu"]) is not int or type(target["max_seconds"]) is not int and not (remote and target["max_seconds"] is None):
        raise ValueError("Explicit deployment resources required")
    if not graph["outputs"] or not graph["steps"]:
        raise ValueError("Define the deliverables and their producing tools first")
    project = service.store.get("project",token(target["project_id"]))
    if project.get("authoring_only"):
        raise PermissionError("Select a compute project; an authoring workspace cannot run this graph")
    token(target['cluster_id'] if remote else target['environment_id'])
    node_envs = data.get("node_environments",{})
    if not isinstance(node_envs,dict) or set(node_envs)-{s["id"] for s in graph["steps"]}:
        raise ValueError("Unknown per-node environment binding")
    roots = [*project["policy"]["input_roots"],str(service.root/"projects"/project["id"]/"inputs")]
    resources = {item["id"]:item for item in graph["resources"]}
    initial = {rid:bound_file(resources[rid],data["parameters"],roots) for rid in graph["inputs"]}
    producers = {binding["resource"]:(step,binding["port"]) for step in graph["steps"] for binding in step["outputs"]}
    groups = bind_group(graph,data.get("tool_group"))
    by_id = {node["id"]:node for node in graph["steps"]}
    dependencies = {key: list(dict.fromkeys([*step.get('depends_on', []), *groups.get(key, {}).get('depends_on', [])]))
                    for key, step in by_id.items()}
    ordered, visited, visiting, used = [], set(), set(), set()

    def visit(step):
        key = step["id"]
        if key in visiting:
            raise ValueError("Cyclic combined group and artifact dependencies")
        if key in visited:
            return
        visiting.add(key)
        for item in step["inputs"]:
            trace(item["resource"])
        for dependency in dependencies[key]:
            if dependency not in by_id:
                raise ValueError('Unknown saved group prerequisite ' + dependency)
            visit(by_id[dependency])
        visiting.remove(key)
        visited.add(key)
        ordered.append(step)

    def trace(rid):
        used.add(rid)
        if rid in initial:
            return
        if rid not in producers:
            raise ValueError("No producer for "+rid)
        step, _ = producers[rid]
        visit(step)

    for goal in graph["outputs"]:
        if goal not in producers:
            raise ValueError("A deliverable needs a producing invocation: "+goal)
        trace(goal)
    if len(visited)!=len(graph["steps"]) or set(initial)-used:
        raise ValueError("Resolve steps or initial inputs disconnected from the requested deliverables")
    steps, definitions, resolved, missing = [], {}, {}, []
    if discover:
        for source in ordered:
            engine = source['tool']
            reason = unsupported_reason(source, remote, overlay=overlay)
            if reason:
                missing.append({'step_id': source['id'], 'tool': engine, 'reason': reason})
            elif (remote and engine not in project['policy']['engines'] and private_engine(engine) and
                    not roadmap_cluster.installation_available(service, target, engine, node_envs.get(source['id']))):
                missing.append({'step_id': source['id'], 'tool': engine, 'reason': 'tool_not_configured'})
    unavailable = {issue['step_id'] for issue in missing}
    for source in ordered:
        upstream = {producers[item['resource']][0]['id'] for item in source['inputs'] if item['resource'] in producers}
        if source['id'] in unavailable or (upstream | set(dependencies[source['id']])) & unavailable:
            unavailable.add(source['id'])
            continue
        engine = source["tool"]
        group_node = groups.get(source['id'])
        bound_parameters = (group_node or {}).get('parameters', {})
        parameters = step_parameters(source, data['parameters'], resources, initial, protected=bound_parameters)
        if any(key in parameters and parameters[key] != value for key, value in bound_parameters.items()):
            raise ValueError('Parameters differ from the frozen tool group')
        parameters = {**parameters, **bound_parameters}
        if remote:
            node_target, env = roadmap_cluster.cluster_target(service, target, engine, node_envs.get(source['id']))
        else:
            if engine not in TOOLS and engine not in ENGINES and not (engine.startswith('custom.') and engine_overlay(overlay, engine)):
                raise ValueError('No local Roadmap adapter for ' + engine + '; resource tools require their original SSH scheduler')
            node_target = {**target,"environment_id":token(node_envs.get(source["id"],target["environment_id"]))}
            _, env = service.authorize({**node_target,"engine":engine,"parameters":parameters})
        try:
            tool = resolve_tool(service, source, parameters, node_target, env, group_node, initial, overlay=overlay)
        except roadmap_cluster.MissingTools as error:
            if not discover:
                raise
            missing.extend(error.steps)
            unavailable.add(source['id'])
            continue
        check_group_tool(source, group_node, tool)
        definitions[source['id']] = tool
        resolved[source['id']] = (node_target, env, parameters)
    verified = []
    for source in ordered:
        if source['id'] not in resolved:
            continue
        engine = source['tool']
        group_node = groups.get(source['id'])
        node_target, env, parameters = resolved[source['id']]
        tool = definitions[source['id']]
        ins = {p["port"]:p["resource"] for p in source["inputs"]}
        outs = {p["port"]:p["resource"] for p in source["outputs"]}
        if set(ins)!=set(tool["inputs"]) or set(outs)-set(tool["outputs"]):
            raise ValueError("Registered ports differ from invocation "+source["id"])
        for port,rid in ins.items():
            if rid in producers:
                parent,parent_port = producers[rid]
                if definitions[parent['id']]["outputs"][parent_port][1] != tool["inputs"][port][1]:
                    raise ValueError("Incompatible artifact for "+source["id"]+"."+port)
        for port,rid in outs.items():
            requested_format = resources[rid].get("format")
            actual = tool["outputs"][port][1]
            if requested_format and not output_format_matches(requested_format, actual):
                raise ValueError("Declared output format differs from registered port: "+rid)
        filenames, invocation = freeze_invocation(source, tool, ins, outs, initial, parameters, node_target, env, overlay=overlay)
        steps.append({"id":source["id"],"label":source["label"],"tool":engine,**invocation,
                      "registered_function":group_node,"depends_on":dependencies[source['id']],
                      "environment":env,"environment_sha256":sha(encoded(env)),"target":node_target,
                      "parameters":parameters,
                      "inputs":{port:{"resource":rid,"name":filenames[port],
                                       "producer":({"step_id":producers[rid][0]["id"],"port":producers[rid][1]} if rid in producers else None)}
                                for port,rid in ins.items()},
                      "outputs":{port:{"resource":rid,"name":tool["outputs"][port][0],"format":tool["outputs"][port][1]} for port,rid in outs.items()}})
        if missing:
            receipt = {'step_id':source['id'], 'verification_sha256':sha(encoded({'step':steps[-1], 'initial':initial, 'revision':data['revision']}))}
            if invocation['entry']['kind'] == 'resource_tool' and invocation['entry']['tested_here']:
                receipt['activation_id'] = invocation['entry']['activation_id']
            verified.append(receipt)
    if missing:
        raise roadmap_cluster.MissingTools(missing, verified)
    step_engines = [s["tool"] for s in steps]
    step_schedulers = [t.get("scheduler") for t in [target, *(s.get("target") for s in steps)] if isinstance(t, dict) and t.get("scheduler")]
    step_clusters = [t.get("cluster_id") for t in [target, *(s.get("target") for s in steps)] if isinstance(t, dict) and t.get("cluster_id")]
    snapshot_overlay = provenance_record(overlay, engines=step_engines, schedulers=step_schedulers, cluster_ids=step_clusters)
    return {"schema_version":1,"task_id":data["task_id"],"name":data["name"],"original_request":data["original_request"],
            "revision":data["revision"],"roadmap":graph,"task_parameters":data["parameters"],"target":target,
            "dispatch_authorization_schema":1,
            **({"preset_overlay": snapshot_overlay} if snapshot_overlay else {}),
            "workspace":data.get("workspace"),"initial":initial,"steps":steps,"goals":[resources[key] for key in graph["outputs"]],
            **({"tool_group":data["tool_group"]} if groups else {})}


@dataclass(frozen=True)
class RoadmapContext:
    execution_id: str
    step_id: str
    token: object


def records(service, context):
    if not isinstance(context,RoadmapContext) or context.token is not service._tool_workflow_token:
        raise PermissionError("Worker-owned confirmed graph context required")
    state = service.store.get("roadmap-state",context.execution_id)
    snapshot = service.store.get("roadmap-snapshot",context.execution_id)["snapshot"]
    if sha(encoded(snapshot))!=state["snapshot_sha256"] or state["id"]!=context.execution_id:
        raise ValueError("Frozen graph identity changed")
    node = next(node for node in snapshot["steps"] if node["id"]==context.step_id)
    return state,snapshot,node,state["nodes"][context.step_id]


def binding(state, node):
    return {"schema_version":2,"workflow_id":state["task_id"],"execution_id":state["id"],"step_id":node["id"],
            "snapshot_sha256":state["snapshot_sha256"],"tool_version":node["version"]["version"]}


def prepare_binding(service, context, spec):
    state, _, node, active = records(service,context)
    if active["status"]!="preparing" or encoded(active["spec"])!=encoded(spec):
        raise PermissionError("Exact frozen invocation required")
    return binding(state,node)


def relative(execution_id):
    return "roadmap-executions/"+token(execution_id)


def run_directory(service,context,run_id):
    return new_run_directory(service.root,relative(context.execution_id)+"/steps/"+token(context.step_id),run_id)


def check_version(service,snapshot,node):
    from studio_worker.workspace.roadmap_invocation import verify_native_invocation
    project,environment = service.authorize({**node["target"],"engine":node["tool"],"parameters":node["parameters"]})
    check_input_authorization(service, snapshot, node, project)
    if environment!=node["environment"]:
        raise ValueError("Confirmed registered environment changed")
    verify_native_invocation(node, environment)


def check_input_authorization(service, snapshot, node, project):
    if project.get('authoring_only'):
        raise PermissionError('The confirmed project no longer permits execution')
    graph_resources = {entry['id']: entry for entry in snapshot['roadmap']['resources']}
    nodes = {entry['id']: entry for entry in snapshot['steps']}
    roots = [*project['policy']['input_roots'], service.root / 'projects' / project['id'] / 'inputs']
    checked = set()

    def check_inputs(step):
        if step['id'] in checked:
            return
        checked.add(step['id'])
        for ref in step['inputs'].values():
            if ref['producer']:
                check_inputs(nodes[ref['producer']['step_id']])
                continue
            rid = ref['resource']
            original = Path(snapshot['initial'][rid]['path'])
            selected = bound_input_path(graph_resources[rid], snapshot['task_parameters'])
            try:
                contained(original, roots)
                if selected.exists() or any(path.is_symlink() for path in (selected, *selected.parents)):
                    contained(selected, roots)
            except (ValueError, OSError, RuntimeError) as error:
                raise PermissionError('Original input is outside the currently authorized roots: ' + rid) from error

    check_inputs(node)


def check_run(service,state,node,active,run):
    if (run.get("studio_workflow_binding")!=binding(state,node) or run["request_hash"]!=active["request_hash"]
            or active.get("run_id") not in (None,run["id"]) or run["environment_snapshot"]!=node["environment"]
            or run["command"]!=node["argv"] or run["executable_snapshot"]["sha256"]!=node["version"]["executable_sha256"]
            or run_process_env(run)!=node["process_environment"]
            or Path(run["directory"])!=service.root/relative(state["id"])/"steps"/node["id"]/run["id"]):
        raise ValueError("Prepared run does not match the frozen node")
    actual = {a["name"]:(a["source"],a["sha256"],a["size"]) for a in run["snapshots"]}
    expected = {a["name"]:(a["path"],a["sha256"],a["size"]) for a in active["inputs"].values()}
    if actual!=expected:
        raise ValueError("Prepared input snapshot differs from its bound producer")


def assert_bound_run(service,run,context,phase):
    state,snapshot,node,active = records(service,context)
    if active["status"]!=phase:
        raise PermissionError("Confirmed graph phase required")
    check_version(service,snapshot,node)
    check_run(service,state,node,active,run)
    if phase == 'submitting':
        check_dispatch_inputs(service, state, snapshot, node, active)
    if phase in ("validating", "submitting"):
        check_fresh_outputs(run,node)


def check_dispatch_inputs(service, state, snapshot, node, active):
    if RoadmapExecutions(service)._build(state, snapshot, node) != active['inputs']:
        raise ValueError('Input binding changed before dispatch')


def check_local_exit(run):
    receipt = run.get('exit') or {}
    claim = (run.get('launch_claim') or {}).get('token')
    if (run['status'] != 'succeeded' or not claim or receipt.get('launch_claim') != claim
            or type(receipt.get('exit_code')) is not int or receipt['exit_code'] != (1 if run['engine']=='magus.explain-error' else 0)):
        raise ValueError('Successful exit receipt for this exact run required')


def check_fresh_outputs(run,node):
    names = [ref["name"] for ref in node["outputs"].values()]
    consumer = TOOLS.get(node["tool"], {}).get("consumer_receipt")
    if consumer:
        names.append(consumer[1])
    for name in names:
        if os.path.lexists(Path(run["directory"])/"results"/name):
            raise ValueError("Output already exists before this invocation: "+name)


class RoadmapExecutions:
    def __init__(self,service):
        self.service = service
        self.store = service.store

    def preview(self,data):
        try:
            snapshot = compile_graph(self.service,data,discover=True)
        except roadmap_cluster.MissingTools as error:
            return {'task_id':data['task_id'],'missing_tools':error.steps,
                    **({'verified_steps':error.verified_steps} if error.verified_steps else {})}
        digest = sha(encoded(snapshot))
        review = {"snapshot_sha256":digest, "snapshot":snapshot}
        identifier = sha(encoded([data["task_id"],digest]))
        if not snapshot["target"].get("cluster_id") and self.store.db_exists("roadmap-state",identifier):
            receipt = self._retry_receipt(self.store.get("roadmap-state",identifier))
            if receipt:
                review["retry_receipt"] = receipt
        return review

    @staticmethod
    def _retry_receipt(state):
        failures = {key: node.get("rejected_check") for key, node in state["nodes"].items() if node["status"] == "failed"}
        if (state["status"] == "failed" and failures and all(failures.values()) and
                all(node["status"] in ("passed", "failed") or node["status"] == "blocked" and not node.get("run_id")
                    for node in state["nodes"].values())):
            return sha(encoded([state["id"], failures]))
        return None

    def _retry_preflight(self, state, plan, receipt):
        from studio_worker.compute.launch_protocol import has_launch_evidence
        if state.get("last_retry_receipt") == receipt:
            return state
        if not isinstance(receipt,str) or self._retry_receipt(state) != receipt:
            raise ValueError("The failed preflight receipt changed; review the original graph again")
        if sha(encoded(compile_graph(self.service,plan))) != state["snapshot_sha256"]:
            raise ValueError("Frozen graph inputs or target changed; review the updated plan")
        for node in state["nodes"].values():
            if node["status"] == "failed":
                run = self.store.run(node["run_id"])
                check = run.get("execution_check") or {}
                if run["status"] not in ("draft", "ready") or has_launch_evidence(run) or check != node["rejected_check"]:
                    raise ValueError("The original run no longer has the rejected, unsubmitted preflight receipt")
                node.setdefault("previous_preflight_failures", []).append(node.pop("rejected_check"))
                node.update(status="prepared", reason=None)
            elif node["status"] == "blocked":
                node.update(status="pending", reason=None)
        state.update(status="running", last_retry_receipt=receipt)
        state.pop("finished_at", None)
        self.store.put("roadmap-state", state)
        return state

    def confirm(self,data):
        remote = 'cluster_id' in data['plan']['target']
        fields = ("plan", "snapshot_sha256") + (("workspace_receipt",) if remote else ())
        if not remote and "retry_receipt" in data:
            fields += ("retry_receipt",)
            if not isinstance(data["retry_receipt"], str) or len(data["retry_receipt"]) != 64:
                raise ValueError("Reviewed preflight retry receipt required")
        exact(data, fields)
        expected = data["snapshot_sha256"]
        identifier = sha(encoded([token(data["plan"]["task_id"]),expected]))
        with self.service.tool_workflow_lock:
            if self.store.db_exists("roadmap-state",identifier):
                state = self.status({"task_id":data["plan"]["task_id"],"execution_id":identifier})
                if "retry_receipt" in data:
                    return self._retry_preflight(state, data["plan"], data["retry_receipt"])
                return state
            if "retry_receipt" in data:
                raise ValueError("No original failed preflight to retry")
            try:
                snapshot = compile_graph(self.service,data["plan"])
            except roadmap_cluster.MissingTools as error:
                raise ValueError("The reviewed graph, inputs or environment changed; review again") from error
            if expected!=sha(encoded(snapshot)):
                raise ValueError("The reviewed graph, inputs or environment changed; review again")
            project = self.store.get('project', snapshot['target']['project_id'])
            policy_sha256 = sha(encoded(project['policy']))
            for node in snapshot['steps']:
                if remote:
                    roadmap_cluster.check_target(self.service, snapshot, node)
                else:
                    check_version(self.service, snapshot, node)
            receipt = None
            if remote:
                from studio_worker.workspace.resource_workspace import verified_session_directory
                receipt = data['workspace_receipt']
                base = verified_session_directory(self.service,receipt,**snapshot['target']['conversation'])
                root = directory(base,'runs/'+identifier+'/inputs')
            else:
                root = directory(self.service.root,relative(identifier)+"/inputs")
            from studio_worker.workspace.private_lineage import propagate, versions_for
            propagate(self.service,[asset["path"] for asset in snapshot["initial"].values()],snapshot["target"]["project_id"])
            private_versions = {}
            if self.store.list("private-cv-lineage"):
                private_versions = {rid:versions_for(self.service,[asset["path"]]) for rid,asset in snapshot["initial"].items()}
            for rid, asset in snapshot["initial"].items():
                freeze_file(asset,root/rid)
            state = {"id":identifier,"task_id":snapshot["task_id"],"snapshot_sha256":expected,
                     'project_policy_sha256':policy_sha256,
                     **({'workspace_receipt':receipt,'directory':str(root.parent)} if remote else {}),
                     "confirmed_at":time.time(),"status":"running","nodes":{n["id"]:{"status":"pending"} for n in snapshot["steps"]},
                     "initial_private_versions":{rid:v for rid,v in private_versions.items() if v},
                     "artifacts":{},"goals":[accept_goal(g,None) for g in snapshot["goals"]]}
            self.store.put_many([("roadmap-snapshot",{"id":identifier,"snapshot":snapshot}),("roadmap-state",state)])
            return state

    def status(self,data):
        exact(data,("task_id","execution_id"))
        state = self.store.get("roadmap-state",token(data["execution_id"]))
        if state["task_id"]!=token(data["task_id"]):
            raise PermissionError("Execution belongs to another workflow")
        return state

    def list(self,data):
        exact(data,("task_id",))
        return [self.store.get("roadmap-state",key) for key in self.store.roadmap_ids(task_id=token(data["task_id"]))]

    def snapshot(self,data):
        state = self.status(data)
        snapshot = self.store.get("roadmap-snapshot",state["id"])["snapshot"]
        if sha(encoded(snapshot))!=state["snapshot_sha256"]:
            raise ValueError("Stored snapshot identity changed")
        return {"snapshot_sha256":state["snapshot_sha256"],"snapshot":snapshot}

    def _build(self,state,snapshot,node):
        inputs = {}
        for port,ref in node["inputs"].items():
            rid = ref["resource"]
            if ref["producer"]:
                asset = state["artifacts"][rid]
                producer = ref["producer"]
                parent = state['nodes'][producer['step_id']]
                origin = next(step for step in snapshot['steps'] if step['id'] == producer['step_id'])
                output = origin['outputs'][producer['port']]
                if asset['producer'] != {**producer, 'run_id': parent['run_id']} or output['resource'] != rid:
                    raise ValueError("Cross-run or cross-port artifact substitution")
                if 'outputs' in parent:
                    observed = parent['outputs'].get(producer['port'], {})
                    if (observed.get('status') != 'observed' or (parent.get('consumption') or {}).get('status') == 'failed'
                            or any(observed.get(key) != asset[key] for key in ('path', 'size', 'sha256', 'producer'))):
                        raise ValueError('Artifact differs from the recorded port observation: ' + rid)
                if 'cluster_id' in origin['target']:
                    run = self.service.clusters.raw(parent['run_id'])
                    roadmap_cluster.check_bound_run(state, origin, parent, run)
                    roadmap_cluster.check_exit(run)
                    path = Path(run['remote_directory']) / 'simulation' / output['name']
                else:
                    run = self.store.run(parent['run_id'])
                    check_run(self.service, state, origin, parent, run)
                    check_local_exit(run)
                    path = Path(run['directory']) / 'results' / output['name']
                if asset['path'] != str(path):
                    raise ValueError('Artifact path differs from its original run: ' + rid)
            else:
                root = roadmap_cluster.execution_root(self.service,state) if state.get('workspace_receipt') else self.service.root/relative(state["id"])
                asset = {**snapshot["initial"][rid],"path":str(root/"inputs"/rid)}
            if file_identity(exact_file(asset['path']))!={key:asset[key] for key in ("size","sha256")}:
                raise ValueError("Bound input changed: "+rid)
            inputs[port] = {**asset,"name":ref["name"]}
        for name,path in TOOLS.get(node["tool"],{}).get("files",{}).items():
            inputs["$"+name] = {"resource":"$"+name,"name":name,"path":str(path.resolve()),**file_identity(path)}
        return inputs

    def _start(self,state,snapshot,node,active,context):
        from studio_worker.workspace.roadmap_invocation import check_prepared_inputs
        service = self.service
        check_version(service,snapshot,node)
        inputs = self._build(state,snapshot,node)
        check_prepared_inputs(node, inputs)
        spec = {**node["target"],"engine":node["tool"],"parameters":node["parameters"],"name":node["label"],
                "origin":"desktop","idempotency_key":"roadmap:"+sha(encoded([state["id"],node["id"]])),
                "inputs":{item["name"]:item["path"] for item in inputs.values()}}
        hashed = {**spec,"studio_workflow_binding":binding(state,node)}
        active.update(status="preparing",spec=spec,inputs=inputs,request_hash=sha(json.dumps(hashed,sort_keys=True).encode()))
        self.store.put("roadmap-state",state)
        run = service.prepare(spec,_workflow_context=context)
        check_run(service,state,node,active,run)
        active.update(run_id=run["id"],status="prepared")
        self.store.put("roadmap-state",state)
        return run

    def _submit(self,state,node,active,run,context):
        active.update(status="validating")
        self.store.put("roadmap-state",state)
        validated = self.service.validate(run["id"],_workflow_context=context)
        finding = validated["validation"]
        active["validation"] = {key: finding[key] for key in ("status", "message", "scope") if key in finding}
        active.update(status="submitting")
        self.store.put("roadmap-state",state)
        try:
            run = self.service.submit(run["id"],_workflow_context=context)
        except Exception as error:
            if getattr(error, "run_operation_not_started", False):
                original = self.store.run(run["id"])
                check = original.get("execution_check") or {}
                if original["status"] in ("draft","ready") and check.get("status") == "failed" and check != run.get("execution_check"):
                    active["rejected_check"] = {**check}
            raise
        active.update(status="submitted",run_status=run["status"])

    def _collect(self,state,node,active,run):
        check_run(self.service,state,node,active,run)
        self.service.verify_snapshot(run)
        check_local_exit(run)
        collect_outputs(state, node, active, run, Path(run['directory']) / 'results')

    def _advance_node(self,state,snapshot,node):
        active = state["nodes"][node["id"]]
        context = RoadmapContext(state["id"],node["id"],self.service._tool_workflow_token)
        if active["status"]=="pending":
            for dependency in node["depends_on"]:
                phase=state["nodes"][dependency]["status"]
                if phase!="passed":
                    if phase in ("failed","blocked","cancelled"):
                        active.update(status="blocked",reason="Prerequisite did not pass: "+dependency)
                    return
            for ref in node["inputs"].values():
                if ref["producer"] and ref["resource"] not in state["artifacts"]:
                    parent = state["nodes"][ref["producer"]["step_id"]]
                    if parent["status"] in ("passed","failed","blocked","cancelled"):
                        active.update(status="blocked",reason="Required artifact unavailable: "+ref["resource"])
                    return
        if 'cluster_id' in node['target']:
            return roadmap_cluster.advance(self,state,snapshot,node,active)
        if active["status"]=="pending":
            run = self._start(state,snapshot,node,active,context)
        else:
            run = self.store.by_key(node["target"]["project_id"],active["spec"]["idempotency_key"])
            if not run:
                active.update(status="unknown",reason="No durable run receipt for the original preparation")
                return
            check_run(self.service,state,node,active,run)
            active["run_id"] = run["id"]
        active['run_status'] = run['status']
        exit_code = (run.get('exit') or {}).get('exit_code')
        if type(exit_code) is int:
            active['exit'] = {'exit_code': exit_code}
        if run["status"] in ("draft","ready"):
            if active["status"] in ("prepared","preparing","validating"):
                self._submit(state,node,active,run,context)
            else:
                active.update(status="unknown",reason="Submission unconfirmed; reconcile the original run")
        elif run["status"]=="succeeded":
            self._collect(state,node,active,run)
        elif run['status'] == INTERRUPTED:
            active.update(status='unknown', reason=INTERRUPTED)
        elif run["status"] in ("failed","cancelled"):
            active.update(status=run["status"],run_status=run["status"],reason=run.get("launch_error") or run.get("error") or str(run.get("exit",{})))
        else:
            active.update(status="unknown" if run["status"]=="unknown" else "submitted",run_status=run["status"])

    def advance(self,key):
        with self.service.tool_workflow_lock:
            state = self.store.get("roadmap-state",key)
            if state["status"] not in ("running","unknown"):
                return
            snapshot = self.store.get("roadmap-snapshot",key)["snapshot"]
            if sha(encoded(snapshot))!=state["snapshot_sha256"]:
                state.update(status="failed",reason="Stored snapshot identity changed")
                self.store.put("roadmap-state",state)
                return
            before = encoded(state)
            for node in snapshot["steps"]:
                active = state["nodes"][node["id"]]
                if active["status"] in ("passed","failed","blocked","cancelled"):
                    continue
                try:
                    self._advance_node(state,snapshot,node)
                except (OSError,ValueError,KeyError,PermissionError,TypeError) as exc:
                    uncertain = (active['status'] in ('preparing', 'submitting') and isinstance(exc, OSError)
                                 and not isinstance(exc, PermissionError) and not getattr(exc, 'run_operation_not_started', False))
                    active.update(status="unknown" if uncertain else "failed",reason=str(exc)[:2000])
            state["goals"] = [accept_goal(goal,state["artifacts"].get(goal["id"])) for goal in snapshot["goals"]]
            phases = {item["status"] for item in state["nodes"].values()}
            outcomes = {goal["status"] for goal in state["goals"]}
            if "unknown" in phases:
                state["status"] = "unknown"
            elif phases <= {"passed","failed","blocked","cancelled"}:
                state["status"] = ("failed" if phases!={"passed"} or outcomes & {"failed","unavailable"} else
                                   "needs_review" if "needs_review" in outcomes else "passed")
                state["finished_at"] = time.time()
            else:
                state["status"] = "running"
            if encoded(state)!=before:
                self.store.put("roadmap-state",state)

    def pump(self):
        for key in self.store.roadmap_ids(active=True):
            self.advance(key)
