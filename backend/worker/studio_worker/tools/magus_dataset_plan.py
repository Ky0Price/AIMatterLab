"""Project contracts for native labeled dataset updates without constructing a potential."""
import hashlib
import json
import math
import re
from pathlib import Path

DRIVER='magus_dataset_driver.py'
REPORT='dataset-update.json'
LINEAGE='dataset-frames.json'
PARTS=('train','valid','test')
DP='dp-otf'
DP_ARCHIVE='deepmd-npy.zip'
DP_TRAJ='data.traj'
PLUGINS={'mace':'MACECalculator','mattersim':'MSIMCalculator',DP:'OTFDPCalculator'}
RECIPES={'magus-dataset-'+k+('-append' if previous else ''):(k,previous) for k in PLUGINS for previous in (False,True)}
HELPERS=('magus_dataset_plan.py','magus_dataset_labels.py','magus_mtp_dataset.py','magus_cpu_input.py','magus_cpu_output.py','source_git_identity.py')
COMMIT='eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST='abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'


def operation(params):
    if not isinstance(params,dict) or set(params)-{'dataset_plugin','dataset_previous'} or params.get('dataset_plugin') not in PLUGINS or type(params.get('dataset_previous',False)) is not bool:raise ValueError('Choose a native dataset plugin and whether to append to its previous labels')
    return params['dataset_plugin'],params.get('dataset_previous',False)


def helpers(plugin):return (*HELPERS,*(['magus_dp_dataset.py','magus_tblite_queue.py'] if plugin==DP else []))


def ports(previous,plugin=None):
    base={'config':('dataset.yaml','yaml'),'labels':('labels.traj','ase-traj')}
    if previous and plugin==DP:return {**base,'previous':('previous/data.traj','ase-traj')}
    if previous:base.update({k:('previous/all_'+k+'.xyz','extxyz') for k in PARTS})
    return base


def files(plugin=None):
    if plugin==DP:return [DP_ARCHIVE,DP_TRAJ]
    return [prefix+k+'.xyz' for prefix in ('','all_','new_') for k in PARTS]


def controls(cfg):
    if not isinstance(cfg,dict) or set(cfg)-{'split_ratios','train_mode','mix_ratio','seed','stress_unit'} or cfg.get('stress_unit')!='eV/A^3':raise ValueError('Declare stress_unit: eV/A^3 for the supplied tensile-positive ASE labels')
    ratios=cfg.get('split_ratios',[8,1,1]);mode=cfg.get('train_mode','all');mix=cfg.get('mix_ratio',1);seed=cfg.get('seed')
    if not isinstance(ratios,list) or len(ratios)!=3 or any(type(x) not in (int,float) or not math.isfinite(x) or x<0 for x in ratios) or not 0<sum(ratios)<math.inf:raise ValueError('Use three nonnegative finite split weights with positive sum')
    if mode not in ('new','all','mix') or type(seed) is not int or not 0<=seed<=2**32-1:raise ValueError('Select all/new/mix and an explicit 32-bit unsigned shuffle seed')
    if type(mix) not in (int,float) or not math.isfinite(mix*1000.0) or mix<0 or mode!='mix' and 'mix_ratio' in cfg:raise ValueError('Use a nonnegative finite mix_ratio only with train_mode: mix')
    return {'split_ratios':ratios,'train_mode':mode,'mix_ratio':mix,'seed':seed,'stress_unit':'eV/A^3'}


def args(plugin,previous):return [plugin,'append' if previous else 'fresh']


def dp_controls(cfg):
    if not isinstance(cfg,dict) or set(cfg)!={'type_map','stress_unit'} or cfg['stress_unit']!='eV/A^3':raise ValueError('Set the ordered DeePMD type_map and tensile ASE stress_unit: eV/A^3; this operation does not split or fit')
    t=cfg['type_map']
    if not isinstance(t,list) or not 1<=len(t)<=118 or not all(isinstance(s,str) and re.fullmatch('[A-Z][a-z]?',s) for s in t) or len(set(t))!=len(t):raise ValueError('Use distinct element symbols in DeePMD type-ID order')
    return {'type_map':t,'stress_unit':cfg['stress_unit']}


def source_digest(groups):
    return hashlib.sha256(json.dumps(groups,sort_keys=True,separators=(',',':')).encode()).hexdigest()


def verify_dp(q,rows):
    old=q['previous_frames'];new=q['new_frames'];systems=q['systems'];types=q['controls']['type_map'];members=set();sets=set();used=[];coverage={};sources={}
    if q['counts']!={'previous':old,'new':new,'total':old+new,'systems':len(systems)} or len(systems)>128 or not 0<new<=old+new<=1000 or bool(old)!=q['previous']:raise ValueError('Invalid DeePMD cumulative counts')
    for name,group in systems.items():
        counts=group['counts'];n=group['atoms'];parts=group['sets'];comp=','.join(map(str,counts))
        if not re.fullmatch('[A-Za-z][A-Za-z0-9_-]{0,239}',name) or len(counts)!=len(types) or any(type(k) is not int or k<0 for k in counts) or n!=sum(counts) or not 1<=n<=256 or comp in coverage or group['frames']!=sum(parts.values()) or set(parts)!={f'set.{i:03d}' for i in range(len(parts))}:raise ValueError('Invalid exported DeePMD systems or sets')
        coverage[comp]=group['frames'];members.update('data/'+name+'/'+k for k in ('type.raw','type_map.raw'))
        sources[comp]=[]
        for sub,count in sorted(parts.items()):
            key=name+'/'+sub;sets.add(key);seq=rows['files'][key];members.update('data/'+key+'/'+k+'.npy' for k in ('box','coord','energy','force','virial'))
            if not count or count!=len(seq):raise ValueError('DeePMD set size differs from source map')
            for src,i,order in seq:
                if type(i) is not int or len(order)!=n or any(type(j) is not int for j in order) or sorted(order)!=list(range(n)):raise ValueError('Invalid source atom indices in DeePMD set')
                used.append((src,i));sources[comp].append([src,i])
    if source_digest(sources)!=q['composition_sources_sha256'] or coverage!=q['composition_frames'] or set(rows['files'])!=sets or set(rows['members'])!=members or not all(isinstance(h,str) and re.fullmatch('[a-f0-9]{64}',h) for h in rows['members'].values()) or sorted(used)!=sorted([('previous/data.traj',i) for i in range(old)]+[('labels.traj',i) for i in range(new)]):raise ValueError('Missing or duplicate source frames, compositions or array hashes in the DeePMD export')


def verify_report(q,checked,assets,rows):
    if any(q.get(k)!=v for k,v in checked.items()) or q.get('model_fits')!=0 or q.get('reference_calculations')!=0 or q.get('outputs')!=assets or rows.get('inputs')!=checked['inputs'] or rows.get('index_base')!=0:raise ValueError('Native dataset report or source-frame index differs from the reviewed run')
    if checked['plugin']==DP:return verify_dp(q,rows)
    if set(rows['files'])!=set(files()):raise ValueError('Split files differ from the selected operation')
    matched=[];mode=q['controls']['train_mode']
    for k in PARTS:
        old=q['previous_counts'][k];new=rows['files']['new_'+k+'.xyz'];total=rows['files']['all_'+k+'.xyz'];used=rows['files'][k+'.xyz'];n=len(new)
        if any(src!='labels.traj' or type(i) is not int for src,i in new) or total!=[['previous/all_'+k+'.xyz',i] for i in range(old)]+new:raise ValueError('Invalid cumulative frame lineage')
        matched.extend(i for _,i in new);unique={tuple(pair) for pair in used}
        if not unique<={tuple(pair) for pair in total}:raise ValueError('Effective split contains frames from another split')
        if mode=='all' or mode=='mix' and k=='test':valid=used==total
        elif mode=='new':valid=used==new
        else:
            m=min(round(n*q['controls']['mix_ratio']),len(total));valid=len(used)==m+n and used[m:]==new and len({tuple(pair) for pair in used[:m]})==m
        if not valid or q['counts'][k]!={'previous':old,'new':n,'cumulative':len(total),'effective':len(used),'repeated_source_rows':len(used)-len(unique)}:raise ValueError('Reported training mode or counts differ from the effective file membership')
    if sorted(matched)!=list(range(q['new_frames'])):raise ValueError('Missing or repeated source frames across new splits')


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());cmd=run.get('command') or [];v=(run.get('bound_invocation') or {}).get('version',{})
    if len(cmd)!=5 or cmd[1:3]!=[entry,'queue'] or v.get('tool_executable')!=entry or cmd[3] not in PLUGINS or cmd[4] not in ('append','fresh'):return ()
    return tuple('simulation/'+n for n in [REPORT,LINEAGE,*files(cmd[3]),'magus-receipt.json'])
