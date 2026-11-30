"""Bind bulk search objectives to native MAGUS fitness calls and saved genN scores."""
from contextlib import contextmanager
import math

FIELDS={'Fitness','waveLength','targetXrd','matchTol'}
KEYS={'Enthalpy':'enthalpy','Ehull':'ehull','XRD':'XRD'}
MAX_HKL=1_000_000


def finite(x):return type(x) in (float,int) and math.isfinite(x)


def declaration(cfg):
    names=cfg.get('Fitness',['Ehull' if cfg.get('formulaType','fix')=='var' else 'Enthalpy'])
    if not isinstance(names,list) or not names or any(not isinstance(k,str) or k not in KEYS for k in names) or len(names)!=len(set(names)):
        raise ValueError('Choose distinct native Enthalpy, Ehull or XRD objectives; Gap needs fresh direct and indirect band-gap labels')
    if 'Ehull' in names and (cfg.get('formulaType','fix')!='var' or not isinstance(cfg.get('formula'),list) or len(cfg['formula'])<2):
        raise ValueError('Ehull needs at least two formula units in the variable-composition pool; the pinned Qhull path cannot rank a single composition axis')
    spec={'objectives':list(names),'xrd':None}
    if 'XRD' not in names:
        if (FIELDS-{'Fitness'}) & cfg.keys():raise ValueError('Select XRD in Fitness to use diffraction settings')
        return spec
    peaks=cfg.get('targetXrd');wave=cfg.get('waveLength');tol=cfg.get('matchTol',2)
    if not finite(wave) or wave<=0 or not finite(tol) or tol<=0:raise ValueError('XRD needs a positive wavelength in angstroms and a positive match tolerance')
    if not isinstance(peaks,list) or len(peaks)!=2 or not all(isinstance(row,list) for row in peaks):raise ValueError('targetXrd needs two rows: 2-theta angles in degrees, then relative intensities')
    angles,heights=peaks
    if not 1<=len(angles)==len(heights)<=2048 or not all(finite(x) and 0<x<180 for x in angles) or not all(finite(x) and x>=0 for x in heights) or max(heights)<=0:raise ValueError('Supply 1–2048 peak pairs with 0 < 2θ < 180°, nonnegative intensities and a nonzero maximum')
    spec['xrd']={'wavelength_A':wave,'match_tol':tol,'angles_deg':list(angles),'intensities':list(heights),'range_deg':[max(min(angles)-2,0),min(max(angles)+2,180)]}
    return spec


def review(cfg):
    spec=declaration(cfg)
    if spec['xrd']:
        from magus.atomic_form_factors import ff
        missing=set(cfg['symbols'])-ff.keys()
        if missing:raise ValueError('No native X-ray form factor for '+', '.join(sorted(missing)))
    return spec


@contextmanager
def capture(spec):
    import numpy as np
    from magus import fitness, xrdutils
    from magus.populations.populations import Population
    old_fit=Population.calc_fitness;old_loss=xrdutils.loss;old_grid=xrdutils.XrdStructure.getallhkl
    expected=[fitness.fit_dict[name] for name in spec['objectives']];xrd=spec['xrd'];batch=None
    counts={'population_calls':0,'frame_visits':0,'diffraction_matches':0}
    sample={}
    def checked_grid(pattern):
        # Match the pinned getallhkl box before it allocates axes or enumerates their product.
        lengths=np.linalg.norm(pattern.reciprocal_lattice,axis=1);bounds=pattern.Khmax/lengths+1
        if not np.isfinite(bounds).all() or (bounds<1).any() or math.prod(2*int(k)+1 for k in bounds)>MAX_HKL:raise ValueError('XRD reciprocal-index search exceeds the per-structure grid budget')
        return old_grid(pattern)
    def loss(theory,target,tolerance):
        if batch is None or tolerance!=xrd['match_tol'] or not np.array_equal(target,[xrd['angles_deg'],xrd['intensities']]):raise ValueError('XRD used a different target peak list or matching tolerance')
        if theory.ndim!=2 or theory.shape[0]!=2 or not theory.shape[1] or not np.isfinite(theory).all():raise ValueError('Native XRD returned empty or nonfinite diffraction peaks')
        value=old_loss(theory,target,tolerance)
        if not math.isfinite(value) or value<0:raise ValueError('Native XRD returned an invalid loss')
        if not sample:
            # Keep one real evaluated pattern, not a regenerated pattern of a nominal winner.
            sample.update(peaks=np.array(theory.T,dtype='<f8',copy=True),loss=float(value),index=len(batch))
        batch.append(-float(value));return value
    def calculate(pop):
        nonlocal batch
        if batch is not None or [type(c) for c in pop.fit_calcs]!=expected:raise ValueError('Native population objectives differ from the project configuration')
        if xrd:
            model=pop.fit_calcs[spec['objectives'].index('XRD')]
            if model.wave_length!=xrd['wavelength_A'] or list(model.two_theta_range)!=xrd['range_deg']:raise ValueError('Native diffraction wavelength or angular range differs from review')
        batch=[]
        try:
            result=old_fit(pop)
            if xrd and (len(batch)!=len(pop) or any(ind.info['fitness']['XRD']!=value for ind,value in zip(pop,batch))):raise ValueError('Native fitness did not use the observed peak match for every structure')
            if sample and 'geometry' not in sample:
                atom=pop[sample.pop('index')];sample.update(identity=atom.info['identity'],geometry={'numbers':atom.numbers.tolist(),'positions_A':atom.positions.tolist(),'cell_A':atom.cell.array.tolist(),'pbc':atom.pbc.tolist()})
            counts['population_calls']+=1;counts['frame_visits']+=len(pop);counts['diffraction_matches']+=len(batch)
            return result
        finally:batch=None
    Population.calc_fitness=calculate
    if xrd:xrdutils.loss=loss;xrdutils.XrdStructure.getallhkl=checked_grid
    try:yield counts,sample
    finally:
        Population.calc_fitness=old_fit
        if xrd:xrdutils.loss=old_loss;xrdutils.XrdStructure.getallhkl=old_grid


def archive_sample(archive,spec,sample):
    import hashlib,json
    if not spec['xrd']:
        if sample:raise ValueError('An energy-only search cannot report diffraction peaks')
        return None
    peaks=sample['peaks'];loss=sample['loss'];ident=sample['identity']
    record={'identity':ident,'geometry':sample['geometry'],'target':spec['xrd'],'theory_2theta_deg_intensity':peaks.tolist(),'loss':loss}
    raw=json.dumps(record,sort_keys=True,allow_nan=False).encode()
    if len(raw)>8<<20:raise ValueError('The first diffraction pattern exceeds the 8 MiB archive member budget')
    member='first-xrd.json';archive.writestr(member,raw)
    return {'member':member,'sha256':hashlib.sha256(raw).hexdigest(),'identity':ident,'peak_count':len(peaks),'loss':loss}


def verify_sample(archive,spec,meta):
    import hashlib,json
    member='first-xrd.json'
    if not spec['xrd']:
        if meta is not None or member in archive.namelist():raise ValueError('Unexpected diffraction pattern')
        return
    if not isinstance(meta,dict) or meta.get('member')!=member or archive.getinfo(member).file_size>8<<20:raise ValueError('Missing or oversized native diffraction pattern')
    raw=archive.read(member);q=json.loads(raw)
    if hashlib.sha256(raw).hexdigest()!=meta['sha256'] or q['target']!=spec['xrd'] or q['identity']!=meta['identity'] or q['loss']!=meta['loss'] or not finite(q['loss']) or q['loss']<0 or not 0<len(q['theory_2theta_deg_intensity'])==meta['peak_count']:raise ValueError('Diffraction pattern differs from its project target or recorded loss')


def saved(info,spec):
    """Read native rank from its original population, not from a reranking of survivors."""
    scores=info['fitness'];keys=[KEYS[k] for k in spec['objectives']]
    if set(scores)!=set(keys) or not all(math.isfinite(scores[k]) for k in keys):raise ValueError('Saved population is missing a reviewed native score')
    for k in ('enthalpy','ehull'):
        if k in keys and scores[k]!=-info[k]:raise ValueError('Saved energy-based score disagrees with its native label')
    if 'XRD' in keys and scores['XRD']>0:raise ValueError('Native XRD fitness is the negative loss')
    dom,rank=info['dominators'],info['MOGArank']
    if type(dom) is not int or type(rank) is not int or dom<0 or rank!=dom+1:raise ValueError('Saved rank differs from the native dominance count')
    return {'fitness':{k:float(scores[k]) for k in keys},'dominators':dom,'MOGArank':rank}


def accumulate(ranges,frame):
    for k,v in frame['fitness'].items():
        if k not in ranges:ranges[k]=[v,v]
        else:ranges[k]=[min(v,ranges[k][0]),max(v,ranges[k][1])]


def verify(spec,counts,rows):
    if not isinstance(counts,dict) or set(counts)!={'population_calls','frame_visits','diffraction_matches'} or not all(type(x) is int and x>=0 for x in counts.values()) or not counts['population_calls'] or counts['diffraction_matches']!=(counts['frame_visits'] if spec['xrd'] else 0):raise ValueError('Invalid native population or diffraction evaluation counts')
    keys={KEYS[k] for k in spec['objectives']}
    for row in rows:
        vals=row['fitness_ranges']
        if set(vals)!=keys or any(not isinstance(v,list) or len(v)!=2 or not all(finite(n) for n in v) or v[0]>v[1] for v in vals.values()) or 'XRD' in vals and vals['XRD'][1]>0:raise ValueError('Invalid saved fitness ranges')
