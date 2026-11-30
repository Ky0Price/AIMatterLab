"""Fixed CLI and numerical provenance for analysis of an existing MAGUS search (no calculator)."""
import json
import math
import re

MODE='analyze'
TEXT='generation-native.txt'
REPORT='generation-statistics.json'
BOOK='generation-statistics.xlsx'
PLOT='generation-statistics.svg'
MAX_GENERATIONS=127  # The scheduler transfer budget is 128 files including good.traj.


def options(params):
    if not isinstance(params,dict) or params.get('mode')!=MODE or set(params)-{'mode','generations','excel','plot','labels'}:raise ValueError('Use typed generation analysis options')
    n=params.get('generations');excel=params.get('excel',False);plot=params.get('plot',False);labels=params.get('labels',[])
    if isinstance(labels,str):labels=[v.strip() for v in labels.split(',')] if labels.strip() else []
    if type(n) is not int or not 1<=n<=MAX_GENERATIONS or type(excel) is not bool or type(plot) is not bool:raise ValueError('Select 1–127 consecutive generations and boolean export flags')
    if (not isinstance(labels,list) or len(labels)>6 or any(not isinstance(v,str) or not re.fullmatch(r'[\w][\w .+-]{0,79}',v) for v in labels) or len(set(labels))!=len(labels) or labels and not plot):raise ValueError('Select up to six distinct native operator labels only when plotting')
    return {'mode':MODE,'generations':n,'excel':excel,'plot':plot,'labels':labels}


def ports(n):
    if type(n) is not int or not 1<=n<=MAX_GENERATIONS:raise ValueError('Unexpected generation count')
    return {k:(f'results/{k}.traj','ase-traj') for k in ['good',*(f'raw{i}' for i in range(1,n+1))]}


def argv(params,files):
    p=options(params)
    if set(files)!={name for name,_ in ports(p['generations']).values()}:raise ValueError('Bind good.traj and every generation from raw1.traj, without gaps or extras')
    return ['tool','--analyze','--filename','results',*(['--to-excel',BOOK] if p['excel'] else []),*(['--to_plt',PLOT] if p['plot'] else []),*(['--add_label',*p['labels']] if p['labels'] else [])]


def inspect(root,params):
    import numpy as np
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_output import identity,inspect_trajectory
    else:from magus_cpu_output import identity,inspect_trajectory
    p=options(params);bindings=ports(p['generations']);bound={};rows=[];best=None;operators=set();total=0
    # Never silently ignore rawN beyond a gap in the staged search results.
    if {x.name for x in (root/'results').glob('raw*.traj')}!={f'raw{i}.traj' for i in range(1,p['generations']+1)}:raise ValueError('Staged raw trajectory sequence differs from the reviewed generations')
    for port,(name,_) in bindings.items():
        path=root/name;value=identity(path,root);total+=value['size']
        if total>128*1024*1024:raise ValueError('Analysis input exceeds 128 MiB')
        count=inspect_trajectory(path,root);bound[port]={**value,'name':name,'frames':count};values=[]
        with Trajectory(path) as traj:
            for index,a in enumerate(traj):
                info=a.info;origin=info.get('origin')
                if not isinstance(origin,str) or not 0<len(origin)<=128 or any(not c.isprintable() for c in origin):raise ValueError('A native origin is required for each frame')
                def number(key):
                    v=info.get(key)
                    if isinstance(v,(bool,np.bool_)) or not isinstance(v,(float,int,np.floating,np.integer)) or not math.isfinite(v):raise ValueError(f'Missing or nonfinite {key} in {port} frame {index+1}')
                    return float(v)
                energy=number('energy')
                if port=='good':
                    if best is None or energy<best['energy']:
                        import spglib
                        sym=spglib.get_spacegroup((a.cell,a.get_scaled_positions(),a.numbers),symprec=.2)
                        if not sym:raise ValueError('Cannot verify native best-frame space group')
                        best={'frame_index':index,'energy':energy,'formula':a.get_chemical_formula(),'origin':origin,'space_group':sym}
                else:
                    label=origin if 'rand' in origin else origin.replace('Mutation','').replace('Pairing','').lower();operators.add(label)
                    if p['excel'] and label.lstrip().startswith(('=','+','-','@')):raise ValueError('Cannot export an operator name that may be interpreted as a spreadsheet formula')
                    if not ('rand' in origin or 'seed' in origin):number('parentE')
                    values.append(number('enthalpy'))
        if values:rows.append({'generation':int(port[3:]),'frames':count,'mean':float(np.round(np.mean(values),3)),'min':float(np.round(np.min(values),3)),'max':float(np.round(np.max(values),3))})
    if set(p['labels'])-operators:raise ValueError('Select native operator labels present in the supplied trajectories: '+', '.join(sorted(operators)))
    return {'status':'passed','consumed':bound,'rows':rows,'best':best}


def observe(root,params):
    if __package__:from .magus_cpu_output import identity,publish
    else:from magus_cpu_output import identity,publish
    p=options(params);checked=inspect(root,p);raw=root/TEXT;receipt=identity(raw,root)
    if not 0<receipt['size']<=2*1024*1024:raise ValueError('Missing or oversized native generation table')
    text=raw.read_text(encoding='utf8');best=checked['best'];lines=text.splitlines()
    if 'Energy statistics by generation (raw):' not in lines or not re.search(r'^\s*Mean\s+Min\s+Max(?:\s|$)',text,re.M):raise ValueError('Missing native generation table')
    matches=re.findall(r'^AllBest E = (\S+), origin = (.*), symmetry = (.+)$',text,re.M)
    if len(matches)!=1 or matches[0][1:]!=(best['origin'],best['space_group']) or not math.isclose(float(matches[0][0]),best['energy'],rel_tol=0,abs_tol=0.50001e-6):raise ValueError('Native best energy, origin or symmetry differs from the selected good.traj')
    seen=set();rows=checked['rows']
    for line in lines:
        fields=line.split()
        if not fields or not fields[0].isdigit():continue
        i=int(fields[0]);
        if i in seen or not 1<=i<=len(rows) or len(fields)<4 or not all(math.isclose(float(v),rows[i-1][k],rel_tol=1e-6,abs_tol=1e-8) for v,k in zip(fields[1:4],('mean','min','max'))):raise ValueError('Native statistics differ from the selected raw trajectory')
        seen.add(i)
    if not {1,len(rows)}<=seen or len(seen)<len(rows) and '...' not in text:raise ValueError('Incomplete native generation table')
    outputs={TEXT:receipt}
    if p['excel']:
        from zipfile import ZipFile
        outputs[BOOK]=identity(root/BOOK,root)
        with ZipFile(root/BOOK) as z:
            if not {'xl/workbook.xml','xl/worksheets/sheet1.xml'}<=set(z.namelist()):raise ValueError('Missing native worksheet')
    if p['plot']:
        outputs[PLOT]=identity(root/PLOT,root)
        with (root/PLOT).open('rb') as f:
            if b'<svg ' not in f.read(2048):raise ValueError('Missing native SVG document')
    report={'mode':MODE,'inputs':checked['consumed'],'rows':rows,'best':best,'native_printed_rows':sorted(seen),'outputs':dict(outputs)}
    publish(root/REPORT,(json.dumps(report,sort_keys=True,allow_nan=False)+'\n').encode());outputs[REPORT]=identity(root/REPORT,root)
    return {'status':'passed','path':REPORT,'artifacts':outputs,'consumed':checked['consumed'],'generation_statistics':report,'scope':'Native generation enthalpy statistics and lowest total energy in good.traj; no new energy calculation','scientific_status':'not_run'}
