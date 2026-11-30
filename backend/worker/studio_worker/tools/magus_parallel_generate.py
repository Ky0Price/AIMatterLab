"""Observe native generate callbacks without replacing MAGUS workers or their results."""
import hashlib
import json
import sys
from pathlib import Path


def options(values, cpus):
    if type(cpus) is not int or cpus < 1:
        raise ValueError('Expected a reviewed CPU allocation')
    n, workers, chunk = (values[k] for k in ('number','workers','chunk_size'))
    if type(n) is not int or not 1 <= n <= 1000 or type(workers) is not int or not 1 <= workers <= cpus:
        raise ValueError('Generate needs 1–1000 structures and no more workers than allocated CPUs')
    if type(chunk) is not int or not 0 <= chunk <= 1000:
        raise ValueError('Use a positive chunk size, or 0 for the native default')
    return ['generate','-i','config.yaml','-n',str(n),'-j',str(workers),*(['--chunk-size',str(chunk)] if chunk and workers>1 else [])]


def check_chunks(rows, n, workers, chunk):
    # A fast pool may use fewer distinct worker PIDs than requested. Report observed PIDs separately.
    if workers==1:
        if rows:raise ValueError('Unexpected multiprocessing callback in serial generate')
        return
    size=chunk or (n+2*workers-1)//(2*workers)
    expected=list(range(0,n,size))
    if len(rows)!=len(expected) or sorted(r['chunk_id'] for r in rows)!=list(range(len(expected))):
        raise ValueError('Missing or duplicate native generation chunks')
    for row in rows:
        count=min(size,n-expected[row['chunk_id']])
        if (not row['worker_pid'] or row['errors'] or any(row[k]!=count for k in ('requested','generated','written'))):
            raise ValueError('Incomplete native generation chunk')


def seed_worker(*args, run_id, receipt_dir):
    # Native init uses getpid() as its seed: private PID namespaces routinely reuse the same PIDs.
    # Leave MAGUS initialization intact, then seed the generator's draws with this job's identity.
    import os
    import numpy as np
    _initialize_magus(*args)
    pid=os.getpid();words=[int(run_id[i:i+8],16) for i in (0,8,16)]+[pid]
    np.random.seed(words)
    with (Path(receipt_dir)/str(pid)).open('x') as out:json.dump(words,out)


def main():
    import os
    import re
    from functools import partial
    from magus.generators import execution
    from ase.io.trajectory import Trajectory
    from magus.entrypoints.main import main as native
    from magus.entrypoints.generate import _run_parallel_generate
    from types import CodeType
    code, = (c for c in _run_parallel_generate.__code__.co_consts if isinstance(c,CodeType) and c.co_name=='on_worker_result')
    rows=[]
    def observe(frame,event,arg):
        if event=='call' and frame.f_code is code:
            r=frame.f_locals['worker_result'];rows.append({k:getattr(r,k) for k in ('chunk_id','worker_pid','requested','generated','written','errors')})
    args=sys.argv[1:];workers=int(args[args.index('-j')+1]);number=int(args[args.index('-n')+1]);chunk=int(args[args.index('--chunk-size')+1]) if '--chunk-size' in args else 0
    root=Path.cwd();run_id=json.loads((root.parent/'.studio/run.json').read_bytes())['id']
    if not re.fullmatch('[a-f0-9]{24}',run_id):raise ValueError('Missing immutable queue run ID')
    seeds=root/'.generation-worker-seeds'
    if workers>1:
        seeds.mkdir();execution._init_raw_generate_worker=partial(seed_worker,run_id=run_id,receipt_dir=str(seeds))
    # Observe this parent's pinned callback. Workers return the unmodified upstream RawGenerateResult.
    sys.setprofile(observe)
    try:native()
    finally:sys.setprofile(None)
    check_chunks(rows,number,workers,chunk)
    root=Path.cwd();file=root/'gen.traj';pool=root/'formula-pool.txt' if '--formula-pool' in args else root/'formula_pool'
    from magus.parameters import magusParameters
    from magus.formula_pool import read_pool
    if pool.resolve(strict=True)!=pool or pool.stat().st_size>1024*1024:raise ValueError('Invalid composition pool')
    read_pool(pool,max_rows=10000)
    generator=magusParameters(str(root/'config.yaml'),formula_pool=str(pool)).RandomGenerator
    allowed={tuple(map(int,counts)) for counts in generator.symbol_numlist_pool};compositions={}
    if file.resolve(strict=True)!=file or file.stat().st_size>128*1024*1024:raise ValueError('Missing or oversized generated trajectory')
    with Trajectory(file) as trajectory:
        if len(trajectory)!=number:raise ValueError('Native generation did not write every requested frame')
        for atoms in trajectory:
            symbols=atoms.get_chemical_symbols()
            if set(symbols)-set(generator.symbols) or tuple(symbols.count(s) for s in generator.symbols) not in allowed:raise ValueError('Generated composition is outside the original pool')
            formula=atoms.get_chemical_formula();compositions[formula]=compositions.get(formula,0)+1
    report={'mode':'allocation-process-pool' if workers>1 else 'allocation-serial','workers':workers,'parent_pid':os.getpid(),'observed_worker_pids':sorted({r['worker_pid'] for r in rows}),'requested':number,'written':number,'chunks':rows,'pool':pool.name,'pool_sha256':hashlib.sha256(pool.read_bytes()).hexdigest(),'composition_frames':compositions,'trajectory_sha256':hashlib.sha256(file.read_bytes()).hexdigest()}
    report['run_id']=run_id
    report['worker_seeds']={str(pid):json.loads((seeds/str(pid)).read_text()) for pid in report['observed_worker_pids']}
    with (root/'generation-workers.json').open('x') as out:json.dump(report,out,allow_nan=False,sort_keys=True)


# Keep the ordinary Worker service free of scientific interpreter imports.
if __name__ in ('__main__','__mp_main__'):
    from magus.generators.execution import _init_raw_generate_worker as _initialize_magus
if __name__=='__main__':main()
