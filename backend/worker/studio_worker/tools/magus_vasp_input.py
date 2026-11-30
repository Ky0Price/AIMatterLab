"""Verify the selected allocation's VASP runtime without invoking VASP or distributing PAW files."""
import hashlib
import os
from pathlib import Path
import re
import shlex
import shutil


def inspect(stage, directory, symbols, xc='PBE', labels=None):
    # ASE uses these variables in this order. They belong to the environment, never to submitted YAML.
    key = next((k for k in ('ASE_VASP_COMMAND','VASP_COMMAND','VASP_SCRIPT') if os.environ.get(k)), None)
    command = os.environ.get(key,'') if key else ''
    parts = shlex.split(command)
    executable = shutil.which(parts[0]) if parts else None
    if not executable:
        raise ValueError('VASP executable unavailable: set ASE_VASP_COMMAND in the selected resource environment')
    if not os.environ.get('VASP_PP_PATH'):
        raise ValueError('VASP_PP_PATH must identify the licensed PAW library in the selected environment')
    if (not isinstance(symbols,list) or not symbols or not all(isinstance(s,str) and re.fullmatch(r'[A-Z][a-z]?',s) for s in symbols)
        or labels is not None and (not isinstance(labels,list) or len(labels)!=len(symbols) or not all(isinstance(s,str) and re.fullmatch(r'[A-Za-z0-9_+-]{0,20}',s) for s in labels))):
        raise ValueError('Check the VASP element list and one potential suffix per element')
    if not isinstance(xc,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,32}',xc):raise ValueError('Select a named ASE VASP functional')
    from ase import Atoms
    from ase.calculators.vasp import Vasp
    c=Vasp()
    folder=directory/'inputFold'/stage
    incar=folder/'INCAR'
    if incar.resolve()!=incar or not incar.is_file():raise ValueError('Missing VASP input: inputFold/'+stage+'/INCAR')
    c.read_incar(str(incar))
    kpoints=folder/'KPOINTS'
    if kpoints.exists():
        if kpoints.resolve()!=kpoints:raise ValueError('Linked VASP KPOINTS refused')
        c.read_kpoints(str(kpoints))
    # initialize() resolves the exact potential paths through the installed ASE; no VASP calculation.
    c.set(xc=xc,setups=dict(zip(symbols,labels or ['']*len(symbols))))
    c.initialize(Atoms(symbols,cell=[10,10,10],pbc=True))
    def digest(path):
        h=hashlib.sha256()
        with path.open('rb') as f:
            for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
        return h.hexdigest()
    return {'calculator':'vasp','stage':stage,'command_source':key,'launcher':executable,
            'potentials':[{'file':Path(p).parent.name,'sha256':digest(Path(p))} for p in c.ppp_list],
            'status':'inputs_resolved','calculation':'not_run'}
