"""Static and data-only bindings against the pinned source. Never launch MLIP or instantiate a scientific calculator."""
import ast
from copy import deepcopy
from itertools import product
import json
import os
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'backend/worker'))
from studio_worker.tools import magus_adapter,magus_mtp_shared as spec,magus_mtp_shared_driver as driver
from studio_worker.tools.magus_queue_recipes import recipes
from studio_worker.tools.resource_tool_manifest import args_for,manifest


def rejects(fn,*args,**kw):
    try:fn(*args,**kw)
    except ValueError:return
    raise AssertionError('Expected rejection: '+fn.__name__)


def check(src):
    calc=src/'magus/calculators';tree=ast.parse((calc/'mtp.py').read_bytes());classes={n.name:n for n in tree.body if isinstance(n,ast.ClassDef)}
    assert classes['MTPSelectCalculator2'].bases[0].id=='MTPSelectCalculator' and not any(getattr(n,'name',None) in ('scf_','train') for n in classes['MTPSelectCalculator2'].body)
    def method(c,name):return next(n for n in classes[c].body if isinstance(n,ast.FunctionDef) and n.name==name)
    # Run only the connector's two routing methods on sentinels; observe the actual copy via a temporary directory.
    cls='TwoShareMTPCalculator';assert classes[cls].decorator_list[0].args[0].value=='share-trainset'
    ns={'log':SimpleNamespace(debug=lambda *a:None),'shutil':shutil};exec(compile(ast.Module([method(cls,'train'),method(cls,'scf_')],[]),'native-routing','exec'),ns)
    with TemporaryDirectory() as td:
        root=Path(td);seen=[]
        def level(name):
            d=root/name;d.mkdir();(d/'train.cfg').write_text(name);return SimpleNamespace(ml_dir=str(d),trainset=[],train=lambda:seen.append((name,(d/'train.cfg').read_text())),scf=lambda f:f+[name])
        c=SimpleNamespace(mtp1=level('Robust'),mtp2=level('Accurate'),mtp2_train_len=0)
        ns['train'](c);assert seen==[('Robust','Robust'),('Accurate','Robust')] and ns['scf_'](c,[])==['Accurate'] and ns['scf_'](c,[],level='robust')==['Robust']
        # Derive the argument strings from the native AST; only the subprocess interface is a mock.
        class_name='MTPSelectCalculator';program=root/'mlp';program.write_text('never executed');program.chmod(0o700);envp={'environment':{'executables':{'mlp':str(program)}}}
        rows=[r for r in recipes(Path('/static/fixtures')) if r['id'] in spec.RECIPES];assert len(rows)==len(spec.ACTIONS)
        checked=json.loads((src/'aimlab-tools/manifest.json').read_bytes());env={'executables':{'python':'/static/python','magus':'/static/magus'},'magus_source':{'source_commit':spec.COMMIT},'magus_registered_runtime':{'programs':{'mlp':{}}}}
        n=0;cfg={'symbols':['Al'],'formula':[1],'MainCalculator':{'calculator':'lj','mode':'serial','jobPrefix':'Reference'},'MLCalculator':{'mode':'serial','calculator':[],'connect':'share-trainset','jobPrefix':list(spec.LEVELS)}}
        for r in rows:
            manifest(r,'custom');action=spec.RECIPES[r['id']];opts={'mtp_shared':action};fs={v[0]:'unused' for v in spec.ports(action).values()};entry=r['source']['executable'];args=args_for(r,{})
            ident=spec.queue_programs(r,envp)['mlp'];assert driver.program(ident)==str(program) and r['dependencies']==['mlp']
            rejects(spec.queue_programs,r,{'environment':{'executables':{}}});rejects(args_for,r,{'mtp_shared':action})
            assert all(Path(entry).with_name(f).is_file() for f in r['support_files']);assert {v['filename'] for v in r['inputs'].values()}==set(fs)
            for key in ('nEpoch','weights','scaled_by_force'):cfg['MLCalculator'].pop(key,None)
            if action in spec.FIT:cfg['MLCalculator'].update(nEpoch=6,weights=[2,0.02,0.002],scaled_by_force=[0.1,0.2])
            for pair in product(('mtp','mtp2'),repeat=2):
                cfg['MLCalculator']['calculator']=list(pair);p=spec.config(cfg,action);assert p['calculators']==list(pair)
                with patch.object(magus_adapter,'source_manifest',return_value=(src,checked)),patch.object(magus_adapter,'executables',return_value=('/static/magus','/static/python')):
                    local=magus_adapter.prepare('magus.calculate',{'inputs':fs,'parameters':opts},env)
                    rejects(magus_adapter.prepare,'magus.calculate',{'inputs':{**fs,'unknown':'unused'},'parameters':opts},env)
                    rejects(magus_adapter.prepare,'magus.calculate',{'inputs':fs,'parameters':opts},{**env,'magus_registered_runtime':{}})
                assert local[-3:]==[entry,'local',action] and args==['queue',action]
                owned={'command':['/static/python',entry,*args],'bound_invocation':{'version':{'tool_executable':entry}}};files=spec.collection(owned)
                assert len(files)==len(spec.artifacts(action))+(2 if action in spec.PREDICTIONS else 1);assert spec.collection({**owned,'bound_invocation':{}})==()
                n+=1
            invalid=deepcopy(cfg);invalid['MLCalculator']['mtp_runner']='some program';rejects(spec.config,invalid,action)
            if action in spec.TRAINING_ONLY:
                assert 'structures.traj' not in fs and 'structures' not in r['test']['inputs'] and 'calculated' not in r['outputs']
                assert set(v['filename'] for v in r['outputs'].values())==set(spec.artifacts(action))|{'magus-receipt.json'}
                assert 'simulation/out.traj' not in files and 'simulation/magus-frames.jsonl' not in files
                continue
            if action in spec.EVALUATIONS:
                assert 'simulation/'+spec.evaluation.REFERENCE in files and all('simulation/'+spec.evaluation.logfile(s) in files for s in spec.EVALUATIONS[action])
                assert 'calculated' not in r['outputs'] and 'simulation/out.traj' not in files
                continue
            if action in spec.UPDATES:
                assert all('simulation/'+n in files for n in (spec.MERGED,spec.DELTA)) and 'calculated' not in r['outputs']
                continue
            if action in spec.SELECTION:
                assert 'simulation/'+spec.SELECTION_ARCHIVE in files and 'simulation/out.traj' not in files
                assert 'selection' in r['outputs'] and 'calculated' not in r['outputs']
                continue  # Selection trace and empty-result cases are separate from SCF fixtures.
            job=root/action;job.mkdir();caller=driver.NativeCalls(job,p,ident);levels=spec.PREDICTIONS[action];fit=action in spec.FIT
            def assignment(fn,name):return next(x.value for x in ast.walk(method(class_name,fn)) if isinstance(x,ast.Assign) and any(getattr(t,'id',None)==name for t in x.targets))
            def text(fn,name,**v):return eval(compile(ast.Expression(assignment(fn,name)),'native-argument-binding','eval'),{'__builtins__':{}},v)
            fake=SimpleNamespace(mtp_runner='mpirun',mtp_exe='mlp',num_core=1);original=Path.cwd()
            try:
                for stage in spec.LEVELS if fit else ():
                    folder2=job/'mlFold'/stage;folder2.mkdir(parents=True);os.chdir(folder2);(folder2/'pot.mtp').write_text('MTP\nversion = 1.1.0\nspecies_count = 1\nmoment_coeffs = {0}\nspecies_coeffs = {0}\n');(folder2/'train.cfg').write_text('data');caller.current=(stage,'train');fake.weights=p['weights'];fake.ignore_weights=stage=='Robust';fake.scaled_by_force=p['scales'][spec.LEVELS.index(stage)]
                    cmd=text('train','content',self=fake,epoch=p['epochs']);rejects(caller.call,cmd+'unexpected',shell=True)
                    with patch.object(driver.subprocess,'run',return_value=SimpleNamespace(returncode=0)) as proc:caller.call(cmd,shell=True);assert proc.call_args.args[0][0:2]==[str(program),'train'] and 'shell' not in proc.call_args.kwargs
                os.chdir(job);template='BEGIN_CFG\nSize\n1\nSupercell\n1 0 0\n0 1 0\n0 0 1\nAtomData: id type cartes_x cartes_y cartes_z fx fy fz\n1 0 0 0 0 0 0 0\nEnergy\n-1\nPlusStress: xx yy zz yz xz xy\n0 0 0 0 0 0\nEND_CFG\n';(root/'fixture.cfg').write_text(template)
                snap={'shared-train.cfg':'dataset','structures.traj':'input'};outputs={}
                for level in levels:
                    folder=job/'calcFold'/level/'epoch00';folder.mkdir(parents=True);caller.current=(level,'predict')
                    if fit:shutil.copyfile(job/'mlFold'/level/'pot.mtp',folder/'pot.mtp')
                    else:(folder/'pot.mtp').write_text(level)
                    (folder/'to_scf.cfg').write_text('identical input');cmd=text('scf_','exeCmd',self=fake,basedir=str(folder))
                    with patch.object(driver.subprocess,'run',side_effect=lambda *a,**kw:(shutil.copyfile(root/'fixture.cfg',folder/'scf_out.cfg'),SimpleNamespace(returncode=0))[1]) as proc:
                        caller.call(cmd,shell=True);assert proc.call_args.args[0][0:2]==[str(program),'calc-efs']
                    snap[f'inputFold/{level}/pot.mtp']=caller.trace[-1]['input_model_sha256']
                calls=deepcopy(caller.trace);assert len(calls)==len(levels)+2*int(fit)
                if fit:
                    snap['shared-train.cfg']=calls[0]['data_sha256']
                    for i,level in enumerate(spec.LEVELS):
                        snap[f'inputFold/{level}/pot.mtp']=calls[i]['input_model_sha256'];outputs['fitted-'+level.lower()+'.mtp']={'sha256':calls[i]['output_sha256']}
                frozen={'inputs':snap,'frames':1};report={'calls':calls,'outputs':outputs,'shared_copies':[{'from':'Robust','to':'Accurate','sha256':snap['shared-train.cfg']}] if fit else []}
                if len(levels)==2:
                    outputs.update({'out.traj':{'sha256':'a'},'robust-predictions.traj':{'sha256':'r'}});report['predictions']=[{'formula':'Al'}]
                    report['comparison']={'direction':'Accurate-Robust','source_sha256':'input','robust_sha256':'r','accurate_sha256':'a','frames':[{'frame':0,'formula':'Al','atoms':1,'delta_energy_eV_atom':-1,'max_delta_force_eV_A':0,'max_delta_stress_eV_A3':0}]}
                    wrong=deepcopy(report);wrong['comparison']['accurate_sha256']='r';rejects(spec.check_trace,action,frozen,wrong)
                    wrong=deepcopy(report);wrong['calls'][-2]['data_sha256']='different input';rejects(spec.check_trace,action,frozen,wrong)
                spec.check_trace(action,frozen,report);wrong=deepcopy(report);wrong['calls'][-1]['input_model_sha256']='another model';rejects(spec.check_trace,action,frozen,wrong)
                if fit:wrong=deepcopy(report);wrong['shared_copies']=[];rejects(spec.check_trace,action,frozen,wrong)
            finally:os.chdir(original)
        f=root/'fixture.cfg';f.write_text(template+template.replace('Energy\n-1','Energy\n-2'));assert spec.check_cfg(f,1,True)==2
        for bad in (template.replace('Size\n1','Size\n9999999999'),template.replace('1 0 0 0 0 0 0 0','1 5 0 0 0 0 0 0'),template.replace('-1','nan'),template.replace('END_CFG',''),template+template):f.write_text(bad);rejects(spec.check_cfg,f,1,True)
        examples=src/'examples';spec.potential(examples/'02--2-B12-MTP/inputFold/MTP/pot.mtp',1,True);bare=examples/'07--3-Al-EMT-MTP/inputFold/MTP/pot.mtp';spec.potential(bare,1,False);rejects(spec.potential,bare,1,True)
    print(f'Passed {n} two-level plugin/action bindings, native dataset copy/default SCF routing, native train/calc-efs argv with a mocked process, model and CFG checks. No engine or scheduler launched.')

if __name__=='__main__':check(Path(sys.argv[1]).resolve())
