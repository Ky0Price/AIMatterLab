"""Archive native QE search generations separately and trace selected structures to PW output."""
import json
import math
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import numpy as np
from ase.build.tools import niggli_reduce
from ase.io import read
from ase.units import Bohr, GPa, Ry, create_units

if __package__:
    from . import magus_qe_relax as relax
else:
    import sys
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    import magus_qe_relax as relax
qe=relax.qe
REPORT='qe-search.json'
ARCHIVE='qe-search-files.zip'


def main():
    from magus.search.search import Magus
    native=Magus.set_current_pop
    def generation(search, population):
        # The native serial calculator restarts the frame index at zero on every call.
        if any(a.constraints or not a.pbc.all() for a in population):
            raise ValueError('The native PW writer requires unconstrained periodic search candidates')
        calculator=search.main_calculator;original=calculator.calc_dir
        stage=Path(original)/f'gen{search.curgen}';stage.mkdir(exist_ok=False)
        calculator.calc_dir=str(stage)
        try:return native(search,population)
        finally:calculator.calc_dir=original
    Magus.set_current_pop=generation
    try:relax.main()
    finally:Magus.set_current_pop=native


def match(a,b,tolerance):
    if list(a.numbers)!=list(b.numbers) or not np.allclose(a.cell,b.cell,rtol=0,atol=tolerance):return False
    delta=(a.positions-b.positions)@np.linalg.inv(b.cell.array);delta=(delta-np.rint(delta))@b.cell.array
    return np.max(abs(delta))<=tolerance


def same_candidate(saved,original):
    return (match(saved,original,1e-8) and all(np.array_equal(saved.info.get(k),original.info[k]) for k in ('energy','forces','stress','enthalpy')))


def observe(root,cfg):
    bound=qe.inputs(root,cfg,'relax',search=True);stage=bound['stage'];template=(root/'inputFold'/stage/'pw.relax').read_bytes();pressure=cfg['MainCalculator'].get('pressure',0.0)
    if type(pressure) not in (int,float) or not math.isfinite(pressure):raise ValueError('Invalid QE stage pressure')
    files={};all_raw={};previous_good=set();parent_pool=set();expected_best=[];generations=[];unit=create_units('2006');e_scale=Ry/unit['Ry'];l_scale=Bohr/unit['Bohr']
    def track(path):
        key=path.relative_to(root).as_posix();files[key]=qe.sha(path);return path
    def population(name):return read(track(root/'results'/name),index=':')
    def selected(name,allowed):
        ids=[]
        for a in population(name):
            ident=a.info['identity']
            if ident not in allowed or not same_candidate(a,all_raw[ident]):raise ValueError('Selected structure has no matching PW geometry and labels: '+name+' '+str(ident))
            ids.append(ident)
        return ids
    for gen in range(1,cfg['numGen']+1):
        folder=root/'calcFold'/stage/f'gen{gen}';init=population(f'init{gen}.traj');raw=population(f'raw{gen}.traj');kept={a.info['identity']:a for a in raw}
        if not init or not raw or len(kept)!=len(raw):raise ValueError('Empty or ambiguous QE population')
        for p in bound['potentials']:
            if qe.sha(folder/p['name'])!=p['sha256']:raise ValueError('A generation used different UPF bytes')
        rows=[];seen=set();checked=set()
        for i,a in enumerate(init):
            identity=a.info['identity'];parents=a.info.get('parents') or []
            if not isinstance(identity,str) or identity in seen or identity in all_raw or not isinstance(parents,list) or not set(parents)<=parent_pool:raise ValueError('Invalid or untraceable native candidate identity/parents')
            seen.add(identity);source=a.copy();niggli_reduce(source)
            inp=track(folder/f'input.{i:03d}');out=folder/f'output.{i:03d}';input_structure=read(inp,format='espresso-in')
            if not inp.read_bytes().startswith(template) or not match(source,input_structure,7e-5):raise ValueError('Candidate differs from the PW input in this generation')
            row={'id':identity,'index':i,'origin':a.info.get('origin'),'parents':parents,'input_sha256':files[inp.relative_to(root).as_posix()]}
            rows.append(row)
            if out.is_file() and out.stat().st_size:
                track(out);row['output_sha256']=files[out.relative_to(root).as_posix()]
            if identity not in kept:
                if out.with_suffix(out.suffix+'.stderr').is_file() and out.with_suffix(out.suffix+'.stderr').stat().st_size:track(out.with_suffix(out.suffix+'.stderr'))
                row['status']='not_returned';continue
            saved=kept[identity];text=out.read_text();final,cycles,steps,history,_=relax.records(text,source);images=read(out,index=':',format='espresso-out')
            if (not images or len(images)!=len(cycles) or not match(images[0],source,7e-5) or not match(images[-1],final,7e-5) or not match(final,saved,1e-8) or not all(np.array_equal(final.info[k],saved.info[k]) for k in ('energy','forces','stress'))):raise ValueError('Saved raw candidate does not match the final PW evaluation: '+identity)
            for image,(en,force,stress) in zip(images,history):
                if not (np.isclose(image.get_potential_energy()*e_scale,en,atol=1e-7,rtol=0) and np.allclose(image.get_forces()*e_scale/l_scale,force,atol=1e-7,rtol=0) and np.allclose(-image.get_stress()*e_scale/l_scale**3,stress,atol=1e-7,rtol=0)):raise ValueError('Independent PW labels disagree: '+identity)
            enthalpy=(final.info['energy']+pressure*GPa*saved.get_volume())/len(saved)
            if not math.isfinite(saved.info['enthalpy']) or abs(enthalpy-saved.info['enthalpy'])>5.0001e-7:raise ValueError('Search enthalpy differs from (E+PV)/N: '+identity)
            row.update(status='converged',ionic_evaluations=len(cycles),bfgs_steps=steps,energy_eV=final.info['energy'],enthalpy_eV_atom=saved.info['enthalpy'],max_force_eV_A=float(np.linalg.norm(final.info['forces'],axis=1).max()));checked.add(identity)
        if checked!=kept.keys():raise ValueError('Unmatched identities in raw search output')
        all_raw.update(kept);gen_ids=selected(f'gen{gen}.traj',checked);good=selected(f'good{gen}.traj',set(gen_ids)|previous_good);keep=selected(f'keep{gen}.traj',set(good));previous_good=set(good)
        document=json.loads(track(root/'results'/f'selection{gen}.json').read_bytes());events=document.get('events')
        if document.get('complete') is not True or document.get('generation')!=gen or document.get('final_stage')!='raw' or not isinstance(events,list):raise ValueError('Missing native search selection record')
        removed={e['identity'] for e in events if e['stage']=='gen' and e['reason'] in ('failed_check','duplicate')}
        if removed != checked-set(gen_ids) or any(e['reason']=='duplicate' and e.get('representative') not in all_raw for e in events):raise ValueError('Native selection events do not explain generation filtering')
        # set_good_pop may replace a current individual by an older representative before heredity.
        replacements={e['identity']:e['representative'] for e in events if e['stage']=='good' and e['reason']=='duplicate'}
        parent_pool=set(gen_ids)|set(keep)|{replacements[k] for k in gen_ids if k in replacements}
        # This route exposes the default enthalpy fitness only. All tied best individuals are retained.
        low=min(all_raw[k].info['enthalpy'] for k in good);expected_best.extend(k for k in good if all_raw[k].info['enthalpy']==low)
        generations.append({'generation':gen,'candidates':rows,'population':gen_ids,'good':good,'keep':keep,'events':events})
    best=selected('best.traj',all_raw);final_good=selected('good.traj',previous_good)
    if final_good!=generations[-1]['good'] or best!=expected_best:raise ValueError('Global search selections differ from generation records')
    report={'mode':'qe-search',**{k:v for k,v in bound.items() if k not in ('status','calculation')},'pressure_GPa':pressure,'config_sha256':qe.sha(root/'config.yaml'),'final_sha256':files[f"results/gen{cfg['numGen']}.traj"],'generations':generations,'best':best,'files':files}
    if __package__:from .magus_cpu_output import publish
    else:from magus_cpu_output import publish
    publish(root/REPORT,json.dumps(report,sort_keys=True,allow_nan=False).encode());return report


def archive(root,report):
    path=root/ARCHIVE;total=0
    import hashlib
    with ZipFile(path,'x',compression=ZIP_DEFLATED) as z:
        for name,digest in report['files'].items():
            src=root/name
            if not src.is_relative_to(root) or src.resolve(strict=True)!=src or not src.is_file():raise ValueError('Invalid QE search evidence path')
            total+=src.stat().st_size
            if total>128*1024*1024:raise ValueError('QE search evidence exceeds the collection budget')
            data=src.read_bytes()
            if hashlib.sha256(data).hexdigest()!=digest:raise ValueError('QE search evidence changed during collection')
            z.writestr(name,data)
    return path

if __name__=='__main__':main()
