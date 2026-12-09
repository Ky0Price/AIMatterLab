"""Account-owned installation interfaces common to SSH aliases and job-service roots."""
import json
import os
from pathlib import Path
import re
import subprocess

from studio_worker.compute import ssh_service
from studio_worker.infrastructure.util import publish_new_file, read_bounded_unlinked
from studio_worker.tools.resource_tool_manifest import fingerprint


def scheduler_identity(scheduler):
    command = ['scontrol','show','config'] if scheduler=='slurm' else ['lsid']
    try:
        found = subprocess.run(command,capture_output=True,timeout=3,check=True,env={**os.environ,'LC_ALL':'C'})
        output = found.stdout[:256*1024].decode(errors='replace')
    except (OSError,subprocess.SubprocessError):
        return None
    if scheduler=='slurm':
        name = re.search(r'^\s*ClusterName\s*=\s*(\S+)',output,re.M)
        hosts = re.findall(r'^\s*(?:SlurmctldHost(?:\[\d+\])?|ControlMachine)\s*=\s*(\S+)',output,re.M)
    else:
        name = re.search(r'My cluster name is\s+(\S+)',output)
        hosts = re.findall(r'My master name is\s+(\S+)',output)
    return [name.group(1),sorted(set(hosts))] if name and hosts else None


def account_key(service,scheduler,*,require_scheduler=False):
    import pwd
    host = ssh_service.identity(service.root)
    identity=getattr(service,'installation_scheduler_ids',{}).get(scheduler) or scheduler_identity(scheduler)
    if require_scheduler and not identity:
        return None
    identity=identity or ['host',host['hostname'],host['machineId']]
    return fingerprint([scheduler,identity,host['uid'],pwd.getpwuid(host['uid']).pw_name])


def directory(service,scheduler,create=False,key=None):
    base = getattr(service, 'installation_catalog_root', None)
    if base is None:
        import pwd
        base = Path(pwd.getpwuid(os.getuid()).pw_dir)/'.local/share/aimatterlab/installed-tools'
    key = key or account_key(service,scheduler)
    folder = base/key
    if create:
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    if folder.exists() and (folder.resolve()!=folder or not folder.is_dir() or folder.stat().st_uid != os.getuid()):
        raise PermissionError('The cluster installation catalog belongs to another account')
    return folder


def installation(service, workspace, active):
    definition = active['manifest']
    hidden = [str(service.root), str(Path(workspace['root'])/'workfile'), str(Path.home()/'.ssh')]
    public = {key:definition[key] for key in ('id','name','version','argv','inputs','outputs','interpreter') if key in definition}
    kinds={str:'string',bool:'boolean',int:'integer',float:'number'}
    specs=definition.get('parameter_specs') or {name:{'type':kinds[type(value)],'required':False,'default':value}
                                                for name,value in definition.get('parameters',{}).items()}
    public['parameter_specs']={name:({'type':spec['type'],'required':True}
        if isinstance(spec.get('default'),str) or re.search('passw|token|secret|credential|api[_-]?key',name,re.I)
        else spec) for name,spec in specs.items()}
    version = {key:active['version'][key] for key in ('version','executable','executable_sha256','tool_executable','tool_executable_sha256',
               'files','resolved_files','dependencies','install_root','install_tree_sha256','activation_id','resource_tool_sha256') if key in active['version']}
    if active['version'].get('onboarding'):
        onboarding=active['version']['onboarding']
        version['onboarding']={key:onboarding[key] for key in ('package_id','package_version','manifest_sha256','source_commit','function_id',
                                                               'entrypoint','entrypoint_git_object','reference_test_case_id') if key in onboarding}
    # Exclude private fixtures, scripts kept in a task, credentials and original run records.
    # Source URLs, test inputs/outputs, installation logs and queue policies are never published.
    command = json.dumps(public['argv'])
    paths = [*version['files'], *version.get('resolved_files', {}).values(), *active['command_prefix']]
    if (any(any(Path(file).is_relative_to(root) for root in hidden) for file in paths) or
            any(root+'/' in command for root in hidden) or
            re.search(r'(?:--?(?:password|token|api[-_]key|secret|credential)\b|Bearer\s+)', command, re.I)):
        return None
    tested = {key:active['target'][key] for key in ('cluster_id','environment_id','scheduler','queue','queue_target_id') if key in active['target']}
    return {'schema':1,'account':active['installation_account'],'id':active['id'],'engine':active['engine'],'manifest':public,
            'catalogue_sha256':active['catalogue_sha256'],'version':version,'target':tested,
            'environment_sha256':active['environment_sha256'],'command_prefix':active['command_prefix'],
            'definition_sha256':fingerprint(definition),'activated_at':active['activated_at']}


def publish(service, workspace, active):
    entry = installation(service, workspace, active)
    if entry is None:
        return
    folder = directory(service,entry['target']['scheduler'],create=True,key=entry['account'])
    path = folder/(entry['id']+'.json')
    if path.exists():
        return
    payload = json.dumps(entry, ensure_ascii=False, separators=(',', ':')).encode()
    publish_new_file(path, lambda file:file.write(payload))


def available(service,scheduler=None):
    if not ssh_service.active(service):
        return []
    rows = []
    schedulers={scheduler} if scheduler else {p['scheduler'] for p in service.store.list('cluster') if p.get('transport_kind')=='ssh-service-local'}
    for name in schedulers:
        folder = directory(service,name)
        if not folder.is_dir():
            continue
        for path in folder.glob('*.json'):
            if not re.fullmatch(r'[0-9a-f]{64}', path.stem) or path.is_symlink():
                continue
            try:
                raw = read_bounded_unlinked(path, 512*1024, scope_error='Invalid installation catalog size',
                                            changed_error='Installation catalog entry changed')
                row = json.loads(raw)
                if (row['id'] == path.stem and row['schema'] == 1 and row['account'] == folder.name and
                        type(row['activated_at']) in (int,float) and isinstance(row['version']['files'],dict) and
                        isinstance(row['command_prefix'],list) and row['command_prefix'] and isinstance(row['target']['scheduler'],str)):
                    interface(row)
                    rows.append(row)
            except (OSError,ValueError,KeyError,TypeError):
                continue
    return sorted(rows,key=lambda row:row['activated_at'],reverse=True)


def interface(row):
    manifest = row['manifest']
    specs = manifest.get('parameter_specs')
    if specs is None:
        names={str:'string',bool:'boolean',int:'integer',float:'number'}
        specs={key:{'type':names[type(value)],'required':False} for key,value in manifest.get('parameters',{}).items()}
    return {key:manifest[key] for key in ('id','name','version','inputs','outputs')} | {
        'engine':row['engine'],'activation_id':row['id'],'target':row['target'],
        'parameters':{key:{'type':value['type'],'required':value['required']} for key,value in specs.items()},
        'verification':{'scope':'minimal_scheduler_test','status':'passed','environment_sha256':row['environment_sha256']}}
