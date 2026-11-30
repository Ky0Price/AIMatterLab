"""Bind MLIP's fitted potential and raw batch files to native MTPNoSelectCalculator."""
from contextlib import contextmanager
from pathlib import Path
import re
import shutil
import subprocess
from types import SimpleNamespace

if __package__:
    from .magus_mtp_shared import potential,check_cfg
else:
    from magus_mtp_shared import potential,check_cfg


def inspect(root,plan,text):
    # Fixed-potential relaxation must not enable active selection, use external datasets, or resolve another model.
    ini={}
    for line in text.splitlines():
        fields=line.partition('#')[0].split()
        if not fields:continue
        if len(fields)!=2 or fields[0] in ini:raise ValueError('Expected one value per native MLIP setting')
        key,value=fields
        if not (key=='mtp-filename' and value=='pot.mtp' or key=='select' and value.lower()=='false'):
            raise ValueError('Use mtp-filename pot.mtp and select FALSE for this fixed-potential job')
        ini[key]=value
    if set(ini)!={'mtp-filename','select'}:raise ValueError('Explicitly disable selection and bind the staged model')
    return {'model_header':potential(root/plan['model'],len(plan['symbols']),True),'selection':False}


def relax_result(folder):
    # One MLIP rank may write the base name or numbered fragments. Do not run the native shell glob,
    # which truncates an existing unsuffixed result when there are no rank shards.
    base=folder/'relaxed.cfg';shards=[]
    for p in folder.glob('relaxed.cfg*'):
        if p.resolve(strict=True)!=p or not p.is_file():raise ValueError('Unexpected relaxed CFG file')
        if p==base:continue
        suffix=p.name[len(base.name):];m=re.fullmatch(r'[._]?(\d+)',suffix)
        if not m:raise ValueError('Unexpected native rank shard: '+p.name)
        shards.append((int(m[1]),p))
    if not shards:
        if not base.is_file() or base.stat().st_size==0:raise ValueError('MLIP returned neither a relaxed batch nor numbered output shards')
        return base
    if base.exists() and base.stat().st_size or len({i for i,_ in shards})!=len(shards) or sum(p.stat().st_size for _,p in shards)>32<<20:
        raise ValueError('Ambiguous or oversized MLIP relaxation output')
    with base.open('wb') as dst:
        for _,p in sorted(shards):
            with p.open('rb') as src:shutil.copyfileobj(src,dst)
    return base


@contextmanager
def binding(root,plan,program,records):
    import magus.calculators.mtp as module
    if __package__:from .magus_external import digest
    else:from magus_external import digest
    cls=module.MTPNoSelectCalculator;original_init=cls.__init__;process,files,load=module.subprocess,module.shutil,module.load_cfg
    stage=root/'inputFold'/plan['stage'];epoch=root/'calcFold'/plan['stage']/'epoch00';model_hash=digest(stage/'pot.mtp');settings_hash=digest(stage/'mlip.ini')
    scf=plan['mode']=='scf';raw_input='to_scf.cfg' if scf else 'to_relax.cfg';raw_output='scf_out.cfg' if scf else 'relaxed.cfg';state={}
    if epoch.exists():raise ValueError('Start the fixed MTP batch in a fresh job directory')
    def init(calc,**kw):
        original_init(calc,**kw)
        if state or calc.job_prefix!=plan['stage'] or Path(calc.input_dir)!=stage or calc.mode!='serial' or calc.num_core!=1 or calc.pressure!=plan['pressure_GPa'] or calc.symbols!=plan['symbols'] or any(getattr(calc,k)!=v for k,v in plan['controls'].items()):raise ValueError('Native MTP settings differ from the reviewed batch')
        # The pinned scf_ reads pot.mtp from self.ml_dir, which its constructor never sets.
        # Point only that source at the immutable project stage. No trainable model is constructed.
        if scf:calc.ml_dir=str(stage)
        state['calc']=calc
    def copy(src,dst):
        a,b=Path(src),Path(dst)
        if (a,b) not in ((stage/'pot.mtp',epoch/'pot.mtp'),(stage/'mlip.ini',epoch/('pot.mtp' if scf else 'mlip.ini'))):raise ValueError('Unexpected fixed MTP work copy')
        return shutil.copyfile(a,b)
    def call(command,*,shell):
        calc=state['calc'];pot=epoch/'pot.mtp';data=epoch/raw_input
        if shell is not True or 'evaluated' in state or digest(pot)!=model_hash or (epoch/raw_output).exists():raise ValueError('Unreviewed MTP batch, potential or stale output')
        if scf:
            argv=['calc-efs',str(pot),str(data),str(epoch/raw_output)];expected='mpirun -n 1 mlp '+' '.join(argv)
            if Path.cwd()!=root:raise ValueError('Unexpected MTP single-point directory')
        else:
            if Path.cwd()!=epoch or digest(epoch/'mlip.ini')!=settings_hash:raise ValueError('Unexpected fixed MTP relaxation input')
            argv=['relax','mlip.ini',f'--pressure={calc.pressure}','--cfg-filename=to_relax.cfg',f'--force-tolerance={calc.force_tolerance}',f'--stress-tolerance={calc.stress_tolerance}',f'--min-dist={calc.min_dist}','--log=mtp_relax.log','--save-relaxed=relaxed.cfg']
            expected='mpirun -n 1 mlp '+' '.join(argv)+'\ncat relaxed.cfg?* > relaxed.cfg\n'
        if command!=expected:raise ValueError('Pinned MLIP command differs from the selected fixed-potential operation')
        subprocess.run([program,*argv],cwd=epoch,stdin=subprocess.DEVNULL,check=True)
        output=epoch/raw_output if scf else relax_result(epoch)
        state['count']=check_cfg(output,len(plan['symbols']),False,predicted=True)
        if digest(pot)!=model_hash:raise ValueError('The fixed potential changed during evaluation')
        saved=records.files('batch',epoch,[raw_input,raw_output,*([] if scf else ['mlip.ini','mtp_relax.log'])]);state['evaluated']=True
        records.batch={'argv':argv,'input_model_sha256':model_hash,'files':saved};return 0
    def ordered(filename,types):
        if Path(filename).resolve()!=epoch/raw_output or not state.get('evaluated') or records.frames:raise ValueError('Unexpected fixed MTP result file')
        frames=load(filename,types)
        if len(frames)!=state['count']:raise ValueError('MLIP and native parser returned different frame counts')
        if scf:ids=list(range(len(frames)))
        else:
            # Native relax_ annotates each input with its index before dumping CFG. Restore that correspondence before MAGUS merges info.
            ids=[a.info.get('identification') for a in frames]
            if any(type(i) is not int for i in ids) or sorted(ids)!=list(range(len(frames))):raise ValueError('Relaxed MLIP frames lost their input identifiers')
        output_indices={k:j for j,k in enumerate(ids)}
        for i in range(len(frames)):records.frames.append({'raw_cfg_index':output_indices[i],'input_frame':i})
        return [frames[output_indices[i]] for i in range(len(frames))]
    cls.__init__=init;module.subprocess=SimpleNamespace(call=call);module.shutil=SimpleNamespace(copy=copy);module.load_cfg=ordered
    try:yield
    finally:cls.__init__=original_init;module.subprocess=process;module.shutil=files;module.load_cfg=load
