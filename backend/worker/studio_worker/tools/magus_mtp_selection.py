"""Native select-add on candidate geometry, with provenance back to the project trajectory."""
from pathlib import Path
import subprocess


def external_call(command, root, plan, current, executable, digest, candidates):
    from magus_mtp_shared import check_cfg, SELECTION
    level,operation=current
    cwd=root/'mlFold'/level
    args=['select-add','pot.mtp','train.cfg','new.cfg','diff.cfg','--weighting=structures']
    if (operation!='select' or SELECTION.get(plan['action'])!=level or Path.cwd()!=cwd or
            command!='mpirun -n 1 mlp '+' '.join(args)+'\n'):
        raise ValueError('Unexpected native MLIP selection or working directory')
    target=cwd/'diff.cfg'
    if target.exists() or target.is_symlink():raise ValueError('Refuse a stale selection output')
    species=len(plan['symbols'])
    if check_cfg(cwd/'new.cfg',species,False,geometry_only=True,max_frames=candidates)!=candidates:
        raise ValueError('Native selection did not receive every candidate')
    row={'stage':level,'operation':'select','input_model_sha256':digest(cwd/'pot.mtp'),
         'data_sha256':digest(cwd/'new.cfg'),'train_sha256':digest(cwd/'train.cfg')}
    subprocess.run([executable,*args],cwd=cwd,stdin=subprocess.DEVNULL,check=True)
    # A successful, existing, empty diff.cfg is valid; a missing file is not.
    check_cfg(target,species,False,geometry_only=True,max_frames=candidates)
    if row['train_sha256']!=digest(cwd/'train.cfg') or row['input_model_sha256']!=digest(cwd/'pot.mtp'):
        raise ValueError('Selection changed the Robust model or training set')
    return {**row,'output_sha256':digest(target)}


def select(root, connector, checked, calls):
    import numpy as np
    from ase import Atoms
    from ase.io.trajectory import Trajectory
    from magus_cpu_output import identity
    from magus_mtp_shared import SELECTION_ARCHIVE
    from magus_tblite_queue import _write_archive
    # Construct unlabeled geometry only; stale energies, forces or user-supplied IDs
    # must not become reference labels or provenance in the selection export.
    with Trajectory(root/'structures.traj','r') as source:
        candidates=[Atoms(numbers=a.numbers,positions=a.positions,cell=a.cell,pbc=a.pbc,
                          info={'identification':i}) for i,a in enumerate(source)]
    if len(candidates)!=checked['frames']:raise ValueError('Candidate input changed after inspection')
    calls.current=('Robust','select')
    try:selected=connector.select(candidates)
    finally:calls.current=None
    seen=set();rows=[]
    for b in selected:
        i=b.info.get('identification')
        if type(i) is not int or not 0<=i<len(candidates) or i in seen:
            raise ValueError('MLIP dropped, repeated or changed a candidate identifier')
        a=candidates[i];seen.add(i)
        if not (np.array_equal(a.numbers,b.numbers) and np.array_equal(a.pbc,b.pbc)
                and np.allclose(a.cell,b.cell,rtol=0,atol=1e-6) and np.allclose(a.positions,b.positions,rtol=0,atol=1e-6)):
            raise ValueError('MLIP selection differs from the identified input geometry')
        rows.append({'source_frame':i,'formula':a.get_chemical_formula(),'atoms':len(a)})
    trace=calls.trace[-1];members={'mlFold/Robust/new.cfg':trace['data_sha256'],'mlFold/Robust/diff.cfg':trace['output_sha256']}
    if rows:
        dest=root/'selected.traj'
        if dest.exists() or dest.is_symlink():raise ValueError('Refuse a stale selected trajectory')
        with Trajectory(dest,'w') as out:
            for row in rows:
                a=candidates[row['source_frame']].copy();a.info={'source_frame':row['source_frame']};out.write(a)
        members[dest.name]=identity(dest,root)['sha256']
    archive=_write_archive(root,SELECTION_ARCHIVE,members)
    return {'stage':'Robust','reference_labels':False,'candidate_count':len(candidates),'selected_count':len(rows),
            'frames':rows,'source_sha256':checked['inputs']['structures.traj'],'members':members,
            'archive_sha256':identity(archive,root)['sha256']}
