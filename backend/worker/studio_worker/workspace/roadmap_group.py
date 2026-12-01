"""Bind a saved versioned tool-group recipe to a conversation's resource IDs."""
import json
import re
from studio_worker.workspace.group_contract import group_version
from studio_worker.compute.bound_cluster import private_engine
from studio_worker.tools.resource_tools import function_tool_id
from studio_worker.workspace.roadmap_invocation import GROUP_PORT_ALIASES, native_group_command_matches, output_format_matches


def bind_group(graph, bundle):
    ref = graph.get("tool_group")
    if ref is None and bundle is None:
        return {}
    if not ref or not bundle or group_version(bundle["definition_text"]) != ref["version"]:
        raise ValueError("Exact registered group definition required")
    definition = json.loads(bundle["definition_text"])
    nodes = {node["id"]:node for node in graph["steps"]}
    features = bundle["features"]
    if (definition["id"]!=ref["id"] or set(nodes)!={step["id"] for step in definition["steps"]}
            or set(nodes)!=set(features)):
        raise ValueError("Frozen group and graph invocations differ")

    def resource(step_id, side, name):
        node = nodes[step_id]
        port = GROUP_PORT_ALIASES.get(node["tool"],{}).get(name,name)
        matches = [b["resource"] for b in node[side] if b["port"]==port]
        if len(matches)!=1:
            raise ValueError("Frozen group port is missing in graph: "+step_id+"."+name)
        return matches[0]

    bound = {}
    for step in definition["steps"]:
        key=step["id"]
        feature=features[key]
        tool=nodes[key]["tool"]
        if feature['package_version'] != step['package_version'] or feature.get('function_id', step['function_id']) != step['function_id']:
            raise ValueError('Group package or function differs from frozen invocation')
        private_ids = {'private.' + step['tool_id'], 'private.' + function_tool_id(step['tool_id'], step['function_id'])}
        if tool != feature['engine'] and (not private_engine(tool) or tool not in private_ids):
            raise ValueError('Group engine differs from frozen invocation')
        for port in feature.get('inputs', {}):
            if port not in step['inputs']:
                raise ValueError('The saved group input has no graph file binding: ' + key + '.' + port)
        for port, source in step["inputs"].items():
            rid=resource(key,"inputs",port)
            if "input_id" in source:
                matches = rid==source["input_id"] and rid in graph["inputs"]
            elif "step_id" in source:
                matches = rid==resource(source["step_id"],"outputs",source["port_id"])
            else:
                matches=False
            if not matches:
                raise ValueError("Frozen group input binding differs: "+key+"."+port)
        if any(feature['parameters'].get(name) != value for name, value in step.get('parameters', {}).items()):
            raise ValueError('The saved group parameters differ from the declared invocation')
        bound[key] = {**feature, 'tool_id': step['tool_id'], 'function_id': step['function_id'], 'depends_on': step.get('depends_on', [])}
    for output in definition["outputs"]:
        if resource(output["step_id"],"outputs",output["port_id"]) not in graph["outputs"]:
            raise ValueError("Missing frozen group deliverable: "+output["id"])
    return bound


def check_group_tool(step, registered, tool):
    if not registered:
        return
    engine = step['tool']
    legacy_native = not private_engine(engine) and all(side not in registered for side in ('inputs', 'outputs'))
    aliases = GROUP_PORT_ALIASES.get(engine, {})
    for side in () if legacy_native else ('inputs', 'outputs'):
        ports = registered[side]
        mapped = {aliases.get(name, name): item['format'] for name, item in ports.items()}
        active = {name: value[1] for name, value in tool[side].items()}
        bound_ports = {ref['port'] for ref in step[side]}
        exact = side == 'inputs' or private_engine(engine)
        if (any(item['type'] != 'file' for item in ports.values()) or len(mapped) != len(ports) or
                not bound_ports <= mapped.keys() or (exact and mapped != active) or
                (not exact and any(name not in active or not output_format_matches(format_name, active[name])
                                   for name, format_name in mapped.items()))):
            raise ValueError('Group function file ports differ from the registered adapter on ' + step['id'])
    command = registered['command']
    if private_engine(engine):
        prefix = {'python': ['{python}', '{entrypoint}'], 'bash': ['{executable:bash}', '{entrypoint}']}.get(
            tool['interpreter'], ['{entrypoint}'])
        tokens = {key: '{' + direction + ':' + key + '}' for direction, side in (('input', 'inputs'), ('output', 'outputs'))
                  for key in registered[side]}
        tokens.update({name: '{param:' + name + '}' for name in registered['parameter_ids']})
        template = [re.sub(r'\{([^{}]+)\}', lambda hit: tokens.get(hit[1], hit[0]), word) for word in command[len(prefix):]]
        matches = command[:len(prefix)] == prefix and template == tool['template']
    else:
        matches = native_group_command_matches(engine, tool, command, registered['entrypoint_sha256'])
    if not matches:
        raise ValueError('The saved group operation has no equivalent registered executable adapter')
