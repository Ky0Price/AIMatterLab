"""Bind MAGUS KIMCalculator to an installed OpenKIM Portable Model, without a simulator or a download."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile

import numpy as np

REPORT='kim-results.json'
LOADED='kim-loaded.json'


def model_id(value):
    if not isinstance(value,str) or len(value)>220 or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]*__MO_[0-9]{12}_[0-9]{3}',value):
        raise ValueError('Select a versioned OpenKIM Portable Model ID (__MO_), not a path or a simulator model')
    return value


def digest(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()


def catalog(name,*,expected=None):
    import ase,kimpy
    from ase.calculators.kim import kim,kimmodel,kimpy_wrappers
    from magus.calculators import kim as native
    model_id(name);c=kimpy.collections.create();types=kimpy.collection_item_type
    def installed(item,k):
        try:
            effective,collection=c.get_item_library_file_name_and_collection(k,item);p=Path(effective).resolve(strict=True)
            system=Path(c.get_item_library_file_name_by_collection_and_type(kimpy.collection.system,k,item)).resolve(strict=True)
        except (RuntimeError,ValueError,OSError) as exc:raise ValueError('No installed KIM system collection item: '+item) from exc
        if p!=system or str(collection)!='system':raise ValueError('KIM item is shadowed or not installed in the environment system collection: '+item)
        return {'id':item,'path':str(p),'sha256':digest(p)}
    pm=installed(name,types.portableModel)
    if expected is not None and (pm!=expected['model'] or installed(expected['driver']['id'],types.modelDriver)!=expected['driver']):raise ValueError('System-collection model or driver changed before reading model metadata')
    n=c.cache_list_of_item_metadata_files(types.portableModel,name);meta=next((m[4] for m in (c.get_item_metadata_file(i) for i in range(n)) if m[0]=='kimspec.edn' and m[3]),'');m=re.search(r'^\s*"model-driver"\s+"([A-Za-z0-9_]+__MD_[0-9]{12}_[0-9]{3})"\s*$',meta,re.M)
    if not m:raise ValueError('This route requires a Portable Model with an identifiable installed model driver')
    drv=installed(m[1],types.modelDriver);api=sorted({p for p in mapped() if p.name.startswith('libkim-api.so.')});
    if len(api)!=1:raise ValueError('OpenKIM runtime library is missing or ambiguous')
    files={k:digest(p) for k,p in [('api',api[0]),('plugin',native.__file__),('ase_kim',kim.__file__),('ase_kimmodel',kimmodel.__file__),('ase_kimpy',kimpy_wrappers.__file__)]};files.update({p.name:digest(p) for p in sorted(Path(kimpy.__file__).parent.glob('*.so'))})
    return {'model':pm,'driver':drv,'api_version':c.get_project_name_and_sem_ver()[1],'api_path':str(api[0]),'kimpy':kimpy.__version__,'ase':ase.__version__,'implementation_sha256':hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()}


def mapped():
    return {Path(parts[5]) for row in Path('/proc/self/maps').read_text().splitlines() if len(parts:=row.split(maxsplit=5))==6 and parts[5].startswith('/')}


def inputs(root,cfg,parameters):
    from ase.io.trajectory import Trajectory
    calc=cfg['MainCalculator'];name=model_id(parameters.get('kim_model'));mode=parameters.get('mode','relax')
    variable=parameters.get('kim_variable_cell',False)
    if type(variable) is not bool or variable and mode!='relax':raise ValueError('Select relaxation to optimize the cell')
    if (calc.get('model')!=name or calc.get('calculator') not in ('kim','KIM') or not isinstance(calc.get('jobPrefix'),str) or calc.get('mode')!='serial' or mode not in ('scf','relax')):raise ValueError('Match MainCalculator.model to the selected KIM ID and use a single serial stage')
    if mode=='relax' and calc.get('relaxLattice',True) is not variable:raise ValueError('Match MainCalculator.relaxLattice to the selected fixed-cell or variable-cell relaxation')
    if variable:
        if __package__:from .magus_kim_cell import settings
        else:from magus_kim_cell import settings
        settings(calc)
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=1000 or any(a.constraints or not a.pbc.all() or not 0<len(a)<=256 or a.cell.rank!=3 or not np.isfinite(a.cell).all() or not np.isfinite(a.positions).all() for a in frames):raise ValueError('Use finite unconstrained three-dimensional periodic structures for KIM stress')
        elements=sorted({s for a in frames for s in a.get_chemical_symbols()})
    return name,elements


def main(name,variable):
    from magus.calculators.kim import KIMCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    from magus_cpu_output import publish
    from ase.calculators.kim.kimmodel import KIMModelCalculator
    root=Path.cwd();cfg=mapping(root/'config.yaml',None);mode=sys.argv[sys.argv.index('--mode')+1] if '--mode' in sys.argv else sys.argv[sys.argv.index('-m')+1] if '-m' in sys.argv else 'relax';_,ele=inputs(root,cfg,{'kim_model':name,'mode':mode,'kim_variable_cell':variable});rt=catalog(name);orig_scf=KIMCalculator.scf_;orig_relax=KIMCalculator.relax_;records=[]
    def batch(calc,frames,*args,**kw):
        ase_calc=calc.scf_calc if mode=='scf' else calc.relax_calc
        if not isinstance(ase_calc,KIMModelCalculator) or ase_calc.model_name!=name or Path(rt['driver']['path']) not in mapped():raise ValueError('Native KIM calculator did not load the reviewed model and driver')
        supported,_=ase_calc._kim_model.get_model_supported_species_and_codes()
        if set(ele)-set(supported):raise ValueError('Elements not supported by '+name)
        records.append({'runtime':rt,'supported':list(supported),'influence_distance_A':float(ase_calc._kim_model.get_influence_distance()),'calculator_class':type(calc).__name__,'ase_class':type(ase_calc).__name__,'mode':mode})
        if variable:
            from magus_kim_cell import instrument
            observations=[];records[-1].update(variable_cell=True,optimizations=observations);calc.optimizer=instrument(calc.optimizer,observations)
        out=[]
        for i,source in enumerate(frames):
            a=source.copy()
            for k in ('energy','forces','stress','enthalpy'):a.info.pop(k,None)
            one=orig_scf(calc,[a]) if mode=='scf' else orig_relax(calc,[a],logfile=f'frame-{i:04d}.log',trajname=f'frame-{i:04d}.traj')
            if len(one)!=1 or not all(k in one[0].info for k in ('energy','forces','stress','enthalpy')):raise ValueError('Incomplete native KIM labels for frame '+str(i))
            if variable and len(observations)!=i+1:raise ValueError('Missing native KIM cell optimizer observation')
            out.extend(one)
        return out
    if mode=='scf':KIMCalculator.scf_=batch
    else:KIMCalculator.relax_=batch
    try:native()
    finally:KIMCalculator.scf_=orig_scf;KIMCalculator.relax_=orig_relax
    if len(records)!=1 or catalog(name)!=rt:raise ValueError('Different KIM model or driver at batch completion')
    publish(root/LOADED,json.dumps(records[0],sort_keys=True,allow_nan=False).encode())


def observe(root,cfg,params):
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    if __package__:from .magus_cpu_output import publish,identity
    else:from magus_cpu_output import publish,identity
    calc=cfg['MainCalculator'];name,_=inputs(root,cfg,params);loaded=json.loads((root/LOADED).read_bytes());mode=params.get('mode','relax');p=calc.get('pressure',params.get('pressure',0));eps=calc.get('eps',.05);limit=calc.get('maxStep',100);rows=[];files={}
    variable=params.get('kim_variable_cell',False);records=loaded.pop('optimizations',[])
    if variable:
        if __package__:from .magus_kim_cell import checked_history
        else:from magus_kim_cell import checked_history
    if bool(loaded.get('variable_cell'))!=variable or loaded['mode']!=mode or loaded['runtime']!=catalog(name):raise ValueError('KIM model or calculation mode changed')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        if len(before)!=len(after) or variable and len(records)!=len(before):raise ValueError('Incomplete KIM batch')
        for i,(a,b) in enumerate(zip(before,after)):
            if not all(np.array_equal(x,y) for x,y in [(a.numbers,b.numbers),(a.pbc,b.pbc)]) or not variable and not np.array_equal(a.cell.array,b.cell.array) or mode=='scf' and not np.array_equal(a.positions,b.positions):raise ValueError('KIM frame or fixed geometry changed')
            e=float(b.info['energy']);h=float(b.info['enthalpy']);f=np.asarray(b.info['forces']);s=np.asarray(b.info['stress']);ref=(e+p*GPa*b.get_volume())/len(b)
            if f.shape!=(len(b),3) or s.shape!=(6,) or not np.isfinite(f).all() or not np.isfinite(s).all() or not np.isfinite([e,h,ref]).all() or abs(ref-h)>1e-8:raise ValueError('Invalid KIM single-point labels or enthalpy')
            fmax=float(np.linalg.norm(f,axis=1).max());row={'frame':i,'formula':b.get_chemical_formula(),'energy_eV':e,'enthalpy_eV_atom':h,'max_force_eV_A':fmax,'stress_eV_A3':s.tolist()}
            if mode=='relax':
                stem=f'calcFold/{calc["jobPrefix"]}/frame-{i:04d}';files.update({stem+ext:identity(root/(stem+ext),root) for ext in ('.log','.traj')})
                with Trajectory(root/(stem+'.traj')) as traj:
                    if variable:
                        row.update(checked_history(traj,records[i],a,b,p,eps,limit));rows.append(row);continue
                    last=traj[-1];delta=(last.get_scaled_positions(wrap=False)-b.get_scaled_positions(wrap=False));steps=len(traj)-1
                    if (not np.array_equal(traj[0].positions,a.positions) or not all(np.array_equal(im.cell.array,a.cell.array) and np.array_equal(im.numbers,a.numbers) for im in traj) or not np.allclose((delta-np.rint(delta))@a.cell.array,0,atol=1e-8) or abs(last.get_potential_energy()-e)>1e-8 or not np.allclose(last.get_forces(),f,atol=1e-8,rtol=0) or not np.allclose(last.get_stress(),s,atol=1e-9,rtol=0) or not 0<=steps<=limit or fmax>=eps and steps!=limit):raise ValueError('KIM optimization history does not match the returned endpoint')
                row.update(steps=steps,max_steps=limit,force_threshold_eV_A=eps,converged=fmax<eps)
            rows.append(row)
    q={**loaded,'calculator':calc['calculator'],'pressure_GPa':p,'frames':rows,'files':files,'config_sha256':digest(root/'config.yaml'),'input_sha256':digest(root/'structures.traj'),'output_sha256':digest(root/'out.traj')};publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent));name=model_id(sys.argv.pop(1))
    if sys.argv[1:]==['identity']:
        with tempfile.TemporaryDirectory() as d:
            old=Path.cwd();os.chdir(d);os.environ['HOME']=d
            try:print(json.dumps(catalog(name),sort_keys=True))
            finally:os.chdir(old)
    else:
        variable=sys.argv[1:2]==['--observe-cell']
        if variable:sys.argv.pop(1)
        main(name,variable)
