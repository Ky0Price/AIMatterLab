"""Human-selected, named authoring workspaces. No engine grants or execution."""
import json
import os
import re
import shutil
import stat
from pathlib import Path
from studio_worker.infrastructure.util import contained, digest, leaf, publish_new_file

LAYOUT=['assets/structures','assets/models','datasets','pygas/definitions','pygas/biases','pygas/analysis','pydyn/inputs','pydyn/runs','gpumd/inputs','gpumd/runs','nep/training','nep/evaluation','hotpp/training','hotpp/evaluation','torchnep/training','reports']

def _root(service,project):
 root=service.root/'projects'/leaf(project['id'])/'inputs'
 if root.resolve()!=root or any(p.is_symlink() for p in [root,*root.parents]):raise ValueError('Workspace must not use a symlink root')
 return root

def describe(service,project):
 return _describe_workspaces(service, (project,), scoped=True)[0]


def list_workspaces(service):
 projects = (project for project in service.store.list('project') if project.get('studio_workspace'))
 return _describe_workspaces(service, projects)


def _describe_workspaces(service, projects, *, scoped=False):
 views = []
 assets_by_project = {}
 for project in projects:
  if not project.get('studio_workspace'):
   raise ValueError('A registered AIMatterLab workspace is required')
  identifier = project['id']
  root = _root(service, project)
  views.append({'id': identifier, 'name': project['name'], 'root': str(root), 'directories': LAYOUT,
                'asset_mode': project['studio_workspace']['asset_mode'],
                'assets': assets_by_project.setdefault(identifier, [])})
 if assets_by_project:
  assets = service.store.indexed_workspace_assets(next(iter(assets_by_project))) if scoped else None
  if assets is None:
   assets = service.store.list('workspace-asset')
  for asset in assets:
   owner = asset['project_id']
   if isinstance(owner, str) and owner in assets_by_project:
    assets_by_project[owner].append(asset)
 return views

def _creation_directory_identity(root):
    if not root.is_dir() or root.resolve() != root:
        raise ValueError('The original workspace directory is unavailable or linked')
    info = root.stat()
    return [info.st_dev, info.st_ino]


def _save_creation_marker(root, metadata):
    marker = root / 'studio-workspace.json'
    if not marker.exists() and not marker.is_symlink():
        content = json.dumps(metadata, ensure_ascii=False, indent=2)
        if os.linesep != '\n':
            content = content.replace('\n', os.linesep)
        if publish_new_file(marker, lambda output: output.write(content.encode('utf-8')), directory=root.parent):
            return
    if marker.is_symlink() or not marker.is_file() or json.loads(marker.read_text(encoding='utf-8')) != metadata:
        raise ValueError('Workspace metadata differs from the original creation settings')


def create(service, data):
    identifier, name, mode = leaf(data['id']), data['name'], data['asset_mode']
    if (not identifier.startswith('workspace-') or not re.fullmatch(r'[a-zA-Z0-9_-]{3,80}', identifier) or
            not isinstance(name, str) or not name.strip() or len(name) > 80 or mode not in ('copy', 'link')):
        raise ValueError('Invalid workspace settings')
    store = service.store
    settings = {'id':identifier, 'name':name, 'asset_mode':mode}
    with store.lock:
        if store.db_exists('project', identifier):
            previous = store.get('project', identifier)
            if previous['name'] != name or (previous.get('studio_workspace') or {}).get('asset_mode') != mode:
                raise ValueError('Workspace identity already belongs to a different project or settings')
            return describe(service, previous)
        root = _root(service, settings)
        if store.db_exists('workspace-creation', identifier):
            original = store.get('workspace-creation', identifier)
            if any(original[key] != value for key, value in settings.items()):
                raise ValueError('The original workspace creation used different settings')
            if _creation_directory_identity(root) != original['directory_identity']:
                raise ValueError('The original workspace directory changed')
        else:
            root.mkdir(parents=True, exist_ok=True)
            identity = _creation_directory_identity(root)
            if any(root.iterdir()):
                raise ValueError('Choose a new empty workspace; existing files will not be replaced')
            original = store.put('workspace-creation', {**settings, 'directory_identity':identity})
        for directory in LAYOUT:
            folder = root / directory
            if folder.resolve() != folder:
                raise ValueError('Workspace layout must not use symbolic links')
            folder.mkdir(parents=True, exist_ok=True)
        _save_creation_marker(root, {'schema_version':1, 'name':name, 'directories':LAYOUT, 'asset_mode':mode})
        if _creation_directory_identity(root) != original['directory_identity']:
            raise ValueError('The original workspace directory changed')
        project = service.register_project({'id':identifier, 'name':name, 'authoring_only':True,
            'studio_workspace':{'schema_version':1, 'asset_mode':mode},
            'policy':{'engines':[], 'gpus':[0], 'max_seconds':3600, 'max_concurrent':1, 'input_roots':[str(root)],
                      'environments':[e['id'] for e in store.list('environment') if e.get('executables', {}).get('python')],
                      'clusters':[]}})
        return describe(service, project)

def import_asset(service,data):
 project=service.store.get('project',data['project_id']);root=_root(service,project)
 if not project.get('studio_workspace'):raise ValueError('A registered workspace is required')
 source=Path(data['source']);mode=data.get('mode',project['studio_workspace']['asset_mode'])
 if data['source'].startswith('~/'):source=source.expanduser()
 previous=service.store.workspace_asset_by_path(project['id'],str(source))
 if previous:
  if source.is_file() and digest(source)==previous['sha256']:return previous
  raise ValueError('Registered workspace input changed; review its new contents before import')
 if not source.is_absolute() or not source.is_file() or source.is_symlink() or source.stat().st_size>512*1024*1024 or mode not in ('copy','link'):raise ValueError('Select a bounded regular source file and copy/link mode')
 source=source.resolve();sha=digest(source);identifier=project['id']+'-'+mode+'-'+sha
 old=service.store.workspace_asset_by_id(identifier)
 if old:
  target=Path(old['path'])
  if target.is_file() and digest(target)==sha:return old
  raise ValueError('Registered workspace asset changed; import a new version explicitly')
 role=data.get('role','structure')
 folders={'structure':'assets/structures','model':'assets/models','dataset':'datasets','bias':'pygas/biases','input':'gpumd/inputs'}
 engine=str(data.get('engine','gpumd')).split('.')[0]
 if role=='input':folders['input']={'pydyn':'pydyn/inputs','gpumd':'gpumd/inputs','pygas':'pygas/definitions','nep':'nep/training','hotpp':'hotpp/training','torchnep':'torchnep/training'}.get(engine,'gpumd/inputs')
 if role not in folders:raise ValueError('Unknown asset role')
 folder=root/folders[role]
 if folder.resolve()!=folder:raise ValueError('Asset folder must not be a symlink')
 target=folder/(sha[:12]+('-ref-' if mode=='link' else '-')+leaf(source.name))
 if target.exists() or target.is_symlink():raise ValueError('An unregistered target already exists; it will not be overwritten')
 if mode=='link':
  os.symlink(str(source),str(target))
  published_link=target.lstat()
 else:
  with source.open('rb') as inp,target.open('xb') as out:shutil.copyfileobj(inp,out,1024*1024)
 if digest(source)!=sha or digest(target)!=sha:raise ValueError('Asset changed during import; unconfirmed output retained for inspection')
 from studio_worker.workspace.private_lineage import propagate
 propagate(service,[str(source)],project['id'])
 if mode=='link' and str(source) not in project['policy']['input_roots']:
  project['policy']['input_roots'].append(str(source))
  with service.store.lock:
   try:
    project=service.store.put('project',project)
   except ValueError as error:
    if str(error).startswith('project_edit_conflict:'):
     # A stale project edit cannot commit the new linked asset. Release this attempt's link for a fresh retry.
     try:
      current_link=target.lstat()
      if (stat.S_ISLNK(current_link.st_mode) and os.path.samestat(published_link,current_link) and
          published_link.st_ctime_ns==current_link.st_ctime_ns and target.readlink()==source):
       target.unlink()
     except FileNotFoundError:
      pass
    raise
 asset={'id':identifier,'project_id':project['id'],'name':source.name,'path':str(target),'source':str(source),'sha256':sha,'role':role,'mode':mode,'validation':{'status':'not_run','scope':'Asset identity only; no format, model or scientific validation'}}
 return service.store.put('workspace-asset',asset)

def retain_inputs(service,data):
 project=service.store.get('project',data['project_id']);_root(service,project)
 if not project.get('studio_workspace'):raise ValueError('A registered workspace is required')
 previous=service.store.get('project',data['previous_project_id']);sources=data.get('sources',[])
 if not isinstance(sources,list) or len(sources)>64:raise ValueError('Bounded current workflow inputs required')
 allowed=previous['policy']['input_roots']+[str(service.root/'projects'/previous['id']/'inputs')]
 for source in sources:
  file=contained(source,allowed)
  if not file.is_file():raise ValueError('Current workflow input is unavailable')
  from studio_worker.workspace.private_lineage import propagate
  propagate(service,[str(file)],project['id'])
  if str(file) not in project['policy']['input_roots']:project['policy']['input_roots'].append(str(file))
 project=service.store.put('project',project)
 return describe(service,project)
