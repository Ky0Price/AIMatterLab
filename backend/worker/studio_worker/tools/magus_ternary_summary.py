"""Inspect native MAGUS phase diagrams relative to the supplied 2–4 endmembers."""
import json
import math
import os
from pathlib import Path
import sys

if __package__:from .magus_phase_plan import KINDS,options,report_field
else:
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from magus_phase_plan import KINDS,options,report_field


def trace_name(dim):return KINDS[dim]+'-native.json'


def source(root,names,elements):
    import numpy as np
    from ase.io.trajectory import Trajectory
    from magus_cpu_output import identity
    from magus_phase_composition import Endmembers
    basis=Endmembers(elements);states={};files={};pure={}
    for n in sorted(names):
        files[n]=identity(root/n,root)
        with Trajectory(root/n) as traj:
            if not 1<=len(traj)<=256-len(states):raise ValueError('Select one to 256 frames total for the phase diagram')
            for i,a in enumerate(traj):
                h=a.info.get('enthalpy')
                if not (1<=len(a)<=256 and a.pbc.all() and a.cell.rank==3 and np.isfinite(a.positions).all() and np.isfinite(a.cell).all() and a.get_volume()>0 and isinstance(h,(float,int,np.floating,np.integer)) and not isinstance(h,bool) and math.isfinite(h)):raise ValueError(f'{n} frame {i+1}: expected periodic bulk geometry and finite info[enthalpy] in eV/atom')
                try:counts=basis.units(a)
                except ValueError as exc:raise ValueError(f'{n} frame {i+1}: {exc}') from exc
                if counts.count(0)==len(elements)-1:
                    k=next(j for j,c in enumerate(counts) if c);pure[k]=min(float(h),pure.get(k,math.inf))
                states[n,i]=(a,counts,float(h))
    if len(pure)!=len(elements) or max(pure.values())>=1000:raise ValueError('Supply an actual pure endmember below the native 1000 eV/atom placeholder for each selected composition')
    return states,files,basis


def native():
    root=Path.cwd();os.environ['MPLBACKEND']='Agg';os.environ['MPLCONFIGDIR']=str(root/'mpl-cache')
    from magus.entrypoints.main import main
    from magus.entrypoints.summary import Summary
    from magus_cpu_output import publish
    original=Summary.show_features_table
    def record(s,*a,**kw):
        original(s,*a,**kw)
        rows=[{'source':v.info['source_file'],'index':int(v.info['source_frame']),'enthalpy':float(v.info['enthalpy']),'ehull':float(v.info['ehull'])} for v in s.all_frames];publish(root/trace_name(len(s.boundary)),json.dumps(rows,allow_nan=False).encode())
    prepare=Summary.prepare_data
    def checked(s,names):
        requested=[u.get_chemical_formula() for u in s.boundary]
        source(root,names,requested);result=prepare(s,names)
        if [u.get_chemical_formula() for u in s.phase_diagram.boundary]!=requested:
            raise ValueError('MAGUS inferred other endmembers instead of the selected basis')
        return result
    # Only the Matplotlib axes constructor changed. Keep the pinned four-component
    # plot routine, including its original PNG, optional HTML and NPZ conventions.
    plot=Summary.plot_phase_diagram
    def plot_phase(s):
        if len(s.boundary)!=4:return plot(s)
        from matplotlib import pyplot as plt
        fig=plt.figure()
        try:
            s.phase_diagram.plot3d4(fig.add_subplot(111,projection='3d'))
            fig.savefig(root/'PhaseDiagram.png')
        finally:plt.close(fig)
    Summary.show_features_table=record;Summary.prepare_data=checked;Summary.plot_phase_diagram=plot_phase
    try:main()
    finally:Summary.show_features_table=original;Summary.prepare_data=prepare;Summary.plot_phase_diagram=plot


def observe(root,names,p):
    import numpy as np
    from scipy.optimize import linprog
    from ase.io import read
    from PIL import Image
    from magus_cpu_output import identity,publish
    from magus_phase_composition import plot_coordinates
    from magus.phasediagram import HAS_PLOTLY
    elements=p['boundary'];states,files,basis=source(root,names,elements);outputs={}
    def track(n):outputs[n]=identity(root/n,root);return root/n
    text=track('native-report.txt').read_text();trace=json.loads(track(trace_name(len(elements))).read_bytes());keys=list(states);n=len(keys);order=[(r['source'],r['index']) for r in trace]
    if len(order)!=n or set(order)!=set(keys) or 'enthalpy' not in text or 'ehull' not in text or 'Fail to read ' in text:raise ValueError('Native summary does not account for every source frame')
    with Image.open(track('PhaseDiagram.png')) as image:
        if image.format!='PNG' or min(image.size)<16:raise ValueError('Invalid native phase diagram image')
        size=list(image.size);image.verify()
    if bool(HAS_PLOTLY)!=(root/'PhaseDiagram.html').exists():raise ValueError('Optional HTML does not match the native plotting backend')
    if HAS_PLOTLY:track('PhaseDiagram.html')
    x=basis.weights([c for _,c,_ in states.values()]);hs=np.array([h for _,_,h in states.values()])
    dim=len(elements);end=np.array([min(hs[x[:,j]==1]) for j in range(dim)])
    with np.load(track('PhaseDiagram.npz'),allow_pickle=False) as data:
        axes,coords=plot_coordinates(np.vstack([x,np.eye(dim)]),np.r_[hs,[1000.]*dim],end,basis.sizes,HAS_PLOTLY)
        mask=data['hull'];simplices=data['sim']
        if any(data[k].shape!=(n+dim,) for k in axes) or not np.allclose(coords,np.column_stack([data[k] for k in axes]),atol=1e-9,rtol=0):
            raise ValueError('Native plot coordinates differ from the selected endmembers and references')
        if (mask.shape!=(n+dim,) or mask.dtype!=np.bool_ or mask[n:].any() or simplices.ndim!=2 or simplices.shape[1]!=dim or not len(simplices) or not np.issubdtype(simplices.dtype,np.integer) or simplices.min()<0 or simplices.max()>=n or set(simplices.ravel())!=set(np.flatnonzero(mask))):
            raise ValueError('Native lower hull includes an invalid facet or an artificial reference')
        facets=simplices.tolist();vertices=set(np.flatnonzero(mask).tolist())
    vals={};rows=[];largest=0.;indices={k:i for i,k in enumerate(keys)};limit=min(p.get('show_number',100),n)
    for rank,(row,key) in enumerate(zip(trace,order),1):
        idx=indices[key];a,c,h=states[key];frac=tuple(x[idx]);
        if frac not in vals:
            sol=linprog(hs,A_eq=x.T,b_eq=frac,bounds=(0,None),method='highs')
            if not sol.success:raise ValueError('Could not decompose a supplied composition over real input phases')
            vals[frac]=float(sol.fun)
        raw=h-vals[frac];gap=max(0.,raw);expected=0. if gap<.001 else gap;error=abs(row['ehull']-expected);largest=max(largest,error)
        if not math.isfinite(row['ehull']) or row['enthalpy']!=h or raw < -1e-7 or error>1e-7 or (idx in vertices and gap>1e-7):raise ValueError('Native Ehull differs from the input-only linear program and 1 meV/atom display convention')
        exported=None
        if p.get('save') and rank<=limit:
            exported=f'export/POSCAR_{rank}.vasp';b=read(track(exported),format='vasp');sorted_a=a[np.argsort(a.numbers,kind='stable')];delta=b.get_scaled_positions()-sorted_a.get_scaled_positions();delta-=np.rint(delta)
            if not np.array_equal(b.numbers,sorted_a.numbers) or not np.allclose(b.cell,a.cell,atol=1e-9,rtol=0) or abs(delta@a.cell.array).max()>1e-8:raise ValueError('Exported POSCAR differs from the ranked source frame')
        rows.append({'rank':rank,'source':key[0],'frame':key[1],'formula':a.get_chemical_formula(),'counts':c,'enthalpy':h,'formation':h-float(x[idx]@end),'native_ehull':row['ehull'],'raw_ehull':gap,'vertex':idx in vertices,'export':exported})
    by_key={k:r['ehull'] for k,r in zip(order,trace)};expected=sorted(keys,key=lambda k:(by_key[k],states[k][2]));expected=expected[::-1] if p.get('reverse') else expected
    if order!=expected:raise ValueError('Unexpected native Ehull/enthalpy sort order')
    index_to_rank={indices[k]:i for i,k in enumerate(order,1)};kind=KINDS[dim]
    q={'mode':kind+'-summary','elements':elements,'atoms_per_unit':basis.sizes.tolist(),'endmember_enthalpy_eV_atom':end.tolist(),'npz_axes':list(axes),'npz_projection':'plotly' if dim==4 and HAS_PLOTLY else 'matplotlib','shown':limit,'display_threshold_eV_atom':.001,'native_placeholders':dim,'facets_by_rank':[[index_to_rank[k] for k in t] for t in facets],'rows':rows,'inputs':files,'outputs':outputs,'plot_dimensions':size,'max_lp_difference':largest}
    name=kind+'-summary.json'
    publish(root/name,json.dumps(q,sort_keys=True,allow_nan=False).encode());return {'status':'passed','scope':'Native hull of the supplied periodic phases relative to the selected endmembers','path':name,report_field(dim):q,'artifacts':{**outputs,name:identity(root/name,root)}}


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    if sys.argv[1]=='summary':native()
    else:
        payload=json.load(sys.stdin);root=Path(payload['directory']).resolve();p=options(payload['parameters'],payload['names']);names=payload['names']
        if sys.argv[1]=='preflight':
            states,files,basis=source(root,names,p['boundary']);result={'status':'passed','scope':'Finite per-atom enthalpies, integer formula-unit compositions and real endmember frames','frames':len(states),'atoms_per_unit':basis.sizes.tolist(),'inputs':files,'scientific_status':'not_run'}
        elif sys.argv[1]=='observe':result=observe(root,names,p)
        else:raise ValueError('Unknown ternary summary operation')
        print(json.dumps(result,allow_nan=False))
