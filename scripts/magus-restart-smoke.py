"""Real interrupted MAGUS search and independent native restart in a disposable local Worker."""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.infrastructure.util import atomic_json
from studio_worker.transport.routes import dispatch


def run(args):
    import numpy as np
    import yaml
    from ase.io import read
    from ase.calculators.emt import EMT
    root=args.output.resolve();root.mkdir(parents=True,exist_ok=False);inputs=root/'inputs';inputs.mkdir()
    source=json.loads(args.declaration.read_text(encoding='utf-8-sig'));binding={k:source[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}
    service=Service(root/'worker',schedule=False);report={'status':'failed','scope':'Native search restart; local registered environment; no scheduler','source_commit':binding['source_commit']}
    post=lambda route,data:dispatch(service,'POST',route,data)
    sha=lambda path:hashlib.sha256(path.read_bytes()).hexdigest()
    def tree(d):return {str(p.relative_to(d)):sha(p) for p in d.rglob('*') if p.is_file()}
    active=None
    try:
        reg=dispatch(service,'POST','/api/tool-magus/environment',{'name':'Native restart','source_root':str(args.repo.resolve()),'python':sys.executable,'magus_source':binding},admin=True);env=reg['environment_id'];service.register_project({'id':'restart','name':'Interrupted search','policy':{'input_roots':[str(inputs)],'environments':[env],'engines':['magus.search'],'max_seconds':180}})
        calc={'calculator':'emt','jobPrefix':'EMT','mode':'serial','relaxLattice':False,'maxStep':3,'eps':1e-6,'maxMove':0.03}
        config={'symbols':['Al'],'formulaType':'fix','formula':[1],'min_n_atoms':4,'max_n_atoms':4,'structureType':'bulk','dRatio':0.6,'volRatio':3,'spacegroup':[1],'initSize':8,'popSize':8,'numGen':3,'saveGood':2,'MainCalculator':calc}
        files={'config.yaml':inputs/'config.yaml','inputFold/EMT/emt.yaml':inputs/'emt.yaml','formula-pool.txt':inputs/'pool.txt'}
        files['config.yaml'].write_text(yaml.safe_dump(config));files['inputFold/EMT/emt.yaml'].write_text('{}\n');files['formula-pool.txt'].write_text('4\n')
        if args.model:
            # Use the real existing carbon model in both stages. No active training.
            config.update(symbols=['C'],MainCalculator={**calc,'calculator':'nep-noselect','jobPrefix':'NEP'},MLCalculator={**calc,'calculator':'nep-noselect','jobPrefix':'ML'},DFTScf=False,DFTRelax=False,SelectDFTScf=False)
            files['config.yaml'].write_text(yaml.safe_dump(config));files.pop('inputFold/EMT/emt.yaml');(inputs/'nep.txt').write_bytes(args.model.read_bytes());files.update({f'inputFold/{p}/nep.txt':inputs/'nep.txt' for p in ('NEP','ML')})
        spec={'project_id':'restart','environment_id':env,'engine':'magus.search','gpu':0,'max_seconds':180,'inputs':{k:str(v) for k,v in files.items()},'parameters':{'use_ml':True} if args.model else {},'idempotency_key':'original'}
        parent=post('/api/runs/prepare',{'spec':spec});pid=parent['id'];report['parent_id']=pid;parent=service.validate(pid);assert parent['status']=='ready',parent['validation'];post('/api/run/submit',{'run_id':pid});active=pid;service.tick();folder=Path(parent['directory'])/'results';deadline=time.monotonic()+120;cancelled=False
        while time.monotonic()<deadline:
            log=folder/'log.txt'
            if log.is_file() and b'Generation 2' in (data:=log.read_bytes()) and b'volRatio' in data[data.rfind(b'Generation 2'):]:
                service.cancel(pid);cancelled=True;break
            if (Path(parent['directory'])/'exit.json').exists():break
            time.sleep(.012)
        def terminal(identifier):
            deadline=time.monotonic()+185
            while time.monotonic()<deadline:
                service.tick();r=service.store.run(identifier)
                if r['status'] in ('succeeded','failed','cancelled'):return r
                time.sleep(.1)
            raise TimeoutError('Local acceptance exceeded recorded time bound')
        parent=terminal(pid);active=None;report['parent_status']=parent['status'];assert cancelled and parent['status']=='cancelled',parent.get('exit');before=tree(folder)
        payload={'run_id':pid,'parameters':{'idempotency_key':'recover-original'}};child=post('/api/run/resume',payload);cid=child['id'];report['child_id']=cid;checkpoint=child['magus_restart'];assert checkpoint['generation']==2 and child['status']=='draft' and child['command'][-1]=='--restart';assert post('/api/run/resume',payload)['id']==cid;atomic_json(root/'child-draft.json',child);atomic_json(root/'parent-cancelled.json',parent)
        new=Path(child['directory']);immutable=new/'simulation';assert all(sha(immutable/name)==before[name]==value for name,value in checkpoint['files'].items());assert not (new/'results/results/selection2.json').exists()
        child=service.validate(cid);assert child['status']=='ready',child['validation'];pre=child['validation']['restart_preflight'];assert pre['status']=='passed' and pre['generation']==2 and all(pre['populations'].values()),pre;post('/api/run/submit',{'run_id':cid});assert post('/api/run/submit',{'run_id':cid})['id']==cid;active=cid;child=terminal(cid);active=None;assert child['status']=='succeeded',child.get('output_validation') or child.get('exit');after=tree(folder);assert before==after
        output=new/'results';check=child['output_validation'];assert (check['restart']['from_generation'],check['restart']['last_generation'])==(2,3);assert (output/'results/gen1.traj').read_bytes()==(folder/'results/gen1.traj').read_bytes();rows=[]
        if args.model:
            from pynep.calculate import NEP
            calculator=NEP(str(args.model))
        else:calculator=EMT()
        for gen in (2,3):
            frames=read(output/f'results/gen{gen}.traj',':');assert frames;errors=[]
            for a in frames:
                e=a.info['energy'];forces=a.info['forces'];a.calc=calculator;delta=abs(e-a.get_potential_energy());fd=np.max(np.abs(forces-a.get_forces()));assert delta<1e-6 and fd<1e-5,(delta,fd);errors.append((delta,float(fd)))
            rows.append({'generation':gen,'frames':len(frames),'max_energy_error_eV':max(x[0] for x in errors),'max_force_error_eV_per_A':max(x[1] for x in errors)})
        collect=service.collect(cid,['results/gen1.traj','results/gen2.traj','results/gen3.traj','results/search_formula_pool.json','log.txt']);assert sum(1 for p in collect['artifacts'] if p.get('sha256'))==5
        report.update(status='passed',child_status=child['status'],checkpoint=checkpoint,restart=check['restart'],rows=rows,parent_files_unchanged=len(before),params=spec['parameters'],validation=child['validation'],command=child['command'],parent_exit=parent['exit'],child_exit=child['exit'],outputs=check['artifacts']);print(json.dumps(rows),flush=True)
    finally:
        if active:service.cancel(active)
        atomic_json(root/'report.json',report);service.close();service.store.db.close()


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('output',type=Path);p.add_argument('--declaration',type=Path,required=True);p.add_argument('--repo',type=Path,required=True);p.add_argument('--model',type=Path);run(p.parse_args())
