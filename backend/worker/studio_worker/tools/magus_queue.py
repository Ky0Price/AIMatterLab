"""Run reviewed native MAGUS operations inside the selected allocation; never submit a job here."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

# This directory and both inspection helpers are included in the reviewed queue tool closure.
from magus_cpu_input import check as inspect_inputs
from magus_cpu_output import check as inspect_outputs

COMMIT = 'eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST = 'abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'


def execute(function, args):
    import magus
    root = Path(magus.__file__).resolve().parents[1]
    environment = {k:v for k,v in os.environ.items() if not k.startswith(('GIT_', 'PYTHON'))}
    environment.update(PYTHONNOUSERSITE='1', PYTHONDONTWRITEBYTECODE='1', CUDA_VISIBLE_DEVICES='', OPENBLAS_NUM_THREADS='1',
                       OMP_NUM_THREADS='1', MKL_NUM_THREADS='1', NUMEXPR_NUM_THREADS='1', GIT_OPTIONAL_LOCKS='0', GIT_NO_LAZY_FETCH='1')
    git = ['git','--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',str(root)]
    for cmd, expected in [(['rev-parse','HEAD'],COMMIT), (['status','--porcelain'],'')]:
        if subprocess.check_output(git+cmd, env=environment, timeout=15, text=True).strip() != expected:
            raise ValueError('Queue Python must import the clean reviewed MAGUS checkout')
    manifest = root/'aimlab-tools/manifest.json'
    if manifest.resolve() != manifest or hashlib.sha256(manifest.read_bytes()).hexdigest() != MANIFEST:
        raise ValueError('Queue MAGUS declaration differs from the reviewed candidate')
    environment['PYTHONPATH']=''
    cwd = Path.cwd()
    if function=='test':
        import magus_selftest as checks
        if len(args)!=1:raise ValueError('Expected one native test selection')
        params={'totest':args[0]};argv=['test',checks.selector(params)];checks.preflight(root)
        code=subprocess.run([sys.executable,'-I','-B','-c','from magus.entrypoints.main import main;main()',*argv],env=environment,stdin=subprocess.DEVNULL).returncode
        receipt={'function':function,'source_commit':COMMIT,'native_exit_code':code,'argv':argv,'status':'failed'}
        if code==0:
            checked=checks.observe(cwd,params);receipt.update(status=checked['status'],output_validation=checked)
        with (cwd/'magus-receipt.json').open('x') as output:json.dump(receipt,output,sort_keys=True,allow_nan=False)
        return 0 if receipt['status']=='passed' else 1
    if function in ('prepare','summary','clean','checkpack'):
        import magus_utilities as utility
        if len(args)!=1:raise ValueError('Expected one structured options document')
        options=json.loads(args[0]); inputs={'structures.traj':True} if function=='summary' else {}
        argv=utility.argv(function,options,inputs)
        import tempfile, shutil
        # Keep stdout out of the directory cleaned by MAGUS until the process has exited.
        with tempfile.TemporaryFile(dir=cwd) as capture:
            code=subprocess.run([sys.executable,'-I','-B','-c','from magus.entrypoints.main import main;main()',*argv],env=environment,input=b'y\n' if utility.force_cleanup(argv) else b'',stdout=capture).returncode
            capture.seek(0)
            with (cwd/utility.OUT).open('xb') as out:shutil.copyfileobj(capture,out)
        receipt={'function':function,'source_commit':COMMIT,'native_exit_code':code,'argv':argv,'status':'failed'}
        if code==0:receipt.update(status='passed',output_validation=utility.observe(function,cwd,options))
        with (cwd/'magus-receipt.json').open('x') as output:json.dump(receipt,output,sort_keys=True,allow_nan=False)
        return 0 if code==0 else 1
    restart = None
    if function in ('search','search-nep','search-ml-nep','search-vasp') and len(args)==2 and args[0]=='--restart':
        from magus_restart_log import generation, log_bytes, continued
        from magus_cpu_input import restart_preflight
        # The submitter writes this outside the executable's writable simulation directory.
        control = cwd.parent/'.studio'/'run.json'
        if control.resolve(strict=True)!=control or control.stat().st_size>2*1024*1024:raise ValueError('Invalid allocation record')
        record=json.loads(control.read_bytes());restart=record['bound_invocation']['owner']['restart']
        if not re.fullmatch(r'[a-f0-9]{24}',args[1]) or restart['parent_run']!=args[1]:raise ValueError('Different original search')
        old_log=log_bytes(cwd/'log.txt')
        if generation(old_log)!=(restart['generation'],restart['volume_ratio']):raise ValueError('Different restart generation')
        args=[]
    ani=function=='calculate-ani'
    if ani:
        if args:raise ValueError('ANI queue single points take no mode or model override')
        import magus_ani as ani_driver, magus_ani_queue as ani_queue
        control=cwd.parent/'.studio/run.json'
        if control.resolve(strict=True)!=control or control.stat().st_size>2*1024*1024:raise ValueError('Invalid compute allocation record')
        record=json.loads(control.read_bytes());ani_identity=ani_queue.binding(ani_driver.runtime());ani_queue.check(record,ani_identity);function='calculate';args=['scf']
    tb_search=function=='search-tblite'
    tb=tb_search or function=='calculate-tblite'
    molecular=function=='calculate-xtb'
    if tb or molecular:
        calculator='xtb' if molecular else 'tblite'
        if molecular:import magus_xtb as provider
        else:import magus_tblite as provider
        import magus_tblite_queue as tb_queue
        control=cwd.parent/'.studio/run.json'
        if control.resolve(strict=True)!=control or control.stat().st_size>2*1024*1024:raise ValueError('Invalid compute allocation record')
        record=json.loads(control.read_bytes());tb_identity=tb_queue.binding(provider.runtime(),calculator);tb_queue.check_allocation(record,tb_identity,calculator);function='search' if tb_search else 'calculate'
    ionic_training=function=='search-qe-relax-train-nep'
    qe_training=ionic_training or function=='search-qe-train-nep';qe_search=function=='search-qe';qe=qe_training or qe_search or function in ('calculate-qe','calculate-qe-relax');qe_mode='relax' if function=='calculate-qe-relax' else 'scf'
    nested=function in ('search-queue','search-queue-ml-nep','search-queue-train-nep');search_queue=None
    if nested:
        record=json.loads((cwd.parent/'.studio/run.json').read_bytes())
        if record['bound_invocation']['owner']['kind'] not in ('magus-job','configuration'):
            raise ValueError('Queue-backed generation requires an independent resource job, not an unattended graph')
        if len(args)!=2 or not all(re.fullmatch('[0-9]{1,3}',x) for x in args):raise ValueError('Expected child fanout and total limit')
        fanout,budget=map(int,args)
        if not 1<=fanout<=8 or not fanout<=budget<=128:raise ValueError('Invalid child allocation limits')
        search_queue={'mode':'parallel','queueName':record['resources']['queue'],'numCore':1,'numParallel':fanout}
        function={'search-queue':'search','search-queue-ml-nep':'search-ml-nep','search-queue-train-nep':'search-train-nep'}[function];args=[]
    training=qe_training or function=='search-train-nep'
    if training:
        from magus_training import digest
        assigned=os.environ.get('CUDA_VISIBLE_DEVICES','')
        if not re.fullmatch(r'(?:[0-9]+|(?:GPU|MIG)-[A-Za-z0-9/.-]+)',assigned):
            raise ValueError('One scheduler-assigned GPU is required for native NEP training')
        program=Path(os.environ.get('AIMATTERLAB_NEP_EXECUTABLE',''));expected=os.environ.get('AIMATTERLAB_NEP_SHA256','')
        if not program.is_absolute() or not os.access(program,os.X_OK) or not re.fullmatch(r'[0-9a-f]{64}',expected) or digest(program)!=expected:
            raise ValueError('The allocated trainer differs from the reviewed GPUMD nep executable')
        environment['CUDA_VISIBLE_DEVICES']=assigned
        function='search'
    ml_inference=function=='search-ml-nep'
    if ml_inference:function='search'
    fixed_nep=function in ('search-nep','calculate-nep')
    if fixed_nep:function=function.removesuffix('-nep')
    vasp=function in ('search-vasp','calculate-vasp')
    if vasp:function=function.removesuffix('-vasp')
    layer=function=='generate-layer-pool'
    block_pool=function=='generate-molecular-pool'
    process_pool=layer or block_pool or function in ('generate-workers','generate-workers-pool')
    pa=function in ('search-pa','search-pa-nep')
    smfr=function in ('search-smfr','search-smfr-nep')
    binary=function=='search-binary-emt'
    if binary and not args:
        import magus_binary_queue as hull_queue
        record=hull_queue.allocation(cwd);function='search';params={'binary_hull':True};argv=['search','-i','config.yaml','--formula-pool','formula-pool.txt']
    elif smfr and not args:
        fixed_nep=function.endswith('-nep');function='search';params={'use_smfr':True};argv=['search','-i','config.yaml','--formula-pool','formula-pool.txt','--use-smfr']
    elif pa:
        from magus_pamagus import options
        if len(args)!=2 or not all(re.fullmatch('[1-9][0-9]{0,2}',x) for x in args):raise ValueError('Expected PaMagus generation and relaxation process counts')
        record=json.loads((cwd.parent/'.studio/run.json').read_bytes());params={'use_parallel':True,**options(dict(zip(('num_para_generator','num_para_calc'),map(int,args))),record['resources']['cpus'])};fixed_nep=function.endswith('-nep');function='search';argv=['search','-i','config.yaml','--use-parallel']
    elif process_pool:
        from magus_parallel_generate import options
        if len(args)!=3 or not all(re.fullmatch(r'[0-9]{1,4}',s) for s in args):raise ValueError('Expected number, workers and chunk size')
        control=cwd.parent/'.studio'/'run.json'
        if control.resolve(strict=True)!=control or control.stat().st_size>2*1024*1024:raise ValueError('Invalid allocation record')
        record=json.loads(control.read_bytes());params=dict(zip(('number','workers','chunk_size'),map(int,args)));argv=options(params,record['resources']['cpus'])
        if function.endswith('-pool'):argv.extend(['--formula-pool','formula-pool.txt'])
        function='generate'
    elif function=='generate' and len(args)==2 and all(re.fullmatch(r'[1-9][0-9]{0,3}',x) for x in args) and int(args[0])<=1000 and int(args[1]) == 1:
        params = {'number':int(args[0]), 'workers':int(args[1])}
        argv = ['generate','-i','config.yaml','-n',args[0],'-j',args[1]]
    elif function=='generate-seed' and args == ['1']:
        function='generate';params={'workers':int(args[0])};argv=['generate','-i','config.yaml','-j',args[0],'--host-guest-seed','seed.vasp']
    elif function in ('mutate','tool-inputslab') and len(args)==(2 if function=='mutate' else 1):
        import magus_structure_ops as structures
        if function=='mutate':params={'operators':args[0],'number':int(args[1])}
        else:function='tool';params={'mode':'inputslab','slices':args[0]}
        argv=structures.argv(function,params,{n:True for n,_ in structures.PORTS[function].values()})
    elif function=='tool-analyze' and len(args)==4 and args[1] in ('true','false') and args[2] in ('true','false'):
        import magus_analysis as analysis
        function='tool';params=analysis.options({'mode':'analyze','generations':int(args[0]),'excel':args[1]=='true','plot':args[2]=='true','labels':args[3]})
        argv=analysis.argv(params,{name:True for name,_ in analysis.ports(params['generations']).values()})
        environment.update(MPLBACKEND='Agg',MPLCONFIGDIR=str(cwd/'.aimatterlab-cache'/'mpl'))
    elif function=='tool-getslab' and not args:
        from magus_structure_ops import SLAB_INPUTS,argv as bind
        function='tool';params={'mode':'getslab'};argv=bind(function,params,{name:True for name,_ in SLAB_INPUTS.values()})
    elif function=='tool-mine-substrate' and not args:
        function='tool';params={'mode':'mine-substrate'}
        from magus_structure_ops import argv as bind
        argv=bind(function,params,{'Ref/layerslices.traj':True})
    elif (qe_search or qe_training) and not args:
        function='search';params={};argv=['search','-i','config.yaml']
    elif qe and not args:
        function='calculate';params={'mode':qe_mode};argv=['calculate','structures.traj','-i','config.yaml','--mode',qe_mode]
    elif function=='calculate' and args in (['scf'],['relax']):
        params = {'mode':args[0]};argv = ['calculate','structures.traj','-i','config.yaml','--mode',args[0]]
    elif function=='search' and not args:
        params = {};argv = ['search','-i','config.yaml']
    elif function=='validate' and args in (['generate'],['search'],['calculate']):
        params={'target':args[0]}; argv=['validate',args[0],*(['structures.traj'] if args[0]=='calculate' else []),'-i','config.yaml','--json']
    elif function=='doctor' and not args:
        params={};argv=['doctor','--scheduler','none','--json']
    elif function=='explain-error' and not args:
        params={};argv=['explain-error','--file','log.txt','--json']
    else:
        raise ValueError('Unsupported MAGUS queue function or parameters')
    if ml_inference or training:
        params['use_ml']=True;argv.append('--use-ml')
    if training:params['train_nep']=True
    input_check = inspect_inputs(function,params,cwd,search_queue=search_queue,local_layers=(layer or block_pool))
    if block_pool:
        import magus_molecular_queue as block_queue
        if {b['name'] for b in input_check.get('molecular_blocks',[])}!=set(block_queue.BLOCKS):raise ValueError('Select a bulk molecular crystal and both project block XYZ files')
        block_rt=block_queue.runtime();block_queue.check(record,block_queue.binding(block_rt))
    if layer:
        import magus_layer_queue as layer_queue
        if not input_check.get('layer'):raise ValueError('Select structureType: layer for this atomic layer recipe')
        layer_rt=layer_queue.runtime();layer_queue.check(record,layer_queue.binding(layer_rt))
    if ani!=any(item.get('calculator')=='ani' for item in input_check.get('external_calculators',[])):raise ValueError('Select the ANI-1ccx queue operation and its native ANI stage')
    if molecular!=any(item.get('calculator')=='xtb' for item in input_check.get('external_calculators',[])):raise ValueError('Select the molecular xTB recipe and its matching native calculator')
    if tb!=any(item['calculator']=='tblite' for item in input_check.get('external_calculators',[])):raise ValueError('Use the TBLite recipe with a bound native TBLite stage')
    if qe_training and ionic_training!=any('initial_scf_template_sha256' in item for item in input_check.get('external_calculators',[])):
        raise ValueError('The reviewed queue recipe and the configured reference correction must match (DFTScf or DFTRelax with initial SCF pool)')
    if qe!=any(item['calculator'] in ('qe','espresso') for item in input_check.get('external_calculators',[])):raise ValueError('The selected QE operation must use the bound Espresso calculator')
    if restart:
        preflight = restart_preflight(cwd,params,restart['generation'])
        argv.append('--restart')
    if ml_inference and {item['model'] for item in input_check.get('models',[])}!={'inputFold/NEP/nep.txt','inputFold/ML/nep.txt'}:
        raise ValueError('Bind both the main calculator and ML calculator for the selected ML search')
    if training and input_check.get('training_dataset',{}).get('dataset')!='inputFold/ML/train.xyz':
        raise ValueError('Train the ML stage with the selected labeled dataset')
    if (fixed_nep or training and not qe_training) and [item['model'] for item in input_check.get('models',[])]!=['inputFold/NEP/nep.txt']:
        raise ValueError('The selected fixed-NEP queue operation must consume its bound NEP model')
    if vasp and [item['stage'] for item in input_check.get('external_calculators',[])]!=['VASP']:
        raise ValueError('The selected VASP operation must consume the VASP stage')
    diagnostic=function in ('validate','doctor','explain-error')
    from contextlib import nullcontext
    mine=function=='tool' and params.get('mode')=='mine-substrate'
    analyze=function=='tool' and params.get('mode')=='analyze'
    with ((cwd/analysis.TEXT).open('xb') if analyze else (cwd/'substrate-native.log').open('xb') if mine else (cwd/'report.json').open('xb') if diagnostic else nullcontext()) as output:
        # Use the queue's reviewed interpreter and its installed MAGUS entry point, not PATH or shell.
        entry = 'from magus.entrypoints.main import main;main()'
        driver=[str(Path(__file__).with_name('magus_training.py'))] if training else ['-c',entry]
        if binary:driver=[str(Path(__file__).with_name('magus_binary_queue.py'))]
        elif ani:driver=[str(Path(__file__).with_name('magus_ani.py'))]
        elif molecular:driver=[str(Path(__file__).with_name('magus_xtb.py'))]
        elif tb:driver=[str(Path(__file__).with_name('magus_tblite_search.py' if tb_search else 'magus_tblite.py'))]
        elif qe_training:driver=[str(Path(__file__).with_name('magus_qe_training.py'))]
        elif qe_search:driver=[str(Path(__file__).with_name('magus_qe_search.py'))]
        elif qe:driver=[str(Path(__file__).with_name('magus_qe_relax.py' if qe_mode=='relax' else 'magus_qe.py'))]
        if smfr:driver=[str(Path(__file__).with_name('magus_smfr.py'))]
        if pa:driver=[str(Path(__file__).with_name('magus_pamagus.py'))]
        if nested:driver=[str(Path(__file__).with_name('magus_search_chunks.py'))]
        if process_pool:driver=[str(Path(__file__).with_name('magus_parallel_generate.py'))]
        code=subprocess.run([sys.executable,'-I','-B',*driver,*argv], env=environment, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT if mine else None).returncode
    receipt={'function':function,'source_commit':COMMIT,'native_exit_code':code,'argv':argv}
    if input_check.get('external_calculators'):
        receipt['external_calculators']=input_check['external_calculators']
    if input_check.get('models'):
        receipt['models'] = input_check['models']
    if diagnostic:
        path=cwd/'report.json'
        if path.stat().st_size>512*1024: raise ValueError('Unbounded diagnostic report')
        raw=path.read_bytes(); report=json.loads(raw)
        receipt.update(diagnostic_status=report.get('status'),report_sha256=hashlib.sha256(raw).hexdigest())
        result=(code==1 and report.get('status')=='matched' and bool(report.get('matches'))) if function=='explain-error' else (code==0 and report.get('status')=='passed')
    else:
        result=code==0
        if result:
            checked=inspect_outputs('magus.'+function,cwd,params,search_queue=search_queue,local_layers=(layer or block_pool))
            from magus_cpu_output import identity
            from magus_frames import write_frames
            trajectory=checked['path']
            if binary:
                rt=json.loads((cwd/hull_queue.RUNTIME).read_bytes());observed=hull_queue.binding(rt);hull_queue.check(record,observed)
                path=hull_queue.archive(cwd,checked['binary_hull'],record);checked['artifacts'][path.name]=identity(path,cwd);checked['artifacts'][hull_queue.RUNTIME]=identity(cwd/hull_queue.RUNTIME,cwd);receipt['magus_binary_hull']=observed
            elif ani:
                q=checked['ani']
                if ani_queue.binding(q['runtime'])!=ani_identity:raise ValueError('ANI ensemble identity changed during execution')
                path=ani_queue.archive(cwd,q,record,checked['artifacts']);checked['artifacts'][path.name]=identity(path,cwd);receipt['magus_ani']=ani_identity
            elif tb or molecular:
                observation=checked['tblite_search' if tb_search else calculator]
                if tb_queue.binding(observation['runtime'],calculator)!=tb_identity:raise ValueError(calculator+' changed during execution')
                pack=tb_queue.molecular_archive if molecular else tb_queue.search_archive if tb_search else tb_queue.archive
                path=pack(cwd,observation,record['snapshots']);checked['artifacts'][path.name]=identity(path,cwd);receipt['magus_'+calculator]=tb_identity
            elif qe_training:
                from magus_qe_training_archive import archive
                path=archive(cwd,checked['qe_training']);checked['artifacts'][path.name]=identity(path,cwd)
            elif qe_search:
                from magus_qe_search import archive
                path=archive(cwd,checked['qe_search']);checked['artifacts'][path.name]=identity(path,cwd)
            elif qe:
                from magus_qe import archive
                path=archive(cwd,checked['qe_'+qe_mode]);checked['artifacts'][path.name]=identity(path,cwd)
            if process_pool:
                path=cwd/'generation-workers.json';checked['artifacts'][path.name]=identity(path,cwd)
                details=json.loads(path.read_bytes());pool=details['pool'];checked['artifacts'][pool]=identity(cwd/pool,cwd)
                if details['trajectory_sha256']!=checked['artifacts'][trajectory]['sha256'] or details['pool_sha256']!=checked['artifacts'][pool]['sha256']:raise ValueError('Generated trajectory or composition pool changed')
                receipt['generation']={k:details[k] for k in ('workers','mode','written','observed_worker_pids','composition_frames','pool','pool_sha256')}
                if block_pool:
                    receipt['magus_molecular']=block_queue.finish(cwd,record,block_rt,checked['molecular_geometry'],details)
                    checked['artifacts'][block_queue.RUNTIME]=identity(cwd/block_queue.RUNTIME,cwd)
                if layer:
                    receipt['magus_layer']=layer_queue.finish(cwd,record,layer_rt,checked['layer_geometry'],details)
                    checked['artifacts'][layer_queue.RUNTIME]=identity(cwd/layer_queue.RUNTIME,cwd)
                    checked['artifacts']['config.yaml']=checked['layer_geometry']['files']['config.yaml']
            if function=='search':
                if restart:
                    checked['restart']=continued(restart,old_log,log_bytes(cwd/'log.txt'),checked,lambda name:identity(cwd/name,cwd)['sha256'])
                    receipt['restart_preflight']=preflight
                # Publish the final native trajectory as a typed queue output, not merely a filename in a JSON index.
                import shutil
                native=cwd/checked['path']; final=cwd/'final-generation.traj'
                with native.open('rb') as src, final.open('xb') as dest:shutil.copyfileobj(src,dest)
                trajectory=final.name
                final_id=identity(final,cwd)
                if final_id['sha256']!=checked['artifacts'][checked['path']]['sha256']:raise ValueError('Final search trajectory changed during collection')
                checked['artifacts'][final.name]={**final_id,'frames':checked['frames']}
            if not mine and not analyze:
                view=write_frames(cwd,trajectory,checked['artifacts'][trajectory]['sha256'],checked['frames'])
                checked['artifacts'][view.name]=identity(view,cwd)
            if training:
                trained=checked['training']
                if trained['model']!='mlFold/ML/nep.txt' or input_check['training_dataset']['dataset']!='inputFold/ML/train.xyz':
                    raise ValueError('The selected queue recipe must train its bound ML stage')
                summary={**trained,'scheduler_gpu':assigned,'initial_dataset':input_check['training_dataset']}
                with (cwd/'training-summary.json').open('x') as f:json.dump(summary,f,sort_keys=True,allow_nan=False)
                checked['artifacts']['training-summary.json']=identity(cwd/'training-summary.json',cwd)
            receipt['output_validation']=checked
    receipt['status']='passed' if result else 'failed'
    with (cwd/'magus-receipt.json').open('x') as output: json.dump(receipt,output,sort_keys=True,allow_nan=False)
    return 0 if result else 1


if __name__=='__main__':
    sys.exit(execute(sys.argv[1],sys.argv[2:]))
