"""Run the pinned shared get_loss method on supplied labels, without a shell or a fit."""
import io
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
from types import SimpleNamespace

REFERENCE='evaluation-labels.cfg'
COMMAND="mpirun -n 1 mlp calc-errors pot.mtp tmp.cfg | grep 'Average absolute difference' | awk {'print $5'}"
QUANTITIES=('energy','energy_per_atom','forces','stress')


def logfile(stage):return 'errors-'+stage.lower()+'.txt'


def parse_output(text):
    """Preserve the MLIP headings/units. MAGUS selects matches 1, 2 and 3, not match 0."""
    heading=None;matches=[]
    for raw in text.splitlines():
        line=raw.strip()
        if 'Average absolute difference' in line:
            fields=line.split()
            if not heading or len(fields)<5 or fields[:3]!=['Average','absolute','difference'] or fields[3] not in ('=',':','(MAE):','(MAE)') or len(line)>512:raise ValueError('Unrecognized MLIP average absolute difference record')
            value=float(fields[4]);quantity,source=heading
            if not math.isfinite(value) or value<0:raise ValueError('Expected finite nonnegative absolute error')
            matches.append((fields[4],{'quantity':quantity,'heading':source,'line':line,'value':value}));heading=None
            if len(matches)==4:break  # Additional MLIP units remain in stdout; get_loss does not return them.
        elif len(line)<=256:
            title=line.lstrip('#- =_').lower();kind=None
            title=re.sub(r'^errors?\s+(?:for|in|of)\s+', '', title)
            if re.match(r'(?:per[ -]atom\s+)?energ(?:y|ies)\b',title):
                kind='energy_per_atom' if re.search(r'(?:per[ -]+atom|/\s*atom)',title) else 'energy'
            elif re.match(r'forces?\b',title):kind='forces'
            elif re.match(r'stress(?:es)?\b',title):kind='stress'
            if kind:heading=(kind,line)
    if tuple(m['quantity'] for _,m in matches[:4])!=QUANTITIES:raise ValueError('Expected native MLIP total energy, energy per atom, forces and stress error sections in that order')
    return [v for v,_ in matches],[m for _,m in matches[1:4]]


def evaluate(root,connector,checked,calls,program,digest):
    import magus.calculators.mtp as mtp
    from magus_mtp_dataset import labeled_frames,verify_labels
    from magus_mtp_shared import EVALUATIONS,check_cfg
    plan=checked['plan'];snap=checked['inputs'];trajectory=root/'structures.traj';reference=root/REFERENCE
    stages=EVALUATIONS[plan['action']];rows=[]
    for stage in stages:
        folder=root/'mlFold'/stage;tmp=folder/'tmp.cfg';pot=folder/'pot.mtp';train=folder/'train.cfg';out=root/logfile(stage)
        if folder.resolve(strict=True)!=folder or tmp.exists() or tmp.is_symlink() or Path.cwd()!=root:raise ValueError('Expected a fresh MLIP evaluation directory')
        model_sha=snap[f'inputFold/{stage}/pot.mtp'];records=[]
        def popen(command):
            if command!=COMMAND or Path.cwd()!=folder or records or digest(pot)!=model_sha or digest(train)!=snap['shared-train.cfg']:raise ValueError('Unexpected MLIP evaluation command, model or directory')
            if check_cfg(tmp,len(plan['symbols']),False,labeled=True,max_frames=checked['frames'])!=checked['frames']:raise ValueError('Native evaluation lost reference frames')
            cfg_sha=digest(tmp)
            if not rows:
                verify_labels(tmp,trajectory,plan['symbols'])
                with tmp.open('rb') as src,reference.open('xb') as dst:shutil.copyfileobj(src,dst)
            if cfg_sha!=digest(reference):raise ValueError('MLIP levels received different reference labels')
            with out.open('xb') as stdout:
                subprocess.run([program(calls.info),'calc-errors','pot.mtp','tmp.cfg'],cwd=folder,stdin=subprocess.DEVNULL,stdout=stdout,check=True)
            if out.stat().st_size>2<<20:raise ValueError('Oversized MLIP error summary')
            fields,metrics=parse_output(out.read_text(encoding='utf-8'))
            if digest(tmp)!=cfg_sha or digest(pot)!=model_sha or digest(train)!=snap['shared-train.cfg']:raise ValueError('MLIP evaluation modified the model, labels or dataset')
            records.append({'stage':stage,'metrics':metrics,'model_sha256':model_sha,'stdout_sha256':digest(out)})
            return io.StringIO('\n'.join(fields)+'\n')
        # Bind only this plugin's os reference; restore it even if the registered program fails.
        original=mtp.os;mtp.os=SimpleNamespace(getcwd=os.getcwd,chdir=os.chdir,remove=os.remove,popen=popen)
        try:loss=connector.get_loss(list(labeled_frames(trajectory)),level=stage.lower())
        finally:mtp.os=original;os.chdir(root)
        if len(records)!=1 or tmp.exists() or tuple(loss[::2])!=tuple(m['value'] for m in records[0]['metrics']) or tuple(loss[1::2])!=(0.,0.,0.):raise ValueError('Native get_loss result differs from the recorded MLIP output')
        rows.extend(records);calls.trace.append({'stage':stage,'operation':'evaluate','data_sha256':digest(reference),'input_model_sha256':model_sha,'output_sha256':records[0]['stdout_sha256']})
    return {'source_sha256':snap['structures.traj'],'cfg_sha256':digest(reference),'frames':checked['frames'],'levels':rows,'r2':None,'independent_test_set':None}


def verify(checked,report,stages):
    e=report['evaluation'];outputs=report['outputs'];snap=checked['inputs'];rows=e['levels'];calls=report['calls']
    if (not 1<=e['frames']==checked['frames']<=1000 or e['source_sha256']!=snap['structures.traj'] or e['cfg_sha256']!=outputs[REFERENCE]['sha256'] or e['r2'] is not None or e['independent_test_set'] is not None or any(k in report for k in ('predictions','comparison','selection','dataset_update')) or len(rows)!=len(stages) or len(calls)!=len(rows)):raise ValueError('Unbound evaluation frames, reference labels or stages')
    for level,row,call in zip(stages,rows,calls,strict=True):
        model=snap[f'inputFold/{level}/pot.mtp'];raw=outputs[logfile(level)]['sha256']
        if row['stage']!=level or call!={'stage':level,'operation':'evaluate','data_sha256':e['cfg_sha256'],'input_model_sha256':model,'output_sha256':raw} or row['model_sha256']!=model or row['stdout_sha256']!=raw:raise ValueError('Evaluation model, reference CFG or raw report differs from frozen artifacts')
        if [m['quantity'] for m in row['metrics']]!=list(QUANTITIES[1:]):raise ValueError('Incomplete native reference metrics')
        for m in row['metrics']:
            value=m['value'];fields=m['line'].split()
            if (not isinstance(m['heading'],str) or not m['heading'] or len(m['heading'])>256 or len(m['line'])>512 or type(value) not in (float,int) or not math.isfinite(value) or value<0 or len(fields)<5 or fields[:3]!=['Average','absolute','difference'] or fields[3] not in ('=',':','(MAE):','(MAE)') or float(fields[4])!=value):raise ValueError('Reported values differ from the MLIP rows')
