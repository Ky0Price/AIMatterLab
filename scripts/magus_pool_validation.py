"""Independent, bounded acceptance check for the carbon ML initial-pool experiment."""
from hashlib import sha256
import json


def validate_training(root,reference,children,summary,output):
    from ase.io import read
    from pynep.calculate import NEP
    from pynep.io import load_nep
    import numpy as np
    output.mkdir();work=root/'mlFold/ML';models=[];receipts=[];reference_calc=NEP(str(reference))
    data=(work/'train.xyz').read_bytes();seed=(root/'inputFold/ML/train.xyz').read_bytes()
    assert data.startswith(seed) and data==(work/'test.xyz').read_bytes()
    previous=None
    for n in (1,2,3):
        d=work/f'training-{n:04d}';r=json.loads((d/'receipt.json').read_bytes());pot=d/'nep.txt'
        assert r['model_sha256']==sha256(pot.read_bytes()).hexdigest() and r['prior_model_sha256']==previous
        assert r['inputs']['train.xyz']==sha256(data[:r['training_bytes']]).hexdigest()==r['inputs']['test.xyz']
        previous=r['model_sha256'];models.append(NEP(str(pot)));receipts.append(r)
    assert summary['model_sha256']==previous and summary['rounds']==3 and not summary['independent_test_set']
    if 'timeline' in summary:
        assert [r['model_sha256'] for r in summary['timeline']]==[r['model_sha256'] for r in receipts]
        assert [r['stage'] for r in summary['timeline']]==['mlpool','generation','generation'] and summary['timeline'][0]['total_frames']==2+summary['timeline'][0]['added_frames']
    initial=output/'initial-pool-labels.xyz';initial.write_bytes(data[len(seed):receipts[0]['training_bytes']]);labels=load_nep(str(initial),'exyz')
    pool=[(c['chunk'],i,a) for c in children if c['chunk'].split('/')[1]=='mlpool1' for i,a in enumerate(read(root/c['chunk']/'raw.traj',':'))];assert len(pool)==4
    from ase.build import niggli_reduce
    for _,_,atoms in pool:niggli_reduce(atoms)  # Bulk.for_calculate() changes the lattice basis before SCF; compare coordinates and forces in that basis.
    # Native Population.check may reject candidates. Only identify structures actually written, without assuming their order.
    used=set();matched=[]
    for a in labels:
        hits=[(chunk,i,b) for chunk,i,b in pool if (chunk,i) not in used and a.get_chemical_symbols()==b.get_chemical_symbols() and np.allclose(a.cell,b.cell,atol=2e-6,rtol=0) and np.allclose(a.positions,b.positions,atol=2e-6,rtol=0)]
        assert len(hits)==1,('No unique original CPU candidate for NEP label',len(hits));chunk,i,b=hits[0];used.add((chunk,i));b.calc=reference_calc
        de=abs(float(a.info['energy'])-b.get_potential_energy());df=float(np.max(np.abs(a.info['forces']-b.get_forces())))
        assert de<2e-5 and df<2e-5,(de,df);matched.append({'chunk':chunk,'frame':i,'energy_error_eV':de,'force_error_eV_A':df})
    assert matched and len(load_nep(str(root/'inputFold/ML/train.xyz'),'exyz'))==2 and len(load_nep(str(work/'train.xyz'),'exyz'))==summary['labeled_frames']>=2+len(matched);epochs=[]
    for g in (1,2):
        frames=read(root/f'results/mlraw{g}.traj',':');errors=[];different=[]
        for a in frames:
            e=float(a.info['energy']);f=np.asarray(a.info['forces']);a.calc=models[g-1];errors.append((abs(e-a.get_potential_energy()),float(np.max(np.abs(f-a.get_forces())))))
            a.calc=reference_calc;different.append(abs(e-a.get_potential_energy()))
        de,df=map(float,np.max(errors,axis=0));assert de<1e-6 and df<1e-5 and max(different)>1e-5,(g,de,df)
        epochs.append({'generation':g,'training_iteration':g,'model_sha256':receipts[g-1]['model_sha256'],'frames':len(frames),'max_energy_error_eV':de,'max_force_error_eV_A':df,'max_reference_energy_difference_eV':max(different)})
    return {'generated':len(pool),'labeled':len(matched),'matches':matched,'reference_sha256':sha256(reference.read_bytes()).hexdigest(),'training_model_sha256':[r['model_sha256'] for r in receipts],'generation_model_checks':epochs,'labeled_frames_final':summary['labeled_frames'],'independent_test_set':False}
