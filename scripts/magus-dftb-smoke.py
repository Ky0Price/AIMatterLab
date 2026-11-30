"""Real Worker jobs, ordered SKF files and independent energy differences from the DFTB+ executable."""
import argparse,json,os,shutil,subprocess,sys,tempfile,time
from pathlib import Path
from hashlib import sha256
import numpy as np
import yaml
from ase.build import bulk,molecule
from ase.io import read,write
from ase.units import Hartree
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def energy(d,exe,a,mesh,model):
    # Independently emit the GEN coordinates and Hamiltonian; do not call ASE or MAGUS calculators.
    symbols=a.get_chemical_symbols();types=sorted(set(symbols));coords=[f'{len(a)} S',' '.join(types)]
    for i,(s,pos) in enumerate(zip(symbols,a.positions)):coords.append(f'{i+1} {types.index(s)+1} '+' '.join(format(x,'.15g') for x in pos))
    coords+=['0 0 0',*[' '.join(format(x,'.15g') for x in row) for row in a.cell.array]];(d/'geo.gen').write_text('\n'.join(coords)+'\n')
    basis='\n'.join(f' {s} = "'+('s' if s=='H' else 'p')+'"' for s in types);k='\n'.join(' '.join(str(v if i==j else 0) for j in range(3)) for i,v in enumerate(mesh));offset=' '.join('0.5' if v%2==0 else '0.0' for v in mesh)
    (d/'dftb_in.hsd').write_text(f'''Geometry = GenFormat {{
 <<< "geo.gen"
}}
Hamiltonian = DFTB {{
 SCC = Yes
 Differentiation = FiniteDiff {{ Delta = 0.001 }}
 SCCTolerance = 1.0e-10
 MaxSCCIterations = 150
 MaxAngularMomentum = {{
{basis}
 }}
 SlaterKosterFiles = Type2FileNames {{
 Prefix = "{model}/"
 Separator = "-"
 Suffix = ".skf"
 }}
 KPointsAndWeights = SupercellFolding {{
{k}
{offset}
 }}
}}
Options {{ WriteResultsTag = Yes }}
ParserOptions {{ ParserVersion = 14 }}
''');res=subprocess.run([exe],cwd=d,env={**os.environ,'OMP_NUM_THREADS':'1'},capture_output=True,text=True,timeout=15);assert res.returncode==0,res.stdout[-1200:];assert 'SCC converged' in (d/'detailed.out').read_text();tag=(d/'results.tag').read_text().splitlines();return float(tag[next(i for i,s in enumerate(tag) if s.startswith('total_energy'))+1])*Hartree

def verify(a,b,mesh,exe,model):
    with tempfile.TemporaryDirectory(prefix='dftb-FD-') as tmp:
        d=Path(tmp);step=2e-4;f=np.empty((len(a),3));s=[];val=lambda g:energy(d,exe,g,mesh,model);e=val(a)
        for i,j in np.ndindex(f.shape):
            x=a.copy();y=a.copy();x.positions[i,j]+=step;y.positions[i,j]-=step;f[i,j]=-(val(x)-val(y))/(2*step)
        for i,j in ((0,0),(1,1),(2,2),(1,2),(0,2),(0,1)):
            delta=np.zeros((3,3));delta[i,j]=delta[j,i]=step if i==j else step/2;x=a.copy();y=a.copy();x.set_cell(a.cell.array@(np.eye(3)+delta),scale_atoms=True);y.set_cell(a.cell.array@(np.eye(3)-delta),scale_atoms=True);s.append((val(x)-val(y))/(2*step*a.get_volume()))
    err=[abs(e-b.info['energy']),float(abs(f-b.info['forces']).max()),float(abs(np.array(s)-b.info['stress']).max())];return err

def main(o):
    w=o.out/'project-inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);report={};negative={};src=json.loads((o.assets/'source.json').read_bytes());exe=src['exe'];model=w/'sk';model.mkdir()
    for n,h in src['skfiles'].items():shutil.copyfile(o.assets/n,model/n);assert sha256((model/n).read_bytes()).hexdigest()==h
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'DFTB+ / SCC','python':sys.executable,'source_root':str(o.repo),'dftb':exe,'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'carbon','name':'SCC tight binding','policy':{'engines':['magus.calculate'],'environments':[env],'max_seconds':90,'input_roots':[str(w)]}});base={'project_id':'carbon','environment_id':env,'engine':'magus.calculate','gpu':0,'max_seconds':90,'parameters':{'mode':'scf'}}
        a=molecule('CH4');a.center(vacuum=5);a.pbc=True;b=a.copy();b.positions[1,0]+=.043;c=b[[3,2,0,4,1]];c.translate([.3,-.15,.1]);diamond=bulk('C','diamond',a=3.56);strained=diamond.copy();strained.set_cell(diamond.cell.array@np.array([[1.03,.018,-.012],[.018,.99,.005],[-.012,.005,1.01]]),scale_atoms=True);strained.positions[1]+=[.023,-.012,.035]
        for key,frames,syms,mesh in [('methane',[a,b,c],['H','C'],[1,1,1]),('diamond',[diamond,strained],['C'],[3,3,3])]:
            d=o.out/key;d.mkdir();cfg={'symbols':syms,'formula':[4,1] if len(syms)==2 else [1],'MainCalculator':{'calculator':'dftb','jobPrefix':'TB','mode':'serial','pressure':2.5}};settings={'kpts':mesh,'Hamiltonian_SCC':'Yes','Hamiltonian_SCCTolerance':1.e-10,'Hamiltonian_MaxSCCIterations':150,'ParserOptions_ParserVersion':14,'Analysis_':'','Analysis_PrintForces':'Yes','Hamiltonian_Differentiation_':'FiniteDiff','Hamiltonian_Differentiation_Delta':0.001,**{'Hamiltonian_MaxAngularMomentum_'+s:('s' if s=='H' else 'p') for s in syms}};deck=w/(key+'-dftb.yaml');deck.write_text(yaml.safe_dump(settings));conf=w/(key+'-config.yaml');conf.write_text(yaml.safe_dump(cfg));traj=w/(key+'.traj');write(traj,frames);ins={'config.yaml':str(conf),'structures.traj':str(traj),'inputFold/TB/dftb.yaml':str(deck),**{f'inputFold/TB/{x}-{y}.skf':str(model/f'{x}-{y}.skf') for x in syms for y in syms}};spec={**base,'inputs':ins,'idempotency_key':key};rid=svc.prepare(spec)['id'];r=svc.validate(rid);atomic_json(d/'draft.json',r);assert r['status']=='ready',r['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+100
            while time.monotonic()<end:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.15)
            atomic_json(d/'run.json',r);assert r['status']=='succeeded',(rid,r.get('error'),r.get('output_validation'));q=r['output_validation']['dftb'];required=[*ins,'out.traj','dftb-results.json','dftb-loaded.json',*q['files']];coll=svc.collect(rid,required);tree=Path(r['directory'])/'results';checked={t['name']:t['sha256'] for t in coll['artifacts'] if t['hash_status']=='snapshot'};assert set(required)==set(checked) and all(sha256((tree/n).read_bytes()).hexdigest()==h for n,h in checked.items());atomic_json(d/'collection.json',coll);out=read(tree/'out.traj',':');assert len(out)==len(frames) and q['version']=='24.1';errors=[]
            for g,t in zip(read(tree/'structures.traj',':'),out,strict=True):errors.append(verify(g,t,mesh,exe,tree/'inputFold/TB'))
            if key=='methane':
                assert abs(q['frames'][1]['energy_eV']-q['frames'][2]['energy_eV'])<1e-7 and np.allclose(np.array(q['frames'][1]['charges_e'])[[3,2,0,4,1]],q['frames'][2]['charges_e'],atol=5e-6)
            err=np.max(errors,axis=0);rec={'id':rid,'assets':len(required),'mesh':mesh,'frames':q['frames'],'max_E_F_stress_errors':err.tolist(),'frame_errors':errors};atomic_json(d/'checks.json',rec);assert all(err<[2e-7,2e-4,2e-5]),errors;report[key]=rec;print(key,rid,err.tolist(),flush=True)
        for key in ('missing-pair','template-command'):
            spec2={**base,'inputs':dict(ins),'idempotency_key':key}
            if key=='missing-pair':spec2['inputs'].pop('inputFold/TB/C-C.skf')
            else:p=w/'invalid.yaml';p.write_text(yaml.safe_dump({**settings,'command':'unreviewed'}));spec2['inputs']['inputFold/TB/dftb.yaml']=str(p)
            try:dr=svc.prepare(spec2);r=svc.validate(dr['id'])
            except ValueError as e:negative[key]=str(e);continue
            assert r['validation']['status']=='failed';negative[key]=r['validation']['message']
        atomic_json(o.out/'report.json',{'cases':report,'negative':negative,'mio_commit':src['mio_commit'],'sk_files':src['skfiles'],'program_sha256':q['program_sha256']})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);p.add_argument('--assets',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
