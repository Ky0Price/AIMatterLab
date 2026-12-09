"""Worker-created scheduler invocations for reviewed graphs and tool configuration tests."""
import os
from pathlib import Path
from hashlib import sha256
import re
import shlex

from studio_worker.infrastructure.util import stable_file_snapshot


def private_engine(name):
    return isinstance(name, str) and re.fullmatch(r'private\.[a-z][a-z0-9-]{0,62}', name) is not None


def source_digest(path):
    return stable_file_snapshot(Path(path).resolve(strict=True))['sha256']


def invocation(argv, version, inputs, output_root, owner, activation, writable_roots=()):
    root = Path(output_root)
    if not root.is_absolute() or root.resolve(strict=True) != root or not root.is_dir():
        raise ValueError('An existing verified invocation workspace is required')
    if not isinstance(argv, list) or not argv or any(type(arg) is not str or '\0' in arg for arg in argv):
        raise ValueError('A frozen argument vector is required')
    executable = Path(argv[0])
    if not executable.is_absolute() or not os.access(executable, os.X_OK):
        raise ValueError('The reviewed executable is unavailable')
    if activation is not None and (not isinstance(activation, str) or '\0' in activation or len(activation) > 8192):
        raise ValueError('Invalid activation recipe')
    files = dict(version.get('files', {}))
    files[str(executable)] = version['executable_sha256']
    for name, expected in files.items():
        if not Path(name).is_absolute() or source_digest(name) != expected:
            raise ValueError('The reviewed tool file changed: ' + name)
    if version.get('install_tree_sha256'):
        from studio_worker.tools import resource_tool_build as builder
        install_root = Path(version.get('install_root', ''))
        if not install_root.is_absolute() or install_root.resolve(strict=True) != install_root or not install_root.is_dir():
            raise ValueError('The reviewed tool directory changed: ' + str(install_root))
        if builder.source_tree(install_root) != version['install_tree_sha256']:
            raise ValueError('The reviewed tool directory changed: ' + str(install_root))
    for item in inputs.values():
        observed = stable_file_snapshot(item['path'])
        if any(observed[k] != item[k] for k in ('sha256', 'size')):
            raise ValueError('The reviewed input bytes changed')
    if len(writable_roots) > 1 or writable_roots and owner.get('kind') != 'configuration-build':
        raise PermissionError('Only the reviewed configuration build can write to its source staging directory')
    extra = []
    for source in writable_roots:
        work = Path(source)
        if not work.is_absolute() or work.resolve(strict=True) != work or not work.is_dir():
            raise ValueError('The reviewed build writing directory changed')
        extra.append(str(work))
    return {'argv': argv, 'files': files, 'version':version, 'inputs':inputs, 'root':str(root),
            'owner':owner, 'activation':activation, **({'writable_roots':extra} if extra else {})}


def job_root(run):
    bound = run.get('bound_invocation')
    if bound:
        if run['cluster_snapshot'].get('transport_kind') != 'ssh-service-local':
            raise ValueError('A resource-bound invocation requires the original same-host scheduler')
        return bound['root']
    return run['cluster_snapshot']['remote_root']


def confinement_source():
    return Path(__file__).with_name('workspace_confinement.py').read_bytes()


def bound_batch_body(run, python, remote, exports, receipt):
    """Run the allocation's validation and execution under separate path bounds."""
    profile, resources, bound = run['cluster_snapshot'], run['resources'], run['bound_invocation']
    limit = resources['seconds']
    prelude = ['set -u', 'readonly _STUDIO_COMPUTE_CWD="$1"',
               'if [ "${CUDA_VISIBLE_DEVICES+x}" = x ]; then _STUDIO_ASSIGNED_CUDA=$CUDA_VISIBLE_DEVICES; _STUDIO_HAS_CUDA=1; fi',
               profile.get('activation',''), bound.get('activation') or '',
               'if [ "${_STUDIO_HAS_CUDA:-0}" = 1 ]; then export CUDA_VISIBLE_DEVICES=$_STUDIO_ASSIGNED_CUDA; fi',
               *exports, 'cd -P -- "$_STUDIO_COMPUTE_CWD" && [ "$(pwd -P)" = "$_STUDIO_COMPUTE_CWD" ] || exit 76',
               'mkdir -p -- .aimatterlab-tmp .aimatterlab-cache || exit 76',
               'export TMPDIR="$PWD/.aimatterlab-tmp" XDG_CACHE_HOME="$PWD/.aimatterlab-cache" PYTHONDONTWRITEBYTECODE=1']
    trainer = bound['version'].get('magus_trainer')
    if trainer:
        if resources.get('gpus') != 1:
            raise ValueError('MAGUS NEP training requires one scheduler-assigned GPU')
        # Fail before sourcing the environment if the scheduler supplied no mask.
        # Save the scheduler's value even when an activation script sets its own.
        prelude[1:1] = ['[ -n "${CUDA_VISIBLE_DEVICES:-}" ] || { echo "Missing scheduler GPU assignment" >&2; exit 76; }',
                        'readonly _STUDIO_NEP_CUDA="$CUDA_VISIBLE_DEVICES"']
        prelude += ['export CUDA_VISIBLE_DEVICES="$_STUDIO_NEP_CUDA"',
                    'export AIMATTERLAB_NEP_EXECUTABLE=' + shlex.quote(trainer['path']),
                    'export AIMATTERLAB_NEP_SHA256=' + shlex.quote(trainer['sha256'])]
    trusted = '.studio/workspace-confinement.py'
    expected = sha256(confinement_source()).hexdigest()
    gpu = ' --gpu' if resources.get('gpus', 0) > 0 else ''
    def launch(cwd, command, seconds, additional=''):
        content = shlex.quote('\n'.join([*prelude, 'exec ' + command]))
        timeout = f'timeout --signal=TERM --kill-after=15s {seconds}s ' if limit is not None else ''
        return f'{timeout}{python} -I {trusted} {cwd} {cwd} \'\'{gpu}{additional} /bin/bash -c {content} aimatterlab {cwd}'
    build_roots = ''.join(' --write ' + shlex.quote(path) for path in bound.get('writable_roots', ()))
    validate = launch('"$PWD"', python + ' .studio/validate.py', limit)
    private_ipc = ''
    cmd=run['command'];driver=str(Path(__file__).resolve().parents[1]/'tools'/'magus_queue.py')
    from studio_worker.tools.magus_external import DRIVER as ext_driver, BACKENDS, dependencies, program_key
    external=str(Path(driver).with_name(ext_driver))
    from studio_worker.tools.magus_external_cards import DEEPMD
    deep_gpu=len(cmd)==5 and cmd[1:3]==[external,'queue-cuda'] and cmd[3] in DEEPMD
    if len(cmd)==5 and (cmd[1:3]==[external,'queue'] or deep_gpu) and cmd[3] in BACKENDS and 'bwrap' in dependencies(cmd[3]) and bound['version'].get('tool_executable')==external:
        sandbox=profile['environment']['executables'].get('bwrap')
        if not sandbox or sandbox not in bound['files'] or resources['gpus']!=int(deep_gpu) or build_roots or program_key(cmd[3]) not in bound['version'].get('magus_programs',{}):raise ValueError('Register the selected calculator and bwrap for this CPU or one-GPU allocation')
        if deep_gpu:
            prelude[1:1]=['[ -n "${CUDA_VISIBLE_DEVICES:-}" ] || exit 76','readonly _STUDIO_DP_CUDA="$CUDA_VISIBLE_DEVICES"'];prelude+=['export CUDA_VISIBLE_DEVICES="$_STUDIO_DP_CUDA"']
        elif cmd[3] in DEEPMD:prelude+=['export CUDA_VISIBLE_DEVICES=']
        private_ipc=(' --gpu-private-shm ' if deep_gpu else ' --private-shm ')+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    from studio_worker.tools import magus_native_plan as native
    native_entry=str(Path(driver).with_name(native.DRIVER))
    if cmd[1:3]==[native_entry,'queue'] and bound['version'].get('tool_executable')==native_entry:
        sandbox=profile['environment']['executables'].get('bwrap')
        if len(cmd)!=6 or (cmd[3],cmd[4]) not in native.RECIPES.values() or not sandbox or sandbox not in bound['files'] or build_roots or resources['gpus']!=int(cmd[4]=='cuda'):raise ValueError('Use the reviewed native CPU or one-GPU allocation and registered bwrap')
        if cmd[4]=='cuda':
            prelude[1:1]=['[ -n "${CUDA_VISIBLE_DEVICES:-}" ] || exit 76','readonly _STUDIO_NATIVE_CUDA="$CUDA_VISIBLE_DEVICES"'];prelude+=['export CUDA_VISIBLE_DEVICES="$_STUDIO_NATIVE_CUDA"']
        else:prelude+=['export CUDA_VISIBLE_DEVICES=']
        private_ipc=(' --gpu-private-shm ' if cmd[4]=='cuda' else ' --private-shm ')+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    from studio_worker.tools import magus_fixed_models as fixed
    fixed_entry=str(Path(driver).with_name(fixed.DRIVER));plan=tuple(cmd[2:])
    from studio_worker.tools import magus_fit_plan as fit
    fit_entry=str(Path(driver).with_name(fit.DRIVER));is_fit=cmd[1:2]==[fit_entry] and bound['version'].get('tool_executable')==fit_entry
    if is_fit or cmd[1:2]==[fixed_entry] and bound['version'].get('tool_executable')==fixed_entry:
        valid=(cmd[2:3]==['queue'] and tuple(cmd[3:]) in fit.RECIPES.values() and fit.PROGRAM[cmd[3]] in bound['version'].get('magus_programs',{})) if is_fit else plan in fixed.RECIPES.values()
        sandbox=profile['environment']['executables'].get('bwrap');cuda=valid and (cmd[4] if is_fit else plan[1])=='cuda'
        if not valid or not sandbox or sandbox not in bound['files'] or build_roots or resources['gpus']!=int(cuda):raise ValueError('Use the reviewed neural potential in its assigned offline allocation')
        if cuda:
            prelude[1:1]=['[ -n "${CUDA_VISIBLE_DEVICES:-}" ] || { echo "Missing scheduler GPU assignment" >&2; exit 76; }','readonly _STUDIO_MODEL_CUDA="$CUDA_VISIBLE_DEVICES"']
            prelude+=['export CUDA_VISIBLE_DEVICES="$_STUDIO_MODEL_CUDA"']
        else:prelude+=['export CUDA_VISIBLE_DEVICES=']
        private_ipc=(' --gpu-private-shm ' if cuda else ' --private-shm ')+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    from studio_worker.tools import magus_kim_plan as kim
    kim_entry=str(Path(driver).with_name(kim.DRIVER))
    if cmd[1:2]==[kim_entry] and bound['version'].get('tool_executable')==kim_entry:
        sandbox=profile['environment']['executables'].get('bwrap')
        if len(cmd)!=4 or not sandbox or sandbox not in bound['files'] or resources['gpus'] or build_roots:raise ValueError('Register bwrap for an offline CPU OpenKIM allocation')
        kim.options(*cmd[2:]);private_ipc=' --private-shm '+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    from studio_worker.tools import magus_dftb_plan as dftb
    dftb_entry=str(Path(driver).with_name(dftb.DRIVER))
    if cmd[1:2]==[dftb_entry] and bound['version'].get('tool_executable')==dftb_entry:
        executables=profile['environment']['executables'];sandbox=executables.get('bwrap');program=executables.get('dftb')
        if len(cmd)!=4 or cmd[2]!='queue' or resources['gpus'] or build_roots or not all(k in bound['files'] for k in (sandbox,program)) or bound['version']['magus_programs']['dftb']['sha256']!=bound['files'][program]:raise ValueError('Register DFTB+ and bwrap for the offline CPU calculation')
        dftb.files(cmd[3]);private_ipc=' --private-shm '+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    from studio_worker.tools import magus_lammps_plan as lmp_plan
    lmp_entry=str(Path(driver).with_name(lmp_plan.DRIVER))
    if cmd[1:2]==[lmp_entry] and bound['version'].get('tool_executable')==lmp_entry:
        executables=profile['environment']['executables'];sandbox=executables.get('bwrap');lmp=executables.get('lmp')
        if len(cmd)!=4 or cmd[2]!='queue' or cmd[3] not in lmp_plan.RECIPES.values() or resources['gpus'] or build_roots or not all(k in bound['files'] for k in (sandbox,lmp)) or bound['version']['magus_programs']['lmp']['sha256']!=bound['files'][lmp]:raise ValueError('Register lmp and bwrap for the selected CPU single point')
        private_ipc=' --private-shm '+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    joint_qe=cmd[1:] in ([driver,'search-qe-train-nep'],[driver,'search-qe-relax-train-nep']) and bound['version'].get('tool_executable')==driver
    if joint_qe and (not trainer or not bound['version'].get('magus_qe') or build_roots):raise ValueError('QE training requires reviewed PW and trainer identities in one scientific workspace')
    if (joint_qe or cmd[1:] in ([driver,'calculate-qe'],[driver,'calculate-qe-relax'],[driver,'search-qe'])) and bound['version'].get('tool_executable')==driver:
        executables=profile['environment']['executables'];pw=executables.get('pw');sandbox=executables.get('bwrap')
        if not pw or not sandbox or not all(k in bound['files'] for k in (pw,sandbox)) or resources['gpus']!=int(joint_qe):raise ValueError('Register pw.x as pw and bwrap in the allocation required for the selected QE operation')
        prelude+=['export AIMATTERLAB_QE_EXECUTABLE='+shlex.quote(bound['version']['resolved_files'][pw]),'export AIMATTERLAB_QE_SHA256='+shlex.quote(bound['files'][pw])];private_ipc=(' --qe-training-shm ' if joint_qe else ' --private-shm ')+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    if len(cmd)==5 and cmd[1]==driver and cmd[2] in ('search-pa','search-pa-nep') and bound['version'].get('tool_executable')==driver:
        sandbox=profile['environment']['executables'].get('bwrap')
        if not sandbox or sandbox not in bound['files'] or resources['gpus'] or not all(v.isdecimal() and 1<=int(v)<=resources['cpus'] for v in cmd[3:]):raise ValueError('PaMagus requires registered bubblewrap and process counts within this CPU allocation')
        private_ipc=' --private-shm '+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    if len(cmd)==6 and cmd[1]==driver and cmd[2] in ('generate-workers','generate-workers-pool','generate-layer-pool','generate-molecular-pool') and bound['version'].get('tool_executable')==driver:
        sandbox=profile['environment']['executables'].get('bwrap')
        if not sandbox or sandbox not in bound['files']:raise ValueError('Register bubblewrap in this queue environment for private multiprocessing shared memory')
        if not cmd[4].isdigit() or not 1<=int(cmd[4])<=resources['cpus']:raise ValueError('Generate workers exceed this job allocation')
        private_ipc=' --private-shm '+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    # Native queue_worker touches its own DONE/ERROR timestamp. Landlock's global
    # metadata syscall filter rejects utimensat; keep it unchanged for all other jobs.
    chunk_driver=str(Path(__file__).resolve().parents[1]/'tools'/'magus_search_chunks.py')
    if cmd[1:]==['-IB',chunk_driver,'generation-child'] and bound['version'].get('tool_executable')==chunk_driver:
        sandbox=profile['environment']['executables'].get('bwrap')
        if not sandbox or sandbox not in bound['files'] or resources['cpus']!=1 or resources['gpus']:
            raise ValueError('A native generation child requires registered bubblewrap and one CPU')
        private_ipc=' --private-shm '+shlex.quote(sandbox)+' '+shlex.quote(bound['files'][sandbox])
    execute = launch('"$PWD/simulation"', shlex.join(cmd), '"$remaining"', build_roots+private_ipc)
    return ['set -u','cd -P ' + remote + ' || exit 76',
            f'printf \'%s  %s\\n\' {expected} {trusted} | sha256sum --status -c || exit 76',
            'start=$SECONDS', validate + ' >validation.stdout 2>validation.stderr',
            'status=$?',f'remaining=$(({limit}-(SECONDS-start)))' if limit is not None else ':',
            ('if [ "$status" -eq 0 ] && [ "$remaining" -gt 0 ]; then' if limit is not None else 'if [ "$status" -eq 0 ]; then'),
            ' ' + execute + ' >console.log 2>&1', ' status=$?',
            *(['elif [ $remaining -le 0 ]; then',' status=124'] if limit is not None else []),'fi',
            python+' -c '+shlex.quote(receipt)+' "$status"','exit "$status"']


# Runs inside the allocation immediately before the reviewed program. Never imports user code.
COMPUTE_CHECK = """
import hashlib, json, os, shutil
from pathlib import Path
def check(path, expected):
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    if digest.hexdigest() != expected:
        raise ValueError('Frozen file differs in compute-node environment: ' + str(path))
r = json.loads(Path('.studio/run.json').read_text())
for command in r['bound_invocation']['version'].get('dependencies', []):
    if not shutil.which(command):
        raise ValueError('Missing tool dependency in compute allocation: ' + command)
for name, expected in r['bound_invocation']['files'].items():
    resolved = r['bound_invocation']['version'].get('resolved_files', {}).get(name)
    if resolved and str(Path(name).resolve(strict=True)) != resolved:
        raise ValueError('Frozen link resolves to a different compute-node file: ' + name)
    check(name, expected)
install_tree = r['bound_invocation']['version'].get('install_tree_sha256')
if install_tree:
    root = Path(r['bound_invocation']['version'].get('install_root', ''))
    if not root.is_absolute() or root.resolve(strict=True) != root or not root.is_dir():
        raise ValueError('Frozen tool directory changed in compute-node environment: ' + str(root))
    entries = []
    for current, dirs, names in os.walk(root, followlinks=False):
        current = Path(current)
        for name in dirs:
            p = current / name
            if name == '.git' or not p.is_symlink():
                continue
            if not p.resolve(strict=True).is_relative_to(root):
                raise ValueError('Tool directory link leaves reviewed tree')
            entries.append((p.relative_to(root).as_posix(), 'directory-link', os.readlink(p)))
        dirs[:] = sorted(name for name in dirs if name != '.git' and not (current / name).is_symlink())
        for name in sorted(names):
            p = current / name
            if p == root / '.aimatterlab-source.json':
                continue
            rel = p.relative_to(root).as_posix()
            if p.is_symlink() and not p.resolve(strict=True).is_relative_to(root):
                raise ValueError('Tool file link leaves reviewed tree: ' + rel)
            if not p.is_file():
                raise ValueError('Unexpected non-file in tool directory: ' + rel)
            st = p.stat()
            d = hashlib.sha256()
            with open(p, 'rb') as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b''):
                    d.update(block)
            entries.append((rel, d.hexdigest(), os.readlink(p) if p.is_symlink() else bool(st.st_mode & 0o111)))
    if hashlib.sha256(json.dumps(sorted(entries), separators=(',', ':')).encode()).hexdigest() != install_tree:
        raise ValueError('Frozen tool directory differs in compute-node environment: ' + str(root))
for item in r['snapshots']:
    check(Path('simulation') / item['name'], item['sha256'])
if not os.access(r['command'][0], os.X_OK):
    raise ValueError('Reviewed tool is not executable in this allocation')
temporary = Path('.bound-execution-check.tmp')
temporary.write_text(json.dumps({'status':'passed','required':True,'scope':'Compute-node tool, dependency and input identity'}))
temporary.replace('execution-check.json')
"""
