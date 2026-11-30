"""Read-only desktop geometry exchange. ASE runs in the calculation environment, not on the login service."""
import json
import math
from pathlib import Path

NAME = 'magus-frames.jsonl'
SCHEMA = 'magus-trajectory-frames-v1'
MAX_BYTES = 48 * 1024 * 1024
TRAJECTORIES = ('final-generation.traj', 'out.traj', 'gen.traj', 'offspring.traj', 'Ref/layerslices.traj', 'slab.vasp')


def write_frames(directory, name, sha256, count):
    from ase.io.trajectory import Trajectory
    if name not in TRAJECTORIES or not 1 <= count <= 1000:
        raise ValueError('Expected an inspected MAGUS output trajectory')
    result = directory / NAME
    from ase.io import read
    from contextlib import nullcontext
    source=nullcontext([read(directory/name,format='vasp')]) if name=='slab.vasp' else Trajectory(directory/name,'r')
    with source as traj, result.open('x', encoding='utf-8', newline='\n') as out:
        if len(traj) != count:
            raise ValueError('Trajectory changed before export')
        def line(value):
            out.write(json.dumps(value, separators=(',', ':'), allow_nan=False) + '\n')
        line({'schema':SCHEMA, 'trajectory':name, 'sha256':sha256, 'frames':count})
        for index, atoms in enumerate(traj):
            # Read only saved labels. Never call a calculator from the viewer.
            labels = atoms.calc.results if atoms.calc is not None else {}
            energy = atoms.info.get('energy', labels.get('energy'))
            force = atoms.info.get('forces', labels.get('forces'))
            row = {'frame':index, 'n_atoms':len(atoms), 'symbols':atoms.get_chemical_symbols(),
                   'positions':atoms.positions.tolist(), 'cell':atoms.cell.tolist(), 'pbc':atoms.pbc.tolist()}
            # Geometry-only operations do not evaluate energies: inherited parent labels are not child predictions.
            if name in ('offspring.traj','Ref/layerslices.traj','slab.vasp'):energy=force=None
            if name=='slab.vasp':
                # VASP selective dynamics flags refer to the direct lattice directions.
                from ase.constraints import FixAtoms,FixScaled
                locked=[[False]*3 for _ in atoms]
                for constraint in atoms.constraints:
                    if not isinstance(constraint,(FixAtoms,FixScaled)):raise ValueError('Unsupported VASP selective dynamics constraint')
                    mask=[True]*3 if isinstance(constraint,FixAtoms) else constraint.mask.tolist()
                    for atom in constraint.get_indices():locked[atom]=[a or b for a,b in zip(locked[atom],mask)]
                row['fixed_scaled_axes']=locked
            if energy is not None:
                row['energy_eV'] = float(energy)
            if force is not None:
                row['max_force_eV_A'] = max(math.hypot(*f) for f in force)
            line(row)
        if out.tell() > MAX_BYTES:
            raise ValueError('MAGUS frame preview exceeds the collection budget')
    return result


def read_frame(data, name, sha256, index):
    """Decode only the selected record from a hash-verified collected view file."""
    from io import BytesIO
    import re
    if type(index) is not int or not 0 <= index < 1000 or name not in TRAJECTORIES:
        raise ValueError('Select a nonnegative MAGUS trajectory frame')
    stream = BytesIO(data)
    header = json.loads(stream.readline(1024))
    count = header.get('frames') if isinstance(header, dict) else None
    if (type(count) is not int or not 1 <= count <= 1000 or
            header != {'schema':SCHEMA,'trajectory':name,'sha256':sha256,'frames':count}):
        raise ValueError('Preview does not belong to the collected trajectory')
    if index >= count:
        raise ValueError('Frame is outside the collected trajectory')
    for _ in range(index + 1):
        line = stream.readline(256 * 1024)
        if not line.endswith(b'\n'):
            raise ValueError('Incomplete or oversized MAGUS frame')
    row = json.loads(line)
    def finite(value):
        return type(value) in (float, int) and math.isfinite(value)
    def triples(values, n):
        return isinstance(values,list) and len(values)==n and all(isinstance(v,list) and len(v)==3 and all(map(finite,v)) for v in values)
    n = row.get('n_atoms') if isinstance(row, dict) else None
    if (type(n) is not int or not 1 <= n <= 256 or type(row.get('frame')) is not int or row['frame'] != index
            or not triples(row.get('positions'),n) or not triples(row.get('cell'),3)
            or not isinstance(row.get('symbols'),list) or len(row['symbols'])!=n
            or not all(isinstance(s,str) and re.fullmatch(r'[A-Z][a-z]?',s) for s in row['symbols'])
            or not isinstance(row.get('pbc'),list) or len(row['pbc'])!=3 or not all(type(v) is bool for v in row['pbc'])
            or any(not finite(row[k]) for k in ('energy_eV','max_force_eV_A') if k in row)):
        raise ValueError('Invalid geometry or saved scientific labels in frame preview')
    if name=='slab.vasp':
        masks=row.get('fixed_scaled_axes')
        if not isinstance(masks,list) or len(masks)!=n or any(not isinstance(mask,list) or len(mask)!=3 or any(type(flag) is not bool for flag in mask) for mask in masks):raise ValueError('Invalid VASP selective dynamics masks')
    fields=('frame','n_atoms','positions','cell','symbols','pbc','energy_eV','max_force_eV_A')+(('fixed_scaled_axes',) if name=='slab.vasp' else ())
    return {'frames':count, **{k:row[k] for k in fields if k in row}}


def collected_training(run, collection, result_file):
    """Associate the trained potential with this run, not its reference model or its setup test."""
    if run['status']!='succeeded' or 'simulation/training-summary.json' not in queue_outputs(run):
        return None
    manifest=collection['manifest'];files={f['name']:f for f in collection['files']};listed={f['name']:f for f in manifest['files']}
    if (collection.get('run')!=run['id'] or (manifest.get('run_id'),manifest.get('project_id'),manifest.get('cluster_id'))!=(run['id'],run['project_id'],run['cluster_id']) or
            len(files)!=len(collection['files']) or len(listed)!=len(manifest['files']) or files.keys()!=listed.keys() or any(
            (f.get('id'),f.get('size'),f.get('sha256'),f.get('run_id'),f.get('project_id'))!=(listed[n].get('artifact_id'),listed[n].get('size'),listed[n].get('sha256'),run['id'],run['project_id']) for n,f in files.items())):
        raise ValueError('Training assets belong to a different run or differ from the transfer manifest')
    def document(name):
        f=files.get('simulation/'+name)
        if not f or not 0<f['size']<=512*1024:
            raise ValueError('Missing or oversized collected MAGUS training receipt: '+name)
        preview=result_file(run['id'],f['name'])
        if preview['sha256']!=f['sha256'] or not preview.get('text'):
            raise ValueError('Collected training receipt changed')
        return json.loads(preview['text'])
    receipt=document('magus-receipt.json');summary=document('training-summary.json')
    observed=receipt.get('output_validation',{});artifacts=observed.get('artifacts',{})
    ionic=run['command'][2]=='search-qe-relax-train-nep';joint=ionic or run['command'][2]=='search-qe-train-nep'
    required=('mlFold/ML/nep.txt','mlFold/ML/train.xyz','mlFold/ML/loss.out','training-summary.json')
    if joint:required+=('qe-training.json','qe-training-files.zip','final-generation.traj')
    for name in required:
        file=files.get('simulation/'+name);record=artifacts.get(name,{})
        if not file or any(file[k]!=record.get(k) for k in ('sha256','size')):
            raise ValueError('Collected training output differs from its native receipt: '+name)
    training=observed.get('training') or {};initial=summary.get('initial_dataset') or {}
    frozen={item['name']:item['sha256'] for item in run['snapshots']}
    if (receipt.get('status')!='passed' or receipt.get('native_exit_code')!=0 or '--use-ml' not in receipt.get('argv',[]) or
            not training or any(summary.get(k)!=v for k,v in training.items()) or
            training.get('model')!='mlFold/ML/nep.txt' or training.get('model_sha256')!=artifacts[training['model']]['sha256'] or
            training.get('trainer_sha256')!=run['bound_invocation']['version']['magus_trainer']['sha256'] or
            not frozen.get('inputFold/ML/train.xyz') or frozen['inputFold/ML/train.xyz']!=initial.get('sha256') or
            type(summary.get('rounds')) is not int or summary['rounds']<1 or type(summary.get('labeled_frames')) is not int or summary['labeled_frames']<1):
        raise ValueError('The collected model, dataset or trainer does not match this scientific run')
    if joint:
        q=document('qe-training.json');version=run['bound_invocation']['version'];stages=q.get('rounds');pot=q.get('potentials');data_sha=files['simulation/mlFold/ML/train.xyz']['sha256']
        modes=('scf','relax') if ionic else ('scf',);templates={m:frozen.get('inputFold/QE/pw.'+m) for m in modes}
        if ionic and (not all(templates.values()) or q.get('template_hashes')!=templates or q.get('reference_correction')!='DFTRelax' or
                not isinstance(stages,list) or not stages or any(not isinstance(g,dict) or g.get('stage') not in ('initial_pool','generation') or g.get('reference_mode')!=('scf' if g['stage']=='initial_pool' else 'relax') for g in stages)):
            raise ValueError('Collected ionic references do not match the two frozen PW templates and native stages')
        if (not ionic and q.get('reference_correction') or q!=observed.get('qe_training') or q.get('mode')!='qe-training' or q.get('program_sha256')!=version['magus_qe']['sha256'] or
                q.get('trainer_sha256')!=training['trainer_sha256'] or q.get('model_sha256')!=training['model_sha256'] or
                q.get('seed_sha256')!=frozen.get('inputFold/ML/train.xyz') or q.get('template_sha256')!=templates[modes[-1]] or
                not isinstance(pot,list) or len(pot)!=1 or pot[0].get('sha256')!=frozen.get('inputFold/QE/species.UPF') or
                not isinstance(stages,list) or len(stages)!=summary['rounds'] or not stages or stages[-1].get('dataset_sha256')!=data_sha or
                stages[-1].get('model_sha256')!=training['model_sha256'] or stages[-1].get('dataset_frames')!=training['labeled_frames']):
            raise ValueError('Collected QE labels and models do not match the frozen scientific inputs and the returned dataset')
    asset=files['simulation/'+training['model']]
    return {**summary,'asset_id':asset['id'],'path':asset['path']}


def queue_outputs(run):
    """Select only known result names for the recorded bundled queue entrypoint (also after upgrades)."""
    version = (run.get('bound_invocation') or {}).get('version', {})
    entry = str(Path(__file__).with_name('magus_queue.py').resolve())
    argv = run.get('command') or []
    if version.get('tool_executable') != entry or len(argv) < 3 or argv[1] != entry:
        return ()
    fn = argv[2].split('-')[0]
    if fn == 'search':
        files = ('final-generation.traj',NAME,'search-results.json','log.txt')
        if argv[2]=='search-binary-emt':files+=('binary-hull.json','binary-runtime.json','binary-hull-files.zip')
        if argv[2]=='search-tblite':files+=('tblite-search.json','tblite-search-files.zip')
        if argv[2]=='search-qe':files+=('qe-search.json','qe-search-files.zip')
        if argv[2] in ('search-smfr','search-smfr-nep'):files+=('smfr-results.json','tracker.yaml','fragments_pool.xyz')
        if argv[2] in ('search-pa','search-pa-nep'):files+=('parallel-search.json',)
        if argv[2] in ('search-queue','search-queue-ml-nep','search-queue-train-nep'):files+=('search-children.json',)
        if argv[2] in ('search-qe-train-nep','search-qe-relax-train-nep'):files+=('qe-training.json','qe-training-files.zip')
        if argv[2] in ('search-train-nep','search-queue-train-nep','search-qe-train-nep','search-qe-relax-train-nep') and version.get('magus_trainer'):
            files += ('mlFold/ML/nep.txt','mlFold/ML/train.xyz','mlFold/ML/loss.out','training-summary.json')
    elif fn in ('generate','calculate'):
        files = (('gen.traj' if fn=='generate' else 'out.traj'),NAME)
        if argv[2]=='calculate-ani':files+=('ani-results.json','ani-loaded.json','ani-batch.zip')
        if argv[2]=='calculate-xtb':files+=('xtb-results.json','xtb-batch.zip')
        if argv[2]=='calculate-tblite':files+=('tblite-results.json','tblite-batch.zip')
        if argv[2] in ('calculate-qe','calculate-qe-relax'):files+=('qe-relax.json' if argv[2].endswith('-relax') else 'qe-scf.json','qe-pw-files.zip')
        if argv[2]=='generate-layer-pool':files+=('layer-geometry.json','layer-runtime.json','log.txt','config.yaml')
        if argv[2]=='generate-molecular-pool':files+=('molecular-geometry.json','molecular-runtime.json','log.txt','config.yaml','blocks/block-1.xyz','blocks/block-2.xyz')
        if argv[2] in ('generate-workers','generate-workers-pool','generate-layer-pool','generate-molecular-pool'):
            files+=('generation-workers.json','formula-pool.txt' if argv[2].endswith('-pool') else 'formula_pool')
    elif argv[2]=='test':
        files=('MagusTestReport.html','selftest-results.json')
    elif argv[2]=='tool-analyze' and len(argv)==7:
        files=('generation-native.txt','generation-statistics.json')+(('generation-statistics.xlsx',) if argv[4]=='true' else ())+(('generation-statistics.svg',) if argv[5]=='true' else ())
    elif argv[2]=='tool-getslab':
        files=('slab.vasp',NAME)
    elif argv[2]=='tool-mine-substrate':
        files=('substrate-symmetry.json','substrate-native.log')
    elif argv[2] in ('mutate','tool-inputslab'):
        files=(('offspring.traj' if fn=='mutate' else 'Ref/layerslices.traj'),NAME)
    elif fn in ('prepare','summary','checkpack','clean'):
        files = ('native-report.txt','input.yaml') if fn=='prepare' else ('native-report.txt',)
    else:
        files = ('report.json',)
    return tuple('simulation/' + f for f in ('magus-receipt.json',*files))
