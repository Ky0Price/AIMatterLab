"""Fixed MAGUS search: typed generation requests in place of unreviewed scheduler shell scripts.

This module does not dispatch jobs. The parent waits for results from the owning scheduler
service; the child executes only the pinned queue worker on snapshots in its own allocation.
"""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import time


CHUNK = re.compile(r'generateFold/(?:init[1-9][0-9]{0,2}|fill[1-9][0-9]{0,2}/fmt[0-9]{4}|mlpool[1-9][0-9]{0,2})/[0-9]{4}')
REQUEST = 'generation-request.json'
REPLY = 'generation-child.json'
TARGETS = {'output_file':'raw.traj', 'summary_file':'summary.json', 'done_file':'DONE', 'error_file':'ERROR'}


def read(path, limit):
    if path.resolve(strict=True) != path or not path.is_file():
        raise ValueError('Expected an unlinked regular job file: ' + path.name)
    with path.open('rb') as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Generation file exceeds its inspection budget: ' + path.name)
    return data


def sha(data):
    return hashlib.sha256(data).hexdigest()


def publish(path, value):
    """Atomic, write-once publication; identical recovery is safe, conflicting recovery is not."""
    payload = json.dumps(value, sort_keys=True, allow_nan=False).encode()
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        stream.write(payload)
    try:
        try:
            os.link(tmp, path)
        except FileExistsError:
            if read(path, len(payload)) != payload:
                raise ValueError('Conflicting generation record: ' + path.name)
    finally:
        tmp.unlink()


def request(root, relative, parent_id, *, config_sha256, cpus=1):
    """Validate the native setup, returning only scientific scalars, identities and relative paths."""
    import yaml
    if not CHUNK.fullmatch(relative) or not re.fullmatch('[a-f0-9]{24}', parent_id):
        raise ValueError('Invalid parent or generation chunk identity')
    directory = root / relative
    raw = read(directory/'setup.yaml', 16384)
    setup = yaml.safe_load(raw)
    paths = {**{k:str(directory/name) for k,name in TARGETS.items()}, 'input_file':str(root/'config.yaml'),
             'work_dir':str(root), 'formula_pool_file':str(root/'formula_pool')}
    fields = {'number','num_workers','local_chunk_size','format_filter','generator_state','log_level'}
    if (not isinstance(setup,dict) or set(setup) != fields | paths.keys() or
            any(setup[k] != value for k,value in paths.items()) or setup['log_level'] != 'INFO'):
        raise ValueError('Unexpected native worker setup or generation file location')
    n, size, fmt, state = (setup[k] for k in ('number','local_chunk_size','format_filter','generator_state'))
    if (type(n) is not int or not 1 <= n <= 128 or type(cpus) is not int or cpus != 1 or
            type(setup['num_workers']) is not int or setup['num_workers'] != cpus or
            size is not None and (type(size) is not int or not 1 <= size <= 128) or
            fmt is not None and (not isinstance(fmt,list) or not 1 <= len(fmt) <= 32 or
                                 any(type(x) is not int or x not in (0,1) for x in fmt))):
        raise ValueError('Invalid generation child count, format filter or CPU allocation')
    if (not isinstance(state,dict) or set(state) != {'volume_ratio'} or type(state['volume_ratio']) not in (float,int)
            or not math.isfinite(state['volume_ratio']) or state['volume_ratio'] <= 0):
        raise ValueError('Expected the native bulk generator volume ratio')
    if sha(read(root/'config.yaml', 128*1024)) != config_sha256:
        raise ValueError('Search config differs from the frozen input')
    return {'parent':parent_id,'chunk':relative,'setup_sha256':sha(raw),'config_sha256':config_sha256,
            'pool_sha256':sha(read(root/'formula_pool',1024*1024)),'number':n,'num_workers':cpus,
            'local_chunk_size':size,'format_filter':fmt,'generator_state':state}


class SearchGenerationManager:
    """Only implement the four calls made by the pinned run_queue_raw_generate."""
    def __init__(self, root, run, queue, fanout, deadline):
        self.root, self.run, self.queue, self.fanout, self.deadline = root, run, queue, fanout, deadline
        self.num_core = 1
        self.jobs = []
        self.completed = []
        self.config_sha = next(a['sha256'] for a in run['snapshots'] if a['name']=='config.yaml')

    def reload(self):
        if self.jobs:
            raise ValueError('Unresolved generation children from the previous batch')

    def sub(self, command, *, name, file, out, err):
        directory = Path.cwd()
        relative = directory.relative_to(self.root).as_posix()
        if (command != 'python -m magus.generators.queue_worker setup.yaml' or name != 'rawgen'+directory.name or
                (file,out,err) != ('generate.sh','generate.out','generate.err') or len(self.jobs) >= self.fanout):
            raise ValueError('Expected a native queue generation chunk, within reviewed fanout')
        spec = request(self.root, relative, self.run['id'], config_sha256=self.config_sha)
        sequence=len(self.completed)+len(self.jobs)+1
        if sequence>self.run['parameters'].get('max_children',4):raise ValueError('Reviewed total generation child limit reached')
        publish(directory/REQUEST, spec)
        index=self.root/'generation-requests';index.mkdir(exist_ok=True);publish(index/f'{sequence:04d}.json',relative)
        self.jobs.append(spec)
        return spec

    def wait_jobs_done(self, wait_time):
        for spec in self.jobs:
            directory = self.root/spec['chunk']
            path = directory/REPLY
            while not path.exists():
                if time.monotonic() >= self.deadline:
                    raise TimeoutError('Timed out waiting for original generation child; do not resubmit')
                time.sleep(.25)
            reply = json.loads(read(path, 8192))
            if (reply.get('parent') != self.run['id'] or reply.get('chunk') != spec['chunk'] or
                    not re.fullmatch(r'[a-f0-9]{24}',str(reply.get('child'))) or not re.fullmatch(r'[0-9]+',str(reply.get('job_id'))) or
                    reply.get('request_sha256') != sha(read(directory/REQUEST, 8192)) or reply.get('status') != 'succeeded'):
                raise ValueError('Unconfirmed generation child identity or result: '+spec['chunk'])
            summary = json.loads(read(directory/'summary.json',8192))
            if ((directory/'ERROR').exists() or read(directory/'DONE',0) or summary.get('status') != 'success' or
                    summary.get('errors') != [] or any(summary.get(k) != spec['number'] for k in ('requested','generated','written')) or
                    any(sha(read(directory/n,32*1024*1024)) != reply['sha256'][n] for n in ('raw.traj','summary.json','DONE'))):
                raise ValueError('Generation chunk incomplete or changed: '+spec['chunk'])
            self.completed.append({**reply,'requested':spec['number'],'written':summary['written']})

    def clear(self):
        self.jobs.clear()


def run_parent(run):
    from magus.entrypoints.main import main as native
    from magus.search.search import Magus
    import yaml
    root = Path.cwd(); cfg = yaml.safe_load(read(root/'config.yaml',128*1024)); g = cfg['generator']
    queue = run['resources']['queue'];fanout = run['parameters'].get('fanout',2)
    if type(fanout) is not int or not 1 <= fanout <= 8 or g != {'mode':'parallel','queueName':queue,'numCore':1,'numParallel':fanout} or type(g['numCore']) is not int or type(g['numParallel']) is not int:
        raise ValueError('Native generator must use the reviewed queue, one CPU per child and reviewed fanout')
    # In isolated Python, add only this installed, hash-reviewed helpers directory.
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from magus_cpu_input import check as check_input
    from magus_cpu_output import check as check_output
    params = {'use_ml': '--use-ml' in sys.argv}
    training=run['command'][2]=='search-queue-train-nep'
    if training:
        if not params['use_ml'] or run['resources']['gpus']!=1:raise ValueError('Select one GPU for the native training search')
        params['train_nep']=True
    inputs = check_input('search',params,root,search_queue=g)
    manager = SearchGenerationManager(root,run,queue,fanout,time.monotonic()+run['resources']['seconds'])
    # Interpose only at the scheduler boundary. Native MAGUS still plans jobs, writes its setups,
    # reads all returned trajectories, and generates/relaxes/selects its populations itself.
    Magus.get_queue_generate_job_manager = lambda self, config: manager
    if training:
        from magus_training import main as training_search
        training_search(save_models=True)  # Calls the same native entrypoint with its NEP trainer in this GPU allocation.
    else:native()
    if not manager.completed:
        raise ValueError('No completed native generation child')
    checked = check_output('magus.search',root,params,search_queue=g)
    publish(root/'search-children.json',{'parent':run['id'],'queue':queue,'children':manager.completed,'models':inputs.get('models',[]),'search':checked})


def run_child(run):
    import yaml
    from magus.generators.queue_worker import main as native
    root = Path.cwd()
    spec = json.loads(read(root/REQUEST,8192))
    if (spec['num_workers'] != run['resources']['cpus'] or spec['num_workers'] != 1 or
            sha(read(root/'config.yaml',128*1024)) != spec['config_sha256'] or sha(read(root/'formula_pool',1024*1024)) != spec['pool_sha256']):
        raise ValueError('Generation child differs from the frozen request')
    seed = int(sha((spec['parent']+':'+spec['chunk']).encode())[:8],16)
    # The native worker supports an explicit seed. Rebase only the paths to the child snapshot.
    setup = {k:spec[k] for k in ('number','generator_state','format_filter','num_workers','local_chunk_size')}
    setup.update({**TARGETS,'work_dir':str(root),'input_file':'config.yaml','formula_pool_file':'formula_pool','seed':seed,'log_level':'INFO'})
    with (root/'setup.yaml').open('x') as stream:
        yaml.safe_dump(setup,stream)
    return native(['setup.yaml'])


if __name__=='__main__':
    import magus
    import subprocess
    src = Path(magus.__file__).resolve().parents[1]
    git = ['git','--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',str(src)]
    clean = {k:v for k,v in os.environ.items() if not k.startswith('GIT_')}
    clean.update(GIT_OPTIONAL_LOCKS='0',GIT_NO_LAZY_FETCH='1')
    for args,expected in ((['rev-parse','HEAD'],'eff10ec6c1edf641b57fc320883f01ae21b51e5c'),(['status','--porcelain'],'')):
        if subprocess.check_output(git+args,env=clean,text=True,timeout=10).strip()!=expected:
            raise ValueError('Queue interpreter must use the pinned clean MAGUS source')
    run = json.loads(read(Path.cwd().parent/'.studio/run.json',2*1024*1024))
    if sys.argv[1:] == ['generation-child']:
        sys.exit(run_child(run))
    if sys.argv[1:] not in (['search','-i','config.yaml'],['search','-i','config.yaml','--use-ml']):
        raise ValueError('Unsupported parent search invocation')
    run_parent(run)
