"""Real MAGUS ANI project plus separate float64 NumPy AEV/network/finite-difference replay."""
import argparse
import ast
from hashlib import sha256
from itertools import combinations,combinations_with_replacement
import json
from pathlib import Path
import sys
import time

import numpy as np
from ase.build import molecule
from ase.io import read,write
from ase.units import Hartree

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json

class Reference:
    def __init__(self,resources):
        folder=resources/'ani-1ccx_8x';self.species='HCNO';self.net={};self.pairs=list(combinations_with_replacement(self.species,2));self.offset={}
        for line in (folder/'sae_linfit.dat').read_text().splitlines():k,v=line.split('=');self.offset[k.split(',')[0]]=float(v)
        for line in (folder/'rHCNO-5.2R_16-3.5A_a4-8.params').read_text().splitlines():
            k,v=map(str.strip,line.split('='));
            if k!='Atyp':setattr(self,k,np.asarray(ast.literal_eval(v)))
        for m in range(8):
            for s in self.species:
                layers=[]
                for k in range(1,5):
                    prefix=folder/f'train{m}/networks/ANN-{s}.nnf-l{k}';bias=np.fromfile(str(prefix)+'.bparam','<f4').astype(float);w=np.fromfile(str(prefix)+'.wparam','<f4').astype(float).reshape(len(bias),-1);layers.append((w,bias))
                self.net[m,s]=layers
    def energies(self,a):
        symbols=a.get_chemical_symbols();output=np.zeros(8);taper=lambda r,c:(1+np.cos(np.pi*r/c))/2
        for i,s in enumerate(symbols):
            radial=np.zeros((4,len(self.ShfR)));angle=np.zeros((10,len(self.ShfA),len(self.ShfZ)));neigh=[]
            for j,v in enumerate(a.positions-a.positions[i]):
                if i==j:continue
                r=np.linalg.norm(v);t=symbols[j]
                if r<self.Rcr:radial[self.species.index(t)]+=.25*np.exp(-self.EtaR*(r-self.ShfR)**2)*taper(r,self.Rcr)
                if r<self.Rca:neigh.append((t,r,v/r))
            for (t,r,u),(v,d,w) in combinations(neigh,2):
                pair=tuple(sorted((t,v),key=self.species.index));theta=np.arccos(.95*np.dot(u,w));angle[self.pairs.index(pair)]+=2*np.exp(-self.EtaA*((r+d)/2-self.ShfA[:,None])**2)*((1+np.cos(theta-self.ShfZ))/2)**self.Zeta*taper(r,self.Rca)*taper(d,self.Rca)
            aev=np.concatenate((radial.ravel(),angle.ravel()))
            for m in range(8):
                x=aev
                for k,(weights,bias) in enumerate(self.net[m,s]):
                    x=weights@x+bias
                    if k<3:x=np.maximum(0,x)+.1*np.expm1(np.minimum(x,0)/.1)
                output[m]+=self.offset[s]+x.item()
        return output*Hartree


def verify(root,q):
    net=Reference(Path(q['runtime']['resources']));errors=[];dx=2e-5
    for a,row in zip(read(root/'out.traj',':'),q['frames'],strict=True):
        es=net.energies(a);f=np.empty((len(a),3));s=[]
        for i,j in np.ndindex(f.shape):
            b=a.copy();c=a.copy();b.positions[i,j]-=dx;c.positions[i,j]+=dx;f[i,j]=(net.energies(b).mean()-net.energies(c).mean())/(2*dx)
        for i,j in ((0,0),(1,1),(2,2),(1,2),(0,2),(0,1)):
            d=np.zeros((3,3));d[i,j]=d[j,i]=dx if i==j else dx/2;b=a.copy();c=a.copy();b.set_cell(a.cell.array@(np.eye(3)-d),scale_atoms=True);c.set_cell(a.cell.array@(np.eye(3)+d),scale_atoms=True);s.append((net.energies(c).mean()-net.energies(b).mean())/(2*dx*a.get_volume()))
        err=[np.abs(es-np.array(row['member_energies_eV'])).max(),abs(es.mean()-row['energy_eV']),abs(es.std(ddof=1)-row['sample_sd_eV']),np.abs(f-np.array(a.info['forces'])).max(),np.abs(np.array(s)-row['stress_eV_A3']).max()];assert np.all(np.array(err)<[2e-5,2e-5,2e-5,5e-5,2e-7]),(row['frame'],err);errors.append(err)
    return np.max(errors,axis=0).tolist()


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);negative={}
    try:
        decl=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Offline ANI-1ccx','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:decl[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'ani-molecules','name':'Molecular ensemble check','policy':{'engines':['magus.calculate'],'environments':[env],'max_seconds':150,'input_roots':[str(w)]}})
        frames=[molecule(n) for n in ('CH4','NH3','H2O','CH3OH')];b=frames[-1].copy();b.positions[0]+=[.13,-.082,.1];c=b[::-1];c.rotate(30,'z');c.translate([2,4,1]);frames.extend([b,c]);
        for a in frames:a.set_cell([17,18,19]);a.pbc=False
        large=b.copy();large.set_cell(b.cell.array*2);frames.append(large);frames[0].info.update(energy=456.,forces=np.ones((5,3)),stress=np.ones(6),enthalpy=123.,ani_member_energies_eV=[42.]*8)
        traj=w/'hcno.traj';write(traj,frames);config=w/'config.yaml';config.write_text('symbols: [H, C, N, O]\nformula: [1, 1, 1, 1]\nMainCalculator: {calculator: ani, jobPrefix: ANI, mode: serial, pressure: 0}\n');deck=w/'ani.yaml';deck.write_text('{}\n');ins={'config.yaml':str(config),'structures.traj':str(traj),'inputFold/ANI/ani.yaml':str(deck)};spec={'engine':'magus.calculate','project_id':'ani-molecules','environment_id':env,'gpu':0,'max_seconds':150,'parameters':{'mode':'scf'},'inputs':ins};rid=svc.prepare({**spec,'idempotency_key':'native-ani-hcno'})['id'];r=svc.validate(rid);atomic_json(o.out/'draft.json',r);assert r['status']=='ready',r['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+155
        while time.monotonic()<end:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('succeeded','failed','cancelled'):break
            time.sleep(.2)
        atomic_json(o.out/'run.json',r);assert r['status']=='succeeded',(rid,r.get('exit'),r.get('error'),r.get('output_validation'));q=r['output_validation']['ani'];root=Path(r['directory'])/'results';col=svc.collect(rid,[*ins,'ani-results.json','ani-loaded.json','out.traj']);hs={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'};assert len(hs)==6 and all(sha256((root/n).read_bytes()).hexdigest()==h for n,h in hs.items());atomic_json(o.out/'collection.json',col);err=verify(root,q);rows=q['frames'];assert abs(rows[3]['energy_eV']-rows[4]['energy_eV'])>.01 and abs(rows[4]['energy_eV']-rows[5]['energy_eV'])<1e-5 and np.allclose(rows[4]['stress_eV_A3'],np.array(rows[6]['stress_eV_A3'])*8,atol=1e-8,rtol=0) and np.max(abs(np.array(rows[4]['stress_eV_A3'])))>1e-5
        for key in ('model','charge','fluorine','periodic','no-box'):
            revised=dict(ins)
            if key=='model':p=w/'unsupported.yaml';p.write_text('model: ANI2x\n');revised['inputFold/ANI/ani.yaml']=str(p)
            else:
                a=frames[0].copy();p=w/(key+'.traj')
                if key=='charge':a.set_initial_charges([1.,0,0,0,0])
                elif key=='fluorine':a[0].symbol='F'
                elif key=='periodic':a.pbc=True
                else:a.set_cell([0,0,0])
                write(p,a);revised['structures.traj']=str(p)
            bad=svc.prepare({**spec,'inputs':revised,'idempotency_key':'ani-invalid-'+key});v=svc.validate(bad['id']);assert v['validation']['status']=='failed' and not v.get('exit');negative[key]=v['validation']['message']
        result={'id':rid,'runtime':q['runtime'],'frames':rows,'learned_tensors':q['learned_tensors'],'parameter_count':q['parameter_count'],'reference':'float64 NumPy NeuroChem AEVs, CELU and independent eight-network sum','fd_step':2e-5,'max_member_mean_sd_force_stress_errors':err,'collected':len(hs),'negative':negative};atomic_json(o.out/'report.json',result);print(rid,err,[(v['formula'],v['energy_eV'],v['sample_sd_eV']) for v in rows],flush=True)
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
