"""Read the pinned MAGUS mine-substrate log, binding group assignments to the actual last input frame."""
import json
import re

LAYERS = 'Ref/layerslices.traj'
NATIVE = 'substrate-native.log'
REPORT = 'substrate-symmetry.json'
MODE = 'mine-substrate'


def inspect_layers(root):
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_output import inspect_trajectory,identity
    else:from magus_cpu_output import inspect_trajectory,identity
    path=root/LAYERS;count=inspect_trajectory(path,root)
    with Trajectory(path) as frames:atoms=frames[-1]
    return {'file':LAYERS,**identity(path,root),'frames':count,'frame_index':count-1,'n_atoms':len(atoms),'formula':atoms.get_chemical_formula()}, atoms


def parse_log(text):
    def field(label):
        values=re.findall(r'^'+re.escape(label)+r'[ \t]*:[ \t]*(.*)$',text,re.MULTILINE)
        if len(values)!=1:raise ValueError('Incomplete or ambiguous native substrate report: '+label)
        return values[0].strip()
    def group(value):
        m=re.fullmatch(r'(\d{1,3})\s*\(([A-Za-z0-9/\-]+)\)',value.strip())
        if not m or not 1<=int(m[1])<=230:raise ValueError('Invalid native space-group record')
        return {'number':int(m[1]),'symbol':m[2]}
    candidates=field('Corresponding layer group')
    layers=[int(s.strip()) for s in candidates.split(',')] if candidates else []
    if any(not 1<=n<=80 for n in layers):raise ValueError('Invalid native layer-group number')
    return {'space_group':group(field('Spacegroup of substrate')),'projection_001':group(field('Projection along [001]')),
            'supergroups':[group(v) for v in field('Supergroup (space group)').split(',') if v.strip()],'layer_groups':layers}


def observe(root):
    import spglib
    if __package__:from .magus_cpu_output import identity,publish
    else:from magus_cpu_output import identity,publish
    raw=root/NATIVE
    if raw.resolve(strict=True)!=raw or not raw.is_file() or not 0<raw.stat().st_size<=512*1024:raise ValueError('Missing or oversized native substrate log')
    result=parse_log(raw.read_text(encoding='utf-8'));source,atoms=inspect_layers(root)
    sym=spglib.get_symmetry_dataset((atoms.cell,atoms.get_scaled_positions(),atoms.numbers),symprec=.1)
    if sym is None or result['space_group']['number']!=int(sym.number if hasattr(sym,'number') else sym['number']):
        raise ValueError('Native substrate group does not match the last bound trajectory frame')
    native=identity(raw,root);report={'mode':MODE,'input':source,'symprec_A':.1,'native_log_sha256':native['sha256'],**result}
    path=root/REPORT;publish(path,(json.dumps(report,sort_keys=True,allow_nan=False)+'\n').encode())
    return {'status':'passed','path':REPORT,'artifacts':{REPORT:identity(path,root),NATIVE:native},
            'consumed':{'layers':{k:source[k] for k in ('sha256','size','frames')}},'substrate_symmetry':report,
            'scope':'Native symmetry of the last input frame and candidate groups; not an observed reconstruction','scientific_status':'not_run'}
