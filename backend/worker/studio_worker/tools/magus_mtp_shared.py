"""Contracts for the native two-level MTP operations. No engine imports."""
import math
from pathlib import Path
import re

DRIVER = 'magus_mtp_shared_driver.py'
REPORT = 'mtp-shared.json'
LEVELS = ('Robust', 'Accurate')
if __package__:from .magus_mtp_actions import PREDICTIONS, EVALUATIONS, SELECTION, UPDATES, TRAINING_ONLY, FIT
else:from magus_mtp_actions import PREDICTIONS, EVALUATIONS, SELECTION, UPDATES, TRAINING_ONLY, FIT
if __package__:from . import magus_mtp_evaluation as evaluation
else:import magus_mtp_evaluation as evaluation
ACTIONS = (*PREDICTIONS,*SELECTION,*UPDATES,*EVALUATIONS,*TRAINING_ONLY)
ACCURATE_DATA='accurate-fit-input.cfg'
MERGED='updated-train.cfg'
DELTA='added-labels.cfg'
SELECTION_ARCHIVE='mtp-selection.zip'
RECIPES = {'magus-mtp-shared-'+a:a for a in ACTIONS}
HELPERS = ('magus_mtp_shared.py','magus_mtp_actions.py','magus_mtp_evaluation.py','magus_mtp_comparison.py','magus_mtp_selection.py','magus_mtp_dataset.py','magus_tblite_queue.py','magus_cpu_input.py','magus_cpu_output.py','magus_frames.py','source_git_identity.py')
PORTS = {'config':('config.yaml','yaml'), 'structures':('structures.traj','ase-traj'),
         'dataset':('shared-train.cfg','mlip-cfg'),
         **{level.lower():('inputFold/'+level+'/pot.mtp','mlip-potential') for level in LEVELS}}
ARGV = ['calculate','structures.traj','-i','config.yaml','--mode','scf']
COMMIT = 'eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST = 'abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'


def queue_programs(definition,profile):
    from . import magus_external as external
    if definition['id'] not in RECIPES:return external.queue_identity(definition,profile)
    exe=profile['environment']['executables'].get('mlp')
    if definition.get('dependencies')!=['mlp'] or not exe:raise ValueError('Register the MLIP mlp program in the selected environment')
    return external.identities({'mlp':exe})


def action_for(params):
    if not isinstance(params,dict) or set(params)!={'mtp_shared'} or params['mtp_shared'] not in ACTIONS:
        raise ValueError('Select a reviewed MTP fitting, prediction, reference evaluation, candidate selection or dataset update operation')
    return params['mtp_shared']


def ports(action):
    if action not in ACTIONS:raise ValueError('Unknown shared MTP action')
    return {k:v for k,v in PORTS.items() if k!='structures' or action not in TRAINING_ONLY}


def artifacts(action):
    if action not in ACTIONS:raise ValueError('Unknown shared MTP action')
    if action in TRAINING_ONLY:return [REPORT,ACCURATE_DATA,'fitted-robust.mtp','fitted-accurate.mtp']
    if action in EVALUATIONS:return [REPORT,evaluation.REFERENCE,*map(evaluation.logfile,EVALUATIONS[action])]
    primary=MERGED if action in UPDATES else SELECTION_ARCHIVE if action in SELECTION else 'out.traj'
    return [REPORT,primary,*([DELTA] if action in UPDATES else []),*(['fitted-robust.mtp','fitted-accurate.mtp'] if action in FIT else []),*(['robust-predictions.traj'] if len(PREDICTIONS.get(action,()))==2 else [])]


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());argv=run.get('command') or []
    if len(argv)!=4 or argv[1:3]!=[entry,'queue'] or (run.get('bound_invocation') or {}).get('version',{}).get('tool_executable')!=entry:return ()
    action=argv[-1]
    return tuple('simulation/'+n for n in [*artifacts(action),*(['magus-frames.jsonl'] if action in PREDICTIONS else []),'magus-receipt.json'])


def finite(v):return type(v) in (int,float) and math.isfinite(v)


def config(cfg,action):
    if action not in ACTIONS or not isinstance(cfg,dict) or set(cfg)-{'symbols','formula','pressure','MainCalculator','MLCalculator'}:raise ValueError('Use the two-level MLCalculator configuration')
    symbols=cfg.get('symbols'); formula=cfg.get('formula')
    if not isinstance(symbols,list) or not symbols or not all(isinstance(s,str) and re.fullmatch('[A-Z][a-z]?',s) for s in symbols) or len(set(symbols))!=len(symbols):raise ValueError('Declare distinct elements in the MLIP type order')
    if not isinstance(formula,list) or len(formula)!=len(symbols) or any(type(v) is not int or v<1 for v in formula):raise ValueError('Use a positive integer formula matching the elements')
    if cfg.get('MainCalculator')!={'calculator':'lj','jobPrefix':'Reference','mode':'serial'}:raise ValueError('Use the non-evaluated serial Reference stage required by the native ML constructor')
    ml=cfg.get('MLCalculator');training={'nEpoch','weights','scaled_by_force'}
    if not isinstance(ml,dict) or set(ml)-{'connect','calculator','jobPrefix','mode'}-(training if action in FIT else set()):raise ValueError('Use only native MTP options for the selected operation')
    names=ml.get('calculator');p=cfg.get('pressure',0)
    if ml.get('connect')!='share-trainset' or ml.get('jobPrefix')!=list(LEVELS) or not isinstance(names,list) or len(names)!=2 or any(n not in ('mtp','mtp2') for n in names) or ml.get('mode') not in ('serial',['serial','serial']) or not finite(p):raise ValueError('Select robust and accurate serial MTP levels in that order, with finite pressure')
    out={'action':action,'levels':list(LEVELS),'calculators':names,'symbols':symbols,'pressure_GPa':p,'connector':'share-trainset'}
    if action in FIT:
        epochs=ml.get('nEpoch',200);weights=ml.get('weights',[1.,0.01,0.001]);scales=ml.get('scaled_by_force',0.)
        scales=scales if isinstance(scales,list) else [scales,scales]
        if type(epochs) is not int or epochs<1 or not isinstance(weights,list) or len(weights)!=3 or len(scales)!=2 or any(not finite(v) or v<0 for v in [*weights,*scales]):raise ValueError('Use a positive integer nEpoch, three E/F/stress weights and finite nonnegative force scaling')
        out.update(epochs=epochs,weights=weights,scales=scales)
    return out


def fit_report(plan,shared_sha,accurate_sha):
    return {'shared_sha256':shared_sha,'accurate_data_sha256':accurate_sha,'max_iterations':plan['epochs'],'weights':plan['weights'],'force_scales':plan['scales'],'reference_calculations':0}


def check_trace(action,checked,report):
    calls=report['calls'];snap=checked['inputs'];outputs=report['outputs'];fit=action in FIT;levels=PREDICTIONS.get(action,())
    expected=([(l,'train') for l in LEVELS] if fit else [])+([(SELECTION[action],'select')] if action in SELECTION else [(l,'predict') for l in levels])
    if action in EVALUATIONS:
        if report.get('shared_copies')!=[]:raise ValueError('Reference evaluation may not update training data')
        evaluation.verify(checked,report,EVALUATIONS[action]);return
    training_sha=snap['shared-train.cfg']
    if action in UPDATES:
        u=report['dataset_update'];training_sha=outputs[MERGED]['sha256']
        if (u['levels']!=list(LEVELS) or u['previous_frames']!=checked['dataset_frames'] or u['added_frames']!=checked['frames'] or u['total_frames']!=checked['dataset_frames']+checked['frames'] or u['source_sha256']!=snap['structures.traj'] or u['previous_sha256']!=snap['shared-train.cfg'] or u['merged_sha256']!=training_sha or u['added_sha256']!=outputs[DELTA]['sha256'] or u['reference_calculations']!=0 or any(k in report for k in ('selection','comparison','predictions'))):raise ValueError('Dataset append does not match the frozen trajectory, original CFG and returned dataset')
    if [(r['stage'],r['operation']) for r in calls]!=expected or report.get('shared_copies')!=([{'from':'Robust','to':'Accurate','sha256':training_sha}] if fit else []):raise ValueError('Unexpected native MTP calls or dataset transfer')
    for i,level in enumerate(LEVELS if fit else ()):
        if calls[i]['input_model_sha256']!=snap[f'inputFold/{level}/pot.mtp'] or calls[i]['output_sha256']!=outputs['fitted-'+level.lower()+'.mtp']['sha256']:raise ValueError('Fitted level does not match its frozen potential')
    if fit and calls[0]['data_sha256']!=training_sha:raise ValueError('Unexpected MLIP training input')
    if action in TRAINING_ONLY:
        # The Accurate stage rewrites its own train.cfg before MLIP opens it.
        # Its actual training input can therefore differ from the byte-identical shared copy.
        accurate_sha=outputs[ACCURATE_DATA]['sha256'];plan=checked['plan']
        expected_fit=fit_report(plan,training_sha,accurate_sha)
        if (not 2<=checked['dataset_frames']<=50000 or set(snap)!={n for n,_ in ports(action).values()} or calls[1]['data_sha256']!=accurate_sha or set(outputs)!=set(artifacts(action)[1:]) or report.get('fit_report')!=expected_fit or any(k in report for k in ('frames','predictions','evaluation','comparison','selection','dataset_update'))):raise ValueError('Standalone fit differs from its project data, stage inputs, fitted models or operation')
        return
    if action in UPDATES:return
    if action in SELECTION:
        s=report['selection'];call=calls[-1];rows=s['frames'];members=s['members']
        selected_model=outputs['fitted-robust.mtp']['sha256'] if fit else snap['inputFold/Robust/pot.mtp']
        if (call['input_model_sha256']!=selected_model or call['train_sha256']!=snap['shared-train.cfg'] or s['stage']!='Robust' or s['reference_labels'] is not False or s['candidate_count']!=checked['frames'] or s['source_sha256']!=snap['structures.traj'] or s['archive_sha256']!=outputs[SELECTION_ARCHIVE]['sha256'] or report.get('comparison') is not None or 'predictions' in report):raise ValueError('Selection differs from the frozen Robust model, dataset, candidates or archive')
        if not isinstance(rows,list) or not 0<=len(rows)<=checked['frames'] or s['selected_count']!=len(rows) or any(type(r['source_frame']) is not int or not 0<=r['source_frame']<checked['frames'] or type(r['atoms']) is not int or not 1<=r['atoms']<=256 or not isinstance(r['formula'],str) or not r['formula'] for r in rows) or len({r['source_frame'] for r in rows})!=len(rows):raise ValueError('Invalid native selection source frames')
        if set(members)!=({'mlFold/Robust/new.cfg','mlFold/Robust/diff.cfg'}|({'selected.traj'} if rows else set())) or members['mlFold/Robust/new.cfg']!=call['data_sha256'] or members['mlFold/Robust/diff.cfg']!=call['output_sha256'] or not all(isinstance(h,str) and re.fullmatch('[0-9a-f]{64}',h) for h in members.values()):raise ValueError('Native selection files differ from its recorded call')
        return
    predictions=calls[-len(levels):]
    for level,call in zip(levels,predictions):
        expected_sha=outputs['fitted-'+level.lower()+'.mtp']['sha256'] if fit else snap[f'inputFold/{level}/pot.mtp']
        if call['input_model_sha256']!=expected_sha:raise ValueError('Prediction did not use the selected MTP at '+level)
    comp=report.get('comparison')
    if len(levels)==2:
        if predictions[0]['data_sha256']!=predictions[1]['data_sha256']:raise ValueError('Prediction levels did not receive identical CFG input')
        if not isinstance(comp,dict) or comp.get('direction')!='Accurate-Robust' or comp.get('source_sha256')!=snap['structures.traj'] or comp.get('robust_sha256')!=outputs['robust-predictions.traj']['sha256'] or comp.get('accurate_sha256')!=outputs['out.traj']['sha256']:raise ValueError('Unbound MTP comparison trajectories')
        rows=comp.get('frames');summaries=report['predictions']
        if not isinstance(rows,list) or len(rows)!=checked['frames'] or len(rows)!=len(summaries) or any(r['frame']!=i or r['formula']!=summaries[i]['formula'] or type(r['atoms']) is not int or not 1<=r['atoms']<=256 or not all(finite(r[k]) for k in ('delta_energy_eV_atom','max_delta_force_eV_A','max_delta_stress_eV_A3')) or min(r['max_delta_force_eV_A'],r['max_delta_stress_eV_A3'])<0 for i,r in enumerate(rows)):raise ValueError('Incomplete or nonfinite paired MTP differences')
    elif comp is not None:raise ValueError('A single-level prediction cannot provide two-level differences')


def potential(path,count,trained):
    if path.resolve()!=path or not path.is_file() or not 0<path.stat().st_size<=128<<20:raise ValueError('Invalid MLIP potential file')
    fields={};wanted={b'version',b'species_count',b'species_coeffs',b'moment_coeffs'}
    with path.open('rb') as f:
        if f.readline(128).strip()!=b'MTP':raise ValueError('Expected a text MTP potential')
        for line in f:
            key,sep,value=line.partition(b'=');key=key.strip()
            if sep and key in wanted:
                if key in fields:raise ValueError('Repeated MTP header field')
                fields[key]=value.strip()
    if int(fields.get(b'species_count',b'0'))!=count:raise ValueError('MTP species_count differs from the declared type order')
    if trained and (not fields.get(b'moment_coeffs',b'').startswith(b'{') or not fields.get(b'species_coeffs',b'').startswith(b'{')):raise ValueError('Predict with a fitted MTP, not an unparameterized training template')
    return {'species_count':count,'version':fields.get(b'version',b'').decode('ascii')[:128]}


def check_cfg(path,species_count,fit,pressure_density=0.,*,predicted=False,geometry_only=False,labeled=False,max_frames=50000):
    """Bound allocations before entering the pinned parser. Handle native CFG records, not Python objects."""
    if path.resolve()!=path or not path.is_file() or path.stat().st_size>128<<20:raise ValueError('Invalid MLIP training file')
    frames=0;block=None;enthalpies=set()
    with path.open(encoding='ascii') as stream:
        def line():
            raw=stream.readline(8193)
            if len(raw)>8192:raise ValueError('Oversized MLIP record')
            return raw
        def numbers(count):
            vals=[float(x) for x in line().split()]
            if len(vals)!=count or not all(math.isfinite(x) for x in vals):raise ValueError('Expected finite numerical CFG values')
            return vals
        while raw:=line():
            key=' '.join(raw.split())
            if not key:continue
            if key=='BEGIN_CFG' and block is None:block={};continue
            if block is None:raise ValueError('Expected a native BEGIN_CFG record')
            field=key.split(':')[0]
            if field in block:raise ValueError('Repeated training record field: '+field)
            if key=='Size':
                n=int(line().strip());block[field]=n
                if not 1<=n<=4096:raise ValueError('MLIP training frame exceeds the atom budget')
            elif key=='Supercell':
                block[field]=[numbers(3) for _ in range(3)]
            elif key.startswith('AtomData:'):
                cols=key.split()[1:];required={'id','type','cartes_x','cartes_y','cartes_z'}|({'fx','fy','fz'} if fit or predicted or labeled else set())
                if not required<=set(cols) or len(cols)!=len(set(cols)) or not block.get('Size'):raise ValueError('Invalid or incomplete native MLIP atom columns')
                seen=set()
                for _ in range(block['Size']):
                    words=line().split()
                    if len(words)!=len(cols):raise ValueError('Invalid atom row')
                    row=dict(zip(cols,words));i=int(row['id']);t=int(row['type'])
                    if not 1<=i<=block['Size'] or i in seen or not 0<=t<species_count or any(not math.isfinite(float(row[k])) for k in set(cols)&{'cartes_x','cartes_y','cartes_z','fx','fy','fz','site_en'}):raise ValueError('Invalid MLIP atom index, type or label')
                    seen.add(i)
                block[field]=True
            elif key=='Energy':block[field]=numbers(1)[0]
            elif key=='PlusStress: xx yy zz yz xz xy':block[field]=numbers(6)
            elif key.startswith('Feature identification '):
                if not block.get('AtomData') or 'identification' in block or len(key.split())!=3:raise ValueError('Invalid or repeated CFG frame identifier')
                block['identification']=int(key.split()[2])
            elif key.startswith('Feature ') and not any(s in key for s in ('BEGIN_CFG','Size','Supercell','AtomData','Energy','PlusStress','END_CFG','identification')):pass  # Inert metadata ignored by native load_cfg.
            elif key=='END_CFG':
                required={'Size','Supercell','AtomData'}|(set() if geometry_only else {'Energy'})
                if not required<=block.keys() or (fit or predicted or labeled) and 'PlusStress' not in block:raise ValueError('Missing CFG geometry or required scientific labels')
                a,b,c=block['Supercell'];volume=abs(a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]))
                if not finite(volume) or volume==0:raise ValueError('A periodic MLIP frame needs nonzero finite volume')
                if fit and len(enthalpies)<2:enthalpies.add((block['Energy']+pressure_density*volume)/block['Size'])
                block=None;frames+=1
                if frames>max_frames:raise ValueError('MLIP CFG exceeds the reviewed frame limit')
            else:raise ValueError('Unsupported MLIP input record: '+key[:64])
    if block is not None or (fit or predicted) and not frames:raise ValueError('Incomplete or empty labeled CFG dataset')
    if fit and len(enthalpies)<2:raise ValueError('Native accurate-stage weighting needs distinct enthalpies per atom')
    return frames
