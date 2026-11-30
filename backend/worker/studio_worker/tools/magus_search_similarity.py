"""Bind bulk Individual comparison and fingerprint factories without replacing native selection."""
from contextlib import contextmanager
from hashlib import sha256
import inspect
import math
from pathlib import Path


COMPARATORS={'naive':{'dE':0.01,'dV':0.05},
             'zurek':{'angle_tol':3.,'ltol':0.05,'stol':0.05,'vol_tol':0.05,'symprec':0.1,'to_primitive':True},
             'PMG-SM':{'scale':True,'stol':0.3},
             'soap':{'threshold':0.95,'rcut':6.,'nmax':8,'lmax':6,'periodic':True}}
FINGERPRINTS={'nepdes':{'r_cut':5.,'a_cut':3.,'r_nmax':10,'a_nmax':8,'r_basis_size':10,'a_basis_size':8,'l_max':4,'l4_max':2,'l5_max':1},
              'soap':{'r_cut':5.,'nmax':6,'lmax':4,'periodic':False}}


def settings(kind,name,defaults,values):
    if not isinstance(values,dict) or set(values)-defaults.keys():raise ValueError(f'Unknown native {kind} settings for {name}')
    result={**defaults,**values}
    for k,v in result.items():
        if type(defaults[k]) is bool:ok=type(v) is bool
        elif k in ('nmax','lmax'):ok=type(v) is int and (1 if k=='nmax' else 0)<=v<= (16 if k=='nmax' else 12)
        elif k in ('a_nmax','r_nmax','a_basis_size','r_basis_size'):ok=type(v) is int and 0<=v<=19
        elif k in ('l_max','l4_max','l5_max'):ok=type(v) is int and v in {'l_max':(4,), 'l4_max':(0,2),'l5_max':(0,1)}[k]
        else:
            ok=type(v) in (float,int) and math.isfinite(v) and (0<=v<=1 if k=='threshold' else v>0 if k in ('r_cut','a_cut','rcut','symprec') else v>=0)
        if not ok:raise ValueError(f'Invalid {kind} {name}.{k}')
    if name=='nepdes' and (result['a_cut']>result['r_cut'] or result['l5_max'] and not result['l4_max']):raise ValueError('NEPDes uses the radial image box and the five-body path includes the four-body term')
    return result


def declaration(cfg):
    comp=cfg.get('Comparator',{});fp=cfg.get('Fingerprint',{'name':'nepdes'})
    if not isinstance(comp,dict) or not isinstance(fp,dict) or not isinstance(fp.get('name'),str) or fp['name'] not in FINGERPRINTS:raise ValueError('Use a registered bulk Comparator and Fingerprint')
    gate=comp.get('connect','or');names=comp.get('comparator_list',['naive','zurek']);symprec=cfg.get('symprec',0.1)
    if gate not in ('and','or') or not isinstance(names,list) or not names or not all(isinstance(n,str) and n in COMPARATORS for n in names) or len(set(names))!=len(names) or set(comp)-{'connect','comparator_list',*names}:raise ValueError('Select ordered, distinct native comparators with an and/or gate')
    if type(symprec) not in (float,int) or not math.isfinite(symprec) or symprec<=0:raise ValueError('Use a positive finite symmetry tolerance in angstrom')
    stages=[]
    for name in names:
        defaults=dict(COMPARATORS[name])
        if name=='zurek':defaults['symprec']=symprec
        stages.append({'name':name,'settings':settings('comparator',name,defaults,comp.get(name,{}))})
    name=fp['name'];opts=settings('fingerprint',name,FINGERPRINTS[name],{k:v for k,v in fp.items() if k!='name'})
    return {'gate':gate,'components':stages,'fingerprint':{'name':name,'settings':opts},'symprec_A':symprec}


@contextmanager
def soap_api(module,old_style):
    # The pin uses different DScribe argument spellings in the two SOAP plugins.
    from importlib import import_module
    m=import_module(module);original=m.SOAP;args=inspect.signature(original).parameters
    names={'rcut':'r_cut','nmax':'n_max','lmax':'l_max'}
    if not old_style:names={v:k for k,v in names.items()}
    if set(names)<=args.keys():yield 'native';return
    if not set(names.values())<=args.keys():raise ValueError('Unrecognized DScribe SOAP constructor in this environment')
    def translated(**kw):return original(**{names.get(k,k):v for k,v in kw.items()})
    m.SOAP=translated
    try:yield 'keyword-aliases'
    finally:m.SOAP=original


@contextmanager
def factory_api(spec):
    from contextlib import ExitStack
    with ExitStack() as stack:
        api={}
        if any(s['name']=='soap' for s in spec['components']):api['comparator']=stack.enter_context(soap_api('magus.comparators.soap',True))
        if spec['fingerprint']['name']=='soap':api['fingerprint']=stack.enter_context(soap_api('magus.fingerprints.soap',False))
        yield api


def class_id(obj):
    cls=type(obj);return {'class':cls.__module__+'.'+cls.__name__,'sha256':sha256(Path(inspect.getfile(cls)).read_bytes()).hexdigest()}


def review(cfg):
    from importlib.metadata import version
    from magus.comparators import get_comparator
    from magus.fingerprints import get_fingerprint
    from magus.utils import COMPARATOR_PLUGIN,COMPARATOR_CONNECT_PLUGIN,FINGERPRINT_PLUGIN
    spec=declaration(cfg)
    with factory_api(spec) as api:
        gate=get_comparator(cfg);fp=get_fingerprint(cfg)
    if type(gate) is not COMPARATOR_CONNECT_PLUGIN[spec['gate']] or type(fp) is not FINGERPRINT_PLUGIN[spec['fingerprint']['name']]:raise ValueError('Unexpected native gate or fingerprint class')
    for obj,s in zip(gate.comparator_list,spec['components'],strict=True):
        if type(obj) is not COMPARATOR_PLUGIN[s['name']]:raise ValueError('Native comparator order changed')
        s.update(class_id(obj))
    spec['fingerprint'].update(class_id(fp));spec['gate_plugin']=class_id(gate);spec['soap_api']=api
    packages={'ase','spglib','scikit-learn','scipy','numpy'}
    if api:packages.add('dscribe')
    if any(s['name']=='PMG-SM' for s in spec['components']):packages.add('pymatgen')
    spec['packages']={n:version(n) for n in sorted(packages)}
    if spec['fingerprint']['name']=='nepdes':
        import magus.fingerprints.nepdes as extension
        spec['nepdes_sha256']=sha256(Path(extension.__file__).read_bytes()).hexdigest()
    return spec


def neighbor_budget(a,rc):
    # The pinned NEPDes extension stores up to 1000 radial/angular neighbors per atom.
    import numpy as np
    cell=np.asarray(a.cell);volume=a.get_volume();areas=np.linalg.norm(np.cross(cell[[1,2,0]],cell[[2,0,1]]),axis=1)
    copies=np.ceil(2.*rc*areas/volume)
    if not np.isfinite(copies).all() or any(x<1 or x>100000 for x in copies):raise ValueError('Invalid NEPDes periodic image budget')
    tests=len(a)*math.prod(int(x) for x in copies)
    if not np.isfinite(a.positions).all():raise ValueError('NEPDes needs finite coordinates')
    if tests<=1001:return
    if tests>100000:raise ValueError('Periodic image enumeration exceeds the reviewed NEPDes budget')
    # Count per center, in blocks, without constructing a dense all-atom neighbor list.
    # Enumerate the same expanded-box translations and minimum images as the extension.
    grid=tuple(int(x) for x in copies);expanded=copies[:,None]*cell
    inv=np.linalg.inv(expanded);positions=a.get_positions();shifts=np.asarray(list(np.ndindex(grid)))@cell
    for center in positions:
        near=0
        for start in range(0,len(shifts),max(1,8192//len(a))):
            block=shifts[start:start+max(1,8192//len(a))];frac=(positions[None,:,:]-center+block[:,None,:])@inv
            # Native while loops retain the sign at half-integer boundaries.
            frac-=np.sign(frac)*np.maximum(0,np.ceil(np.abs(frac)-0.5));disp=frac@expanded
            near+=np.count_nonzero(np.einsum('...i,...i->...',disp,disp)<=(rc*(1.+1e-10))**2)
            if near>1001:raise ValueError('NEPDes exceeds its 1000-neighbor allocation; reduce the cutoff')


@contextmanager
def capture(spec):
    from magus.populations import individuals as ind
    import numpy as np
    original_gate,original_fp=ind.get_comparator,ind.get_fingerprint
    counts={'gate_builds':0,'fingerprint_builds':0,'pairs':0,'matches':0,'component_calls':[0]*len(spec['components']),'fingerprint_calls':0,'dimension':None}
    def check_plan(p):
        actual=declaration(p)
        expected={k:spec[k] for k in ('gate','symprec_A')}
        expected['components']=[{k:s[k] for k in ('name','settings')} for s in spec['components']]
        expected['fingerprint']={k:spec['fingerprint'][k] for k in ('name','settings')}
        if actual!=expected:raise ValueError('Native population settings differ from the frozen project')
    def watch_gate(p):
        check_plan(p);gate=original_gate(p)
        if class_id(gate)!=spec['gate_plugin']:raise ValueError('Native comparator gate differs from draft')
        for i,(item,s) in enumerate(zip(gate.comparator_list,spec['components'],strict=True)):
            if class_id(item)!={k:s[k] for k in ('class','sha256')}:raise ValueError('Native component differs from reviewed plugin')
            def evaluate(*args,_fn=item.looks_like,_i=i,**kw):
                out=_fn(*args,**kw);counts['component_calls'][_i]+=1;return out
            item.looks_like=evaluate
        original=gate.looks_like
        def pairs(*args,**kw):
            out=original(*args,**kw);counts['pairs']+=1;counts['matches']+=int(bool(out));return out
        gate.looks_like=pairs;counts['gate_builds']+=1;return gate
    def watch_fp(p):
        check_plan(p);fp=original_fp(p);s=spec['fingerprint']
        if class_id(fp)!={k:s[k] for k in ('class','sha256')}:raise ValueError('Native fingerprint differs from reviewed plugin')
        original=fp.get_all_fingerprints
        def evaluate(a):
            if s['name']=='nepdes':neighbor_budget(a,s['settings']['r_cut'])
            out=original(a);vector=np.asarray(out[0]);dim=vector.size
            if vector.ndim!=1 or not dim or not np.isfinite(vector).all() or counts['dimension'] not in (None,dim):raise ValueError('Invalid or inconsistent native structure fingerprint')
            counts['dimension']=int(dim);counts['fingerprint_calls']+=1;return out
        fp.get_all_fingerprints=evaluate;counts['fingerprint_builds']+=1;return fp
    with factory_api(spec) as api:
        if api!=spec['soap_api']:raise ValueError('DScribe API differs from reviewed environment')
        ind.get_comparator=watch_gate;ind.get_fingerprint=watch_fp
        try:yield counts
        finally:ind.get_comparator=original_gate;ind.get_fingerprint=original_fp


def verify(spec,c):
    def count(n):return type(n) is int and n>=0
    if not isinstance(c,dict) or any(not count(c.get(k)) for k in ('pairs','matches','gate_builds','fingerprint_builds','fingerprint_calls')):raise ValueError('Incomplete native similarity counters')
    n=c['component_calls'];d=c['dimension']
    if not c['gate_builds'] or c['gate_builds']!=c['fingerprint_builds'] or c['matches']>c['pairs']:raise ValueError('Invalid native similarity builds or match count')
    if not isinstance(n,list) or len(n)!=len(spec['components']) or not n or not all(count(x) for x in n) or n[0]!=c['pairs'] or any(b>a for a,b in zip(n,n[1:])):raise ValueError('Comparison counts contradict native gate order')
    if (c['fingerprint_calls']==0 and d is not None) or (c['fingerprint_calls']>0 and (not count(d) or d==0)):raise ValueError('Fingerprint dimension must come from an evaluated vector')
