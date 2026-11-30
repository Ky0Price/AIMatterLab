"""Check native stage selection and binding without importing MAGUS, ASE or an ML runtime."""
import ast
from copy import deepcopy
from itertools import product
import json
from pathlib import Path
import sys
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend/worker'))
from studio_worker.tools import magus_adapter as adapter,magus_stage_plan as stages
from studio_worker.tools.magus_queue_recipes import recipes
from studio_worker.tools.resource_tool_manifest import args_for,manifest


def rejects(fn,*args):
    try:fn(*args)
    except ValueError:return
    raise AssertionError('Expected rejection: '+str(args))


def main(src):
    registry=ast.parse((src/'magus/calculators/__init__.py').read_bytes());base=ast.parse((src/'magus/calculators/base.py').read_bytes())
    upstream={x.targets[0].id:ast.literal_eval(x.value) for x in registry.body if isinstance(x,ast.Assign) and isinstance(x.targets[0],ast.Name) and x.targets[0].id in ('need_convert','CALCULATOR_MODULES','CALCULATOR_CONNECT_MODULES')}
    assert {v['calculator'] for v in stages.PROFILES.values()}<=upstream['CALCULATOR_MODULES'].keys() and stages.OPTIONS|{'mode','calculator','jobPrefix'}<=set(upstream['need_convert']) and 'pressure' not in upstream['need_convert']
    assert upstream['CALCULATOR_CONNECT_MODULES']['naive']=='base'
    connector=next(x for x in base.body if isinstance(x,ast.ClassDef) and x.name=='AdjointCalculator');reg=connector.decorator_list[0];assert reg.args[0].value=='naive'
    methods={x.name:x for x in connector.body if isinstance(x,ast.FunctionDef)}
    # Execute only the two inspected pure routing methods on toy list sentinels, not the engine.
    tree=ast.Module([methods['scf_'],methods['relax_']],type_ignores=[]);namespace={};exec(compile(tree,'native-routing','exec'),{'__builtins__':{}},namespace)
    class Item:
        def __init__(self,name):self.name=name
        def scf(self,frames):return frames+[self.name]
        def relax(self,frames,*args,**kwargs):return frames+[self.name]
    class Sequence:pass
    reviewed=json.loads((src/'aimlab-tools/manifest.json').read_bytes());env={'executables':{'magus':'/static/magus','python':'/static/python'},'magus_source':{'source_commit':stages.COMMIT}}
    rows={stages.recipe_function(r['id']):r for r in recipes(Path('/static/workfile')) if stages.recipe_function(r['id']) and r['id']!=stages.POOL_RECIPE}
    assert set(rows)=={'calculate','search'};count=0
    for fn,r in rows.items():
        manifest(r,'custom');driver=r['source']['executable'];assert all(Path(driver).with_name(n).is_file() for n in r['support_files']);assert set(r['inputs'])==set(stages.ports(stages.binding(fn,r['parameters'])))
        names=set(stages.PROFILES)-(set(stages.MOLECULAR_ONLY) if fn=='search' else set())
        for pair in product(sorted(names),repeat=2):
            for mode in (('relax','scf') if fn=='calculate' else ('relax',)):
                params={'stage_chain':f'A:{pair[0]},B:{pair[1]}',**({'mode':mode} if fn=='calculate' else {})}
                if mode=='relax' and 'xtb' in pair and any(k.startswith('quip-') for k in pair):
                    rejects(stages.binding,fn,params);continue
                p=stages.binding(fn,params)
                seq=Sequence();seq.calclist=[Item('A'),Item('B')];assert namespace[mode+'_'](seq,[])==p['expected_order']
                cfg={'symbols':['Al'],'formula':[1],'MainCalculator':{'calculator':[stages.PROFILES[k]['calculator'] for k in pair],'jobPrefix':['A','B'],'mode':'serial','maxStep':[3,4],'relaxLattice':False},**({'popSize':3,'numGen':2,'saveGood':1} if fn=='search' else {})};stages.config(p,cfg)
                fs={n:'unused' for n,_ in stages.ports(p).values()};cmd=[env['executables']['python'],driver,*args_for(r,params)]
                assert stages.queue_args(cmd)==p and stages.collection({'bound_invocation':{'version':{'tool_executable':driver}},'command':cmd})
                with patch.object(adapter,'source_manifest',return_value=(src,reviewed)),patch.object(adapter,'executables',return_value=('/static/magus','/static/python')):
                    local=adapter.prepare('magus.'+fn,{'inputs':fs,'parameters':params},env);assert local[-4:]==['local',*cmd[-3:]]
                    rejects(adapter.prepare,'magus.'+fn,{'inputs':{**fs,'extra.dat':'unused'},'parameters':params},env)
                for invalid in ({'mode':'parallel'},{'preProcessing':'command'},{'jobPrefix':['B','A']},{'eps':[0.1]},{'connect':'share-trainset'}):
                    other=deepcopy(cfg);other['MainCalculator'].update(invalid);rejects(stages.config,p,other)
                count+=1
    both=stages.binding('calculate',{'stage_chain':'SW:quip-sw,GAP:quip-gap','mode':'scf'})
    assert [s['calculator'] for s in both['stages']]==['quip','quip'] and both['expected_order']==['GAP']
    bound=stages.ports(both);assert bound['stage-1-model'][0]=='inputFold/SW/potential.xml' and bound['stage-2-model'][0]=='inputFold/GAP/gap.xml'
    # Optional on-demand binding check for the explicit-pool grant; no engine is imported.
    pool=next(r for r in recipes(Path('/static/workfile')) if r['id']==stages.POOL_RECIPE)
    cmd=[env['executables']['python'],pool['source']['executable'],*args_for(pool,pool['parameters'])]
    params={**pool['parameters'],'stage_pool':True};plan=stages.binding('search',params);inputs={v[0]:'unused' for v in stages.ports(plan).values()}
    assert stages.queue_args(cmd)==plan and plan['stage_pool'] and stages.native_args(plan)[-2:]==['--formula-pool',stages.POOL]
    assert {v['filename'] for v in pool['inputs'].values()}==set(inputs)
    with patch.object(adapter,'source_manifest',return_value=(src,reviewed)),patch.object(adapter,'executables',return_value=('/static/magus','/static/python')):
        assert adapter.prepare('magus.search',{'inputs':inputs,'parameters':params},env)[-1]=='pool'
        # On-demand only: native search argv stays unchanged; the local driver binds seed names.
        seed_files=['Seeds/POSCARS_1','Seeds/seeds_1.traj','Seeds/seeds_2.traj']
        extended={**inputs,**dict.fromkeys(seed_files,'unused')}
        assert list(stages.ports(plan,seed_files))[1:4]==['seed-xdatcar-1','seed-traj-1','seed-traj-2']
        assert adapter.prepare('magus.search',{'inputs':extended,'parameters':params},env)[-4:]==['--seed-files',*seed_files]
        for filename in ('Seeds/seeds_0.traj','Seeds/POSCARS_01','Seeds/../seeds_2.traj','Seeds/random.traj'):
            rejects(stages.ports,plan,[filename])
    for text in ('../A:lj,B:emt','A:lj,A:emt','A:other,B:emt','A:emt'):
        rejects(stages.decode,text)
    rejects(stages.binding,'search',{'stage_chain':'A:emt,B:xtb'})
    print(f'Passed: {count} ordered pairs/modes checked against pinned native routing and both project binders. No scientific processes or scheduler.')

if __name__=='__main__':main(Path(sys.argv[1]))
