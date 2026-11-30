"""Reviewed starting points for the existing resource-private onboarding mechanism."""
from copy import deepcopy
from pathlib import Path

from studio_worker.tools.resource_tool_manifest import file_receipt


TRAIN_RECIPE = 'magus-search-train-nep'
POOL_TRAIN = 'magus-search-queue-train-nep'
QE_TRAIN = 'magus-search-qe-train-nep'
QE_TRAIN_DEPS = ['pw','nep','bwrap']
QE_RELAX_TRAIN = 'magus-search-qe-relax-train-nep'
QE_TRAIN_RECIPES = (QE_TRAIN,QE_RELAX_TRAIN)
TRAIN_RECIPES = (TRAIN_RECIPE,POOL_TRAIN,*QE_TRAIN_RECIPES)


def reviewed_trainer(definition, profile, allocation):
    """Pin a named dependency from the selected queue environment, never from input YAML or PATH."""
    if definition.get('id') not in TRAIN_RECIPES:
        return None
    import os
    path = profile['environment']['executables'].get('nep')
    if allocation.get('gpus') != 1 or not path:
        raise ValueError('Select a one-GPU allocation and register the GPUMD nep executable in this queue environment')
    if definition.get('dependencies') != (QE_TRAIN_DEPS if definition['id'] in QE_TRAIN_RECIPES else ['nep','bwrap'] if definition['id']==POOL_TRAIN else ['nep']) or not os.access(path, os.X_OK):
        raise ValueError('The MAGUS training recipe requires its registered executable dependency: nep')
    return file_receipt(path)


def reviewed_pw(definition,profile,allocation):
    joint=definition.get('id') in QE_TRAIN_RECIPES
    if not joint and definition.get('id') not in ('magus-calculate-qe','magus-calculate-qe-relax','magus-search-qe'):return None
    import os
    path=profile['environment']['executables'].get('pw')
    if not path or not os.access(path,os.X_OK) or allocation.get('gpus',0)!=int(joint) or definition.get('dependencies')!=(QE_TRAIN_DEPS if joint else ['pw','bwrap']):raise ValueError('Select the required allocation and register pw.x as pw, with bwrap, for this QE operation')
    return file_receipt(path)


def reviewed_programs(definition,profile):
    from . import magus_lammps_plan as lammps
    from .magus_mtp_shared import queue_programs
    from . import magus_dftb_plan as dftb
    from . import magus_fit_plan as fit
    from . import magus_native_plan as native
    return native.programs(definition,profile) or fit.programs(definition,profile) or lammps.programs(definition,profile) or dftb.programs(definition,profile) or queue_programs(definition,profile)


def recipes(workfile):
    entry = Path(__file__).with_name('magus_queue.py').resolve()
    source = {'kind':'installed','executable':str(entry),'sha256':file_receipt(entry)['sha256']}
    gen = 'symbols: [Al]\nformula: [1]\nmin_n_atoms: 4\nmax_n_atoms: 4\nspacegroup: [1]\nvolRatio: 3\ndRatio: 0.6\n'
    calc = 'MainCalculator: {calculator: emt, jobPrefix: EMT, mode: serial, maxStep: 2, relaxLattice: false}\n'
    seed = 'symbols: [Li]\nformula: [1]\nmin_n_atoms: 20\nmax_n_atoms: 64\ndistanceMatrix: [[1.0]]\nOffspringCreator: {guestperiod: {ratios: [[3,2],[3,4]]}}\n'
    fixtures={'structures':{'path':str(workfile/'Al.traj')},'host-guest-seed':{'path':str(workfile/'Li.vasp')},
              'template-EMT-emt':{'text':'{}\n'}, 'log':{'text':"ModuleNotFoundError: No module named 'torch'\n"}}
    ports={'config':('config.yaml','yaml'), 'structures':('structures.traj','ase-traj'),'host-guest-seed':('seed.vasp','ase-readable'),
           'template-EMT-emt':('inputFold/EMT/emt.yaml','yaml'), 'log':('log.txt','text')}
    def mapped(pairs): return {k:{'filename':n,'format':f} for k,(n,f) in pairs.items()}
    rows=[('generate',[],{'number':3},['{param:number}','1'],gen,{'structures':('gen.traj','ase-traj')}),
          ('generate-seed',['host-guest-seed'],{},['1'],seed,{'structures':('gen.traj','ase-traj')}),
          ('calculate',['structures','template-EMT-emt'],{'mode':'scf'},['{param:mode}'], 'symbols: [Al]\nformula: [4]\n'+calc,{'calculated':('out.traj','ase-traj')}),
          ('search',['template-EMT-emt'],{},[],gen+'initSize: 4\npopSize: 4\nnumGen: 1\nsaveGood: 1\n'+calc,{'results':('search-results.json','magus-search-results'),'structures':('final-generation.traj','ase-traj'),'log':ports['log']}),
          ('validate',[],{},['generate'],gen,{'report':('report.json','json')}),('doctor',[],{},[],None,{'report':('report.json','json')}),
          ('explain-error',['log'],{},[],None,{'report':('report.json','json')})]
    result=[]
    for function, other, params, argv, config, outputs in rows:
        inputs={key:fixtures[key] for key in other}
        if config is not None: inputs['config']={'text':config}
        outputs={**outputs,'receipt':('magus-receipt.json','json')}
        result.append({'id':'magus-'+function,'name':'MAGUS '+function+' · CPU','version':'eff10ec6','source':source,
            'interpreter':'python','support_files':['magus_cpu_input.py','magus_cpu_output.py','magus_frames.py'],'argv':[function,*argv],
            'inputs':mapped({k:ports[k] for k in inputs}), 'outputs':mapped(outputs), 'parameters':params,
            'test':{'inputs':inputs,'max_seconds':90,'resources':{'cpus':1,'gpus':0,'memory_mb':512},
                    'outputs':{'receipt':{'json_keys':['function','source_commit','native_exit_code','status'],'contains':'"status": "passed"'}}}})
    # Separate entry point: extending validation must not invalidate existing science activations.
    validate_entry = entry.with_name('magus_validate_queue.py')
    base = next(r for r in result if r['id']=='magus-validate')
    for target, pool in [('generate',False),('generate',True),('calculate',False),('search',False),('search',True)]:
        row = deepcopy(base)
        suffix = target+('-pool' if pool else '')
        row.update(id='magus-validate-'+suffix,name='MAGUS validate '+target+(' · formula pool' if pool else ''),
                   source={'kind':'installed','executable':str(validate_entry),'sha256':file_receipt(validate_entry)['sha256']},
                   support_files=['magus_cpu_input.py','magus_validate_options.py'],parameters={'options':'{}'},argv=[target,'{param:options}'])
        if target!='generate':
            row['inputs'].update(mapped({'template-EMT-emt':ports['template-EMT-emt']}))
            row['test']['inputs']['template-EMT-emt']=fixtures['template-EMT-emt']
            row['test']['inputs']['config']={'text':gen+calc+('popSize: 4\nnumGen: 1\nsaveGood: 1\n' if target=='search' else '')}
        if target=='calculate':
            row['inputs'].update(mapped({'structures':ports['structures']}));row['test']['inputs']['structures']=fixtures['structures']
        if pool:
            row['inputs'].update(mapped({'formula-pool':('formula-pool.txt','text')}));row['test']['inputs']['formula-pool']={'text':'4\n'}
        row['test']['outputs']['report']={'json_keys':['status','findings','has_unknowns','scope','target']}
        result.append(row)
    from . import magus_fixed_models as fixed
    for recipe_id,plan in fixed.RECIPES.items():
        name,device,mode=plan;row=deepcopy(next(r for r in result if r['id']=='magus-calculate'));driver=entry.with_name(fixed.DRIVER)
        io=fixed.files(plan);report=fixed.report_name(plan);label='CHGNet' if name=='chgnet' else 'MatterSim'
        row.update(id=recipe_id,name=f'MAGUS · {label} · {device.upper()} · {mode}',parameters={},inputs=mapped(io),dependencies=['bwrap'],
                   source={'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']},support_files=fixed.helpers(plan),argv=list(plan))
        stage='CHG' if name=='chgnet' else 'MSIM';controls=', maxStep: 4, relaxLattice: false' if mode=='relax' else ''
        row['test']['inputs']={'config':{'text':f'symbols: [Al]\nformula: [1]\nMainCalculator: {{calculator: {name}, mode: serial, jobPrefix: {stage}{controls}}}\n'},'structures':fixtures['structures']}
        if name!='chgnet':row['test']['inputs'].update(settings={'text':'potFile: '+io['checkpoint'][0]+'\n'},checkpoint={'path':str(workfile/'msim_pot.pth')})
        row['test'].update(max_seconds=300,resources={'cpus':1,'gpus':int(device=='cuda'),'memory_mb':4096})
        row['outputs'].update(mapped({'model-report':(report,'json'),'runtime':(fixed.RUNTIME,'json')}));row['test']['outputs']['runtime']={'json_keys':['calculator','device','mode','implementation_sha256']}
        if mode=='relax':row['outputs']['histories']={'filename':fixed.history_name(plan),'format':'zip'};row['test']['outputs']['histories']={'min_bytes':1}
        result.append(row)
    from . import magus_kim_plan as kim
    for recipe_id,fn in kim.RECIPES.items():
        row=deepcopy(next(r for r in result if r['id']=='magus-'+fn));driver=entry.with_name(kim.DRIVER);report,loaded,_=kim.names(fn);geom='scf' if fn=='calculate' else 'fixed'
        row.update(id=recipe_id,name='MAGUS '+fn+' · OpenKIM Portable Model',parameters={'geometry':geom},argv=[fn,'{param:geometry}'],support_files=kim.helpers(fn),dependencies=['bwrap'],source={'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']})
        del row['inputs']['template-EMT-emt'];row['test']['inputs']={'config':{'path':str(workfile/('kim-'+fn+'.yaml'))}}
        if fn=='calculate':row['test']['inputs']['structures']={'path':str(workfile/'kim-structures.traj')}
        row['outputs'].update(mapped({'kim-report':(report,'json'),'runtime':(kim.RUNTIME,'json'),'batch':(kim.BATCH,'json'),'loaded':(loaded,'json'),'native-files':(kim.ARCHIVE,'zip'),'frames':('magus-frames.jsonl','jsonl')}))
        row['test'].update(max_seconds=300,resources={'cpus':1,'gpus':0,'memory_mb':2048});row['test']['outputs'].update(runtime={'json_keys':['model','driver','api_version','implementation_sha256']},batch={'json_keys':['geometry','binding','archive_sha256','report_sha256','trajectory_sha256']});result.append(row)
    from . import magus_dftb_plan as dftb
    driver=entry.with_name(dftb.DRIVER);row=deepcopy(next(r for r in result if r['id']=='magus-calculate'))
    row.update(id=dftb.RECIPE,name='MAGUS calculate · DFTB+ · SCC',parameters={'elements':'C'},inputs=mapped(dftb.files('C')),dependencies=list(dftb.DEPS),source={'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']},support_files=list(dftb.HELPERS),argv=['queue','{param:elements}'])
    row['test']['inputs']={k:{'path':str(workfile/n)} for k,n in [('config','dftb-calculate.yaml'),('structures','dftb-carbon.traj'),('template','dftb.yaml'),('C-C','C-C.skf')]}
    row['outputs'].update(mapped({'batch':(dftb.BATCH,'json'),'runtime':(dftb.RUNTIME,'json'),'native-files':(dftb.ARCHIVE,'zip'),'frames':('magus-frames.jsonl','jsonl')}))
    row['test'].update(max_seconds=180,resources={'cpus':1,'gpus':0,'memory_mb':1024});row['test']['outputs'].update(batch={'json_keys':['calls_per_frame','reported_sk_files','sk_files','inputs','archive_sha256','output_sha256']},runtime={'json_keys':['release','program','program_sha256','libraries_sha256','ase_driver_sha256']});result.append(row)
    from . import magus_lammps_plan as lmp
    for recipe_id,style in lmp.RECIPES.items():
        driver=entry.with_name(lmp.DRIVER);prefix='lammps-'+recipe_id.rsplit('-',1)[1];io=lmp.files(style)
        row=deepcopy(next(r for r in result if r['id']=='magus-calculate'))
        row.update(id=recipe_id,name='MAGUS calculate · LAMMPS · '+style+' · run 0',parameters={},inputs=mapped(io),dependencies=list(lmp.DEPENDENCIES),
                   source={'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']},support_files=lmp.helpers(style),argv=['queue',style])
        # Configuration inputs are user-supplied, independent of later project inputs.
        row['test']['inputs']={port:{'path':str(workfile/(prefix+suffix))} for port,suffix in [('config','.yaml'),('structures','.traj'),('template','.scf')]}
        if 'potential' in io:row['test']['inputs']['potential']={'path':str(workfile/'potential.eam.alloy')}
        row['outputs'].update(mapped({'batch':(lmp.REPORT,'json'),'runtime':(lmp.BINDING,'json'),'native-files':(lmp.ARCHIVE,'zip')}))
        row['test']['outputs'].update(batch={'json_keys':['program_sha256','frames','native_calls','archive']},runtime={'json_keys':['version','pair_style','libraries_sha256','program_sha256','program']},**{'native-files':{'min_bytes':1}})
        result.append(row)
    from . import magus_stage_plan as chain
    for fn in ('calculate','search'):
        row=deepcopy(next(r for r in result if r['id']=='magus-'+fn));driver=entry.with_name(chain.DRIVER)
        params={'stage_chain':chain.DEFAULT,**({'mode':'relax'} if fn=='calculate' else {})}
        plan=chain.binding(fn,params);stage_ports=chain.ports(plan)
        row.update(id='magus-'+fn+'-stages',name='MAGUS '+fn+' · naive',parameters=params,inputs=mapped(stage_ports),
                   source={'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']},support_files=list(chain.HELPERS),
                   argv=['queue',fn,'{param:mode}' if fn=='calculate' else 'relax','{param:stage_chain}'])
        config=('symbols: [Al]\nformula: [1]\n' if fn=='calculate' else gen+'initSize: 4\npopSize: 4\nnumGen: 1\nsaveGood: 1\n')+'MainCalculator: {connect: naive, jobPrefix: [EMT, LJ], calculator: [emt, lj], mode: serial, maxStep: [2, 2], relaxLattice: false}\n'
        row['test']['inputs']={k:({'text':config} if k=='config' else fixtures['structures'] if k=='structures' else {'text':'{}\n'}) for k in stage_ports}
        if fn=='search':
            row['support_files'].extend(chain.SEARCH_HELPERS)
            row['outputs'].update(mapped({'operators':(chain.GA_OUTPUTS[0],'json'),'lineage':(chain.GA_OUTPUTS[1],'zip')}))
            row['test']['outputs'].update(operators={'json_keys':['controls','generations','seeds','check_seed','similarity_counts','fitness_counts','lineage_sha256','final_sha256']},lineage={'min_bytes':1})
        row['outputs']['stages']={'filename':chain.REPORT,'format':'json'};row['test']['outputs']['stages']={'json_keys':['plan','executed','inputs','output_sha256']};result.append(row)
    pool=deepcopy(next(r for r in result if r['id']=='magus-search-stages'))
    pool.update(id=chain.POOL_RECIPE,name='MAGUS search · naive · formula pool',argv=[*pool['argv'],'pool'],support_files=[*pool['support_files'],*chain.POOL_HELPERS])
    pool['inputs']['formula-pool']={'filename':chain.POOL,'format':'text'}
    # Configuration tests stay a fixed-size, one-generation search. They do not certify variable-composition science.
    pool['test']['inputs']['formula-pool']={'text':'4\n'}
    pool['outputs'].update(mapped({'composition':(chain.POOL_OUTPUTS[0],'json'),'populations':(chain.POOL_OUTPUTS[1],'zip')}))
    pool['test']['outputs'].update(composition={'json_keys':['units','pool_rows','canonical_sha256','generations','last_good_compositions']},populations={'min_bytes':1})
    result.append(pool)
    from . import magus_native_plan as native
    for recipe_id,(function,device) in native.RECIPES.items():
        driver=entry.with_name(native.DRIVER);ports_native=native.ports(function);params={'native_plugin':'lj','native_ml':False,'model_device':device,'mode':'scf' if function=='calculate' else 'relax'}
        out={'report':(native.REPORT,'json'),'log':('native-log.txt','text'),'archive':(native.ARCHIVE,'zip'),'receipt':('magus-receipt.json','json'),'trajectory':('out.traj' if function=='calculate' else 'final-generation.traj','ase-traj'),'frames':('magus-frames.jsonl','jsonl')}
        native_config=('symbols: [Al]\nformula: [1]\n' if function=='calculate' else gen+'initSize: 4\npopSize: 4\nnumGen: 1\nsaveGood: 1\n')+'MainCalculator: {calculator: lj, jobPrefix: LJ, mode: serial, maxStep: 2, relaxLattice: false}\n'
        samples={'config':{'text':native_config},'models':{'text':'{}\n'}}
        if function=='calculate':samples['structures']={'path':str(workfile/'Al.traj')}
        result.append({'id':recipe_id,'name':'MAGUS · native '+function+' · '+device.upper(),'version':'eff10ec6','source':{'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']},'interpreter':'python','dependencies':['bwrap'],'support_files':list(native.HELPERS),'parameters':{'options':__import__('json').dumps(params,sort_keys=True)},'argv':['queue',function,device,'{param:options}'],'inputs':mapped(ports_native),'outputs':mapped(out),'test':{'inputs':samples,'max_seconds':600,'resources':{'cpus':1,'gpus':int(device=='cuda'),'memory_mb':4096},'outputs':{'report':{'json_keys':['review','subprocesses','artifacts']},'trajectory':{'min_bytes':1}}}})
    from . import magus_fit_plan as fit
    for recipe_id,(plugin,device) in fit.RECIPES.items():
        driver=entry.with_name(fit.DRIVER);out={'report':(fit.REPORT,'json'),'receipt':('magus-receipt.json','json'),**{'file-'+str(i):(n,'text' if n.endswith('.log') else 'json' if n.endswith('.json') else 'yaml' if n.endswith('.yaml') else 'model') for i,n in enumerate(fit.outputs(plugin))}}
        samples={k:{'path':str(workfile/('fit-'+plugin+'.yaml' if k=='config' else 'mtp-labeled.traj' if k=='labels' else n))} for k,(n,_) in fit.ports(plugin).items()}
        result.append({'id':recipe_id,'name':'MAGUS · '+plugin+' · train · '+device.upper(),'version':'eff10ec6','source':{'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']},'dependencies':[fit.PROGRAM[plugin],'bwrap'],'interpreter':'python','support_files':list(fit.helpers(plugin)),'parameters':{},'argv':['queue',plugin,device],'inputs':mapped(fit.ports(plugin)),'outputs':mapped(out),'test':{'inputs':samples,'max_seconds':600,'resources':{'cpus':1,'gpus':int(device=='cuda'),'memory_mb':4096},'outputs':{k:({'json_keys':['method','runtime','outputs']} if k=='report' else {'min_bytes':1}) for k in out}}})
    from . import magus_dataset_plan as ds
    for recipe_id,(plugin,previous) in ds.RECIPES.items():
        entry_ds=entry.with_name(ds.DRIVER);exports={'npy':(ds.DP_ARCHIVE,'zip'),'trajectory':(ds.DP_TRAJ,'ase-traj')} if plugin==ds.DP else {'split-'+n[:-4]:(n,'extxyz') for n in ds.files()};ds_outputs={'summary':(ds.REPORT,'json'),'lineage':(ds.LINEAGE,'json'),'receipt':('magus-receipt.json','json'),**exports}
        ds_inputs={'config':{'text':'stress_unit: eV/A^3\nseed: 19\nsplit_ratios: [8, 1, 1]\ntrain_mode: all\n'},'labels':{'path':str(workfile/'mtp-labeled.traj')}}
        if plugin==ds.DP:
            ds_inputs['config']={'path':str(workfile/'deepmd-dataset.yaml')}
            if previous:ds_inputs['previous']={'path':str(workfile/'previous-data.traj')}
        elif previous:ds_inputs.update({k:{'path':str(workfile/('all_'+k+'.xyz'))} for k in ds.PARTS})
        result.append({'id':recipe_id,'name':'MAGUS · '+plugin+' · updatedataset · '+('append' if previous else 'fresh'),'version':'eff10ec6','source':{'kind':'installed','executable':str(entry_ds),'sha256':file_receipt(entry_ds)['sha256']},'interpreter':'python','support_files':list(ds.helpers(plugin)),'parameters':{},'argv':['queue',*ds.args(plugin,previous)],'inputs':mapped(ds.ports(previous,plugin)),'outputs':mapped(ds_outputs),'test':{'inputs':ds_inputs,'max_seconds':180,'resources':{'cpus':1,'gpus':0,'memory_mb':2048},'outputs':{'summary':{'json_keys':['method','controls','runtime','counts','outputs']},'lineage':{'json_keys':['inputs','index_base','files']},'receipt':{'json_keys':['source_commit','method','native_exit_code','status']},**{k:{'min_bytes':1 if plugin==ds.DP else 0} for k in exports}}}})
    from . import magus_mtp_shared as mtp
    for recipe_id,action in mtp.RECIPES.items():
        row=deepcopy(next(r for r in result if r['id']=='magus-calculate'));driver=entry.with_name(mtp.DRIVER)
        row.update(id=recipe_id,name='MAGUS · share-trainset · '+action,parameters={},inputs=mapped(mtp.ports(action)),dependencies=['mlp'],
                   source={'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']},support_files=list(mtp.HELPERS),argv=['queue',action])
        fixtures_mtp={'config':('mtp-shared-fit-predict.yaml' if action in mtp.FIT else 'mtp-shared-predict.yaml'),'structures':'mtp-shared.traj','dataset':'shared-train.cfg','robust':'robust.mtp','accurate':'accurate.mtp'}
        if action in mtp.UPDATES or action in mtp.EVALUATIONS:fixtures_mtp['structures']='mtp-labeled.traj'
        row['test']['inputs']={k:{'path':str(workfile/fixtures_mtp[k])} for k in mtp.ports(action)}
        row['outputs']['shared']={'filename':mtp.REPORT,'format':'json'};row['test']['outputs']['shared']={'json_keys':['plan','dataset_frames','calls','outputs','shared_copies']}
        for n in mtp.artifacts(action)[2:]:
            port=n.split('.')[0];row['outputs'][port]={'filename':n,'format':'ase-traj' if n.endswith('.traj') else 'mlip-cfg' if n.endswith('.cfg') else 'text' if n.endswith('.txt') else 'mlip-potential'}
            row['test']['outputs'][port]={'min_bytes':1}
        if action in mtp.TRAINING_ONLY:
            del row['outputs']['calculated'];row['outputs'].update(mapped({'accurate-data':(mtp.ACCURATE_DATA,'mlip-cfg')}))
            row['test']['outputs']['accurate-data']={'min_bytes':1};row['test']['outputs']['shared']['json_keys'].append('fit_report')
        elif action in mtp.SELECTION:
            del row['outputs']['calculated']
            row['outputs'].update(mapped({'selection':(mtp.SELECTION_ARCHIVE,'zip')}));row['test']['outputs']['selection']={'min_bytes':1}
            row['test']['outputs']['shared']['json_keys'].append('selection')
        elif action in mtp.EVALUATIONS:
            del row['outputs']['calculated'];row['outputs'].update(mapped({'reference':(mtp.evaluation.REFERENCE,'mlip-cfg')}))
            row['test']['outputs']['reference']={'min_bytes':1};row['test']['outputs']['shared']['json_keys'].append('evaluation')
        elif action in mtp.UPDATES:
            del row['outputs']['calculated'];row['outputs'].update(mapped({'updated':(mtp.MERGED,'mlip-cfg')}))
            row['test']['outputs']['updated']={'min_bytes':1};row['test']['outputs']['shared']['json_keys'].append('dataset_update')
        elif len(mtp.PREDICTIONS[action])==2:row['test']['outputs']['shared']['json_keys'].append('comparison')
        result.append(row)
    from . import magus_external as external
    ext_entry=entry.with_name(external.DRIVER)
    for backend in external.BACKENDS:
        row=deepcopy(next(r for r in result if r['id']=='magus-calculate'))
        row.update(id='magus-calculate-external-'+backend,name='MAGUS calculate · '+backend,
                   source={'kind':'installed','executable':str(ext_entry),'sha256':file_receipt(ext_entry)['sha256']},
                   support_files=external.helpers(backend),
                   dependencies=external.dependencies(backend),argv=['queue',backend,'{param:mode}'])
        del row['inputs']['template-EMT-emt'],row['test']['inputs']['template-EMT-emt']
        row['test']['inputs']['config']={'path':str(workfile/(backend+'.yaml'))}
        row['test']['inputs']['structures']={'path':str(workfile/(backend+'.traj'))}
        for port,n in external.CALCULATOR_FILES[backend].items():
            leaf=Path(n).name;row['inputs'][port]={'filename':n,'format':('upf' if backend=='abacus' else 'castep-pspot' if backend=='castep' and port=='potential' else 'psf' if leaf.endswith('.psf') else 'mlip-potential' if leaf=='pot.mtp' else 'text')}
            row['test']['inputs'][port]={'path':str(workfile/leaf)}
        if backend in ('confine',*external.cards.DEEPMD):row['test'].update(resources={'cpus':1,'gpus':0,'memory_mb':2048},max_seconds=300)
        if backend in external.cards.NAMES:
            row['outputs']['native-files']={'filename':external.cards.ARCHIVE,'format':'zip'};row['test']['outputs']['native-files']={'min_bytes':1}
        row['outputs']['external']={'filename':external.REPORT,'format':'json'}
        row['test']['outputs']['external']={'json_keys':['backend','mode','frames','inputs','output','program']}
        result.append(row)
        if backend in external.cards.DEEPMD:
            gpu=deepcopy(row);gpu['id']+='-cuda';gpu['name']+=' · GPU';gpu['argv'][0]='queue-cuda';gpu['test']['resources']['gpus']=1;result.append(gpu)
    # A fixed, user-supplied NEP model needs its own receipt, not an EMT smoke receipt.
    for fn in ('calculate','search'):
        row=deepcopy(next(item for item in result if item['id']=='magus-'+fn))
        row.update(id='magus-'+fn+'-nep', name='MAGUS '+fn+' · NEP (nep-noselect)')
        del row['inputs']['template-EMT-emt'], row['test']['inputs']['template-EMT-emt']
        row['inputs']['model-NEP-nep']={'filename':'inputFold/NEP/nep.txt','format':'nep-model'}
        row['test']['inputs']['model-NEP-nep']={'path':str(workfile/'nep.txt')}
        # The selected config supplies the actual model elements, composition and pressure.
        row['test']['inputs']['config']={'path':str(workfile/(fn+'-nep.yaml'))}
        if fn=='calculate':row['test']['inputs']['structures']={'path':str(workfile/'structures.traj')}
        row['test']['outputs']['receipt']['json_keys'].append('models')
        row['argv'][0]=fn+'-nep'
        result.append(row)
    ml=deepcopy(next(item for item in result if item['id']=='magus-search-nep'))
    ml.update(id='magus-search-ml-nep',name='MAGUS search -m · NEP (fixed MLCalculator)',argv=['search-ml-nep'])
    ml['inputs']['model-ML-nep']={'filename':'inputFold/ML/nep.txt','format':'nep-model'}
    ml['test']['inputs']['model-ML-nep']={'path':str(workfile/'ml-nep.txt')}
    ml['test']['inputs']['config']={'path':str(workfile/'search-ml-nep.yaml')}
    result.append(ml)
    train = deepcopy(next(item for item in result if item['id']=='magus-search-nep'))
    train.update(id=TRAIN_RECIPE, name='MAGUS search -m · GPU NEP training', argv=['search-train-nep'], dependencies=['nep'])
    train['support_files'].append('magus_training.py')
    train['inputs']['train-ML-xyz'] = {'filename':'inputFold/ML/train.xyz','format':'extxyz'}
    train['outputs']['model'] = {'filename':'mlFold/ML/nep.txt','format':'nep-model'}
    train['outputs']['training'] = {'filename':'training-summary.json','format':'json'}
    train['test']['inputs'].update({'config':{'path':str(workfile/'search-train-nep.yaml')},'train-ML-xyz':{'path':str(workfile/'train.xyz')}})
    train['test']['resources']['gpus'] = 1
    train['test']['outputs']['training'] = {'json_keys':['rounds','model_sha256','trainer_sha256','labeled_frames','scheduler_gpu']}
    result.append(train)
    for fn in ('search','calculate'):
        row=deepcopy(next(item for item in result if item['id']=='magus-'+fn+'-nep'))
        row.update(id='magus-'+fn+'-vasp',name='MAGUS '+fn+' · VASP (DFT)')
        row['argv'][0]=fn+'-vasp';row['support_files'].append('magus_vasp_input.py')
        del row['inputs']['model-NEP-nep'],row['test']['inputs']['model-NEP-nep']
        row['inputs']['incar']={'filename':'inputFold/VASP/INCAR','format':'text'}
        row['test']['inputs']['incar']={'path':str(workfile/'INCAR')}
        row['test']['inputs']['config']={'path':str(workfile/(fn+'-vasp.yaml'))}
        row['test']['outputs']['receipt']['json_keys'][-1]='external_calculators'
        result.append(row)
    tb=deepcopy(next(r for r in result if r['id']=='magus-calculate'));tb.update(id='magus-calculate-tblite',name='MAGUS calculate · TBLite (SCF / ionic relaxation)',argv=['calculate-tblite','{param:mode}'])
    for group in (tb['inputs'],tb['test']['inputs']):del group['template-EMT-emt']
    tb['inputs']['template-TB-tblite']={'filename':'inputFold/TB/tblite.yaml','format':'yaml'}
    tb['test']['inputs'].update({'config':{'path':str(workfile/'tblite-config.yaml')},'structures':{'path':str(workfile/'structures.traj')},'template-TB-tblite':{'path':str(workfile/'tblite.yaml')}})
    tb['support_files'].extend(['magus_tblite.py','magus_tblite_queue.py']);tb['outputs']['tblite']={'filename':'tblite-results.json','format':'json'};tb['test']['outputs']['tblite']={'json_keys':['mode','frames','runtime','input_sha256','trajectory_sha256','template_sha256']};result.append(tb)
    ani=deepcopy(next(r for r in result if r['id']=='magus-calculate'))
    ani.update(id='magus-calculate-ani',name='MAGUS calculate · ANI-1ccx (molecules)',argv=['calculate-ani'],parameters={})
    for group in (ani['inputs'],ani['test']['inputs']):del group['template-EMT-emt']
    ani['inputs']['template-ANI-ani']={'filename':'inputFold/ANI/ani.yaml','format':'yaml'}
    ani['test']['inputs'].update(config={'path':str(workfile/'ani-config.yaml')},structures={'path':str(workfile/'molecule.traj')},**{'template-ANI-ani':{'text':'{}\n'}})
    ani['test']['resources']['memory_mb']=1024;ani['support_files'].extend(['magus_ani.py','magus_ani_queue.py','magus_tblite_queue.py']);ani['outputs']['ani']={'filename':'ani-results.json','format':'json'}
    ani['test']['outputs']['ani']={'json_keys':['runtime','frames','learned_tensors','config_sha256','input_sha256','template_sha256','output_sha256']};result.append(ani)
    xt=deepcopy(next(r for r in result if r['id']=='magus-calculate'));xt.update(id='magus-calculate-xtb',name='MAGUS calculate · xTB (molecules)',argv=['calculate-xtb','{param:mode}'])
    for group in (xt['inputs'],xt['test']['inputs']):del group['template-EMT-emt']
    xt['inputs']['template-XTB-xtb']={'filename':'inputFold/XTB/xtb.yaml','format':'yaml'}
    xt['test']['inputs'].update({'config':{'path':str(workfile/'xtb-config.yaml')},'structures':{'path':str(workfile/'molecule.traj')},'template-XTB-xtb':{'path':str(workfile/'xtb.yaml')}})
    xt['support_files'].extend(['magus_xtb.py','magus_tblite_queue.py']);xt['outputs']['xtb']={'filename':'xtb-results.json','format':'json'};xt['test']['outputs']['xtb']={'json_keys':['mode','frames','runtime','config_sha256','input_sha256','trajectory_sha256','template_sha256']};result.append(xt)
    binary=deepcopy(next(r for r in result if r['id']=='magus-search'))
    binary.update(id='magus-search-binary-emt',name='MAGUS search · binary EMT hull',argv=['search-binary-emt'])
    binary['inputs']['formula-pool']={'filename':'formula-pool.txt','format':'text'}
    binary['test']['inputs'].update({'config':{'path':str(workfile/'binary-search.yaml')},'formula-pool':{'path':str(workfile/'binary-pool.txt')}})
    binary['support_files'].extend(['magus_binary_hull.py','magus_binary_queue.py','magus_tblite_queue.py'])
    binary['outputs'].update(mapped({'hull':('binary-hull.json','json'),'runtime':('binary-runtime.json','json')}))
    binary['test']['outputs'].update(hull={'json_keys':['mode','symbols','generations','vertices','pool_sha256']},runtime={'json_keys':['ase','scipy','numpy','files']});result.append(binary)
    tbs=deepcopy(next(r for r in result if r['id']=='magus-search'));tbs.update(id='magus-search-tblite',name='MAGUS search · TBLite',argv=['search-tblite'])
    for group in (tbs['inputs'],tbs['test']['inputs']):del group['template-EMT-emt']
    tbs['inputs']['template-TB-tblite']=deepcopy(tb['inputs']['template-TB-tblite'])
    tbs['test']['inputs'].update({'config':{'path':str(workfile/'tblite-search.yaml')},'template-TB-tblite':{'path':str(workfile/'tblite.yaml')}})
    tbs['support_files'].extend(['magus_tblite.py','magus_tblite_queue.py','magus_tblite_search.py']);tbs['outputs']['tblite']={'filename':'tblite-search.json','format':'json'};tbs['test']['outputs']['tblite']={'json_keys':['mode','runtime','config_sha256','template_sha256','final_sha256','best','generations']};result.append(tbs)
    qe=deepcopy(next(r for r in result if r['id']=='magus-calculate'));qe.update(id='magus-calculate-qe',name='MAGUS calculate · Quantum ESPRESSO SCF',argv=['calculate-qe'],parameters={},dependencies=['pw','bwrap']);qe['support_files'].append('magus_qe.py')
    del qe['inputs']['template-EMT-emt'],qe['test']['inputs']['template-EMT-emt'];qe['inputs'].update(mapped({'pw-scf':('inputFold/QE/pw.scf','text'),'upf':('inputFold/QE/species.UPF','text')}));qe['test']['inputs'].update(config={'path':str(workfile/'qe-scf.yaml')},structures={'path':str(workfile/'structures.traj')},**{'pw-scf':{'path':str(workfile/'pw.scf')},'upf':{'path':str(workfile/'species.UPF')}});qe['outputs']['scf']={'filename':'qe-scf.json','format':'json'};qe['test']['outputs']['scf']={'json_keys':['frames','program_sha256','potentials','trajectory_sha256']};result.append(qe)
    relax=deepcopy(qe);relax.update(id='magus-calculate-qe-relax',name='MAGUS calculate · Quantum ESPRESSO · ionic relaxation',argv=['calculate-qe-relax']);relax['support_files'].append('magus_qe_relax.py')
    for port in (relax['inputs'],relax['test']['inputs']):del port['pw-scf']
    relax['inputs']['pw-relax']={'filename':'inputFold/QE/pw.relax','format':'text'};relax['test']['inputs'].update(config={'path':str(workfile/'qe-relax.yaml')},**{'pw-relax':{'path':str(workfile/'pw.relax')}})
    del relax['outputs']['scf'],relax['test']['outputs']['scf'];relax['outputs']['relaxation']={'filename':'qe-relax.json','format':'json'};relax['test']['outputs']['relaxation']={'json_keys':['mode','frames','trajectory_sha256','program_sha256']};result.append(relax)
    qsearch=deepcopy(next(r for r in result if r['id']=='magus-search'));qsearch.update(id='magus-search-qe',name='MAGUS search · Quantum ESPRESSO',argv=['search-qe'],dependencies=['pw','bwrap'])
    qsearch['support_files'].extend(['magus_qe.py','magus_qe_relax.py','magus_qe_search.py']);del qsearch['inputs']['template-EMT-emt'],qsearch['test']['inputs']['template-EMT-emt']
    for k in ('pw-relax','upf'):
        qsearch['inputs'][k]=deepcopy(relax['inputs'][k]);qsearch['test']['inputs'][k]=deepcopy(relax['test']['inputs'][k])
    qsearch['test']['inputs']['config']={'path':str(workfile/'qe-search.yaml')};qsearch['outputs']['candidates']={'filename':'qe-search.json','format':'json'};qsearch['test']['outputs']['candidates']={'json_keys':['mode','generations','best','final_sha256']};result.append(qsearch)
    joint=deepcopy(train);joint.update(id=QE_TRAIN,name='MAGUS search -m · QE labels + GPU NEP training',argv=['search-qe-train-nep'],dependencies=QE_TRAIN_DEPS.copy())
    for ports in (joint['inputs'],joint['test']['inputs']):del ports['model-NEP-nep']
    for k in ('pw-scf','upf'):
        joint['inputs'][k]=deepcopy(qe['inputs'][k]);joint['test']['inputs'][k]=deepcopy(qe['test']['inputs'][k])
    joint['test']['inputs']['config']={'path':str(workfile/'qe-train.yaml')};joint['test']['outputs']['receipt']['json_keys'][-1]='external_calculators'
    joint['outputs']['reference-training']={'filename':'qe-training.json','format':'json'};joint['test']['outputs']['reference-training']={'json_keys':['rounds','seed_sha256','program_sha256','trainer_sha256','model_sha256']}
    joint['support_files'].extend(['magus_qe.py','magus_qe_training.py','magus_qe_training_archive.py']);result.append(joint)
    ionic=deepcopy(joint);ionic.update(id=QE_RELAX_TRAIN,name='MAGUS DFTRelax · QE ionic relaxation + GPU NEP training',argv=['search-qe-relax-train-nep'])
    ionic['inputs']['pw-relax']=deepcopy(relax['inputs']['pw-relax']);ionic['test']['inputs']['pw-relax']=deepcopy(relax['test']['inputs']['pw-relax'])
    ionic['test']['inputs']['config']={'path':str(workfile/'qe-relax-train.yaml')}
    ionic['test']['outputs']['reference-training']['json_keys'].extend(['reference_correction','template_hashes'])
    ionic['support_files'].extend(['magus_qe_relax.py','magus_qe_training_relax.py']);result.append(ionic)
    for fn,defaults in [('prepare','{}'),('summary','{"save":true}'),('checkpack','{"tocheck":"calculators"}'),('clean','{"dry_run":true}')]:
        row=deepcopy(next(item for item in result if item['id']=='magus-doctor'))
        row.update(id='magus-'+fn,name='MAGUS '+fn,argv=[fn,'{param:options}'],parameters={'options':defaults})
        row['support_files'].append('magus_utilities.py')
        row['outputs']['report']={'filename':'native-report.txt','format':'text'}
        if fn=='prepare':row['outputs']['config']={'filename':'input.yaml','format':'yaml'}
        if fn=='summary':
            row['inputs']['structures']={'filename':'structures.traj','format':'ase-traj'}
            row['test']['inputs']['structures']={'path':str(workfile/'Al.traj')}
        result.append(row)
    from . import magus_phase_plan as phase
    row=deepcopy(next(r for r in result if r['id']=='magus-summary'));driver=entry.with_name(phase.DRIVER)
    row.update(id=phase.RECIPE,name='MAGUS summary · 2–4 endmember phase diagram',source={'kind':'installed','executable':str(driver),'sha256':file_receipt(driver)['sha256']},support_files=phase.HELPERS,argv=['queue','{param:options}'],parameters={'options':'{"var":true,"boundary":["Cu","Ag"],"save":true,"show_number":20}'})
    row['test']['inputs']['structures']={'path':str(workfile/'Cu-Ag-labeled.traj')};row['test']['max_seconds']=180
    row['outputs']=mapped({'report':(phase.REPORT,'json'),'archive':(phase.ARCHIVE,'zip'),'runtime':(phase.RUNTIME,'json'),'receipt':('magus-receipt.json','json')});row['test']['outputs'].update(report={'json_keys':['mode','rows','facets_by_rank','inputs','outputs','archive']},archive={'min_bytes':1},runtime={'json_keys':list(phase.PACKAGES)})
    result.append(row)
    from .magus_structure_ops import PORTS,OUTPUT
    for fn,recipe_id,params,fixture in [
        ('mutate','mutate',{'operators':'rattle','number':2},{'config':{'text':gen},'structures':{'path':str(workfile/'Al.traj')}}),
        ('tool','tool-inputslab',{'slices':'0,0.5,1'},{'slab':{'path':str(workfile/'slab.vasp')}})]:
        row=deepcopy(next(item for item in result if item['id']=='magus-generate'))
        row.update(id='magus-'+recipe_id,name='MAGUS '+recipe_id,inputs=mapped(PORTS[fn]),parameters=params,
                   argv=[recipe_id,*['{param:'+k+'}' for k in params]])
        if fn=='mutate':row['support_files'].append(chain.GA_HELPER)
        row['support_files'].extend(['magus_structure_ops.py','magus_analysis.py']);row['outputs']['structures']=mapped({'structures':(OUTPUT[fn],'ase-traj')})['structures']
        row['test']['inputs']=fixture;result.append(row)
    row=deepcopy(next(item for item in result if item['id']=='magus-tool-inputslab'))
    row.update(id='magus-tool-mine-substrate',name='MAGUS tool · mine-substrate',parameters={},argv=['tool-mine-substrate'],inputs=mapped({'layers':('Ref/layerslices.traj','ase-traj')}))
    del row['outputs']['structures']
    row['outputs'].update(mapped({'symmetry':('substrate-symmetry.json','json'),'native-log':('substrate-native.log','text')}))
    row['support_files'].append('magus_substrate.py');row['test']['inputs']={'layers':{'path':str(workfile/'layerslices.traj')}}
    row['test']['outputs']['symmetry']={'json_keys':['input','space_group','projection_001','layer_groups']}
    result.append(row)
    from .magus_structure_ops import SLAB_INPUTS
    assembly=deepcopy(next(item for item in result if item['id']=='magus-tool-inputslab'))
    assembly.update(id='magus-tool-getslab',name='MAGUS tool · getslab',argv=['tool-getslab'],parameters={},inputs=mapped(SLAB_INPUTS))
    assembly['support_files'].append('magus_getslab.py')
    assembly['outputs']['structures']={'filename':'slab.vasp','format':'ase-readable'}
    assembly['test']['inputs']={port:{'path':str(workfile/Path(name).name)} for port,(name,_) in SLAB_INPUTS.items()}
    result.append(assembly)
    from . import magus_analysis as analysis
    stats=deepcopy(next(item for item in result if item['id']=='magus-doctor'))
    params={'generations':1,'excel':False,'plot':False,'labels':''}
    stats.update(id='magus-tool-analyze',name='MAGUS tool · analyze',argv=['tool-analyze',*['{param:'+k+'}' for k in params]],parameters=params,inputs=mapped(analysis.ports(1)))
    stats['support_files'].extend(['magus_structure_ops.py','magus_analysis.py']);stats['outputs'].update(mapped({'report':(analysis.REPORT,'json'),'native':(analysis.TEXT,'text')}))
    stats['test']['inputs']={port:{'path':str(workfile/Path(name).name)} for port,(name,_) in analysis.ports(1).items()}
    stats['test']['outputs']['report']={'json_keys':['mode','rows','best','inputs']};result.append(stats)
    from .magus_selftest import HTML,SUMMARY
    native_test=deepcopy(next(item for item in result if item['id']=='magus-doctor'))
    native_test.update(id='magus-test',name='MAGUS test',argv=['test','{param:totest}'],parameters={'totest':'formula_pool'})
    native_test['support_files'].append('magus_selftest.py');native_test['outputs'].update(mapped({'report':(SUMMARY,'json'),'html':(HTML,'html')}))
    native_test['test']['outputs']['report']={'json_keys':['verdict','cases','sha256']};result.append(native_test)
    for base,fn in [('magus-search','search-smfr'),('magus-search-nep','search-smfr-nep')]:
        row=deepcopy(next(item for item in result if item['id']==base));row.update(id='magus-'+fn,name='MAGUS search -smfr · '+('fixed NEP' if fn.endswith('nep') else 'EMT'),argv=[fn])
        row['support_files'].append('magus_smfr.py');row['inputs'].update(mapped({'formula-pool':('formula-pool.txt','text')}));row['test']['inputs'].update(config={'path':str(workfile/(fn+'.yaml'))},**{'formula-pool':{'path':str(workfile/'formula-pool.txt')}});row['outputs']['smfr']={'filename':'smfr-results.json','format':'json'};row['test']['outputs']['smfr']={'json_keys':['mode','generations','config_sha256','files']};result.append(row)
    for base,fn in [('magus-search','search-pa'),('magus-search-nep','search-pa-nep')]:
        row=deepcopy(next(item for item in result if item['id']==base));row.update(id='magus-'+fn,name='MAGUS search -p · '+('fixed NEP' if fn.endswith('nep') else 'EMT'),argv=[fn,'{param:num_para_generator}','{param:num_para_calc}'],parameters={'num_para_generator':2,'num_para_calc':2},dependencies=['bwrap'])
        row['support_files'].append('magus_pamagus.py');row['test']['resources']['cpus']=2;row['test']['inputs']['config']={'path':str(workfile/(fn+'.yaml'))};row['outputs']['processes']={'filename':'parallel-search.json','format':'json'};row['test']['outputs']['processes']={'json_keys':['mode','generations','parent_pid','final_sha256']};result.append(row)
    for base,fn in [('magus-search','search-queue'),('magus-search-ml-nep','search-queue-ml-nep'),(TRAIN_RECIPE,'search-queue-train-nep')]:
        row=deepcopy(next(item for item in result if item['id']==base));row.update(id='magus-'+fn,name='MAGUS search · '+('fixed NEP ML · ' if fn.endswith('nep') else 'EMT · ')+'queue generation',argv=[fn,'{param:fanout}','{param:max_children}'],parameters={'fanout':2,'max_children':4},dependencies=['bwrap'])
        if row['id']==POOL_TRAIN:
            row.update(name='MAGUS search -m · queued ML pool + GPU NEP training',dependencies=['nep','bwrap'])
        row['support_files'].append('magus_search_chunks.py');row['test']['inputs']['config']={'path':str(workfile/(fn+'.yaml'))}
        row['test']['max_seconds']=180
        row['outputs']['children']={'filename':'search-children.json','format':'json'};row['test']['outputs']['children']={'json_keys':['parent','queue','children','search']}
        result.append(row)
    # Unlike search.generator.mode=parallel, generate -j never submits another job.
    for with_pool in (False,True):
        row=deepcopy(next(item for item in result if item['id']=='magus-generate'))
        fn='generate-workers'+('-pool' if with_pool else '')
        row.update(id='magus-'+fn,name='MAGUS generate -j · '+('formula pool' if with_pool else 'process pool'),
            argv=[fn,'{param:number}','{param:workers}','{param:chunk_size}'],parameters={'number':6,'workers':2,'chunk_size':0},dependencies=['bwrap'])
        row['support_files'].append('magus_parallel_generate.py');row['test']['resources']['cpus']=2
        row['outputs']['workers']={'filename':'generation-workers.json','format':'json'}
        row['test']['outputs']['workers']={'json_keys':['mode','observed_worker_pids','written','pool_sha256','trajectory_sha256']}
        if with_pool:
            row['inputs']['formula-pool']={'filename':'formula-pool.txt','format':'text'};row['test']['inputs']['formula-pool']={'text':'4\n'}
        result.append(row)
    layer=deepcopy(next(item for item in result if item['id']=='magus-generate-workers-pool'))
    layer.update(id='magus-generate-layer-pool',name='MAGUS generate · 2D atomic layers',argv=['generate-layer-pool',*layer['argv'][1:]])
    layer['support_files'].extend(['magus_layer_generate.py','magus_layer_queue.py'])
    layer['test']['inputs']['config']={'text':'structureType: layer\ndimension: 2\nspg_type: plane\nspacegroup: [2]\nsymbols: [B, N]\nformula: [1, 1]\nmin_n_atoms: 4\nmax_n_atoms: 4\nmin_thickness: 1\nmax_thickness: 3\nthickness_tolerance: 2\nvacuum_thickness: 16\nvolRatio: 3\ndRatio: 0.65\n'}
    layer['test']['inputs']['formula-pool']={'text':'2\n'};layer['outputs'].update(mapped({'layer':('layer-geometry.json','json'),'runtime':('layer-runtime.json','json')}));layer['test']['outputs'].update(layer={'json_keys':['group_family','frames','files','cell_height_setting_A']},runtime={'json_keys':['ase','gensym','spglib','files']});result.append(layer)
    mol=deepcopy(next(item for item in result if item['id']=='magus-generate-workers-pool'))
    mol.update(id='magus-generate-molecular-pool',name='MAGUS generate · two molecular building blocks',argv=['generate-molecular-pool',*mol['argv'][1:]])
    mol['support_files'].extend(['magus_molecular_generate.py','magus_molecular_pool.py','magus_molecular_queue.py'])
    mol['inputs'].update(mapped({'block-1':('blocks/block-1.xyz','xyz'),'block-2':('blocks/block-2.xyz','xyz')}))
    mol['test']['inputs'].update({'config':{'text':'molMode: true\nstructureType: bulk\nformulaType: fix\nsymbols: [H,C,O]\ninputMols: [blocks/block-1.xyz,blocks/block-2.xyz]\nformula: [1,1]\nmin_n_atoms: 6\nmax_n_atoms: 6\nspacegroup: [1]\nminVolume: 200\nmaxVolume: 320\nmin_lattice: [5.5,5.5,5.5,80,80,80]\nmax_lattice: [8,8,8,100,100,100]\nthreshold_mol: 1.3\ndistanceMatrix: [[2.25,2.25,2.25],[2.25,2.25,2.25],[2.25,2.25,2.25]]\n'},'formula-pool':{'text':'1\n'},'block-1':{'text':'3\nwater\nO 0 0 0\nH .957 0 0\nH -.24 .927 0\n'},'block-2':{'text':'3\ncarbon dioxide\nC 0 0 0\nO 1.16 0 0\nO -1.16 0 0\n'}})
    mol['outputs'].update(mapped({'geometry':('molecular-geometry.json','json'),'runtime':('molecular-runtime.json','json')}));mol['test']['outputs'].update(geometry={'json_keys':['mode','blocks','frames','files']},runtime={'json_keys':['gensym','ase','spglib','networkx','scipy','files']});result.append(mol)
    for row in result:
        if row['id'] in ('magus-search','magus-search-nep','magus-search-ml-nep','magus-search-vasp'):
            row['support_files'].append('magus_restart_log.py')
    return result
