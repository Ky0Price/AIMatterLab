"""Typed contract for phase-diagram summaries; no science imports on the service."""
import json
from pathlib import Path
import re

RECIPE='magus-summary-phase'
DRIVER='magus_phase_queue.py'
REPORT='phase-summary.json'
ARCHIVE='phase-diagram-files.zip'
RUNTIME='phase-runtime.json'
LOCAL_HELPERS=('magus_phase_plan.py','magus_phase_composition.py','magus_ternary_summary.py')
HELPERS=[*LOCAL_HELPERS,'magus_utilities.py','magus_cpu_output.py','magus_tblite_queue.py','source_git_identity.py']
KINDS={2:'binary',3:'ternary',4:'quaternary'}
PACKAGES=('ase','numpy','scipy','pandas','spglib','matplotlib','pillow')


def formula_counts(text):
    """Flat chemical formula; bound its expansion before ASE constructs Atoms."""
    if not isinstance(text,str) or not 1<=len(text)<=64 or not re.fullmatch(r'(?:[A-Z][a-z]?(?:[1-9][0-9]{0,2})?)+',text):
        raise ValueError('Use an element or a chemical formula such as MgO or SiO2')
    counts={}
    for symbol,n in re.findall(r'([A-Z][a-z]?)([0-9]*)',text):counts[symbol]=counts.get(symbol,0)+int(n or 1)
    if sum(counts.values())>256:raise ValueError('An endmember formula exceeds the 256-atom input frame limit')
    return counts


def report_field(dim):return 'ternary_summary' if dim==3 else 'phase_summary'


def selected(params):
    return isinstance(params,dict) and (params.get('phase_hull') is True or params.get('ternary_hull') is True)


def ports(names):
    if not 1<=len(names)<=16 or any(not isinstance(s,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_+-]{0,62}\.traj',s) for s in names) or len(set(names))!=len(names):raise ValueError('Bind 1–16 distinctly named ASE trajectories for the phase diagram')
    return {n:(n,'ase-traj') for n in names}


def options(params,names):
    if not isinstance(params,dict):raise ValueError('Use structured phase diagram options')
    p=dict(params);legacy=p.pop('ternary_hull',False);generic=p.pop('phase_hull',False);elements=p.get('boundary')
    if type(legacy) is not bool or type(generic) is not bool or legacy and generic or p.get('var') is not True or set(p)-{'var','boundary','prec','reverse','save','show_number'}:raise ValueError('Select a single elemental phase diagram with variable composition')
    if not isinstance(elements,list) or len(elements) not in ((3,) if legacy else KINDS):raise ValueError('Select two to four ordered endmembers')
    compositions=[tuple(sorted(formula_counts(s).items())) for s in elements]
    if len(set(compositions))!=len(elements) or legacy and not all(re.fullmatch('[A-Z][a-z]?',s) for s in elements):raise ValueError('Use distinct endmembers; the legacy ternary profile accepts elements only')
    ports(names)
    return p


def queue_options(arg,names):
    if not isinstance(arg,str) or len(arg)>1024:raise ValueError('Invalid phase diagram options')
    p=json.loads(arg)
    if not isinstance(p,dict) or set(p)&{'ternary_hull','phase_hull'}:raise ValueError('Select the phase recipe, not a local routing flag')
    if __package__:from .magus_utilities import argv
    else:from magus_utilities import argv
    p=options(p,names);return p,argv('summary',p,dict.fromkeys(names))


def runtime():
    from importlib.metadata import version
    from importlib.util import find_spec
    return {**{k:version(k) for k in PACKAGES},'plotly':version('plotly') if find_spec('plotly') else None}


def binding(value):
    if not isinstance(value,dict) or set(value)!=set(PACKAGES)|{'plotly'} or not all(isinstance(value[k],str) and 0<len(value[k])<=120 for k in PACKAGES) or value['plotly'] is not None and not(isinstance(value['plotly'],str) and 0<len(value['plotly'])<=120):raise ValueError('Incomplete phase diagram library versions on the selected compute node')
    return dict(value)


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());argv=run.get('command') or []
    if len(argv)!=4 or argv[1:3]!=[entry,'queue'] or (run.get('bound_invocation') or {}).get('version',{}).get('tool_executable')!=entry:return ()
    return tuple('simulation/'+f for f in (REPORT,ARCHIVE,RUNTIME,'magus-receipt.json'))
