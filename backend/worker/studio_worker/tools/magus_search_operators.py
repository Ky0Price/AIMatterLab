"""Review pinned bulk GA settings and observe saved native offspring; never choose operators here."""
from collections import Counter
from contextlib import contextmanager
from copy import deepcopy
import json
import math
from zipfile import ZIP_DEFLATED, ZipFile

REPORT = 'stage-operators.json'
LINEAGE = 'stage-lineage.zip'
FIELDS = {'OffspringCreator', 'HGDectector', 'autoOpRatio', 'autoRandomRatio', 'randRatio', 'good_ratio',
          'addSym', 'history_punish', 'allow_self_cross', 'n_cluster', 'k', 'molDetector', 'check_mol_info'}


def finite(v):
    return type(v) in (int, float) and math.isfinite(v)


def review(cfg):
    """Read only data accepted by the registered classes. Build the native GA, not a search or calculator."""
    from magus.host_guest_config import HG_OPERATORS, host_guest_operator_settings
    from magus.operations import op_dict
    from magus.parameters import magusParameters
    from magus.utils import snake2camel

    explicit = cfg.get('OffspringCreator', {})
    if not isinstance(explicit, dict) or set(explicit) - op_dict.keys():
        raise ValueError('Select operators in the pinned native bulk registry')
    detector, _ = host_guest_operator_settings(cfg)
    mol = cfg.get('molDetector', 0)
    if type(mol) is not int or mol not in (0, 1, 2):
        raise ValueError('Detector 3 requires separate molecular graph files; select detector 0, 1 or 2 here')
    info = cfg.get('check_mol_info', {})
    if not isinstance(info, dict) or set(info) - {'mol_cutoff'} or not finite(info.get('mol_cutoff', 1.1)) or info.get('mol_cutoff', 1.1) <= 0:
        raise ValueError('Use a positive scalar molecular bond cutoff multiplier without external graph files')
    for k in ('autoOpRatio', 'autoRandomRatio', 'allow_self_cross', 'addSym'):
        if k in cfg and type(cfg[k]) is not bool:raise ValueError('Expected a boolean: ' + k)
    for k in ('randRatio', 'good_ratio', 'history_punish'):
        if k in cfg and (not finite(cfg[k]) or not 0 <= cfg[k] <= 1 or k == 'history_punish' and not cfg[k]):raise ValueError('Invalid native GA fraction: ' + k)
    if 'n_cluster' in cfg and (type(cfg['n_cluster']) is not int or not 1 <= cfg['n_cluster'] <= 128):raise ValueError('Use a positive cluster count within the population budget')
    if 'k' in cfg and not finite(cfg['k']):raise ValueError('Expected a finite parent selection parameter k')
    for name, settings in explicit.items():
        if name in HG_OPERATORS:continue  # Structured fields are checked by the pinned HG policy above.
        if not isinstance(settings, dict):raise ValueError('Use a mapping for ' + name)
        defaults = op_dict[name].Default
        keys = {alias: key for key in defaults for alias in (key, snake2camel(key))}
        seen = set()
        for field, value in settings.items():
            key = keys.get(field)
            if field == 'prob':
                if not finite(value) or value>1:raise ValueError('Supply at most one for prob; omit it or use a negative sentinel to share the remainder')
                continue
            if key is None or key in seen:raise ValueError('Unknown or repeated operator setting: ' + name + '.' + field)
            seen.add(key)
            default = defaults[key]
            if key == 'keep_sym' and name == 'rattle':
                # Upstream dispatches getattr(sym_rattle, method); admit only its public scientific operations.
                valid = isinstance(value, list) and bool(value) and all(v in ('None', 'keep_spg', 'keep_comb') for v in value)
            elif type(default) is list:
                valid = isinstance(value, list) and len(value) == 2 and all(finite(x) for x in value) and value[0] <= value[1]
            elif type(default) is bool:
                valid = type(value) is bool and not (key == 'best_match' and value)  # fixed pin raises unconditionally
            elif key in ('tryNum', 'n_candidate'):
                valid = type(value) is int and value > 0
            else:
                valid = finite(value)
            if not valid:raise ValueError('Invalid or unimplemented native operator setting: ' + name + '.' + field)
        if name == 'rotate' and settings.get('prob') != 0 and not mol:raise ValueError('Bulk rotate needs a molecular detector (molDetector: 1 or 2)')
    try:
        native = magusParameters(deepcopy(cfg)).NextPopGenerator
    except AssertionError as exc:
        raise ValueError('Native GA needs at least one positive operator weight') from exc
    return {'declared': {k:cfg[k] for k in sorted(FIELDS & cfg.keys())}, 'generator': type(native).__name__,
            'hg_detector': detector, 'molecule_detector': mol, 'initial_weights': weights(native),
            'registry': {op_dict[n].__name__:n for n in op_dict}, 'initial_random_fraction': float(native.rand_ratio)}


def weights(ga):
    return {op.descriptor:float(p) for op, p in zip(ga.op_list, ga.op_prob)}


@contextmanager
def capture():
    """Native get_init_pop calls the adaptive update before generating; HG eligibility uses a copy of op_prob."""
    from magus.search.search import Magus
    rows = []
    original = Magus.get_init_pop
    def watched(search, *args, **kwargs):
        pop = original(search, *args, **kwargs)
        ga = search.pop_generator
        rows.append({'generation':int(search.curgen), 'base_weights':weights(ga), 'random_fraction':float(ga.rand_ratio)})
        return pop
    Magus.get_init_pop = watched
    try:yield rows
    finally:Magus.get_init_pop = original


def saved_population(path, root, archive, member, sha, generation, seed_events, seed_counts, fitness=None, ranges=None):
    from magus_search_fitness import saved,accumulate
    from ase.io.trajectory import Trajectory
    from magus_cpu_output import identity
    counts = Counter(); seen_seeds=set()
    with Trajectory(path, 'r') as frames, archive.open(member, 'w') as stream:
        if not 0 <= len(frames) <= 1000:raise ValueError('Saved population exceeds the trajectory frame budget')
        for i, atoms in enumerate(frames):
            origin = atoms.info.get('origin'); ident = atoms.info.get('identity'); parents = atoms.info.get('parents', [])
            if not isinstance(origin, str) or len(origin)>128 or not isinstance(ident, str) or len(ident)>256 or not isinstance(parents,(list,tuple)) or len(parents)>2 or not all(isinstance(k,str) and len(k)<=256 for k in parents):raise ValueError('Unidentified native origin or parent in ' + member)
            row={'frame':i,'identity':ident,'origin':origin,'parents':list(parents)}
            if origin=='seed' or ident in seed_events:
                seed=seed_events.get(ident)
                if origin!='seed' or not seed or seed['generation']!=generation or ident in seen_seeds:raise ValueError('Ambiguous seed identity in saved population')
                seen_seeds.add(ident);seed_counts[seed['file']]+=1
                row.update(seed_file=seed['file'],seed_frame=seed['frame'])
            if fitness is not None:
                row.update(saved(atoms.info,fitness));accumulate(ranges,row)
            counts[origin] += 1
            stream.write((json.dumps(row,ensure_ascii=True)+'\n').encode())
    if identity(path,root)['sha256'] != sha:raise ValueError('Native population changed during observation')
    return dict(counts)


def finish(root, checked, obs, rows, seed_events, similarity_counts, fitness_counts, xrd_sample):
    from magus_cpu_input import mapping
    from magus_cpu_output import identity, publish
    cfg = mapping(root/'config.yaml', None); controls = checked['ga']; files = {}; archive = root/LINEAGE
    if [r['generation'] for r in rows] != list(range(1,cfg['numGen']+1)):raise ValueError('Expected one native generator observation per completed generation')
    if rows[0]['base_weights'] != controls['initial_weights'] or rows[0]['random_fraction'] != controls['initial_random_fraction']:raise ValueError('The native GA differs from the reviewed search')
    for row in rows:
        w=row['base_weights']
        if set(w)!=set(controls['initial_weights']) or not all(finite(p) and p>=0 for p in w.values()) or not math.isclose(sum(w.values()),1.0,abs_tol=1e-9) or not 0<=row['random_fraction']<=1:raise ValueError('Invalid recorded GA probability vector')
    from magus_search_similarity import verify
    verify(controls['similarity'],similarity_counts)
    loaded=Counter(v['file'] for v in seed_events.values());by_phase={'init':Counter(),'gen':Counter()}
    with ZipFile(archive, 'x', compression=ZIP_DEFLATED) as z:
        for r in rows:
            n=r['generation']
            for label in ('init','gen'):
                name=f'results/{label}{n}.traj'; files[name]=identity(root/name,root)['sha256']
                ranges={} if label=='gen' else None
                r[label]=saved_population(root/name,root,z,f'{label}{n}.jsonl',files[name],n,seed_events,by_phase[label],controls['fitness'] if ranges is not None else None,ranges)
                if ranges is not None:r['fitness_ranges']=ranges
        from magus_search_fitness import archive_sample
        sample_meta=archive_sample(z,controls['fitness'],xrd_sample)
        if seed_events:z.writestr('loaded-seeds.json',json.dumps(seed_events,sort_keys=True))
        z.writestr('sources.json',json.dumps(files,sort_keys=True))
    meta=identity(archive,root)
    if files.get(obs['path'])!=obs['artifacts'][obs['path']]['sha256']:raise ValueError('Final generation changed between search and lineage inspection')
    q={'stages':[s['stage']+':'+s.get('profile',s['calculator']) for s in checked['plan']['stages']],'controls':controls,'generations':rows,'inputs':checked['inputs'],'final_sha256':obs['artifacts'][obs['path']]['sha256'],'lineage_sha256':meta['sha256']}
    from magus_search_fitness import verify as verify_fitness
    verify_fitness(controls['fitness'],fitness_counts,rows)
    if sample_meta:q['xrd_sample']=sample_meta
    q['fitness_counts']=fitness_counts
    q['similarity_counts']=similarity_counts
    q['check_seed']=cfg.get('check_seed',False)
    q['seeds']=[{**s,'loaded':loaded[s['file']],'before_relax':by_phase['init'][s['file']],'after_filter':by_phase['gen'][s['file']]} for s in checked['seed_files']]
    if any(not 0<=s['after_filter']<=s['before_relax']<=s['loaded']==s['frames'] for s in q['seeds']):raise ValueError('Native seed counts differ from the sources or saved populations')
    publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());obs['artifacts'].update({REPORT:identity(root/REPORT,root),LINEAGE:meta})
    return q


def collect(root, checked, obs, recorded):
    from magus_cpu_output import identity
    metas={f:identity(root/f,root) for f in (REPORT,LINEAGE)}
    if recorded!={k:v['sha256'] for k,v in metas.items()} or metas[REPORT]['size']>2<<20:raise ValueError('Unexpected GA report or lineage archive')
    q=json.loads((root/REPORT).read_bytes())
    stages=[s['stage']+':'+s.get('profile',s['calculator']) for s in checked['plan']['stages']]
    if q['stages']!=stages or q['controls']!=checked['ga'] or q['inputs']!=checked['inputs'] or q['final_sha256']!=obs['artifacts'][obs['path']]['sha256'] or q['lineage_sha256']!=metas[LINEAGE]['sha256']:raise ValueError('Operator report differs from the frozen search')
    if 'similarity' in checked['ga']:
        from magus_search_similarity import verify
        verify(checked['ga']['similarity'],q.get('similarity_counts'))
    if 'fitness' in checked['ga']:
        from magus_search_fitness import verify,verify_sample
        verify(checked['ga']['fitness'],q.get('fitness_counts'),q['generations'])
        with ZipFile(root/LINEAGE) as archive:verify_sample(archive,checked['ga']['fitness'],q.get('xrd_sample'))
    reviewed=checked.get('seed_files',[]);rows=q.get('seeds',[])
    if len(rows)!=len(reviewed) or q.get('check_seed')!=checked.get('check_seed'):raise ValueError('Seed review differs from the frozen search')
    for item,source in zip(rows,reviewed):
        if any(item.get(k)!=v for k,v in source.items()) or item['sha256']!=checked['inputs'][item['file']] or not 0<=item['after_filter']<=item['before_relax']<=item['loaded']==item['frames']:raise ValueError('Seed sources or native counts differ from the recorded search')
    obs['artifacts'].update(metas);obs['search_operators']=q
