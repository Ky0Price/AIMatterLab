"""Collect a bounded, replayable snapshot of a completed QE/NEP search allocation."""
import hashlib
import json
from zipfile import ZIP_DEFLATED, ZipFile

ARCHIVE='qe-training-files.zip'
LIMIT=128*1024*1024


def archive(root,report):
    from ase.io import read
    members={};used=0
    with ZipFile(root/ARCHIVE,'x',ZIP_DEFLATED) as z:
        def add(name,expected=None):
            nonlocal used
            p=root/name
            if p.resolve(strict=True)!=p or not p.is_relative_to(root) or not p.is_file():raise ValueError('Unexpected QE training evidence path')
            size=p.stat().st_size
            if size>LIMIT-used or len(members)>=20000:raise ValueError('Training evidence exceeds the collection budget')
            with p.open('rb') as src:data=src.read(size+1)
            h=hashlib.sha256(data).hexdigest()
            if len(data)!=size or expected is not None and h!=expected:raise ValueError('Training evidence changed before collection: '+name)
            z.writestr(name,data);members[name]=h;used+=size
        add('config.yaml');add('inputFold/ML/train.xyz',report['seed_sha256'])
        if report.get('reference_correction')=='DFTRelax':
            for mode in ('scf','relax'):add('inputFold/QE/pw.'+mode,report['template_hashes'][mode])
        else:add('inputFold/QE/pw.scf',report['template_sha256'])
        # The UPF remains in the authorized input snapshot; the report records its hash.
        for row in report['rounds']:
            idx=row['round'];batch=f'calcFold/QE/batch-{idx:04d}/';model=f'mlFold/ML/training-{idx:04d}/';
            for name in ('before.traj','after.traj','added.json'):add(batch+name)
            refs={r['id']:r for r in row['references']};seen=set()
            for i,a in enumerate(read(root/(batch+'before.traj'),':')):
                id_=a.info['identity'];ref=refs.get(id_,{});seen.add(id_);add(batch+f'input.{i:03d}',ref.get('input_sha256'))
                out=batch+f'output.{i:03d}'
                if ref or (root/out).is_file():add(out,ref.get('output_sha256'))
                if not ref and (root/(out+'.stderr')).is_file():add(out+'.stderr')
            if seen!=refs.keys()|set(row['not_returned']):raise ValueError('PW batch candidate identities changed')
            add(model+'nep.txt',row['model_sha256']);add(model+'receipt.json');add(model+'train-out');add(model+'train-err')
            if row['stage']=='generation':
                n=row['number'];add(f'mlFold/ML/relax-{n}.json');add(f'results/selection{n}.json')
                for prefix in ('init','mlraw','mlgen','gen','good','keep'):add(f'results/{prefix}{n}.traj')
        add('results/best.traj');add('results/good.traj');add('qe-training.json')
        z.writestr('files.json',json.dumps(members,sort_keys=True))
    return root/ARCHIVE
