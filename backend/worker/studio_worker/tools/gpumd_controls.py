"""Read the bounded native control subset; this does not identify or probe a binary."""
import math
import re


POSITIONAL_NVT = frozenset(("nvt_ber", "nvt_nhc", "nvt_lan", "nvt_bdp"))
POSITIONAL_NPT = frozenset(("npt_ber", "npt_scr"))
MTTK = frozenset(("nvt_mttk", "npt_mttk", "nph_mttk"))
HYDROSTATIC = frozenset(("iso", "aniso", "tri"))
STRESS_AXES = frozenset(("x", "y", "z", "xy", "xz", "yz"))
REAL = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
INTEGER = re.compile(r"[+-]?[0-9]+")


def control_rows(text):
    # As in consumer-input-closure.mjs, a comment starts at a whitespace-
    # delimited token. A suffix must never alias another file or operand.
    for line, raw in enumerate(re.split(r"\r?\n", text), 1):
        row = []
        for word in re.findall(r"[^ \t\v\f]+", raw):
            if word.startswith("#"):
                break
            if "#" in word:
                raise ValueError(f"Attached # in run.in token on line {line}")
            if any(c.isspace() or ord(c) < 32 or c in "\x7f\ufeff" for c in word):
                raise ValueError(f"Unsupported whitespace/control character in run.in on line {line}")
            row.append(word)
        if row:
            yield row


def real(word):
    if not REAL.fullmatch(word):
        raise ValueError("Expected a finite numeric run.in operand")
    value = float(word)
    if not math.isfinite(value):
        raise ValueError("Expected a finite numeric run.in operand")
    return value


def time_step_limit(row):
    if row is None or len(row) not in (2, 3):
        raise ValueError("Use an explicit positive MD time_step for each stage")
    value = real(row[1])
    if value <= 0 or (len(row) == 3 and real(row[2]) <= 0):
        raise ValueError("Use a positive MD time_step and displacement bound")
    return value


def fixed_time_step(row):
    # A displacement constraint means this is not a fixed physical interval.
    if row is None or len(row) != 2:
        raise ValueError("Use an explicit fixed time_step for this MD input check")
    return time_step_limit(row)


def run_steps(row):
    if len(row) != 2 or not INTEGER.fullmatch(row[1]):
        raise ValueError("Use explicit positive MD steps for each stage")
    count = int(row[1])
    if count <= 0:
        raise ValueError("Use explicit positive MD steps for each stage")
    return count


def mttk_temperature(row, *, require_unique=False):
    """Read the thermostat endpoints (None for NPH) in the pinned subset.

    ensemble_mttk.cu:95–251 consumes named clauses at fixed widths, in source
    order (release pin bd719b98, not an inferred variant). Keep in
    sync with gpumdThermostatOperands in the desktop's scientific projection.
    This is not validation of the effective stress, coupling or runtime.
    """
    mode = row[1]
    targets = None
    pressure = False
    i = 2
    while i < len(row):
        flag = row[i]
        if flag in ("tperiod", "pperiod", "couple"):
            width = 1
        elif flag == "temp" or flag in HYDROSTATIC or flag in STRESS_AXES:
            width = 2
        else:
            raise ValueError("Unrecognized MTTK clause in run.in: " + flag)
        if i + width >= len(row):
            raise ValueError("Incomplete MTTK clause in run.in: " + flag)
        # The source consumes overwrites in order. With a scalar mirror,
        # however, multiple temp clauses cannot bind a unique input pair.
        if require_unique and flag == "temp" and targets is not None:
            return None
        operands = row[i + 1:i + 1 + width]
        if flag == "couple":
            # Retain the documented spellings without treating them as effective
            # values: this pin's strcmp checks do not match the manual explanation.
            if operands[0] not in ("xyz", "xy", "xz", "yz"):
                raise ValueError("Unverified MTTK couple operand in run.in")
        else:
            values = tuple(map(real, operands))
            if flag == "temp":
                targets = values
            elif flag in HYDROSTATIC or flag in STRESS_AXES:
                pressure = True
            elif flag == "pperiod" and values[0] < 200:
                raise ValueError("MTTK pperiod in run.in must be at least 200 steps")
        i += width + 1
    if (targets is not None) != (mode != "nph_mttk") or pressure != (mode != "nvt_mttk"):
        raise ValueError("MTTK thermostat/barostat clauses do not match the run.in ensemble")
    return targets


def thermostat_targets(row):
    if row is None or len(row) < 2:
        return None
    mode = row[1]
    if mode in MTTK:
        return mttk_temperature(row, require_unique=True)
    # For the standard ensembles prove only the admitted positional NVT and
    # simple isotropic NPT layouts; do not guess variant/grouped tail semantics.
    if (mode in POSITIONAL_NVT and len(row) == 5) or (mode in POSITIONAL_NPT and len(row) == 8):
        values = tuple(map(real, row[2:]))
        return values[:2]
    return None


def stages(rows):
    dt = ensemble = None
    n_ensembles = 0
    for row in rows:
        if row[0] == "time_step":
            dt = row
        elif row[0] == "ensemble":
            ensemble = row
            n_ensembles += 1
        elif row[0] == "run":
            yield row, dt, ensemble, n_ensembles <= 1
            n_ensembles = 0


def matches_temperature(executed, value):
    if not executed:
        return False
    for run, _, ensemble, unique in executed:
        if not unique:
            return False
        try:
            run_steps(run)
            targets = thermostat_targets(ensemble)
        except ValueError:
            return False
        if targets is None or targets != (value, value):
            return False
    return True
