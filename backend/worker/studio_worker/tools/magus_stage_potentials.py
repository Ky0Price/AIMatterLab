"""Input and load evidence for project QUIP potentials used by the native naive connector."""
from contextlib import contextmanager
import math
from pathlib import Path


def review(root, stage, symbols, hashes):
    from magus_cpu_input import mapping
    from magus_gap import LIMIT, radial_model
    from magus_quip import sw_model
    model=stage['files']['model']; settings=stage['files']['settings']; path=root/model
    kind={'quip-sw':'IP SW','quip-gap':'IP GAP'}[stage['profile']]
    if mapping(root/settings,{'args_str','param_filename'})!={'args_str':kind,'param_filename':model}:
        raise ValueError('Bind the selected QUIP model with its run-relative XML path and matching IP SW or IP GAP setting')
    if path.resolve(strict=True)!=path or path.stat().st_size>LIMIT:raise ValueError('Bind a self-contained QUIP XML up to 128 KiB')
    data=path.read_bytes();details=sw_model(data,set(symbols)) if kind=='IP SW' else radial_model(data)
    if set(symbols)-set(details['declared_elements']):raise ValueError('QUIP model does not cover every configured element')
    return {'stage':stage['stage'],'profile':stage['profile'],'calculator':'quip','args_str':kind,'model':model,'settings':settings,'model_sha256':hashes[model],'settings_sha256':hashes[settings],'cutoff_A':details['cutoff_A'],'details':details}


@contextmanager
def watch(root, reviewed, runtime):
    """Observe the Fortran initializer inside each native stage constructor, not just an XML read."""
    if not reviewed:
        yield {}, {};return
    import quippy
    import magus_quip as quip
    from magus.calculators.quip import QUIPCalculator
    expected={p['stage']:p for p in reviewed}; current=None;loads={};instances={}
    name='f90wrap_potential_module__potential_filename_initialise'; low=getattr(quippy._quippy,name); init=QUIPCalculator.__init__
    def loaded(*a,**kw):
        if current is None or a:raise ValueError('Unexpected QUIP file initializer outside the selected stage')
        p=expected[current];path=Path(kw['param_filename']).resolve(strict=True)
        if path!=root/p['model'] or kw.get('args_str')!=p['args_str'] or quip.digest(path)!=p['model_sha256']:raise ValueError('QUIP requested a different project potential')
        handle=low(*a,**kw);loads[current].append(p['model_sha256']);return handle
    def constructed(calc,**kw):
        nonlocal current
        stage=kw['jobPrefix']
        if stage not in expected or stage in loads or current is not None:raise ValueError('Unexpected native QUIP stage constructor')
        current=stage;loads[stage]=[]
        try:init(calc,**kw)
        finally:current=None
        p=expected[stage]
        if loads[stage]!=[p['model_sha256']]*2:raise ValueError('Expected both native QUIP calculators to initialize from the selected model')
        for mode in ('scf','relax'):
            obj=getattr(calc,mode+'_calc')
            if type(obj) is not quippy.potential.Potential or obj.args_str!=p['args_str'] or not math.isclose(float(obj._quip_potential.cutoff()),p['cutoff_A'],rel_tol=0,abs_tol=1e-9):raise ValueError('Loaded QUIP potential or cutoff differs from the selected XML')
            instances[stage,mode]=obj
    if quip.runtime()!=runtime:raise ValueError('QUIP implementation changed since stage review')
    setattr(quippy._quippy,name,loaded);QUIPCalculator.__init__=constructed
    try:yield instances,loads
    finally:QUIPCalculator.__init__=init;setattr(quippy._quippy,name,low)
    if set(loads)!=set(expected) or quip.runtime()!=runtime:raise ValueError('Missing QUIP stage or changed runtime at completion')


def evidence(checked,calls,loads):
    reviewed=checked.get('potentials',[]);by_stage={p['stage']:p for p in reviewed};counts={k:0 for k in by_stage}
    if set(loads)!=set(by_stage) or any(loads[k]!=[p['model_sha256']]*2 for k,p in by_stage.items()):raise ValueError('QUIP loader hashes differ from the reviewed stage inputs')
    for c in calls:
        p=by_stage.get(c['stage'])
        if p:
            if c.get('model_sha256')!=p['model_sha256'] or c['calculator']!=p['calculator']:raise ValueError('A stage call used a different potential')
            counts[c['stage']]+=1
        elif 'model_sha256' in c:raise ValueError('Unexpected QUIP model identity in stage call')
    return [{**p,'loads':len(loads[p['stage']]),'calls':counts[p['stage']]} for p in reviewed]
