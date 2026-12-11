"""Independent MAGUS drafts on the SSH service that owns the tested queue installation."""
from pathlib import Path

from studio_worker.compute.cluster import TRANSFER_TOTAL
from studio_worker.infrastructure.util import contained
from studio_worker.tools.magus_queue_recipes import TRAIN_RECIPES, recipes
from studio_worker.tools import magus_fixed_models as fixed

from studio_worker.tools.resource_tool_manifest import SHA256, absolute_path, fields, file_receipt, fingerprint, match, string
from studio_worker.tools.resource_tools import ACTIVE, REQUEST_ID, RUN_ID, checked_folder, resolve_invocation, verified_workspace
from studio_worker.workspace.roadmap_cluster import cluster_target


def recipe_gpus(recipe):
    from . import magus_native_plan as native
    if op:=native.RECIPES.get(recipe):return int(op[1]=='cuda')
    from . import magus_fit_plan as fit
    if op:=fit.RECIPES.get(recipe):return int(op[1]=='cuda')
    plan=fixed.RECIPES.get(recipe)
    from .magus_external import recipe_backend, cards
    return int(plan[1]=='cuda') if plan else int(recipe in TRAIN_RECIPES or recipe.endswith('-cuda') and recipe_backend(recipe) in cards.DEEPMD)


def builtin(active, by_id):
    """Identify the executable recipe, not a display name or a particular scientific fixture."""
    definition = active['manifest']
    recipe = by_id.get(definition['id'])
    if not recipe:
        return False
    return {k: v for k, v in definition.items() if k != 'test'} == {k: v for k, v in recipe.items() if k != 'test'}


def target_for(service, original, project_id, engine, resources, seconds):
    target, env = cluster_target(service, {'project_id': project_id, 'cluster_id': original['cluster_id'],
        'resources': resources, 'max_seconds': seconds, 'gpu': 0}, engine, original.get('queue_target_id'))
    if env['id'] != original['environment_id'] or target['resources']['queue'] != original['queue']:
        raise PermissionError('The selected MAGUS queue differs from its activation')
    return env


def permits_activation(service, workspace, active, project, owner=None):
    """A setup-only scope can supply its tested installation, never its compute grant."""
    if project.get('authoring_only'):
        return False
    consumer = project.get('conversation_scope') or {}
    if consumer or project['id'].startswith('workflow-scope-'):
        chat = consumer.get('conversation') or {}
        if (not chat.get('provider') or not chat.get('thread_id') or not owner or consumer.get('owner') != owner or
                fingerprint([chat['provider'],chat['thread_id']]) != owner or consumer.get('workflow') == 'resource-tool' or
                consumer.get('workspaceId') != workspace['id'] or consumer.get('target') != 'cluster' or
                consumer.get('targetId') != active['target']['cluster_id']):
            return False
    original_id = active['target']['project_id']
    if original_id == project['id']:
        return True
    if not original_id.startswith('workflow-scope-'):
        return False
    setup = service.store.get('project', original_id, default={})
    scope = setup.get('conversation_scope') or {}
    return (scope.get('workflow') == 'resource-tool' and bool(scope.get('owner')) and
            scope.get('workspaceId') == workspace['id'] and scope.get('target') == 'cluster' and
            scope.get('targetId') == active['target']['cluster_id'] and
            setup.get('policy', {}).get('engines') == ['installation.check'])


def resolve_scientific_activation(service, workspace, active, project, parameters, owner=None):
    # Resolve the full, private activation on its original installation target;
    # caller separately verifies the consuming project's authorization on the very same queue.
    if not permits_activation(service, workspace, active, project, owner):
        raise PermissionError('The installation belongs to another project or workspace')
    target = active['target']
    return resolve_invocation(service, active['engine'], parameters, project_id=target['project_id'],
                              cluster_id=target['cluster_id'], environment_id=target['environment_id'],
                              queue=target['queue'], queue_target_id=target.get('queue_target_id'), activation_id=active['id'])


def choices(service, workspace, definitions, projects, owner=None):
    by_id = {row['id']: row for row in definitions}
    result = []
    for active in service.store.list(ACTIVE):
        if (active['workspace_id'] != workspace['id'] or active['resource_id'] != workspace['resource_id'] or
                not builtin(active, by_id)):
            continue
        original, engine = active['target'], active['engine']
        for project in projects:
            policy = project['policy']
            if (not permits_activation(service, workspace, active, project, owner) or engine not in policy['engines'] or
                    original['cluster_id'] not in policy.get('clusters', [])):
                continue
            gpus = recipe_gpus(active['manifest']['id'])
            try:
                target_for(service, original, project['id'], engine, {'cpus': 1, 'gpus': gpus, 'memory_mb': 1}, 1)
            except (ValueError, PermissionError, KeyError):
                continue
            result.append({**original, 'project_id': project['id'], 'project_name': project['name'],
                'activation_id': active['id'], 'recipe_id': active['manifest']['id'], 'max_seconds': policy.get('max_seconds'),
                'required_gpus': gpus, **({'magus_dftb':active['version']['magus_dftb']} if active['version'].get('magus_dftb') else {}), **({'magus_kim':active['version']['magus_kim']} if active['version'].get('magus_kim') else {}), **({'magus_lammps':active['version']['magus_lammps']} if active['version'].get('magus_lammps') else {}), **({'magus_phase':active['version']['magus_phase']} if active['version'].get('magus_phase') else {}), **({'magus_fixed_model':active['version']['magus_fixed_model']} if active['version'].get('magus_fixed_model') else {}), **({'magus_programs':active['version']['magus_programs']} if active['version'].get('magus_programs') else {}), **({'magus_ani':active['version']['magus_ani']} if active['version'].get('magus_ani') else {}), **({'magus_molecular':active['version']['magus_molecular']} if active['version'].get('magus_molecular') else {}), **({'magus_layer':active['version']['magus_layer']} if active['version'].get('magus_layer') else {}), **({'magus_binary_hull':active['version']['magus_binary_hull']} if active['version'].get('magus_binary_hull') else {}), **({'magus_xtb':active['version']['magus_xtb']} if active['version'].get('magus_xtb') else {}), **({'magus_tblite':active['version']['magus_tblite']} if active['version'].get('magus_tblite') else {}), **({'magus_qe':active['version']['magus_qe']} if active['version'].get('magus_qe') else {}), **({'magus_trainer':active['version']['magus_trainer']} if active['version'].get('magus_trainer') else {})})
    return result


def input_roots(service, project):
    return [*project['policy']['input_roots'], service.root / 'projects' / project['id'] / 'inputs']


AUTHOR_LIMIT = 256 * 1024


def check_project_input(service, workspace, project, source):
    scoped = project.get('conversation_scope') or {}
    if not scoped:
        return
    from studio_worker.workspace import resource_workspace
    from .resource_tools import check_conversation_input
    chat = scoped['conversation']
    receipt = resource_workspace.session(service, {**chat, 'resource_id':workspace['resource_id']})
    # A project-owned input need not create a conversation working directory.
    current_dir = Path(receipt['path']) if receipt and receipt['workspace_id']==workspace['id'] else None
    if source.is_relative_to(Path(workspace['root'])/'workfile') and current_dir is None:
        raise PermissionError('Select an input from the current conversation workspace')
    check_conversation_input(service, workspace, project, scoped, chat, current_dir, source)


def _template_name(name):
    import re
    return len(name) <= 240 and re.fullmatch(r'(?:INCAR|KPOINTS|INPUT|pw\.(?:scf|relax)|in\.(?:scf|relax)|goption\.(?:scf|relax)|gpot|[A-Za-z0-9][A-Za-z0-9_.+-]*\.(?:ya?ml|ini|param|fdf|json|mdp))', name, re.I) and not re.search(r'(?:^|[._-])(?:secrets?|credentials?|passwords?|tokens?|private[-_]?keys?|api[-_]?keys?)(?:[._-]|$)', name, re.I)


def read_template(service, data):
    return read_yaml(service, data, template=True)


def read_yaml(service, data, *, template=False):
    fields(data, ('resource_id','workspace_id','project_id','conversation_owner','path'))
    workspace = verified_workspace(service, data['resource_id'], data['workspace_id'])
    project = service.store.get('project', data['project_id'])
    scope = project.get('conversation_scope') or {}
    if scope and (scope.get('owner') != data['conversation_owner'] or scope.get('workspaceId') != workspace['id']):
        raise PermissionError('Use the current MAGUS project and workspace')
    from .archive_guard import assert_guidance_read, guard_path_before_resolve
    raw = absolute_path(data['path'])
    guard_path_before_resolve(service, raw)
    source = contained(raw, input_roots(service, project))
    assert_guidance_read(service, source)
    recognized = _template_name(raw.name) and _template_name(source.name) if template else source.suffix.lower() in ('.yaml','.yml')
    if not recognized or not source.is_file():
        raise ValueError('Choose a supported regular text template' if template else 'Choose a regular YAML file')
    check_project_input(service, workspace, project, source)
    from studio_worker.infrastructure.util import stable_file_snapshot
    info, body = stable_file_snapshot(source, byte_range=(0, AUTHOR_LIMIT+1), max_bytes=AUTHOR_LIMIT)
    text = body.decode('utf-8')
    if info['size'] != len(body) or '\x00' in text or template and any(ord(char) < 32 and char not in '\r\n\t' or ord(char) == 127 for char in text):
        raise ValueError('Choose UTF-8 text up to 256 KiB')
    return {'text':text}


def authored_files(service, project, data, ports):
    if 'authored_files' not in data:
        return {}
    from hashlib import sha256
    from studio_worker.workspace.workspace_io import write_input
    # The service interpreter need not include MAGUS or PyYAML. Scientific
    # parsing belongs to the registered engine, not to the job-service Python.
    contents = fields(data['authored_files'], ('config.yaml',), ('inputFold/EMT/emt.yaml', 'native-models.yaml'))
    if not set(contents) <= {name for name,_ in ports.values()}:
        raise ValueError('Select a recipe that accepts these MAGUS inputs')
    for name, text in contents.items():
        if not isinstance(text,str) or '\x00' in text or not 0<len(text.encode('utf-8'))<=AUTHOR_LIMIT:
            raise ValueError('Use UTF-8 YAML up to 256 KiB')
        if name != 'config.yaml' and text != '{}\n':
            raise ValueError('Built-in MAGUS auxiliary templates must be empty')
        if not text.strip():
            raise ValueError('Supply the reviewed MAGUS YAML')
    result = {}
    for name, text in contents.items():
        digest = sha256(text.encode('utf-8')).hexdigest()
        result[name] = write_input(service, {'project_id':project['id'],'name':f'magus-authoring/{digest}/{name}','content':text})['path']
    return result


def native_inline_ports(function, ports, bindings):
    from .magus_native_plan import filenames
    if not isinstance(bindings, dict):
        raise ValueError('Bind native inputs as a mapping of project filenames')
    base_names={name for name,_ in ports.values()}
    extras=set(bindings)-ports.keys()
    filenames(function,base_names|extras)
    if extras & base_names:
        raise ValueError('Use the registered port for each base MAGUS input')
    return {**ports,**{name:(name,'data') for name in extras}}


def prepare(service, data):
    fields(data, ('resource_id', 'workspace_id', 'activation_id', 'request_id', 'project_id', 'cluster_id',
                  'environment_id', 'inputs', 'parameters', 'resources', 'max_seconds', 'name'), ('input_manifest','conversation_owner','authored_files'))
    workspace = verified_workspace(service, data['resource_id'], data['workspace_id'])
    work = checked_folder(Path(workspace['root']), 'workfile')
    request_id = match(data['request_id'], REQUEST_ID, 'Use a stable scientific run request ID')
    active = service.store.get(ACTIVE, match(data['activation_id'], SHA256, 'Select a tested MAGUS function'))
    if (active['resource_id'] != data['resource_id'] or active['workspace_id'] != workspace['id'] or
            not builtin(active, {row['id']: row for row in recipes(work)})):
        raise PermissionError('Select a current built-in MAGUS function tested on this resource')
    original, engine = active['target'], active['engine']
    if any(data[key] != original[key] for key in ('environment_id', 'cluster_id')):
        raise PermissionError('Selected MAGUS target differs from its activation')
    project, profile = service.clusters.allowed(data['project_id'], data['cluster_id'])
    if project.get('authoring_only') or engine not in project['policy']['engines']:
        raise PermissionError('Authorize this MAGUS function in the selected compute project')
    resources = fields(data['resources'], ('cpus', 'gpus', 'memory_mb'))
    required_gpus = recipe_gpus(active['manifest']['id'])
    if type(resources['gpus']) is not int or resources['gpus'] != required_gpus:
        raise ValueError(f'This tested MAGUS recipe requires {required_gpus} scheduler GPUs')
    if data['max_seconds'] is not None and type(data['max_seconds']) is not int:
        raise ValueError('Use integer run duration')
    env = target_for(service, original, project['id'], engine, resources, data['max_seconds'])
    tool = resolve_scientific_activation(service, workspace, active, project, data['parameters'], data.get('conversation_owner'))
    if not tool or tool['argv'] is None:
        raise ValueError('Review this MAGUS installation, parameters and environment on the selected resource')
    if active['manifest']['id'] in ('magus-mutate','magus-tool-inputslab'):
        from .magus_structure_ops import options
        params={**active['manifest']['parameters'],**data['parameters']}
        if active['manifest']['id']=='magus-mutate':options('mutate',params)
        else:options('tool',{'mode':'inputslab',**params})
    if active['manifest']['id']=='magus-calculate-ani' and not tool['version'].get('magus_ani'):raise ValueError('Test the fixed ANI-1ccx ensemble on this queue first')
    if active['manifest']['id']=='magus-calculate-xtb' and (not tool['version'].get('magus_xtb') or tool['argv'][-1] not in ('scf','relax')):raise ValueError('Select molecular SCF or relaxation with a compute-tested libxtb')
    if active['manifest']['id']=='magus-calculate-tblite' and (not tool['version'].get('magus_tblite') or tool['argv'][-1] not in ('scf','relax')):raise ValueError('Select SCF or relaxation in a compute-tested TBLite environment')
    if active['manifest']['id']=='magus-generate-molecular-pool' and not tool['version'].get('magus_molecular'):raise ValueError('Test the molecular generator on this queue first')
    if active['manifest']['id']=='magus-generate-layer-pool' and not tool['version'].get('magus_layer'):raise ValueError('Test the layer generator on the selected queue first')
    if active['manifest']['id']=='magus-search-binary-emt' and not tool['version'].get('magus_binary_hull'):raise ValueError('Test the binary EMT search on the selected queue first')
    if active['manifest']['id']=='magus-search-tblite' and not tool['version'].get('magus_tblite'):raise ValueError('Test the TBLite search on the selected queue first')
    if active['manifest']['id']=='magus-test':
        from .magus_selftest import selector
        selector({**active['manifest']['parameters'],**data['parameters']})
    if active['manifest']['id'] in ('magus-search-pa','magus-search-pa-nep'):
        from .magus_pamagus import options
        options({**active['manifest']['parameters'],**data['parameters']}, resources['cpus'])
    if active['manifest']['id'] in ('magus-generate-workers','magus-generate-workers-pool','magus-generate-layer-pool','magus-generate-molecular-pool'):
        from .magus_parallel_generate import options
        options({**active['manifest']['parameters'],**data['parameters']}, resources['cpus'])
    if active['manifest']['id'] in ('magus-search-queue','magus-search-queue-ml-nep','magus-search-queue-train-nep'):
        from .magus_child_service import plan
        plan({**active['manifest']['parameters'],**data['parameters']})
        if project['policy']['max_concurrent']<2:raise PermissionError('Allow the parent search and at least one child allocation in this project')
    ports=tool['inputs']
    from . import magus_dftb_plan as dftb
    dftb_elements=None
    if active['manifest']['id']==dftb.RECIPE:
        argv=tool['argv'];entry=str(Path(__file__).with_name(dftb.DRIVER).resolve())
        if len(argv)!=4 or argv[1:3]!=[entry,'queue']:raise ValueError('Select the native DFTB+ SCC operation')
        dftb.checked(tool['version']);dftb_elements=argv[3];ports=dftb.files(dftb_elements)
    from . import magus_fit_plan as fit
    if op:=fit.RECIPES.get(active['manifest']['id']):
        if tool['argv'][1:]!=[str(Path(__file__).with_name(fit.DRIVER).resolve()),'queue',*op] or not tool['version'].get('magus_fit_runtime'):raise ValueError('Select the activated trainer and allocation for this project')
    from . import magus_dataset_plan as ds
    if op:=ds.RECIPES.get(active['manifest']['id']):
        if tool['argv'][1:]!=[str(Path(__file__).with_name(ds.DRIVER).resolve()),'queue',*ds.args(*op)] or not tool['version'].get('magus_dataset'):raise ValueError('Select the tested dataset operation for this plugin')
    from . import magus_kim_plan as kim
    if fn:=kim.RECIPES.get(active['manifest']['id']):
        entry=str(Path(__file__).with_name(kim.DRIVER).resolve());argv=tool['argv'];kim.binding(tool['version'].get('magus_kim'))
        if len(argv)!=4 or argv[1:3]!=[entry,fn]:raise ValueError('Select the registered KIM calculation or search')
        kim.options(fn,argv[3])
    from . import magus_lammps_plan as lmp
    lmp_style=lmp.RECIPES.get(active['manifest']['id'])
    if lmp_style:
        if tool['argv'][1:]!=[str(Path(__file__).with_name(lmp.DRIVER).resolve()),'queue',lmp_style]:raise ValueError('Select the reviewed LAMMPS single-point recipe')
        lmp.check_activation(lmp_style,tool['version'])
    from . import magus_phase_plan as phase
    phase_job=active['manifest']['id']==phase.RECIPE
    if phase_job:
        if tool['argv'][1:-1]!=[str(Path(__file__).with_name(phase.DRIVER).resolve()),'queue']:raise ValueError('Select the registered phase diagram driver')
        phase.binding(tool['version'].get('magus_phase'))
        if 'input_manifest' not in data:
            # The setup fixture uses a fixed port; project runs may bind an ordered set of named trajectories.
            names=data['inputs']
            if not isinstance(names,dict):raise ValueError('Use named project trajectory inputs for the phase diagram')
            ports=phase.ports(names);phase.queue_options(tool['argv'][-1],names)
    model_plan=fixed.RECIPES.get(active['manifest']['id'])
    if model_plan:
        tested=tool['version'].get('magus_fixed_model');entry=str(Path(__file__).with_name(fixed.DRIVER).resolve())
        if tool['argv'][1:]!=[entry,*model_plan] or not tested or fixed.binding(model_plan,tested)!=tested:raise ValueError('Select the project activation for this model, device and operation')
    from . import magus_mtp_shared as shared
    if action:=shared.RECIPES.get(active['manifest']['id']):
        if tool['argv'][1:]!=[str(Path(__file__).with_name(shared.DRIVER).resolve()),'queue',action] or 'mlp' not in tool['version'].get('magus_programs',{}):raise ValueError('The shared MTP operation or named program differs from the project activation')
    from . import magus_stage_plan as stages
    staged_search=None
    if fn:=stages.recipe_function(active['manifest']['id']):
        plan=stages.queue_args(tool['argv'])
        if plan['function']!=fn or bool(plan.get('stage_pool'))!=(active['manifest']['id']==stages.POOL_RECIPE):raise ValueError('The connector operation or composition pool differs from the project grant')
        ports=stages.ports(plan)
        if fn=='search':
            from . import magus_search_seeds as seeds
            staged_search=plan
            if 'input_manifest' not in data:
                if not isinstance(data['inputs'],dict):raise ValueError('Use a mapping of reviewed project input ports')
                ports=stages.ports(plan,[seeds.name_for(k) for k in data['inputs'] if k.startswith('seed-')])
    from .magus_external import recipe_backend, native_args, file_map, program_key
    external_backend=recipe_backend(active['manifest']['id'])
    if external_backend:
        native_args(external_backend,tool['argv'][-1])
        from .magus_external import DRIVER
        if (tool['argv'][1:-1]!=[str(Path(__file__).with_name(DRIVER).resolve()),'queue-cuda' if active['manifest']['id'].endswith('-cuda') else 'queue',external_backend] or program_key(external_backend) not in tool['version'].get('magus_programs',{})):raise ValueError('Review this external calculator and its named program on the selected queue')
    validation_params = None
    if active['manifest']['id'].startswith('magus-validate-'):
        from .magus_validate_options import queue_options, validate_files
        validation_params, _ = queue_options(tool['argv'][-2], tool['argv'][-1], {n for n, _ in ports.values()})
    if active['manifest']['id']=='magus-tool-analyze':
        from . import magus_analysis as analysis
        params=analysis.options({'mode':'analyze',**active['manifest']['parameters'],**data['parameters']})
        # Only these native rawN.traj files may extend the tested analysis. Each follows normal authorized input freezing.
        ports=analysis.ports(params['generations'])
    from . import magus_native_plan as native
    native_op=native.RECIPES.get(active['manifest']['id'])
    if native_op:
        import json
        p=json.loads(tool['argv'][-1]);checked=native.operation(native_op[0],p)
        if checked['device']!=native_op[1] or tool['argv'][1:5]!=[str(Path(__file__).with_name(native.DRIVER).resolve()),'queue',*native_op]:raise ValueError('Native operation differs from this project activation')
    if 'authored_files' in data and 'input_manifest' in data:
        raise ValueError('Choose a project manifest or the edited YAML, not both')
    if 'authored_files' in data and not active['manifest']['id'].startswith(('magus-generate','magus-search','magus-calculate','magus-native-search','magus-native-calculate')):
        raise ValueError('Select a MAGUS generation, search, or calculation recipe for edited YAML')
    roots, inputs, remaining = input_roots(service, project), {}, TRANSFER_TOTAL
    # A scoped project may list an authorized external file, but not another chat's private work directory.
    scoped = project.get('conversation_scope') or {}
    def check_source(path):
        if not scoped: return
        from studio_worker.workspace import resource_workspace
        from datetime import date
        chat = scoped['conversation']
        receipt = resource_workspace.session(service, {**chat, 'resource_id':workspace['resource_id'], 'workspace_id':workspace['id'], 'date':date.today().isoformat()}, allocate=True)
        if receipt['workspace_id'] != workspace['id']:
            raise PermissionError('The conversation is bound to another workspace')
        current_dir = resource_workspace.verified_session_directory(service, receipt, **chat)
        from .resource_tools import check_conversation_input
        check_conversation_input(service, workspace, project, scoped, chat, current_dir, path)
    manifest_receipt = None
    if 'input_manifest' in data:
        if data['inputs'] != {}:
            raise ValueError('Select a project manifest or bind individual input files, not both')
        from .magus_project_inputs import load
        expected_names = {name for name, _ in ports.values()}
        check_source(contained(absolute_path(data['input_manifest']), roots))
        mapped, manifest_receipt = load(data['input_manifest'], roots, None if validation_params is not None or external_backend or model_plan or staged_search or phase_job or lmp_style or dftb_elements or native_op else expected_names)
        if native_op:
            native.filenames(native_op[0],mapped);ports={n:(n,'data') for n in mapped}
        if dftb_elements:ports=dftb.ports(dftb_elements,mapped)
        if lmp_style:ports=lmp.ports(lmp_style,mapped)
        if phase_job:
            ports=phase.ports(mapped);phase.queue_options(tool['argv'][-1],mapped)
        if staged_search:
            ports=stages.ports(staged_search,[n for n in mapped if n.startswith('Seeds/')])
            if set(mapped)!={v[0] for v in ports.values()}:raise ValueError('Bind only the reviewed stages, composition pool and generation-specific seed files')
        if model_plan:ports=fixed.ports(model_plan,mapped)
        if external_backend:
            file_map(external_backend,mapped)
            ports={n:(n,'data') for n in mapped}
        if validation_params is not None:
            validate_files(validation_params, mapped)
            if ('formula-pool.txt' in expected_names) != ('formula-pool.txt' in mapped):
                raise ValueError('Select the matching validate recipe, with or without a formula pool')
            # Data files for this read-only validator need not use the setup fixture's EMT template.
            ports = {name:(name, 'data') for name in mapped}
        files = {port: mapped[name] for port, (name, _) in ports.items()}
    else:
        authored = data.get('authored_files', {})
        if not isinstance(authored,dict):
            raise ValueError('Supply the reviewed MAGUS YAML')
        if native_op:
            ports=native_inline_ports(native_op[0],ports,data['inputs'])
        files = fields(data['inputs'], tuple(port for port,(name,_) in ports.items() if name not in authored))
    seed_budget=seeds.LIMIT if staged_search else 0
    for port, (name, _) in ports.items():
        if port not in files:
            continue
        path = contained(absolute_path(files[port]), roots)
        check_source(path)
        if not path.is_file():
            raise ValueError('Missing project input: ' + port)
        is_seed=staged_search and name.startswith('Seeds/')
        snap = file_receipt(path, min(remaining,seed_budget) if is_seed else remaining)
        if is_seed:seed_budget-=snap['size']
        inputs[name] = snap
        remaining -= snap['size']
    for name, source in authored_files(service, project, data, ports).items():
        snap=file_receipt(Path(source),remaining)
        inputs[name]=snap
        remaining-=snap['size']
    base = checked_folder(work, '.aimatterlab-jobs', create=True)
    root = checked_folder(base, fingerprint([project['id'], workspace['id']]), create=True)
    owner = {'kind': 'magus-job', 'resource_id': data['resource_id'], 'workspace_id': workspace['id'], 'activation_id': active['id']}
    if 'conversation_owner' in data:
        owner['conversation_owner'] = match(data['conversation_owner'], SHA256, 'Use the original conversation owner')
    if manifest_receipt is not None:
        owner['magus_input_manifest'] = manifest_receipt
    spec = {'project_id': project['id'], 'cluster_id': profile['id'], 'engine': engine, 'parameters': data['parameters'],
            'name': string(data['name'], 120), 'max_seconds': data['max_seconds'], 'resources': dict(resources),
            'idempotency_key': 'magus:' + (fingerprint([owner['conversation_owner'],request_id]) if 'conversation_owner' in owner else request_id)}
    if original.get('queue_target_id'):
        spec['resources']['queue_target_id'] = original['queue_target_id']
    return service.clusters.prepare_bound(spec, argv=tool['argv'], version=tool['version'], inputs=inputs, output_root=root, owner=owner)


def owned(run, workspace):
    owner = (run.get('bound_invocation') or {}).get('owner', {})
    return (owner.get('kind') == 'magus-job' and owner.get('resource_id') == workspace['resource_id'] and
            owner.get('workspace_id') == workspace['id'])


def recent(service, workspace, projects, conversation_owner=None):
    grants = {p['id']: p['policy'].get('clusters', []) for p in projects}
    rows = [run for run in service.store.list('cluster-run') if owned(run, workspace) and run['cluster_id'] in grants.get(run['project_id'], [])
            and run['bound_invocation']['owner'].get('conversation_owner') in (None, conversation_owner)]
    return [{k: run[k] for k in ('id', 'name', 'project_id', 'status', 'created_at')}
            for run in sorted(rows, key=lambda row: row['created_at'], reverse=True)[:30]]


def access(service, data):
    fields(data, ('resource_id', 'workspace_id', 'run_id', 'action'), ('name', 'frame','project_id','conversation_owner'))
    workspace = verified_workspace(service, data['resource_id'], data['workspace_id'])
    clusters = service.clusters
    run_id = match(data['run_id'], RUN_ID, 'Select a recorded scientific job')
    run = clusters.raw(run_id)
    owner = (run.get('bound_invocation') or {}).get('owner', {})
    if owner.get('conversation_owner') and owner['conversation_owner'] != data.get('conversation_owner'):
        raise PermissionError('The scientific job belongs to another conversation')
    if data.get('project_id') is not None and run['project_id'] != data['project_id']:
        raise PermissionError('The scientific job belongs to another project')
    if not owned(run, workspace):
        raise PermissionError('The scientific job belongs to another resource or workspace')
    clusters.allowed(run['project_id'], run['cluster_id'])
    if data['action'] == 'result':
        if not isinstance(data.get('name'), str):
            raise ValueError('Select a collected filename')
        if 'frame' in data:
            return clusters.result_frame(run_id, data['name'], data['frame'])
        return clusters.result_file(run_id, data['name'])
    if 'name' in data or 'frame' in data:
        raise ValueError('File selectors are only valid for collected results')
    if data['action'] == 'restart':
        from .magus_queue_restart import resume
        return resume(service, run, workspace)
    if data['action'] == 'cancel':
        return clusters.cancel(run_id, require_known=True)
    if data['action'] == 'validate':
        return clusters.validate(run_id)
    actions = {'read': clusters.run, 'submit': clusters.submit, 'status': clusters.poll, 'collect': clusters.collect}
    if data['action'] not in actions:
        raise ValueError('Unknown scientific job operation')
    result=actions[data['action']](run_id)
    if data['action'] in ('read','status') and run['engine'] in ('private.magus-search-queue','private.magus-search-queue-ml-nep','private.magus-search-queue-train-nep'):
        from .magus_child_service import children,owner
        result['generation_children']=[{'run_id':r['id'],'job_id':r['job_id'],'chunk':owner(r)['chunk'],'status':r['status'],'delivered':bool(r.get('magus_delivered'))} for r in children(service,run_id)]
    return result


def recheck(service, run):
    """Revalidate the original origin and grant before dispatch; always run from frozen input bytes."""
    bound = run['bound_invocation']
    owner = bound['owner']
    workspace = verified_workspace(service, owner['resource_id'], owner['workspace_id'])
    active = service.store.get(ACTIVE, owner['activation_id'])
    project = service.store.get('project', run['project_id'])
    if active['engine'] != run['engine'] or active['target']['cluster_id'] != run['cluster_id']:
        raise ValueError('The original MAGUS target changed')
    tool = resolve_scientific_activation(service, workspace, active, project, run['parameters'], owner.get('conversation_owner'))
    state = owner.get('restart')
    suffix = ['--restart',state['parent_run']] if state else []
    if (not tool or tool['version'] != bound['version'] or [*tool['argv'],*suffix] != run['command'] or
            active['workspace_id'] != workspace['id'] or active['resource_id'] != workspace['resource_id']):
        raise ValueError('The MAGUS activation changed; prepare a new draft')
    if project.get('authoring_only') or run['engine'] not in project['policy']['engines']:
        raise PermissionError('This project no longer permits scientific execution')
    base = checked_folder(checked_folder(Path(workspace['root']), 'workfile'), '.aimatterlab-jobs')
    if str(checked_folder(base, fingerprint([project['id'], workspace['id']]))) != bound['root']:
        raise PermissionError('The reviewed scientific output directory changed')
    roots = input_roots(service, project)
    assets = run['snapshots']
    if state:
        from .magus_queue_restart import RECIPES
        source, parent = (service.clusters.raw(state[k]) for k in ('source_run','parent_run'))
        if run['engine'] not in RECIPES or any(not owned(r,workspace) or r['project_id']!=run['project_id'] or
                r['engine']!=run['engine'] or r['cluster_id']!=run['cluster_id'] or r['bound_invocation']['owner']['activation_id']!=active['id'] for r in (source,parent)):
            raise PermissionError('Restart ancestry differs from the original scientific project')
        base_inputs=Path(source['directory'])/'simulation';base_outputs=Path(parent['remote_directory'])/'simulation'
        expected={a['name']:(str(base_inputs/a['name']),a['sha256']) for a in source['snapshots']}
        expected.update({name:(str(base_outputs/name),sha) for name,sha in state['files'].items()})
        if expected!={a['name']:(a['source'],a['sha256']) for a in assets}:
            raise ValueError('Restart inputs differ from the frozen parent and checkpoint')
        assets=source['snapshots']  # Only original project inputs require a user-granted read root.
    for asset in assets:
        contained(asset['source'], roots)
    return tool
