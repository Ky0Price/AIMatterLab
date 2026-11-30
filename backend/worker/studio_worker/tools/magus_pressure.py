"""Observe native pressure resolution and single-point enthalpy without changing the scientific configuration."""
import hashlib
import json
import math
from pathlib import Path
import re
import sys

import numpy as np

TRACE = 'pressure-loaded.json'
REPORT = 'pressure-results.json'


def source_chain(config, parameters, template):
    calc = config['MainCalculator']
    rows = [{'source':'default','pressure_GPa':0.0}]
    for name, data in [('config', config), ('cli', parameters), ('stage', calc), ('emt_template', template if calc['calculator']=='emt' else {})]:
        if 'pressure' not in data:
            continue
        value = data['pressure']
        if type(value) not in (int,float) or not math.isfinite(value) or (name=='cli' and type(value) is not int):
            raise ValueError('Use a finite pressure in GPa; the fixed native --pressure takes an integer')
        rows.append({'source':name,'pressure_GPa':value})
    return rows


def inputs(root, config, parameters):
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    calc=config.get('MainCalculator')
    if (parameters.get('pressure_report') is not True or parameters.get('mode')!='scf' or set(parameters)-{'pressure_report','mode','pressure'} or not isinstance(calc,dict) or calc.get('calculator') not in ('emt','lj') or calc.get('mode')!='serial' or set(calc)-{'calculator','jobPrefix','mode','pressure'} or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,63}',str(calc.get('jobPrefix','')))):
        raise ValueError('Select a single serial EMT or Lennard-Jones pressure report in SCF mode')
    model=calc['calculator'];template='inputFold/'+calc['jobPrefix']+'/'+model+'.yaml';fields={'pressure'} if model=='emt' else {'sigma','epsilon','rc','ro','smooth'}
    values=mapping(root/template,fields);chain=source_chain(config,parameters,values)
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=256:raise ValueError('Use one to 256 frames in a pressure report')
        for a in frames:
            if not 1<=len(a)<=256 or a.constraints or not a.pbc.all() or a.cell.rank!=3 or not np.isfinite(a.positions).all() or not np.isfinite(a.cell.array).all() or not a.get_volume()>0:raise ValueError('Use finite, unconstrained periodic cells to compare PV and enthalpy')
    return {'calculator':model,'stage':calc['jobPrefix'],'template':template,'chain':chain,'source':chain[-1]['source'],'pressure_GPa':chain[-1]['pressure_GPa']}


def main():
    from magus.calculators.base import ASECalculator
    from magus.calculators.emt import EMTCalculator
    from magus.calculators.lj import LJCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    from magus_cpu_output import publish
    root=Path.cwd();params={'mode':'scf','pressure_report':True};args=sys.argv[1:]
    if '--pressure' in args:params['pressure']=int(args[args.index('--pressure')+1])
    q=inputs(root,mapping(root/'config.yaml',None),params);base=ASECalculator.scf_;calls=[]
    def observed(calc,frames):
        expected=EMTCalculator if q['calculator']=='emt' else LJCalculator
        if type(calc) is not expected or calc.pressure!=q['pressure_GPa']:raise ValueError('Pressure in the actual native calculator differs from the reviewed sources')
        clean=[]
        for a in frames:
            b=a.copy();b.calc=None
            for key in ('energy','forces','stress','enthalpy'):b.info.pop(key,None)
            clean.append(b)
        results=base(calc,clean)
        if len(results)!=len(frames) or any(not all(k in b.info for k in ('energy','forces','stress','enthalpy')) for b in results):raise ValueError('Native single point did not return complete new labels')
        calls.append({'class':type(calc).__name__,'pressure_GPa':float(calc.pressure),'frames':len(results)});return results
    ASECalculator.scf_=observed
    try:native()
    finally:ASECalculator.scf_=base
    if len(calls)!=1:raise ValueError('Expected exactly one single-point batch from the native calculator')
    publish(root/TRACE,json.dumps(calls[0],allow_nan=False).encode())


def observe(root,config,parameters):
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    from magus_cpu_output import identity,publish
    q=inputs(root,config,parameters);trace=json.loads((root/TRACE).read_bytes());rows=[]
    if trace['class']!=('EMTCalculator' if q['calculator']=='emt' else 'LJCalculator') or trace['pressure_GPa']!=q['pressure_GPa']:raise ValueError('Native pressure did not match its input chain')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        for i,(a,b) in enumerate(zip(before,after,strict=True)):
            if any(not np.array_equal(x,y) for x,y in ((a.numbers,b.numbers),(a.positions,b.positions),(a.cell.array,b.cell.array),(a.pbc,b.pbc))):raise ValueError('Single-point batch changed the starting structure')
            e=float(b.info['energy']);h=float(b.info['enthalpy']);volume=a.get_volume();work=q['pressure_GPa']*GPa*volume;forces=np.asarray(b.info['forces']);stress=np.asarray(b.info['stress']);n=len(a)
            if forces.shape!=(n,3) or stress.shape!=(6,) or not all(np.isfinite(v).all() for v in ([e,h,work,volume],forces,stress)) or not math.isclose((e+work)/n,h,rel_tol=1e-12,abs_tol=1e-10):raise ValueError('Native enthalpy differs from (E+PV)/N at the observed pressure')
            rows.append({'frame':i,'formula':a.get_chemical_formula(),'natoms':n,'volume_A3':volume,'energy_eV':e,'pv_eV':work,'enthalpy_eV_atom':h,'internal_pressure_GPa':float(-stress[:3].mean()/GPa)})
    if len(rows)!=trace['frames']:raise ValueError('Pressure batch count differs')
    files={n:identity(root/n,root)['sha256'] for n in ('config.yaml','structures.traj',q['template'],'out.traj',TRACE)}
    q.update(mode='pressure-scf',observed=trace,frames=rows,files=files);publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent));main()
