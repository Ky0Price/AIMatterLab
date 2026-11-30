"""Composition in an explicitly selected basis of MAGUS chemical formula units."""
import math

import numpy as np
from ase.data import atomic_numbers

if __package__:
    from .magus_phase_plan import formula_counts
else:
    from magus_phase_plan import formula_counts


class Endmembers:
    def __init__(self, formulas):
        compositions = [formula_counts(s) for s in formulas]
        self.symbols = sorted(set().union(*compositions))
        if any(s not in atomic_numbers or s == 'X' for s in self.symbols):
            raise ValueError('Unknown chemical element in a phase-diagram endmember')
        self.matrix = np.array([[c.get(s, 0) for c in compositions] for s in self.symbols])
        if np.linalg.matrix_rank(self.matrix) != len(formulas):
            raise ValueError('Endmember compositions must be independent to define unique coordinates')
        self.inverse = np.linalg.pinv(self.matrix)
        self.sizes = self.matrix.sum(axis=0)

    def units(self, atoms):
        composition = atoms.symbols.formula.count()
        counts = np.array([composition.get(s, 0) for s in self.symbols])
        # The pinned MAGUS implementation rounds a pseudoinverse to integers. Check the
        # exact stoichiometry as well: negative coefficients do not belong to this simplex.
        units = np.rint(self.inverse @ counts).astype(int)
        if counts.sum() != len(atoms) or np.any(units < 0) or not np.array_equal(self.matrix @ units, counts):
            raise ValueError('Composition is not a nonnegative integer combination of the selected formula units')
        return units.tolist()

    def weights(self, units):
        atoms = np.asarray(units) * self.sizes
        return atoms / atoms.sum(axis=1, keepdims=True)


def plot_coordinates(weights, enthalpy, reference, sizes, plotly):
    """NPZ convention of the pinned plot methods, including both plot3d4 branches."""
    dim = weights.shape[1]
    if dim == 2:
        units = weights / sizes
        return ('x', 'e'), np.column_stack((units[:, 1] / units.sum(axis=1), enthalpy - weights @ reference))
    if dim == 3:
        x, y = weights[:, 1:].T
        return ('x', 'y'), np.column_stack((x + y / 2, math.sqrt(3) * y / 2))
    x, y, z = weights[:, 1:].T
    # The native Plotly branch overwrites a, b before saving the NPZ; its second
    # and third endmember axes are exchanged relative to the native PNG projection.
    if plotly:
        a, b = x + y / 2 + z / 2, math.sqrt(3) * (y / 2 + z / 6)
    else:
        a, b = x / 2 + y + z / 2, math.sqrt(3) * (x / 2 + y / 6)
    return ('x', 'y', 'z'), np.column_stack((a, b, math.sqrt(2 / 3) * z))
