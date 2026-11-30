"""Queue evidence for two distinct tight-binding libraries; no scientific imports on the login service."""
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZipFile,ZIP_DEFLATED

RECIPE='magus-calculate-tblite'
ARCHIVE='tblite-batch.zip'
REPORT='tblite-results.json'
LIMIT=128*1024*1024


def binding(report,calculator='tblite'):
    if calculator not in ('xtb','tblite'):raise ValueError('Unknown compute-node library')
    files=report.get('files',{});required={'plugin','ase_wrapper','native_extension','cffi_backend'}
    if calculator=='xtb':required.add('libxtb')
    if (not required<=files.keys() or
            not all(isinstance(report.get(k),str) and report[k] for k in ('version','api_version','ase_version')) or
            any(not isinstance(v,dict) or not re.fullmatch('[a-f0-9]{64}',v.get('sha256','')) or not Path(v.get('path','')).is_absolute() for v in files.values())):
        raise ValueError('Incomplete tested '+calculator+' runtime identity')
    sha=hashlib.sha256(json.dumps(report,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
    return {'version':report['version'],'api_version':report['api_version'],'sha256':sha,'native_sha256':files['native_extension']['sha256'],**({'libxtb_sha256':files['libxtb']['sha256']} if calculator=='xtb' else {})}


def check_allocation(record,actual,calculator='tblite'):
    bound=record['bound_invocation'];expected=bound['version'].get('magus_'+calculator);owner=bound['owner']['kind']
    if record['resources']['gpus']!=0 or (expected is None and (owner!='configuration' or 'activation_id' in bound['version'])) or (expected is not None and actual!=expected):
        raise ValueError('Compute-node '+calculator+' differs from the tested configuration; review a fresh configuration')


def archive(root,report,snapshots):
    if report['stage']!='TB':raise ValueError('Expected bound TBLite stage TB')
    frozen={v['name']:v['sha256'] for v in snapshots}
    required={'config.yaml':frozen['config.yaml'],'inputFold/TB/tblite.yaml':report['template_sha256'],'structures.traj':report['input_sha256']}
    if frozen!=required:raise ValueError('TBLite archive differs from frozen calculation inputs')
    files={**required,REPORT:None}
    if report['mode']=='relax':
        for i,r in enumerate(report['frames']):
            files[f'calcFold/TB/frame-{i:04d}.traj']=r['history_sha256'];files[f'calcFold/TB/frame-{i:04d}.log']=None
    return _write_archive(root,ARCHIVE,files)


def molecular_archive(root,report,snapshots):
    if (report.get('calculator'),report.get('stage'))!=('xtb','XTB') or report.get('mode') not in ('scf','relax') or report.get('stress_status')!='not_applicable_nonperiodic':
        raise ValueError('Expected native nonperiodic xTB results')
    frozen={v['name']:v['sha256'] for v in snapshots}
    if frozen!={'config.yaml':report['config_sha256'],'inputFold/XTB/xtb.yaml':report['template_sha256'],'structures.traj':report['input_sha256']}:
        raise ValueError('xTB configuration, trajectory or template differs from frozen inputs')
    files={**frozen,'xtb-results.json':None}
    for i,row in enumerate(report['frames']):
        if row['frame']!=i or row['stress_eV_A3'] is not None:raise ValueError('Invalid molecular xTB frame record')
        if report['mode']=='relax':
            prefix=f'calcFold/XTB/frame-{i:04d}';files[prefix+'.traj']=row['history_sha256'];files[prefix+'.log']=None
    return _write_archive(root,'xtb-batch.zip',files)


def search_archive(root,report,snapshots):
    """Select only native search populations and per-candidate histories from the verified report."""
    frozen={v['name']:v['sha256'] for v in snapshots}
    if (report.get('mode')!='tblite-search' or report.get('stage')!='TB' or
            frozen!={'config.yaml':report['config_sha256'],'inputFold/TB/tblite.yaml':report['template_sha256']}):
        raise ValueError('TBLite search differs from the approved configuration or template')
    tracked={'results/best.traj','results/good.traj'};logs={}
    for n,g in enumerate(report['generations'],1):
        if g['generation']!=n:raise ValueError('Expected consecutive TBLite generations')
        tracked.update(f'results/{stage}{n}.traj' for stage in ('init','raw','gen','good','keep'))
        tracked.add(f'results/selection{n}.json')
        for i,c in enumerate(g['candidates']):
            prefix=f'calcFold/TB/gen{n}/frame-{i:04d}'
            if c['index']!=i or c['history']!=prefix+'.traj':raise ValueError('Wrong TBLite optimization history')
            tracked.add(prefix+'.traj');logs[prefix+'.log']=None
    if not report['generations'] or tracked!=set(report['files']):raise ValueError('Invalid TBLite search evidence list')
    return _write_archive(root,'tblite-search-files.zip',{**frozen,**report['files'],**logs,'tblite-search.json':None})


def _write_archive(root,name,files):
    used=0;manifest={};path=root/name
    with ZipFile(path,'x',compression=ZIP_DEFLATED) as z:
        for name,expected in files.items():
            p=root/name
            if p.resolve(strict=True)!=p or not p.is_file() or p.stat().st_size>LIMIT-used:raise ValueError('Batch exceeds the collection limit or contains a redirected member')
            with p.open('rb') as f:data=f.read(LIMIT-used+1)
            used+=len(data);h=hashlib.sha256(data).hexdigest()
            if used>LIMIT or expected is not None and h!=expected:raise ValueError('Scientific evidence changed: '+name)
            z.writestr(name,data);manifest[name]=h
        z.writestr('files.json',json.dumps(manifest,sort_keys=True))
    return path
