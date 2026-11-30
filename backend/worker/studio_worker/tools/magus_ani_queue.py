"""Compute-node model identity and collected evidence for native ANI-1ccx; no ML imports on login."""
import re


def binding(runtime):
    keys=('model','torchani','torch','ase','resource_sha256','implementation_sha256','file_count')
    if (not isinstance(runtime,dict) or runtime.get('model')!='ANI-1ccx' or runtime.get('file_count')!=291
            or not all(isinstance(runtime.get(k),str) and runtime[k] for k in ('torchani','torch','ase'))
            or not all(isinstance(runtime.get(k),str) and re.fullmatch('[a-f0-9]{64}',runtime[k]) for k in ('resource_sha256','implementation_sha256'))):
        raise ValueError('Incomplete compute-node ANI-1ccx model identity')
    return {k:runtime[k] for k in keys}


def check(record, actual):
    bound=record['bound_invocation'];version=bound['version'];expected=version.get('magus_ani');owner=bound['owner']['kind']
    if (record['resources']['gpus']!=0 or owner not in ('configuration','magus-job')
            or expected is None and (owner!='configuration' or 'activation_id' in version)
            or expected is not None and actual!=expected):
        raise ValueError('ANI-1ccx on this CPU allocation differs from its tested environment')


def archive(root, report, record, artifacts):
    if __package__:from .magus_tblite_queue import _write_archive
    else:from magus_tblite_queue import _write_archive
    if (report.get('calculator'),report.get('mode'),report.get('stage'),report.get('device'))!=('ani','scf','ANI','cpu'):
        raise ValueError('Expected fixed ANI-1ccx CPU single-point results')
    frozen={s['name']:s['sha256'] for s in record['snapshots']}
    if frozen!={'config.yaml':report['config_sha256'],'structures.traj':report['input_sha256'],'inputFold/ANI/ani.yaml':report['template_sha256']} or report['output_sha256']!=artifacts['out.traj']['sha256']:
        raise ValueError('ANI input, output trajectory or template differs from the reviewed batch')
    return _write_archive(root,'ani-batch.zip',{**frozen,**{n:artifacts[n]['sha256'] for n in ('ani-results.json','ani-loaded.json')}})
