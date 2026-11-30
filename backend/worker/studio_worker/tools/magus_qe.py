"""Run the pinned EspressoCalculator with the resource's reviewed pw.x, never a YAML command."""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shlex

REPORT='qe-scf.json'
CALCULATORS=('qe','espresso')
UPF=re.compile(r'[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}\.UPF',re.I)
NUMBER=re.compile(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[de][+-]?\d+)?',re.I)


def sha(path,limit=128*1024*1024):
    if path.resolve(strict=True)!=path or not path.is_file() or not 0<path.stat().st_size<=limit:raise ValueError('Expected a bounded regular file: '+path.name)
    digest=hashlib.sha256()
    with path.open('rb') as f:
        while b:=f.read(1024*1024):digest.update(b)
    return digest.hexdigest()


def program():
    p=Path(os.environ.get('AIMATTERLAB_QE_EXECUTABLE',''));expected=os.environ.get('AIMATTERLAB_QE_SHA256','')
    if not p.is_absolute() or not os.access(p,os.X_OK) or not re.fullmatch('[0-9a-f]{64}',expected) or sha(p)!=expected:raise ValueError('Register the exact pw.x executable in this resource and review the new run')
    return p,expected


def template(text,mode='scf'):
    """Read a deliberately narrow PW namelist prefix. MAGUS appends nat/ntyp and the cards."""
    numerical={'system':set('ibrav ecutwfc ecutrho degauss nbnd nspin tot_magnetization starting_magnetization'.split()),'control':{'etot_conv_thr','forc_conv_thr','nstep'} if mode=='relax' else set()}
    strings={'system':{'occupations','smearing','input_dft'},'control':{'calculation','restart_mode','prefix','outdir','pseudo_dir','disk_io','verbosity'}}
    logical={'system':{'nosym','noinv','noncolin','lspinorb'},'control':{'tstress','tprnfor'}}
    section=None;groups={};parsed={}
    for line in text.splitlines():
        line=line.split('!',1)[0].strip().lower()
        if not line:continue
        if line in ('&control','&system'):
            name=line[1:]
            if section is not None or name in groups or (name=='system')!=('control' in groups):raise ValueError('Use &CONTROL, /, then an open &SYSTEM in pw.scf')
            section=name;groups[name]=True;continue
        if line=='/' and section=='control':section=None;continue
        if section is None:raise ValueError('Expected a QE namelist in pw.scf')
        for field in line.rstrip(',').split(','):
            m=re.fullmatch(r'\s*([a-z][a-z0-9_]*(?:\([1-9][0-9]?\))?)\s*=\s*(\S+)\s*',field)
            if not m:raise ValueError('Use scalar QE assignments; do not append structure cards to pw.scf')
            key,v=m.groups();base=key.split('(')[0]
            if key in parsed or ('(' in key and base!='starting_magnetization'):raise ValueError('Duplicate or invalid QE namelist key: '+key)
            if base in numerical[section] and NUMBER.fullmatch(v) and math.isfinite(float(v.replace('d','e'))):value=float(v.replace('d','e'))
            elif key in logical[section] and v in ('.true.','.false.'):value=v=='.true.'
            elif key in strings[section] and re.fullmatch(r"'[-./a-z0-9_+]{1,64}'",v):value=v[1:-1]
            else:raise ValueError('Unsupported scalar in the reviewed SCF template: '+key)
            parsed[key]=value
    if mode=='relax' and (any(parsed.get(k,1)<=0 for k in ('forc_conv_thr','etot_conv_thr','nstep')) or not float(parsed.get('nstep',1)).is_integer()):raise ValueError('Use positive BFGS convergence thresholds and an integer nstep')
    if mode not in ('relax','scf') or section!='system' or parsed.get('calculation')!=mode or parsed.get('ibrav')!=0 or parsed.get('ecutwfc',0)<=0 or not parsed.get('tstress') or not parsed.get('tprnfor'):raise ValueError(f'Require calculation={mode}, tstress, tprnfor, ibrav=0 and a positive ecutwfc; leave &SYSTEM open')
    if parsed.get('restart_mode','from_scratch')!='from_scratch' or parsed.get('pseudo_dir') not in ('.','./') or parsed.get('outdir') not in ('./tmp','./tmp/','tmp','tmp/') or not re.fullmatch('[a-z0-9][a-z0-9_-]{0,48}',parsed.get('prefix','pwscf')):raise ValueError('Use local UPF files (pseudo_dir=\'./\'), outdir=\'./tmp\' and a simple prefix')
    return parsed


def inputs(directory,cfg,mode,*,search=False):
    from xml.etree import ElementTree as ET
    c=cfg['MainCalculator'];syms=cfg.get('symbols');labels=c.get('ppLabel');stage=c['jobPrefix'];folder=directory/'inputFold'/stage
    if mode not in ('scf','relax') or c.get('mode')!='serial' or c['calculator'] not in CALCULATORS:raise ValueError('This Quantum ESPRESSO entry is for an independent serial SCF calculation')
    if not isinstance(syms,list) or not syms or not all(isinstance(s,str) and re.fullmatch(r'[A-Z][a-z]?',s) for s in syms) or len(set(syms))!=len(syms) or not isinstance(labels,list) or len(labels)!=len(syms) or not all(isinstance(n,str) and UPF.fullmatch(n) for n in labels):raise ValueError('Set one staged UPF basename per element in MainCalculator.ppLabel')
    if 'kmesh' in c and (type(c['kmesh']) not in (float,int) or not math.isfinite(c['kmesh']) or c['kmesh']<=0):raise ValueError('kmesh must be positive and finite')
    path=folder/('pw.'+mode)
    if not path.is_file():raise ValueError('Bind pw.'+mode+' for the selected SCF or relaxation job')
    pw,digest=program();template_sha=sha(path,128*1024);params=template(path.read_text(),mode);potentials=[]
    if mode=='relax' and not search:
        from ase.io.trajectory import Trajectory
        with Trajectory(directory/'structures.traj') as frames:
            if any(a.constraints or not a.pbc.all() for a in frames):raise ValueError('Fixed-cell MAGUS QE relaxation requires periodic structures without position constraints; the native writer omits constraint flags')
    for symbol,label in zip(syms,labels):
        path=folder/label;filehash=sha(path,32*1024*1024);raw=path.read_bytes()
        if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():raise ValueError('Unexpected XML declarations in UPF')
        root=ET.fromstring(raw);header=root.find('PP_HEADER')
        if root.tag!='UPF' or header is None or header.get('element','').strip()!=symbol:raise ValueError('UPF v2 element does not match the configured species: '+symbol)
        potentials.append({'element':symbol,'name':label,'sha256':filehash})
    return {'calculator':c['calculator'],'stage':stage,'program':str(pw),'program_sha256':digest,'template_sha256':template_sha,'potentials':potentials,'ecutwfc_Ry':params['ecutwfc'],'status':'inputs_resolved','calculation':'not_run'}


def archive(root,report):
    """Preserve every pair, including batches exceeding the transfer file count."""
    from zipfile import ZipFile,ZIP_DEFLATED
    path=root/'qe-pw-files.zip';size=0
    with ZipFile(path,'x',compression=ZIP_DEFLATED) as z:
        for row in report['frames']:
            for key in ('input','output'):
                name=f"{key}.{row['frame']:03d}";src=root/'calcFold'/report['stage']/name;size+=src.stat().st_size
                if size>128*1024*1024 or sha(src)!=row[key+'_sha256']:raise ValueError('Original PW files changed or exceed the collection budget')
                z.write(src,name)
    return path


def main():
    from magus.calculators.espresso import EspressoCalculator
    from magus.entrypoints.main import main as native
    pw,_=program();original=EspressoCalculator.__init__
    def init(self,**params):
        original(self,**params)
        self.espresso_setup['exe_cmd']=shlex.quote(str(pw))+' < input > output'
    EspressoCalculator.__init__=init
    try:native()
    finally:EspressoCalculator.__init__=original


def observe(directory,cfg):
    import numpy as np
    from ase.io import read
    from ase.io.trajectory import Trajectory
    from ase.units import Ry,Bohr,create_units
    bound=inputs(directory,cfg,'scf');stage=bound['stage'];folder=directory/'calcFold'/stage;rows=[]
    for p in bound['potentials']:
        if sha(folder/p['name'])!=p['sha256']:raise ValueError('Calculation used different UPF bytes')
    prefix=(directory/'inputFold'/stage/'pw.scf').read_bytes()
    ase_qe_units=create_units('2006')  # ASE espresso-out stores tensile stress, with QE's CODATA 2006 constants.
    with Trajectory(directory/'out.traj') as after,Trajectory(directory/'structures.traj') as before:
        if not 0<len(after)==len(before)<=1000:raise ValueError('PWscf returned an incomplete input batch')
        for i,(source,a) in enumerate(zip(before,after)):
            fn=f'output.{i:03d}';log=folder/fn;digest=sha(log,64*1024*1024);text=log.read_text(errors='replace');inp=folder/f'input.{i:03d}'
            input_hash=sha(inp,2*1024*1024)
            if not inp.read_bytes().startswith(prefix):raise ValueError('Submitted PW input does not start with the staged SCF template')
            if 'JOB DONE.' not in text or 'convergence NOT achieved' in text or len(re.findall(r'^\s*!\s+total energy\s+=',text,re.M))!=1 or not (m:=re.search(r'convergence has been achieved in\s+(\d+) iterations?',text)):raise ValueError('PWscf did not complete exactly one converged SCF: '+fn)
            version=re.search(r'Program PWSCF v\.([^\s]+)',text)
            check=read(log,format='espresso-out',index=-1);s=ase_qe_units['Ry']/Ry;length=ase_qe_units['Bohr']/Bohr
            native_stress=np.asarray(a.info['stress']);forces=np.asarray(a.info['forces']);energy=float(a.info['energy'])
            if (not version or not np.array_equal(source.numbers,a.numbers) or not np.array_equal(check.numbers,a.numbers) or not np.allclose(source.positions,a.positions,atol=1e-9,rtol=0) or not np.allclose(source.cell,a.cell,atol=1e-9,rtol=0) or not np.allclose(check.cell,a.cell,atol=7e-5,rtol=0) or not np.allclose(check.positions,a.positions,atol=7e-5,rtol=0) or not np.isclose(energy,check.get_potential_energy()/s,atol=1e-7,rtol=0) or not np.allclose(forces,check.get_forces()*length/s,atol=1e-7,rtol=0) or native_stress.shape!=(6,) or not np.allclose(native_stress,-check.get_stress()*length**3/s,atol=1e-7,rtol=0)):raise ValueError('PWscf output and MAGUS trajectory differ for frame '+str(i))
            rows.append({'frame':i,'input_sha256':input_hash,'output_sha256':digest,'pwscf':version[1],'iterations':int(m[1]),'energy_eV':energy,'max_force_eV_A':float(np.linalg.norm(forces,axis=1).max()),'stress_QE_eV_A3':native_stress.tolist()})
    result={'mode':'qe-scf',**{k:v for k,v in bound.items() if k not in ('status','calculation')},'frames':rows,'trajectory_sha256':sha(directory/'out.traj'),'input_trajectory_sha256':sha(directory/'structures.traj'),'stress_convention':'QE compression-positive; opposite to ASE tensile stress'}
    payload=json.dumps(result,allow_nan=False,sort_keys=True).encode();path=directory/REPORT
    if not path.exists():
        with path.open('xb') as f:f.write(payload)
    elif sha(path)!=hashlib.sha256(payload).hexdigest():raise ValueError('QE evidence changed')
    return result

if __name__=='__main__':main()
