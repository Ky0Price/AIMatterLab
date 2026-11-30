"""Run a local AIMatterLab GPU search using both registered PWscf and GPUMD, with real prior QE seed labels."""
import argparse
import json
import shutil
import sys
import time
from pathlib import Path

import yaml
from ase.io import read
from pynep.io import dump_nep

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools import magus_qe as qe
from studio_worker.tools.magus_qe_training import training_copy


def run(o):
    w=o.output/'inputs';w.mkdir();source=o.seed_run;receipt=json.loads((source/'qe-search.json').read_bytes());cfg=yaml.safe_load((source/'config.yaml').read_bytes());stage=receipt['stage'];folder=source/'inputFold'/stage
    assert qe.sha(o.pw)==receipt['program_sha256'];assert qe.sha(folder/'species.UPF')==receipt['potentials'][0]['sha256'];shutil.copyfile(folder/'species.UPF',w/'species.UPF')
    template=(folder/'pw.relax').read_text().replace("'relax'","'scf'");template='\n'.join(line for line in template.splitlines() if 'nstep=' not in line)+'\n';(w/'pw.scf').write_text(template)
    p=source/'results/raw1.traj';assert qe.sha(p)==receipt['files']['results/raw1.traj'];frames=read(p,':');dump_nep(str(w/'train.xyz'),[training_copy(a) for a in frames]);atomic_json(o.output/'seed-provenance.json',{'source':str(source),'report_sha256':qe.sha(source/'qe-search.json'),'selected':[(a.info['identity'],a.info['energy']) for a in frames],'train_sha256':qe.sha(w/'train.xyz')})
    cfg.update(poolSize=3,DFTScf=True,initNum=3,minNum=2,MLCalculator={'calculator':'nep','jobPrefix':'ML','mode':'serial','initTimes':1,'generation':100,'neuron':8,'cutoff':[4,3],'relaxLattice':False,'maxStep':2,'maxMove':.05})
    if o.relax:
        cfg['DFTScf']=False;cfg['DFTRelax']=True;shutil.copyfile(folder/'pw.relax',w/'pw.relax')
    (w/'config.yaml').write_text(yaml.safe_dump(cfg));svc=Service(o.output/'worker',schedule=False)
    try:
        decl=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'PWscf + GPUMD NEP','source_root':str(o.repo.resolve()),'python':sys.executable,'pw':str(o.pw),'trainer':str(o.trainer),'magus_source':{k:decl[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'qet','name':'QE reference training','policy':{'engines':['magus.search'],'environments':[env],'input_roots':[str(w)],'gpus':[0],'max_seconds':180}})
        files={n:str(w/Path(n).name) for n in ('config.yaml','inputFold/QE/pw.scf','inputFold/QE/species.UPF','inputFold/ML/train.xyz')};spec={'engine':'magus.search','gpu':0,'max_seconds':180,'idempotency_key':'qet-science','project_id':'qet','environment_id':env,'parameters':{'use_ml':True,'train_nep':True},'inputs':files}
        if o.relax:files['inputFold/QE/pw.relax']=str(w/'pw.relax')
        draft=svc.prepare(spec);rid=draft['id'];atomic_json(o.output/'draft.json',draft);ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+195
        while time.monotonic()<deadline:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('succeeded','failed','cancelled'):break
            time.sleep(.25)
        atomic_json(o.output/'ended.json',r);assert r['status']=='succeeded',(r.get('error'),r.get('exit'),r.get('output_validation'));q=r['output_validation']['qe_training'];assert len(q['rounds'])==3 and q['rounds'][2]['used_model_sha256']==q['rounds'][1]['model_sha256'] and len({i['model_sha256'] for i in q['rounds']})==3 and q['rounds'][1]['added'],q
        if o.relax:
            assert [g['reference_mode'] for g in q['rounds']]==['scf','relax','relax'] and all(any(a['added'] and a['max_displacement_A']>.01 and a['bfgs_steps']>0 for a in g['references']) for g in q['rounds'][1:]),q
        collected=svc.collect(rid,['qe-training.json','results/gen2.traj','mlFold/ML/nep.txt','mlFold/ML/train.xyz']);atomic_json(o.output/'report.json',{'draft':draft,'ended':r,'qe_training':q,'collected':collected});print(rid,[(row['returned'],len(row['added']),row['dataset_frames'],row['model_sha256'][:12]) for row in q['rounds']]);
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--relax',action='store_true')
    for name in ('declaration','pw','repo','trainer','seed-run'):p.add_argument('--'+name,required=True,type=Path)
    o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
