"""Resolve a workflow invocation through an executable adapter or a tested resource entry."""
from pathlib import Path
import re

from studio_worker.tools.adapters import Adapter, ENGINES, run_process_env
from studio_worker.tools.preset_overlay import engine_overlay, provenance_record, validate_preset_overlay
from studio_worker.compute.bound_cluster import private_engine
from studio_worker.tools.package_contract import encoded, sha
from studio_worker.workspace import roadmap_cluster, roadmap_magus
from studio_worker.workspace.roadmap_tools import (
    TOOLS, check_md_parameters, file_identity, md_ports, md_velocity_source, tool_identity,
)


MD_FIELDS = ('steps', 'n_steps', 'time_step_fs', 'timestep_fs', 'temperature', 'temperature_K',
             'temperature_k', 'ensemble', 'duration_ps', 'md')
GROUP_PORT_ALIASES = {'gpumd.md': {'run-in': 'control', 'model-xyz': 'structure',
                                   'dump-xyz': 'trajectory', 'thermo-out': 'thermodynamics'}}
GROUP_COMMANDS = {'gpumd.md': (['{executable:gpumd}'], None),
                  'trajectory.density': (['{python}', '-I', '{entrypoint}'], 'density-analysis.py')}
OUTPUT_FORMAT_ALIASES = {'gpumd.thermo': {'text', 'txt'}, 'density.csv': {'csv'}}


def output_format_matches(declared, actual):
    return declared == actual or declared in OUTPUT_FORMAT_ALIASES.get(actual, ())


def native_group_command_matches(engine, tool, command, entrypoint_sha256):
    expected, entrypoint = GROUP_COMMANDS.get(engine, (None, None))
    return expected is not None and command == expected and (entrypoint is None or entrypoint_sha256 == file_identity(tool['files'][entrypoint])['sha256'])


def legacy_parameters(engine, parameters):
    return {key: parameters[key] for key in MD_FIELDS if key in parameters} if engine == 'gpumd.md' else {}


def native_version(engine, environment, parameters=None):
    identity = tool_identity(engine, environment, parameters)
    identity['components']['roadmap_invocation.py'] = file_identity(Path(__file__))['sha256']
    identity.pop('version')
    return {**identity, 'version': sha(encoded(identity))}


def verify_native_invocation(node, environment):
    identity = native_version if node.get('entry') else tool_identity
    if identity(node['tool'], environment, node.get('parameters')) != node['version']:
        raise ValueError('The confirmed executable or adapter changed')


def components(step):
    if 'components' in step:
        return step['components']
    # Legacy placement only contributes a label and role to the effective binding.
    return [{'id': 'legacy-' + side, 'role': role, **step.get('runtime_labels', {}).get(side, {})}
            for side, role in step.get('runtime', {}).items()]


def unsupported_reason(step, remote, overlay=None):
    engine = step['tool']
    attached = components(step)
    if any(item['role'] != 'potential' or engine != 'gpumd.md' for item in attached) or (
            'components' in step and len(attached) > 1):
        return 'unsupported_in_process_components'
    if engine in roadmap_magus.magus.ENGINES:
        return 'unsupported_graph_tool' if remote else None
    if engine in TOOLS or (isinstance(engine, str) and engine.startswith('custom.') and engine_overlay(overlay, engine)):
        return None
    if engine in ENGINES or (remote and private_engine(engine)):
        return None
    return 'unsupported_graph_tool'


def native_md(filenames, inputs, outputs, initial, parameters, *, overlay=None):
    if inputs['control'] not in initial:
        raise ValueError('This MD adapter requires the control file at confirmation')
    filenames['potential'], controls = md_ports(initial[inputs['control']], outputs, overlay=overlay)
    initialization = md_velocity_source(initial[inputs['structure']]['path'], controls) \
        if inputs['structure'] in initial else {'source': 'upstream_structure'}
    if inputs['potential'] not in initial:
        raise ValueError('This MD adapter requires a frozen self-contained potential')
    with open(initial[inputs['potential']]['path'], 'rb') as stream:
        potential_type = stream.readline(4096).split(maxsplit=1)[:1]
    eng_overlay = engine_overlay(overlay, 'gpumd.md')
    custom_pat = eng_overlay.get('potential_pattern')
    if custom_pat != '*':
        pat = custom_pat.encode('utf-8') if custom_pat else rb'nep[34](?:_zbl)?|tersoff_1989|tersoff_1988'
        if not potential_type or not re.fullmatch(pat, potential_type[0]):
            raise ValueError('This adapter requires a self-contained NEP3/NEP4 or Tersoff potential')
    check_md_parameters(parameters, controls)
    return {'native_controls': controls, 'velocity_initialization': initialization}


def check_prepared_inputs(node, inputs):
    if 'native_controls' not in node:
        return
    observed = md_velocity_source(inputs['structure']['path'], node['native_controls'])
    expected = node['velocity_initialization']
    if expected['source'] != 'upstream_structure' and observed != expected:
        raise ValueError('The confirmed MD velocity initialization changed')


def function_identity(registered):
    if not registered:
        return None
    return {**{key: registered[key] for key in ('function_id', 'package_version', 'manifest_sha256', 'source_commit')},
            'package_id': registered['tool_id'], 'entrypoint': registered['entrypoint_sha256']}


def resource_entry(tool, target):
    tested = tool['target']
    resources = target['resources']
    if (tool.get('execution_project_id', tested['project_id']) != target['project_id'] or tested['cluster_id'] != target['cluster_id'] or
            tested['queue'] != resources['queue'] or tested.get('queue_target_id') != resources.get('queue_target_id')):
        raise ValueError('The resource tool was verified for a different scheduler or queue environment')
    original = tool.get('test_target', tested)
    tested_here = (tool.get('target_environment_tested', True) and
                   all(original.get(key) == tested.get(key) for key in ('scheduler', 'queue', 'environment_id')))
    return {'kind': 'resource_tool', 'activation_id': tool['activationId'], 'tested_here': tested_here,
            'resource_id': tool['resource_id'], 'workspace_id': tool['workspace_id'],
            'definition_sha256': tool['definition_sha256'], 'catalogue_sha256': tool['catalogueSha256'],
            'test_target':tool.get('test_target', tested),
            'template': tool['template'],
            'ports': {side: {name: list(port) for name, port in tool[side].items()} for side in ('inputs', 'outputs')}}


def verify_resource_invocation(service, node, environment):
    target, entry = node['target'], node.get('entry')
    tool = roadmap_cluster.declared_tool(service, node['tool'], node['parameters'], environment['id'], target,
                                         activation_id=(entry or {}).get('activation_id', node['version'].get('activation_id')),
                                         registered_function=function_identity(node.get('registered_function')))
    actual_entry = resource_entry(tool, target) if tool and entry else None
    if actual_entry and 'tested_here' not in entry:
        actual_entry.pop('tested_here', None)
    if (not tool or tool['version'] != node['version'] or tool['argv'] != node['argv'] or tool.get('activation') != node.get('activation') or
            entry and actual_entry != entry):
        raise ValueError('The confirmed resource tool activation, ports or command changed')


def resolve_tool(service, step, parameters, target, environment, registered, initial=None, *, overlay=None):
    engine = step['tool']
    if engine in roadmap_magus.magus.ENGINES:
        if 'cluster_id' in target:
            raise ValueError('Select the tested private MAGUS function for this resource')
        return {**roadmap_magus.definition(engine, step, initial or {}), 'version': native_version(engine, environment, parameters)}
    eng_overlay = engine_overlay(overlay, engine)
    if isinstance(engine, str) and engine.startswith('custom.') and eng_overlay:
        ports = eng_overlay.get('ports') or {}
        inputs = {k: tuple(v) for k, v in (ports.get('inputs') or {}).items()}
        outputs = {k: tuple(v) for k, v in (ports.get('outputs') or {}).items()}
        script_info = eng_overlay.get('script') if isinstance(eng_overlay.get('script'), dict) else None
        files = {script_info['filename']: script_info['content']} if script_info else {}
        sched_name = target.get('scheduler') if isinstance(target, dict) else None
        cid = target.get('cluster_id') if isinstance(target, dict) else None
        return {'inputs': inputs, 'outputs': outputs, 'files': files, 'executable': 'python',
                'custom_overlay': eng_overlay, 'version': provenance_record(overlay, engine=engine, scheduler=sched_name, cluster_id=cid) or {'tool': engine, 'kind': 'custom_overlay'}}
    if engine in TOOLS:
        try:
            version = native_version(engine, environment)
        except (ValueError, FileNotFoundError) as error:
            raise roadmap_cluster.MissingTools([{'step_id': step['id'], 'tool': engine, 'reason': str(error)}]) from error
        return {**TOOLS[engine], 'version': version}
    if 'cluster_id' not in target:
        raise ValueError('No local Roadmap adapter for ' + engine + '; resource tools require their original SSH scheduler')
    tool = roadmap_cluster.declared_tool(service, engine, parameters, environment['id'], target,
                                         registered_function=function_identity(registered))
    if not tool:
        raise roadmap_cluster.MissingTools([{'step_id': step['id'], 'tool': engine, 'reason': 'tool_not_configured'}])
    return tool


def freeze_invocation(step, tool, inputs, outputs, initial, parameters, target, environment, *, overlay=None):
    engine = step['tool']
    attached = components(step)
    if unsupported_reason(step, 'cluster_id' in target, overlay=overlay) == 'unsupported_in_process_components':
        raise ValueError('This workflow adapter does not bind the declared in-process components on ' + step['id'])
    filenames = {port: tool['inputs'][port][0] for port in inputs}
    if 'activationId' in tool:
        return filenames, {'entry': resource_entry(tool, target), 'argv': tool['argv'], 'version': tool['version'],
                           **({'activation': tool['activation']} if tool.get('activation') else {}),
                           'components': attached, 'process_environment': environment.get('variables', {})}
    if engine == 'trajectory.density' and parameters:
        raise ValueError('Unsupported invocation parameters on ' + step['id'])
    extra = native_md(filenames, inputs, outputs, initial, parameters, overlay=overlay) if engine == 'gpumd.md' else {}
    version = tool['version']
    runtime = {'engine': engine, 'studio_workflow_binding': {'schema_version': 2},
               **({'preset_overlay_config': overlay} if overlay is not None else {})}
    argv = Adapter(engine).prepare({**runtime, 'parameters': parameters, 'inputs': dict.fromkeys(filenames.values())}, environment)
    if extra and not engine_overlay(overlay, engine) and argv != [version['executable']]:
        raise ValueError('Registered GPUMD command differs from its native file contract')
    variables = environment.get('variables', {}) if 'cluster_id' in target else run_process_env({
        **runtime, 'gpu': target['gpu'], 'parameters': parameters, 'environment_snapshot': environment,
    })
    sched_name = target.get('scheduler') if isinstance(target, dict) else None
    cid = target.get('cluster_id') if isinstance(target, dict) else None
    prov = provenance_record(overlay, engine=engine, scheduler=sched_name, cluster_id=cid)
    return filenames, {'entry': {'kind': 'native_adapter'}, 'argv': argv, 'version': version,
                       **({'preset_overlay': prov} if prov is not None else {}),
                       'components': attached, 'process_environment': variables, **extra}
