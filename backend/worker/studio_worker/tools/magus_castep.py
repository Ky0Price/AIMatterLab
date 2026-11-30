"""Run the pinned MAGUS CASTEP worker inside a single allocation, with project-owned data files."""
from collections import defaultdict, deque
from contextlib import contextmanager
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess

SEED = 'magus_castep_job'
TASK = {'scf':'SinglePoint', 'relax':'GeometryOptimization'}
XC = ('PBE','PBESOL','PW91','LDA','RPBE','WC')


def settings(c, names, symbols):
    if set(c)-{'calculator','mode','jobPrefix','pressure','pspot','suffix','xc_functional','kpts','cut_off_energy'}:
        raise ValueError('Use project CASTEP potentials, one k-point grid and a data-only .param; the executable is supplied by the environment')
    tag=c.get('pspot','00PBE');suffix=c.get('suffix','usp');xc=c.get('xc_functional','PBE');grid=c.get('kpts');cut=c.get('cut_off_energy',250)
    if not isinstance(tag,str) or not re.fullmatch('[A-Za-z0-9_-]{1,48}',tag) or suffix not in ('usp','UPF','recpot') or xc not in XC:
        raise ValueError('Use a literal potential family and suffix and a supported CASTEP functional')
    if type(cut) not in (float,int) or not math.isfinite(cut) or cut<=0 or not isinstance(grid,list) or len(grid)!=3 or any(type(v) is not int or v<1 for v in grid):raise ValueError('Supply a positive plane-wave cutoff (eV) and three positive integer k-point grid dimensions')
    files={s:f'{s}_{tag}.{suffix}' for s in symbols}
    if names!={'settings.param','castep_keywords.json',*files.values()}:raise ValueError('Bind exactly one named CASTEP potential for every declared element')
    return {'pspot':tag,'suffix':suffix,'xc_functional':xc,'cut_off_energy':cut,'kpts':grid,'pseudopotentials':{s:f"inputFold/{c['jobPrefix']}/{n}" for s,n in files.items()}}


def parameters(text, mode, *, generated=False):
    units={'elec_energy_tol':'ev','geom_energy_tol':'ev','geom_force_tol':'ev/ang','geom_stress_tol':'gpa','geom_disp_tol':'ang','smearing_width':'ev'}
    if generated:units['cut_off_energy']='ev'
    values={}
    for raw in text.splitlines():
        if 'ase_interface' in raw.lower():raise ValueError('ASE interface overrides cannot be imported from a CASTEP parameter file')
        line=re.split('[#!;]',raw,1)[0].strip()
        if not line:continue
        # Require the separator understood by the reviewed ASE read_freeform implementation.
        m=re.fullmatch(r'([a-zA-Z][a-zA-Z0-9_]*)\s*[:=]?\s+([^:=]+)',line)
        if not m:raise ValueError('Use one CASTEP setting per line: keyword: value')
        k=m[1].lower();v=m[2].lower().split()
        if k in values or not v or k.startswith('geom_') and mode!='relax':raise ValueError('Repeated or inapplicable CASTEP parameter: '+k)
        if k in units and len(v)<=2 and (len(v)==1 or v[1]==units[k]):
            x=float(v[0]);ok=math.isfinite(x) and x>0;value=x
        elif k in ('max_scf_cycles','geom_max_iter','iprint') and len(v)==1 and re.fullmatch('[0-9]{1,9}',v[0]):value=int(v[0]);ok=value>0 or k=='iprint'
        elif k=='calculate_stress':ok=v==['true'];value=True
        elif k=='geom_method':ok=v in (['bfgs'],['lbfgs']);value=v[0]
        elif generated and k=='task':ok=v==[TASK[mode].lower()];value=v[0]
        elif generated and k=='xc_functional':value=v[0].upper();ok=len(v)==1 and value in XC
        else:raise ValueError('Unsupported CASTEP parameter or unit: '+k)
        if not ok:raise ValueError('Invalid CASTEP setting: '+k)
        values[k]=value
    if values.get('calculate_stress') is not True:raise ValueError('Set calculate_stress: true; the pinned MAGUS worker requires six stress components')
    return values


def keyword_file(path):
    if path.resolve(strict=True)!=path or not path.is_file() or not 0<path.stat().st_size<=8<<20:raise ValueError('Bind the ASE keyword JSON for this CASTEP installation (at most 8 MiB)')
    d=json.loads(path.read_bytes());version=d.get('castep_version')
    if type(version) not in (float,int) or not math.isfinite(version) or version<=0:raise ValueError('Missing numerical CASTEP version in the ASE keyword dictionary')
    # Accept only the metadata ASE generates; no initial values, object attributes or executable extensions.
    for family in ('param','cell'):
        options=d.get(family)
        if not isinstance(options,dict) or not 0<len(options)<=4096:raise ValueError('Invalid CASTEP keyword family')
        for k,v in options.items():
            if not re.fullmatch('[a-z][a-z0-9_]{0,95}',k) or not isinstance(v,dict) or set(v)-{'keyword','level','option_type','docstring'} or v.get('keyword')!=k or not isinstance(v.get('option_type'),str) or not isinstance(v.get('level'),str) or not all(isinstance(x,str) for x in v.values()):raise ValueError('Invalid CASTEP keyword metadata')
    if not {'species_pot','external_pressure','lattice_cart','positions_abs','kpoint_mp_grid'}<=d['cell'].keys() or not {'task','xc_functional','cut_off_energy','calculate_stress'}<=d['param'].keys():raise ValueError('The dictionary does not describe the selected CASTEP inputs')
    return d


def inspect(root,plan,text):
    stage=root/'inputFold'/plan['stage'];d=keyword_file(stage/'castep_keywords.json');controls=parameters(text,plan['mode'])
    if not controls.keys()<=d['param'].keys():raise ValueError('The keyword dictionary lacks a requested CASTEP parameter')
    for n in plan['pseudopotentials'].values():
        p=root/n
        if p.resolve(strict=True)!=p or not p.is_file() or not 0<p.stat().st_size<=32<<20:raise ValueError('Missing, linked or oversized CASTEP pseudopotential: '+n)
    return {'param_controls':controls,'keyword_version':d['castep_version']}


def reported_potentials(path, expected):
    # Parse the CASTEP file directly; some ASE versions skip alternating rows in this section.
    seen=None;active=False;version=None
    with path.open(errors='replace') as f:
        for line in f:
            if version is None and (m:=re.search(r'\bCASTEP version\s*:?\s*(\d+(?:\.\d+)+)',line,re.I)):version=m[1]
            if 'Files used for pseudopotentials:' in line:seen={};active=True;continue
            if not active:continue
            words=line.split()
            if not words and not seen:continue
            if words and words[0] in expected:
                if len(words)!=2 or words[0] in seen:raise ValueError('Ambiguous species record in CASTEP output')
                seen[words[0]]=words[1]
            else:active=False
    if seen!=expected:raise ValueError('CASTEP output did not confirm the bound pseudopotential file for each element')
    return version


def order(target, raw):
    indices=defaultdict(deque)
    for i,s in enumerate(raw.get_chemical_symbols()):indices[s].append(i)
    try:result=[indices[s].popleft() for s in target.get_chemical_symbols()]
    except IndexError:raise ValueError('CASTEP output does not match the input species') from None
    if any(indices.values()):raise ValueError('Unexpected additional CASTEP atoms')
    return result


def geometry(a,raw,ids):
    import numpy as np
    x=a.get_scaled_positions(wrap=False)-raw.get_scaled_positions(wrap=False)[ids]
    return np.allclose(a.cell,raw.cell,rtol=1e-6,atol=2e-4) and np.all(np.abs(x-np.rint(x))<=2e-5)


def bounded(path):
    if path.resolve(strict=True)!=path or not path.is_file() or not 0<path.stat().st_size<=32<<20:raise ValueError('Missing, linked or oversized CASTEP frame output: '+path.name)
    return path


@contextmanager
def binding(root,plan,program,records):
    import ase.calculators.castep as ase_cast
    import magus.calculators.castep as native
    import numpy as np
    from ase.io import read
    if __package__:from .magus_external import digest
    else:from magus_external import digest
    stage=root/'inputFold'/plan['stage'];work=root/'calcFold'/plan['stage'];mode=plan['mode'];cls=native.CastepCalculator
    base=native.Castep;original_read=native.read;method='scf_serial' if mode=='scf' else 'relax_serial';state={}
    if base is not ase_cast.Castep or method in vars(cls):raise ValueError('Review the changed CASTEP serial adapter before use')
    d=keyword_file(stage/'castep_keywords.json')
    # Do not allow ASE to discover/generate keywords via command-line help or user caches.
    chosen_param={'task','cut_off_energy','xc_functional',*plan['param_controls']};chosen_cell={'lattice_cart','positions_abs','positions_frac','external_pressure','species_pot','kpoint_mp_grid'}
    keys=ase_cast.CastepKeywords(ase_cast.make_param_dict({k:d['param'][k] for k in chosen_param}),ase_cast.make_cell_dict({k:v for k,v in d['cell'].items() if k in chosen_cell}),[],[],d['castep_version'])
    expected_param={**plan['param_controls'],'task':TASK[mode].lower(),'xc_functional':plan['xc_functional'],'cut_off_energy':plan['cut_off_energy']}

    class Bound(base):
        def __init__(self,*,castep_command,castep_pp_path):
            if castep_command!=program or castep_pp_path!=str(stage):raise ValueError('Unexpected CASTEP environment')
            super().__init__(castep_command=program,castep_pp_path=str(stage),castep_keywords=keys)
            self._build_missing_pspots=False;self._copy_pspots=True;self._link_pspots=False;self._export_settings=False

        def calculate(self,*args,**kwargs):
            try:return super().calculate(*args,**kwargs)
            except Exception as exc:
                state['failure']=exc  # The pinned frame loop catches ASE failures and otherwise only returns an empty list.
                raise

        def run(self):
            folder=Path(self._directory);a=state['input'];wanted={s:Path(plan['pseudopotentials'][s]).name for s in set(a.get_chemical_symbols())}
            if folder!=state['folder']/'CASTEP' or self._seed!=SEED or self._calls or (folder/(SEED+'.castep')).exists():raise ValueError('Unexpected second CASTEP launch or stale seed output')
            from ase.io.castep import read_freeform
            with bounded(folder/(SEED+'.cell')).open() as f:card=read_freeform(f)
            sites=[line.split() for line in card['positions_abs'][0].splitlines() if line.strip()];cell=[[float(x) for x in row.split()] for row in card['lattice_cart'][0].splitlines() if row.strip()]
            if set(card)!={'species_pot','positions_abs','lattice_cart','kpoint_mp_grid','external_pressure'} or [s[0] for s in sites]!=a.get_chemical_symbols() or any(len(s)!=4 for s in sites) or not np.allclose([[float(x) for x in s[1:]] for s in sites],a.positions,rtol=0,atol=6e-7) or not np.allclose(cell,a.cell,rtol=0,atol=6e-7):raise ValueError('Generated CASTEP cell differs from the reviewed frame or adds unreviewed directives')
            pps=dict(row.split() for row in card['species_pot'][0].splitlines() if row.strip())
            if pps!=wanted or [int(x) for x in card['kpoint_mp_grid'][0].split()]!=plan['kpts']:raise ValueError('Effective species potentials or k-point mesh differ from the project')
            p=plan['pressure_GPa'];tensor=[float(x) for x in card['external_pressure'][0].split()]
            if tensor!=[p,0,0,p,0,p] or parameters(bounded(folder/(SEED+'.param')).read_text(),mode,generated=True)!=expected_param:raise ValueError('Effective CASTEP pressure or parameters differ from the reviewed settings')
            used={s:digest(folder/n) for s,n in pps.items()}
            if any(h!=digest(stage/pps[s]) for s,h in used.items()):raise ValueError('The CASTEP work copy differs from its frozen pseudopotential')
            self._calls+=1;state['used']=used
            subprocess.run([program,SEED],cwd=folder,stdin=subprocess.DEVNULL,check=True,env={**os.environ,'PSPOT_DIR':str(folder),'CASTEP_PP_PATH':str(folder)})
            if any(p.stat().st_size for p in folder.glob(SEED+'.*.err')):raise RuntimeError('CASTEP produced a nonempty error file')

        def read(self,filename):
            folder=state['folder']/'CASTEP';out=bounded(folder/(SEED+'.castep'));geom=folder/(SEED+'.geom')
            if Path(filename)!=out:raise ValueError('Unexpected CASTEP result path')
            input_atoms=state['input'];initial=state['initial'];state['version']=reported_potentials(out,{s:Path(plan['pseudopotentials'][s]).name for s in state['used']})
            raw=read(out,format='castep-castep',index=-1);ids=order(input_atoms,raw)
            if getattr(raw.calc,'_parameters_header',{}).get('task')!=TASK[mode]:raise ValueError('CASTEP output header does not confirm the requested calculation')
            # The pinned plugin reads .geom even for SinglePoint. Only the single-point case may use the actual .castep image instead.
            images=read(bounded(geom),format='castep-geom',index=':') if geom.exists() else []
            if not images and (geom.exists() or mode=='relax'):raise ValueError('CASTEP geometry optimization requires a nonempty native .geom trajectory')
            final=images[-1] if images else raw;final_ids=order(input_atoms,final)
            if images and not geometry(final,raw,order(final,raw)):raise ValueError('CASTEP .geom and .castep final geometries disagree')
            if mode=='scf' and not geometry(initial,raw,ids):raise ValueError('CASTEP single-point output changed the input geometry')
            super().read(filename)
            # Keep the original precision for SCF. For relaxation ASE can update only fractional positions in the input cell.
            cell,positions=(initial.cell,initial.positions) if mode=='scf' else (final.cell,final.positions[final_ids])
            for a in (input_atoms,self.atoms):a.set_cell(cell);a.set_positions(positions)
            state.update(raw=raw,ids=ids,images=images)

    def native_images(path,*,index,format):
        if path not in (SEED+'.geom','CASTEP/'+SEED+'.geom') or index!=':' or format!='castep-geom' or not state.get('raw') or Path.cwd()!=state['folder']:raise ValueError('Unexpected CASTEP geometry reader')
        return state['images'] or [state['raw']]

    def serial(calc,frames):
        if Path.cwd()!=work or Path(calc.input_dir)!=stage or calc.mode!='serial':raise ValueError('Unexpected native CASTEP stage')
        setup=dict(calc.castep_setup);setup.update(castep_command=program,castep_pp_path=str(stage))
        for k in ('cut_off_energy','xc_functional','kpts','pspot','suffix'):
            if k in setup and setup[k]!=plan[k]:raise ValueError('Native CASTEP setting differs from the reviewed job: '+k)
            setup[k]=plan[k]
        if setup['pressure']!=plan['pressure_GPa'] or 'scf' in setup:raise ValueError('Unexpected native CASTEP task or pressure')
        if mode=='scf':setup['scf']=True
        out=[]
        for i,a in enumerate(frames):
            folder=work/f'frame-{i:04d}';folder.mkdir();state.clear();state.update(folder=folder,input=a,initial=a.copy());shutil.copyfile(stage/'settings.param',folder/'settings.param');os.chdir(folder)
            try:
                result=native.calc_castep(setup,[a]);raw=state.get('raw')
                if 'failure' in state:raise RuntimeError(f'CASTEP frame {i+1}: {state["failure"]}') from state['failure']
                if len(result)!=1 or raw is None:raise ValueError('CASTEP did not return the requested frame')
                b=result[0];ids=state['ids'];images=state['images'];s=np.asarray(b.info['stress']);e=float(b.info['energy'])
                if not geometry(b,raw,ids) or not np.isclose(e,raw.get_potential_energy(),rtol=1e-10,atol=1e-9) or not np.allclose(b.info['forces'],raw.get_forces(apply_constraint=False)[ids],atol=1e-8,rtol=1e-9) or s.shape!=(6,) or not np.allclose(s,raw.get_stress(),rtol=1e-9,atol=1e-10):raise ValueError('Native CASTEP geometry, energy, force order or stress differs from its raw result')
                h=(e+s[:3].mean()*b.get_volume()/10)/len(b)
                if not np.isclose(h,b.info['enthalpy'],rtol=1e-10,atol=1e-10):raise ValueError('Native CASTEP enthalpy uses a different volume or stress convention')
                if not images:b.info.pop('relax_step',None)
                records.save(i,folder/'CASTEP',[SEED+ext for ext in ('.cell','.param','.castep',*(('.geom',) if images else ()))])
                records.frames[i]={'native_files':records.frames[i],'castep':{'program_version':state['version'],'keyword_version':plan['keyword_version'],'geometry_source':'geom' if images else 'castep','geom_images':len(images),'native_enthalpy_eV_atom':float(h),'stress_eV_A3':s.tolist(),'pseudopotentials':state['used']}}
                out.extend(result)
            finally:os.chdir(work)
        return out
    native.Castep=Bound;native.read=native_images;setattr(cls,method,serial)
    try:yield
    finally:native.Castep=base;native.read=original_read;delattr(cls,method)
