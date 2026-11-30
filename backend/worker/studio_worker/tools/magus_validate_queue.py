"""Resource-private, diagnostic-only native validator. This tool cannot dispatch a science command."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

from magus_validate_options import queue_options, check_paths

COMMIT = 'eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST = 'abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'


def main(target, options):
    import magus
    from magus_cpu_input import mapping
    root = Path(magus.__file__).resolve().parents[1]
    env = {k:v for k,v in os.environ.items() if not k.startswith(('GIT_', 'PYTHON'))}
    env.update(GIT_OPTIONAL_LOCKS='0', GIT_NO_LAZY_FETCH='1', PYTHONDONTWRITEBYTECODE='1', CUDA_VISIBLE_DEVICES='')
    git = ['git','--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',str(root)]
    for args, expected in ((['rev-parse','HEAD'],COMMIT), (['status','--porcelain'],'')):
        if subprocess.check_output(git+args, env=env, timeout=15, text=True).strip()!=expected:
            raise ValueError('Select the registered clean MAGUS checkout on this resource')
    declaration = root/'aimlab-tools/manifest.json'
    if declaration.resolve()!=declaration or hashlib.sha256(declaration.read_bytes()).hexdigest()!=MANIFEST:
        raise ValueError('Unexpected MAGUS declaration')
    cwd = Path.cwd()
    check_paths(mapping(cwd/'config.yaml', None), cwd)
    _, argv = queue_options(target, options, {'formula-pool.txt'} if (cwd/'formula-pool.txt').is_file() else set())
    with (cwd/'report.json').open('xb') as report:
        code = subprocess.run([sys.executable,'-I','-B','-c','from magus.entrypoints.main import main;main()',*argv],
                              env=env, stdin=subprocess.DEVNULL, stdout=report).returncode
    with (cwd/'report.json').open('rb') as report:
        raw = report.read(512*1024+1)
    if len(raw)>512*1024:
        raise ValueError('Native validation report exceeds the collection limit')
    data = json.loads(raw)
    if data.get('target')!=target or data.get('scope')!='input-preflight' or data.get('status') not in ('passed','failed'):
        raise ValueError('Unexpected native validation report')
    passed = code==0 and data['status']=='passed'
    receipt = {'function':'validate','target':target,'source_commit':COMMIT,'argv':argv,'native_exit_code':code,
               'status':'passed' if passed else 'failed','diagnostic_status':data['status'],'scientific_status':'not_run',
               'report_sha256':hashlib.sha256(raw).hexdigest()}
    with (cwd/'magus-receipt.json').open('x') as out:
        json.dump(receipt,out,sort_keys=True,allow_nan=False)
    return 0 if passed else 1


if __name__=='__main__':
    sys.exit(main(*sys.argv[1:]))
