"""Independent geometry oracle based on the slab shipped with the pinned example."""
from hashlib import sha256
import numpy as np
from ase.io import read


def without_buffer(native, layers_path):
    slab=read(native,format='vasp');bottom,top=read(layers_path,':');c=bottom.cell[2]+top.cell[2];offset=10*c/np.linalg.norm(c)
    cell=top.cell.copy();cell[2]=c+2*offset;np.testing.assert_allclose(slab.cell,cell,rtol=0,atol=1e-10)
    np.testing.assert_array_equal(slab.numbers,np.r_[top.numbers,bottom.numbers]);fixed=slab.constraints[0].get_indices();np.testing.assert_array_equal(fixed,np.arange(len(top),len(slab)))
    expected=np.vstack((top.positions+bottom.cell[2],bottom.positions))+offset;delta=(slab.positions-expected)@np.linalg.inv(cell);delta-=np.rint(delta)
    error=float(np.linalg.norm(delta@cell,axis=1).max());assert error<1e-10
    return {'vacuum_A':10,'c_A':slab.cell.lengths()[2],'formula':slab.get_chemical_formula(),'fixed_atoms':fixed.tolist(),'max_mic_error_A':error,'slab_sha256':sha256(native.read_bytes()).hexdigest()}


def compare(native, reference, vacuum):
    slab,base=read(native,format='vasp'),read(reference,format='vasp')
    delta=(vacuum-10)*base.cell[2]/np.linalg.norm(base.cell[2]);expected_cell=base.cell.copy();expected_cell[2]+=2*delta
    np.testing.assert_array_equal(slab.numbers,base.numbers)
    np.testing.assert_allclose(slab.cell,expected_cell,rtol=0,atol=1e-10)
    diff=(slab.positions-base.positions-delta)@np.linalg.inv(expected_cell);diff-=np.rint(diff)
    error=float(np.linalg.norm(diff@expected_cell,axis=1).max());assert error<1e-10
    fixed=slab.constraints[0].get_indices();np.testing.assert_array_equal(fixed,base.constraints[0].get_indices());assert len(fixed)==12 and len(slab)==18
    return {'vacuum_A':vacuum,'c_A':slab.cell.lengths()[2],'formula':slab.get_chemical_formula(),'fixed_atoms':fixed.tolist(),'max_mic_error_A':error,'reference_sha256':sha256(reference.read_bytes()).hexdigest(),'slab_sha256':sha256(native.read_bytes()).hexdigest()}
