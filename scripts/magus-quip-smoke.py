"""QUIP project smoke: independently sum site-resolved species-dependent two-/three-body energies and differentiate."""
import argparse
import itertools
import json
import sys
import time
from hashlib import sha256
from pathlib import Path
from xml.etree import ElementTree as ET

import numpy as np
import yaml
from ase.build import bulk
from ase.io import read,write
from ase.units import GPa

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json

ORIGINAL='4ff5f982951d73e65b9652c250e483e1507ee41e41a21be22aca37b6fb4fe4e5'

class Sum:
    def __init__(self,xml):
        root=ET.parse(xml);self.two={};self.three={}
        for t in root.findall('per_pair_data'):
            self.two[tuple(sorted(int(t.get(k)) for k in ('atnum_i','atnum_j')))]=[float(t.get(k)) for k in ('AA','BB','p','q','a','sigma','eps')]
        for t in root.findall('per_triplet_data'):
            self.three[(int(t.get('atnum_c')),*sorted(int(t.get(k)) for k in ('atnum_j','atnum_k')))]=[float(t.get(k)) for k in ('lambda','gamma','eps')]
        self.cut=max(v[4]*v[5] for v in self.two.values())
    def site(self,a):
        pos=a.get_scaled_positions();cell=a.cell.array;extent=np.ceil(self.cut*np.linalg.norm(np.linalg.inv(cell),axis=0)).astype(int)+1;shifts=np.array(list(itertools.product(*(range(-k,k+1) for k in extent))));pair=np.zeros(len(a));angle=pair.copy()
        for i,center in enumerate(pos):
            vectors=(pos[:,None,:]+shifts-center)@cell;dist=np.linalg.norm(vectors,axis=-1);neighbors=[];z=a.numbers[i]
            for j,img in zip(*np.nonzero((dist>1e-9)&(dist<self.cut))):
                b=a.numbers[j];A,B,p,q,c,s,eps=self.two[tuple(sorted((z,b)))];r=dist[j,img]/s
                if r>=c:continue
                pair[i]+=.5*eps*A*(B*r**(-p)-r**(-q))*np.exp(1/(r-c));neighbors.append((b,vectors[j,img]/dist[j,img],1/(r-c)))
            for (b,u,k),(d,v,m) in itertools.combinations(neighbors,2):
                lam,gamma,eps=self.three[(z,*sorted((b,d)))];angle[i]+=eps*lam*np.exp(gamma*(k+m))*(np.dot(u,v)+1/3)**2
        return pair,angle
    def energy(self,a):return np.sum(self.site(a))


def verify(r,root,model):
    ref=Sum(model);q=r['output_validation']['quip'];assert sha256(model.read_bytes()).hexdigest()==q['model_sha256'];err=[];parts=[];snap=1e-5
    for a,b,v in zip(read(root/'structures.traj',':'),read(root/'out.traj',':'),q['frames'],strict=True):
        pair,angle=ref.site(a);site=pair+angle;f=np.zeros((len(a),3));st=[]
        for i,j in np.ndindex(f.shape):
            l=a.copy();h=a.copy();l.positions[i,j]-=snap;h.positions[i,j]+=snap;f[i,j]=(ref.energy(l)-ref.energy(h))/(2*snap)
        for i,j in [(0,0),(1,1),(2,2),(1,2),(0,2),(0,1)]:
            d=np.zeros((3,3));d[i,j]=d[j,i]=snap if i==j else snap/2;l=a.copy();h=a.copy();l.set_cell(a.cell.array@(np.eye(3)-d),scale_atoms=True);h.set_cell(a.cell.array@(np.eye(3)+d),scale_atoms=True);st.append((ref.energy(h)-ref.energy(l))/(2*snap*a.get_volume()))
        e=site.sum();diff=[abs(e-v['energy_eV']),max(abs(site-v['site_eV'])),np.abs(f-b.info['forces']).max(),np.abs(st-b.info['stress']).max(),abs((e+q['pressure_GPa']*a.get_volume()*GPa)/len(a)-v['enthalpy_eV_atom'])];assert np.all(np.array(diff)<[1e-8,1e-8,2e-7,4e-8,1e-8]),(v['frame'],diff,pair,angle);err.append(diff);parts.append({'formula':v['formula'],'E_eV':float(e),'pair_eV':pair.sum(),'angular_eV':angle.sum(),'Fmax_eV_A':v['max_force_eV_A']})
    assert abs(parts[3]['E_eV']-parts[2]['E_eV'])<1e-9 and abs(parts[4]['E_eV']-2*parts[2]['E_eV'])<1e-9 and parts[2]['angular_eV']>.01 and parts[2]['Fmax_eV_A']>.1
    return {'max_E_site_F_stress_H_errors':np.max(err,axis=0).tolist(),'fd_step':snap,'frames':parts}


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);reports={};negative={}
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'QUIP CPU SW','source_root':str(o.repo),'python':sys.executable,'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'semiconductors','name':'Si Ge SW potentials','policy':{'environments':[env],'engines':['magus.calculate'],'input_roots':[str(w)],'max_seconds':120}})
        a=bulk('Si','diamond',a=5.43);g=bulk('Ge','diamond',a=5.65);b=bulk('Si','diamond',a=5.54,cubic=True);b.numbers[[2,3,5]]=32;b.set_cell([[5.61,0,0],[.19,5.45,0],[-.11,.14,5.49]],scale_atoms=True);b.positions[0]+=[.123,-.083,.067];b.positions[3]+=[-.048,.051,.026];c=b[[7,3,1,4,0,5,2,6]];c.positions[2]+=c.cell[1];a.info.update(energy=720.,enthalpy=620.,forces=np.zeros((2,3)),stress=np.zeros(6));src=w/'crystals.traj';write(src,[a,g,b,c,b.repeat((2,1,1))]);assert sha256(o.model.read_bytes()).hexdigest()==ORIGINAL;conf=w/'config.yaml';conf.write_text(yaml.safe_dump({'symbols':['Si','Ge'],'formula':[1,1],'MainCalculator':{'calculator':'quip','jobPrefix':'QP','mode':'serial','pressure':4}}));deck=w/'quip.yaml';deck.write_text('args_str: IP SW\nparam_filename: inputFold/QP/potential.xml\n');base={'engine':'magus.calculate','gpu':0,'project_id':'semiconductors','environment_id':env,'max_seconds':120,'parameters':{'mode':'scf'}}
        for key in ('reference','angular-control'):
            dest=o.out/key;dest.mkdir();model=w/(key+'.xml');model.write_bytes(o.model.read_bytes())
            if key=='angular-control':
                tree=ET.parse(model);tree.getroot().set('label','half_angular_control');
                for t in tree.findall('per_triplet_data'):t.set('lambda',str(float(t.get('lambda'))/2))
                tree.write(model,encoding='us-ascii')
            ins={'inputFold/QP/quip.yaml':str(deck),'inputFold/QP/potential.xml':str(model),'structures.traj':str(src),'config.yaml':str(conf)};rid=svc.prepare({**base,'idempotency_key':'native-quip-'+key,'inputs':ins})['id'];ready=svc.validate(rid);atomic_json(dest/'draft.json',ready);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+125
            while time.monotonic()<end:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.2)
            atomic_json(dest/'run.json',r);assert r['status']=='succeeded',(rid,r.get('exit'),r.get('output_validation'),r.get('error'));root=Path(r['directory'])/'results';q=r['output_validation']['quip'];names=['out.traj','quip-loaded.json','quip-results.json','config.yaml','structures.traj','inputFold/QP/quip.yaml','inputFold/QP/potential.xml'];col=svc.collect(rid,names);h={v['name']:v['sha256'] for v in col['artifacts'] if v['hash_status']=='snapshot'};assert set(h)==set(names) and all(sha256((root/n).read_bytes()).hexdigest()==s for n,s in h.items());atomic_json(dest/'collection.json',col);checks=verify(r,root,model);reports[key]={'id':rid,'model_sha256':q['model_sha256'],'runtime':q['runtime'],'collected':len(h),**checks};atomic_json(dest/'checks.json',checks);print(key,rid,checks,flush=True)
        assert reports['reference']['model_sha256']!=reports['angular-control']['model_sha256'];
        for a,b in zip(reports['reference']['frames'],reports['angular-control']['frames']):assert abs(a['E_eV']-b['E_eV']-.5*a['angular_eV'])<2e-9
        for key in ('missing-triplet','wrong-path','uncovered-species','nonperiodic'):
            bad=dict(ins)
            if key=='missing-triplet':
                tree=ET.parse(model);tree.getroot().remove(tree.find("per_triplet_data[@atnum_c='32'][@atnum_j='14'][@atnum_k='14']"));p=w/'incomplete.xml';tree.write(p);bad['inputFold/QP/potential.xml']=str(p)
            elif key=='wrong-path':p=w/'other.yaml';p.write_text('args_str: IP SW\nparam_filename: elsewhere.xml\n');bad['inputFold/QP/quip.yaml']=str(p)
            else:
                a=read(src,0);p=w/(key+'.traj')
                if key=='nonperiodic':a.pbc[2]=False
                else:a[0].symbol='Al'
                write(p,[a,g]);bad['structures.traj']=str(p)
            rid=svc.prepare({**base,'idempotency_key':'quip-'+key,'inputs':bad})['id'];r=svc.validate(rid);assert r['validation']['status']=='failed' and not r.get('exit');negative[key]=r['validation']['message']
        atomic_json(o.out/'report.json',{'cases':reports,'negative':negative})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);p.add_argument('--model',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
