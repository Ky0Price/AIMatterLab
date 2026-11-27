"""Allocated-node CPU entrypoint for six fixed MAGUS resource recipes (never a submission script)."""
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
    if function=='generate' and len(args)==2 and all(re.fullmatch(r'[1-9][0-9]{0,3}',x) for x in args) and int(args[0])<=1000 and int(args[1]) == 1:
        params = {'number':int(args[0]), 'workers':int(args[1])}
        argv = ['generate','-i','config.yaml','-n',args[0],'-j',args[1]]
    elif function=='generate-seed' and args == ['1']:
        function='generate';params={'workers':int(args[0])};argv=['generate','-i','config.yaml','-j',args[0],'--host-guest-seed','seed.vasp']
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
    inspect_inputs(function,params,cwd)
    diagnostic=function in ('validate','doctor','explain-error')
    from contextlib import nullcontext
    with ((cwd/'report.json').open('xb') if diagnostic else nullcontext()) as output:
        # Use the queue's reviewed interpreter and its installed MAGUS entry point, not PATH or shell.
        entry = 'from magus.entrypoints.main import main;main()'
        code=subprocess.run([sys.executable,'-I','-B','-c',entry,*argv], env=environment, stdin=subprocess.DEVNULL, stdout=output).returncode
    receipt={'function':function,'source_commit':COMMIT,'native_exit_code':code,'argv':argv}
    if diagnostic:
        path=cwd/'report.json'
        if path.stat().st_size>512*1024: raise ValueError('Unbounded diagnostic report')
        raw=path.read_bytes(); report=json.loads(raw)
        receipt.update(diagnostic_status=report.get('status'),report_sha256=hashlib.sha256(raw).hexdigest())
        result=(code==1 and report.get('status')=='matched' and bool(report.get('matches'))) if function=='explain-error' else (code==0 and report.get('status')=='passed')
    else:
        result=code==0
        if result: receipt['output_validation']=inspect_outputs('magus.'+function,cwd,params)
    receipt['status']='passed' if result else 'failed'
    with (cwd/'magus-receipt.json').open('x') as output: json.dump(receipt,output,sort_keys=True,allow_nan=False)
    return 0 if result else 1


if __name__=='__main__':
    sys.exit(execute(sys.argv[1],sys.argv[2:]))
