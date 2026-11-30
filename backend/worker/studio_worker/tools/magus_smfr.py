"""Pinned bulk SMFR: bridge the selection journal and initial graph/Atoms interface.

Observe successful native molecular builds, then match them to the actual initial
population. A mined or loaded fragment alone does not count as a generated frame.
"""
from collections import defaultdict
import hashlib
import json
from pathlib import Path

REPORT='smfr-results.json'
FIELDS={'spg_miner','frag_gen','remove_p1','frag_ratio','rand_ratio'}


def inputs(cfg,root):
    if cfg.get('structureType','bulk')!='bulk' or not (root/'formula-pool.txt').is_file():
        raise ValueError('SMFR bulk search needs its explicit elemental composition file formula-pool.txt')
    if not isinstance(cfg.get('spg_miner',{}),dict) or not isinstance(cfg.get('frag_gen',{}),dict):raise ValueError('Use native mappings for spg_miner and frag_gen')
    if not cfg.get('spg_miner') and not cfg.get('frag_gen'):raise ValueError('Set spg_miner or frag_gen for the selected SMFR operation')
    if cfg.get('spg_miner',{}).keys()-{'mine_ratio','mine_probabilities','weightparm','max_limit_per_spg','scale_num_spg'} or cfg.get('frag_gen',{}).keys()-{'neighbor_dis','path_length_cut','n_community'}:raise ValueError('Unsupported SMFR key; this route currently uses native covalent-radius bond cutoffs')
    # This import loads the actual optional pymatgen symmetry/molecule matching API.
    from magus.reconstruct.fly_interface import interface_smfr


def digest(path):
    if path.resolve(strict=True)!=path or not path.is_file() or path.stat().st_size>128*1024*1024:raise ValueError('Invalid SMFR artifact: '+path.name)
    h=hashlib.sha256()
    with path.open('rb') as f:
        while block:=f.read(1024*1024):h.update(block)
    return h.hexdigest()


def frame_id(atoms):
    import numpy as np
    h=hashlib.sha256()
    for data,dtype in ((atoms.numbers,'<i4'),(atoms.pbc,'B'),(atoms.cell,'<f8'),(atoms.positions,'<f8')):h.update(np.asarray(data,dtype=dtype).tobytes())
    return h.hexdigest()


def collect(root,cfg,rows):
    from ase.io import read
    if len(rows)!=cfg['numGen']:raise ValueError('Native SMFR generation observations are incomplete')
    files={};previous=None
    for g,row in enumerate(rows,1):
        if row['generation']!=g:raise ValueError('Out-of-order SMFR generation')
        paths=['results/init%d.traj'%g,'results/gen%d.traj'%g,'results/selection%d.json'%g]
        if cfg.get('frag_gen'):paths+=['results/frag%d.xyz'%g,'results/smfr-pool%d.xyz'%g]
        if cfg.get('spg_miner'):paths+=['results/smfr-tracker%d.yaml'%g]
        for name in paths:files[name]=digest(root/name)
        if previous and row['input_pool']!=previous:raise ValueError('SMFR generator pool differs from the preceding generation')
        previous=row['output_pool']
        builds=defaultdict(list)
        for item in row.pop('returned'):builds[item.pop('geometry')].append(item)
        candidates=[]
        for i,a in enumerate(read(root/paths[0],':')):
            if a.info.get('origin')!='random':continue
            matches=builds[frame_id(a)]
            if not matches:raise ValueError('A saved random candidate lacks a successful native molecular build')
            build=matches.pop(0);candidates.append({'frame':i,'identity':a.info['identity'],**build})
        row.update(candidates=candidates,random_frames=len(candidates),fragment_frames=sum(any(n and f['atoms']>1 for n,f in zip(c['counts'],row['input_pool'])) for c in candidates))
    return {'mode':'bulk-smfr','generations':rows,'files':files,'config_sha256':digest(root/'config.yaml'),'formula_pool_sha256':digest(root/'formula-pool.txt')}


def inspect(root,cfg):
    path=root/REPORT;digest(path)
    if path.stat().st_size>4*1024*1024:raise ValueError('SMFR report exceeds inspection limit')
    r=json.loads(path.read_bytes());rows=r['generations']
    if r['mode']!='bulk-smfr' or len(rows)!=cfg['numGen'] or r['config_sha256']!=digest(root/'config.yaml') or r['formula_pool_sha256']!=digest(root/'formula-pool.txt'):raise ValueError('SMFR report does not match the run inputs')
    expected={f'results/{name}' for g in range(1,len(rows)+1) for name in [f'init{g}.traj',f'gen{g}.traj',f'selection{g}.json',*([f'frag{g}.xyz',f'smfr-pool{g}.xyz'] if cfg.get('frag_gen') else []),*([f'smfr-tracker{g}.yaml'] if cfg.get('spg_miner') else [])]}
    if set(r['files'])!=expected or any(digest(root/k)!=r['files'][k] for k in expected):raise ValueError('SMFR artifacts changed or are incomplete')
    from ase.io import read
    previous=None
    for g,row in enumerate(rows,1):
        initial=read(root/f'results/init{g}.traj',':');frames=[(i,a) for i,a in enumerate(initial) if a.info.get('origin')=='random'];pool=row['input_pool'];used=0
        if row['generation']!=g or (previous is not None and pool!=previous) or len(row['candidates'])!=len(frames):raise ValueError('SMFR population or prior fragment pool mismatch')
        for c,(i,a) in zip(row['candidates'],frames):
            counts=c['counts']
            if c['frame']!=i or c['identity']!=a.info['identity'] or len(counts)!=len(pool) or any(type(n) is not int or n<0 for n in counts) or sum(n*f['atoms'] for n,f in zip(counts,pool))!=len(a):raise ValueError('SMFR fragment assignment does not match a saved candidate')
            used+=any(n and f['atoms']>1 for n,f in zip(counts,pool))
        if row['random_frames']!=len(frames) or row['fragment_frames']!=used:raise ValueError('SMFR use counts differ from saved random structures')
        previous=row['output_pool']
    return {'mode':r['mode'],'file':REPORT,'config_sha256':r['config_sha256'],'formula_pool_sha256':r['formula_pool_sha256'],'generations':[{'generation':x['generation'],'random_frames':x['random_frames'],'fragment_frames':x['fragment_frames'],'pooled_fragments':sum(f['atoms']>1 for f in x['output_pool']),'mined_groups':len(x['mined_weights'])} for x in rows]}


def main():
    import shutil
    import yaml
    from magus.entrypoints.main import main as native
    import magus.reconstruct.fly_interface as fly
    from magus.generators.random import MoleculeSPGGenerator as Molecular
    from magus.reconstruct.local_decompose import CrystalGraph
    from magus.reconstruct.mol_generator import OntheFlyFragSPGGenerator as Generator
    root=Path.cwd();cfg=yaml.safe_load((root/'config.yaml').read_bytes());rows=[];active=None
    def pool(items):return [{'atoms':len(f),'formula':f.get_chemical_formula(),'origin':str(f.info.get('origin','')),'geometry':frame_id(f)} for f in items]
    step=fly.Magus_one_step;update=Generator.update_fragments_pool;adjust=Generator.adjust_spg_selection;generate=Molecular.generate_ind;own='generate_ind' in Molecular.__dict__;own_adjust='adjust_spg_selection' in Generator.__dict__
    def set_pool(self,frags=None):
        if frags is not None:frags=[f.output_atoms() if isinstance(f,CrystalGraph) else f for f in frags]
        return update(self,frags=frags)
    def weights(self,miner_spgs):
        result=adjust(self,miner_spgs)
        if active is not None:active['mined_weights']={str(k):float(v) for k,v in miner_spgs.items() if v>0}
        return result
    def build(self,spg,numlist,n_split):
        result=generate(self,spg,numlist,n_split)
        if active is not None and result[0]:
            if pool(self.input_mols)!=active['input_pool']:raise ValueError('Molecular generator did not receive the observed fragment pool')
            active['returned'].extend({'geometry':frame_id(a),'spg':int(spg),'counts':[int(v) for v in numlist]} for a in result[1])
        return result
    def generation(m):
        nonlocal active
        m.begin_selection_record();g=m.curgen;gen=m.atoms_generator
        active={'generation':g,'input_pool':pool(gen.fragments),'returned':[],'mined_weights':{}}
        result=step(m)
        active.update(output_pool=pool(gen.fragments),probabilities={str(k):float(v) for k,v in zip(gen.spacegroup,gen.spg_probabilities)})
        if m.frag_reorg:shutil.copyfile(root/'fragments_pool.xyz',root/f'results/smfr-pool{g}.xyz')
        if m.spg_miner:shutil.copyfile(root/'tracker.yaml',root/f'results/smfr-tracker{g}.yaml')
        rows.append(active);active=None;return result
    Generator.update_fragments_pool=set_pool;Generator.adjust_spg_selection=weights;Molecular.generate_ind=build;fly.Magus_one_step=generation
    try:native()
    finally:
        Generator.update_fragments_pool=update;fly.Magus_one_step=step
        if own:Molecular.generate_ind=generate
        else:del Molecular.generate_ind
        if own_adjust:Generator.adjust_spg_selection=adjust
        else:del Generator.adjust_spg_selection
    report=collect(root,cfg,rows)
    with (root/REPORT).open('x') as f:json.dump(report,f,allow_nan=False)


if __name__=='__main__':main()
