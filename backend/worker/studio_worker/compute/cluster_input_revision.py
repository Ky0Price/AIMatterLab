"""Revision-only edits of exact operands in an independent cluster snapshot."""
import hashlib
import re

from studio_worker.compute import cluster_module_config as module_config
from studio_worker.infrastructure.util import contained, read_bounded_unlinked
from studio_worker.tools import gpumd_controls as md

SCHEMA = 2
LEGACY_SCHEMA = 1
PIN = 'bd719b98f1608e25477c63238c1f42d9a63d3bd1'
# native_nep.json records this exact older parser's bytes and two n_max operands.
# Its checkout commit alone (or the release pin alone) is not evidence for n_max.
NEP_DETAIL_PARSER = 'a3da7ddd2109e197be81909242be9d20c618a7b39f2a3825918237a923c0cb1b'
EXECUTABLE = {'gpumd.md':'gpumd', 'gpumd.sampling':'gpu-sampling', 'nep.train':'nep'}
WEIGHTS = {'lambda_e', 'lambda_f', 'lambda_v'}
MAX_BYTES = 2 * 1024 * 1024
GPUMD = ('gpumd.md', 'gpumd.sampling')
NEP_NUMBERS = {'cutoff', 'basis_size', 'neuron', 'batch', 'generation'} | WEIGHTS
ELEMENTS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr '
            'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu '
            'Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg '
            'Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split()


def eligible(run, asset):
    engine, name = run['engine'], asset['name']
    return (run['status'] in ('draft', 'ready') and not any(run.get(k) for k in (
        'job_id', 'submit_attempted', 'superseded_by', 'migration_origin', 'bound_invocation', 'managed_child', 'studio_workflow_binding'))
        and asset.get('source_kind', 'local') == 'local' and name not in (run.get('remote_inputs') or {})
        and 0 < asset['size'] <= MAX_BYTES
        and not run.get('preset_overlay_config') and not run.get('preset_overlay')
        and (engine in GPUMD and name == 'run.in' or engine == 'nep.train' and name == 'nep.in'
             or (engine == 'gpumd.sampling' and name == module_config.NAME
                 and not (run.get('cancel_requested') or run.get('cancellation')))))


def parser_registration(run):
    """Read only the original selected environment, never a task/path hint.

    A versioned operator registration names the parser and the exact executable
    path from that environment. It is not a probe or a build attestation.
    """
    key = EXECUTABLE.get(run['engine'])
    env = run.get('cluster_snapshot', {}).get('environment', {})
    registrations = env.get('native_input_parsers', {})
    return registrations.get(key) if isinstance(registrations, dict) else None


def parser_schema(run):
    key = EXECUTABLE.get(run['engine'])
    env = run.get('cluster_snapshot', {}).get('environment', {})
    selected = env.get('executables', {}).get(key)
    if not selected or run.get('command') != [selected]:
        return None
    if 'native_input_parsers' not in env:
        # A release-compatible profile without newer metadata can use only
        # the old narrow endpoint. Never manufacture a pin for the record.
        return LEGACY_SCHEMA
    entry = parser_registration(run)
    if (not isinstance(entry, dict) or entry.get('package') != 'gpu-sampling' or entry.get('executable') != selected):
        return None
    if run['engine'] == 'nep.train' and entry.get('revision') == 'ecde6b56aca6363635131fd9c226de17e9a5df55' and entry.get('parser_sha256') == NEP_DETAIL_PARSER:
        return SCHEMA
    return SCHEMA if entry.get('revision') == PIN else None


def nep_details_proven(run):
    entry = parser_registration(run)
    return (run['engine'] == 'nep.train' and parser_schema(run) == SCHEMA and
            entry.get('parser_sha256') == NEP_DETAIL_PARSER)


def parse_patch(value):
    if isinstance(value, dict) and value.get('kind') == module_config.KIND:
        return module_config.parse_patch(value, MAX_BYTES)
    keys = {'name', 'sha256', 'line', 'command', 'operands', 'value'}
    if not isinstance(value, dict) or set(value) not in (keys, keys | {'schema'}):
        raise ValueError('Exact native revision operand required')
    schema = value.get('schema', LEGACY_SCHEMA)
    if ('schema' in value and (type(schema) is not int or schema != SCHEMA)
            or value['name'] not in ('run.in', 'nep.in') or not isinstance(value['sha256'], str)
            or not re.fullmatch('[0-9a-f]{64}', value['sha256']) or type(value['line']) is not int
            or not 1 <= value['line'] <= MAX_BYTES or not isinstance(value['command'], str)
            or not re.fullmatch('[a-z_]{1,32}', value['command']) or not isinstance(value['value'], str)
            or not re.fullmatch('[A-Za-z0-9.+-]{1,128}', value['value'])):
        raise ValueError('Bounded native revision operand required')
    operands = value['operands']
    if schema == SCHEMA and value['name'] == 'nep.in' and value['command'] in WEIGHTS and isinstance(operands, list) and not operands:
        return value  # The original EOF line and absence are verified against the complete bytes.
    if (not isinstance(operands, list) or not 1 <= len(operands) <= 2
            or any(not isinstance(item, dict) or set(item) != {'index', 'old'} or type(item['index']) is not int
                   or not 1 <= item['index'] <= 120 or not isinstance(item['old'], str)
                   or not re.fullmatch('[A-Za-z0-9.+-]{1,128}', item['old']) for item in operands)
            or len({item['index'] for item in operands}) != len(operands)):
        raise ValueError('Bounded old native operands required')
    return value


def verified_bytes(path, size, sha256):
    error = 'Native revision source changed or is unavailable'
    if not 0 < size <= MAX_BYTES:
        raise ValueError(error)
    try:
        data = read_bounded_unlinked(path, size, scope_error=error, changed_error=error)
    except OSError:
        raise ValueError(error) from None
    if len(data) != size or hashlib.sha256(data).hexdigest() != sha256 or b'\0' in data:
        raise ValueError(error)
    return data


def verify_shared_source(asset, mapping, roots):
    origin = asset.get('native_revision', {}).get('origin', asset)
    source = contained(mapping, roots)
    if str(source) != origin['source'] or source.is_symlink():
        raise ValueError('Native revision source no longer matches its original mapping')
    verified_bytes(source, origin['size'], origin['sha256'])
    return {key: origin[key] for key in ('source', 'size', 'sha256')}


def _token_lines(text, nep):
    offset = 0
    result = []
    for index, line in enumerate(re.split(r'(\r\n|\r|\n)', text)):
        if index % 2 == 0:
            code = line.split('#', 1)[0] if nep else line
            start = 1 if nep and index == 0 and code.startswith('\ufeff') else 0
            tokens = []
            for word in re.finditer(r'[^ \t\v\f]+', code[start:]):
                value = word[0]
                if not nep and value.startswith('#'):
                    break
                if '#' in value or any(c.isspace() or ord(c) < 32 or c in '\x7f\ufeff' for c in value):
                    raise ValueError('Unverified native operand syntax')
                tokens.append((value, offset + start + word.start(), offset + start + word.end()))
            result.append(tokens)
        offset += len(line)
    return result


def module_reference(data, sha256):
    try:
        text = data.decode('utf-8')
    except UnicodeError:
        raise ValueError('OPES requires a complete original UTF-8 run.in') from None
    if re.search(r'\r(?!\n)', text):
        raise ValueError('Unverified GPUMD line separators')
    rows = [[word for word, _, _ in row] for row in _token_lines(text, False)]
    return {'line':module_config.opes_line(rows), 'sha256':sha256}


def _element(value):
    if value in ELEMENTS:
        return ELEMENTS.index(value) + 1
    if re.fullmatch(r'\+?[0-9]{1,3}', value) and 1 <= int(value) <= len(ELEMENTS):
        return int(value)
    raise ValueError('Expected a native element operand')


def _nep_training(rows):
    prediction = [item for item in rows if item and item[0] == 'prediction']
    if prediction and prediction != [['prediction', '0']]:
        raise ValueError('Native NEP edits require the original training input')


def _nep_value(rows, row, indices, value, *, details=False):
    command = row[0]
    _nep_training(rows)
    if any(other and other[0] == command and other is not row for other in rows) or len(indices) != 1:
        raise ValueError('Native NEP operand is ambiguous')
    index = indices[0]
    if command == 'type':
        if len(row) < 3 or not md.INTEGER.fullmatch(row[1]) or int(row[1]) != len(row) - 2 or index < 2:
            raise ValueError('Expected an existing element operand')
        for item in row[2:]:
            _element(item)
        number = _element(value)
        if number == _element(row[index]):
            return row[index]
        return str(number) if row[index] not in ELEMENTS else ELEMENTS[number - 1]
    if command == 'n_max' and details and len(row) == 3:
        if min(map(_bounded_integer, [*row[1:], value])) < 0:
            raise ValueError('Expected a nonnegative NEP descriptor order')
        return value
    if command not in NEP_NUMBERS or command in WEIGHTS and len(row) != 2:
        raise ValueError('This NEP command is not a supported operand edit')
    read = md.real if command == 'cutoff' or command.startswith('lambda_') else _bounded_integer
    for item in row[1:]:
        read(item)
    read(value)
    return value


def _bounded_integer(value):
    if not md.INTEGER.fullmatch(value) or abs(int(value)) > (1 << 53) - 1:
        raise ValueError('Expected a bounded native integer')
    return int(value)


def _thermostat_indices(row):
    if md.thermostat_targets(row) is None:
        return []
    if row[1] not in md.MTTK:
        return [2, 3]
    i = 2
    while i < len(row):
        if row[i] == 'temp':
            return [i + 1, i + 2]
        i += 2 if row[i] in ('tperiod', 'pperiod', 'couple') else 3
    return []


def _mirror_locations(parameters, keys):
    return [(scope, key) for scope, record in (('', parameters), ('md', parameters.get('md', {})))
            if isinstance(record, dict) for key in keys if key in record]


_MTTK_FLAGS = {'temp', 'tperiod', 'pperiod', 'couple'} | md.HYDROSTATIC | md.STRESS_AXES
_PATH_TOKEN = re.compile(r'''[^\s\x00-\x1f\x7f#'"`]+''')


def _real(word):
    try:
        md.real(word)
        return True
    except ValueError:
        return False


def _mttk_clauses(row):
    # Same recoverable spans as scientific-gpumd-view.mjs; an unknown
    # preceding keyword cannot establish a later writable operand boundary.
    i = 2
    while i < len(row):
        flag, start = row[i], i + 1
        width = 1 if flag in ('couple', 'tperiod', 'pperiod') else 2 if flag in _MTTK_FLAGS else 0
        i = start + int(flag == 'couple' and start < len(row))
        while i < len(row) and row[i] not in _MTTK_FLAGS:
            if (flag != 'couple' and width and i - start == width and
                    re.fullmatch(r'[A-Za-z_][A-Za-z_0-9]*', row[i]) and all(map(_real, row[start:i]))):
                break
            i += 1
        yield flag, start, i, width


def _ensemble_slot(row, index):
    mode = row[1] if len(row) > 1 else None
    if (mode in md.POSITIONAL_NVT and len(row) == 5 or mode in md.POSITIONAL_NPT and len(row) == 8) and all(map(_real, row[2:])):
        if index in (2, 3, 4) or len(row) == 8 and index in (5, 7):
            return 'temp' if index in (2, 3) else 'number'
    if mode not in md.MTTK:
        return None
    clauses = list(_mttk_clauses(row))
    selected = next((clause for clause in clauses if clause[1] <= index < clause[2]), None)
    if not selected:
        return None
    flag, start, end, width = selected
    if (any(f not in _MTTK_FLAGS for f, s, *_ in clauses if s < start) or flag == 'couple' or
            end - start != width or not all(map(_real, row[start:end])) or sum(f == flag for f, *_ in clauses) != 1 or
            flag in ('temp', 'tperiod') and mode == 'nph_mttk' or flag == 'pperiod' and mode == 'nvt_mttk'):
        return None
    if flag in md.HYDROSTATIC or flag in md.STRESS_AXES:
        stress = [(f, s, e) for f, s, e, _ in clauses if f in md.HYDROSTATIC or f in md.STRESS_AXES]
        if (mode == 'nvt_mttk' or any(f not in _MTTK_FLAGS for f, *_ in clauses) or
                len({f for f, *_ in stress}) != len(stress) or len(stress) > 1 and any(f in md.HYDROSTATIC for f, *_ in stress) or
                any(e - s != 2 or not all(map(_real, row[s:e])) for _, s, e in stress)):
            return None
    return flag


def _executed(rows):
    dt = ensemble = velocity = None
    dt_count = ensemble_count = velocity_count = 0
    dt_unique = ensemble_unique = True
    output = []
    for row in filter(None, rows):
        command = row[0]
        if command == 'time_step':
            dt_count += 1
            dt, dt_unique = row, dt_count == 1
        elif command == 'ensemble':
            ensemble_count += 1
            ensemble, ensemble_unique = row, ensemble_count == 1
        elif command == 'velocity':
            velocity_count += 1
            velocity = row
        elif command in ('dump_xyz', 'dump_exyz'):
            output.append(row)
        elif command == 'run':
            try:
                valid = 0 < md.run_steps(row) <= (1 << 53) - 1
            except ValueError:
                valid = False
            if valid:
                yield row, dt, dt_unique, ensemble, ensemble_unique, velocity, velocity_count == 1, output
            dt_count = ensemble_count = velocity_count = 0
            velocity, output = None, []


def _md_independent_value(rows, row, index, value, original, proposed):
    stages = list(_executed(rows))
    command = row[0]
    if command == 'time_step' and index == 2 and len(row) == 3 and any(dt is row and unique for _, dt, unique, *_ in stages):
        md.time_step_limit(row)
        md.time_step_limit([*row[:2], value])
    elif command == 'ensemble' and any(ens is row and unique for _, _, _, ens, unique, *_ in stages):
        slot = _ensemble_slot(row, index)
        if slot is None:
            raise ValueError('This ensemble slot is not uniquely supported')
        if slot == 'temp' and (_mirror_locations(original, ('temperature',)) or _mirror_locations(proposed, ('temperature',))):
            raise ValueError('The thermostat must agree with the existing scalar mirror')
        if slot == 'pperiod' and min(md.real(row[index]), md.real(value)) < 200:
            raise ValueError('MTTK pperiod must be at least 200 steps')
        md.real(value)
    elif command == 'velocity' and index == 1 and any(stage[5] is row and stage[6] for stage in stages):
        if len(row) != 2:
            if len(row) != 4 or row[2] != 'seed':
                raise ValueError('Unverified velocity layout')
            _bounded_integer(row[3])
        md.real(row[index])
        md.real(value)
    elif command in ('dump_xyz', 'dump_exyz') and any(any(out is row for out in stage[-1]) for stage in stages):
        if command == 'dump_xyz' and index == 3 and len(row) >= 5 and _PATH_TOKEN.fullmatch(row[4]) and all(
                part in ('velocity', 'force', 'potential') for part in row[5:]):
            _bounded_integer(row[1])
            _bounded_integer(row[2])
        elif not (command == 'dump_exyz' and index == 1 and 2 <= len(row) <= 6 and all(part in ('0', '1') for part in row[2:])):
            raise ValueError('Unverified trajectory cadence operand')
        if min(_bounded_integer(row[index]), _bounded_integer(value)) <= 0:
            raise ValueError('Expected a positive trajectory cadence')
    else:
        raise ValueError('This run.in operand is not independently editable')
    return value


def md_patch_mirrors(patch):
    if patch['command'] == 'run':
        return ('steps', 'n_steps')
    if patch['command'] == 'time_step' and patch['operands'][0]['index'] == 1:
        return ('time_step_fs',)
    if patch['command'] == 'ensemble' and len(patch['operands']) == 2:
        return ('temperature',)
    return ()


def md_review_parameters(patch, original, proposed):
    """Scope the existing Adapter check for schema 2; execution still checks all.

    Unchanged unrelated conflicts remain in the child, not disguised as a
    validated scalar. Changing any other checked scalar here is not supported.
    """
    touched = md_patch_mirrors(patch)
    review = {}
    for scope in ('', 'md'):
        before = original.get(scope, {}) if scope else original
        after = proposed.get(scope, {}) if scope else proposed
        if not isinstance(before, dict) or not isinstance(after, dict):
            raise ValueError('Expected MD parameter fields')
        for key in ('steps', 'n_steps', 'time_step_fs', 'temperature'):
            if key in touched:
                if key in after:
                    (review.setdefault(scope, {}) if scope else review)[key] = after[key]
            elif ((key in before) != (key in after) or type(before.get(key)) is not type(after.get(key)) or
                    before.get(key) != after.get(key)):
                raise ValueError('Native revision cannot change an unrelated scalar mirror')
    return review


def _md_value(rows, row, indices, value, original, proposed, *, expanded=False):
    stages = list(md.stages(item for item in rows if item))
    command = row[0]
    if command == 'run' and indices == [1] and any(run is row for run, *_ in stages):
        if expanded and not _mirror_locations(original, ('steps', 'n_steps')) and not _mirror_locations(proposed, ('steps', 'n_steps')):
            if len(row) != 2 or _bounded_integer(row[1]) <= 0 or _bounded_integer(value) <= 0:
                raise ValueError('Expected bounded positive steps')
            return value
        old = sum(md.run_steps(run) for run, *_ in stages)
        if old > (1 << 53) - 1:
            raise ValueError('Original step total is outside the review bound')
        new = old - md.run_steps(row) + md.run_steps(['run', value])
        if _bounded_integer(value) <= 0 or new > (1 << 53) - 1:
            raise ValueError('Expected a bounded positive steps result')
        keys = ('steps', 'n_steps')
    elif command == 'time_step' and indices == [1] and any(dt is row and unique for _, dt, unique, *_ in _executed(rows)):
        old = md.fixed_time_step(row)
        new = md.fixed_time_step(['time_step', value])
        keys = ('time_step_fs',)
    elif command == 'ensemble' and len(indices) == 2 and indices == _thermostat_indices(row) and any(ens is row and unique for _, _, ens, unique in stages):
        start, end = md.thermostat_targets(row)
        if start != end:
            raise ValueError('Cannot replace a nonconstant thermostat with a scalar')
        old, new, keys = start, md.real(value), ('temperature',)
        if not _mirror_locations(original, keys):
            raise ValueError('No explicit scalar mirror authorizes a paired edit')
    elif expanded and len(indices) == 1:
        return _md_independent_value(rows, row, indices[0], value, original, proposed)
    else:
        raise ValueError('This run.in operand is not independently editable')
    locations = _mirror_locations(original, keys)
    if locations:
        if ((command == 'time_step' and (any(dt is not row for _, dt, _, _ in stages) or
                                        not all(unique for _, dt, unique, *_ in _executed(rows) if dt is row))) or
                (command == 'ensemble' and any(ens is not row or not unique for _, _, ens, unique in stages))):
            raise ValueError('The existing scalar does not refer to one native directive')
        if _mirror_locations(proposed, keys) != locations:
            raise ValueError('Native revision cannot add or remove a scalar mirror')
        for scope, key in locations:
            prior = (original[scope] if scope else original)[key]
            after = (proposed[scope] if scope else proposed)[key]
            if md.real(str(prior)) != old or md.real(str(after)) != new or isinstance(prior, str) != isinstance(after, str):
                raise ValueError('Native operand and existing scalar declarations must agree')
    elif _mirror_locations(proposed, keys):
        raise ValueError('Native revision cannot add scalar mirrors')
    return value


def patch_bytes(data, patch, original_parameters, parameters, *, details=False):
    try:
        text = data.decode('utf-8')
    except UnicodeError:
        raise ValueError('Native revisions require complete UTF-8 text') from None
    if patch.get('kind') == module_config.KIND:
        updated = module_config.patch_text(text, patch).encode('utf-8')
        if len(updated) > MAX_BYTES:
            raise ValueError('An actual bounded native revision is required')
        return updated
    nep = patch['name'] == 'nep.in'
    if not nep and re.search(r'\r(?!\n)', text):
        raise ValueError('Unverified GPUMD line separators')
    tokens = _token_lines(text, nep)
    lines = [[word for word, _, _ in row] for row in tokens]
    line = patch['line'] - 1
    row = lines[line] if line < len(lines) else []
    operands = patch['operands']
    indices = [item['index'] for item in operands]
    expanded = patch.get('schema') == SCHEMA
    if nep and expanded and not operands and patch['command'] in WEIGHTS:
        _nep_training(lines)
        if line != len(lines) - 1 or any(r and r[0] == patch['command'] for r in lines):
            raise ValueError('Native NEP weight is not uniquely absent at the original boundary')
        value = patch['value']
        md.real(value)
        separator = re.search(r'\r\n|\r|\n', text)
        newline = separator[0] if separator else '\n'
        ended = text.endswith(('\r', '\n'))
        text += (newline if text and not ended else '') + patch['command'] + ' ' + value + (newline if ended else '')
    else:
        if not row or row[0] != patch['command'] or any(item['index'] >= len(row) or row[item['index']] != item['old'] for item in operands):
            raise ValueError('Native revision operand changed')
        value = (_nep_value(lines, row, indices, patch['value'], details=expanded and details) if nep else
                 _md_value(lines, row, indices, patch['value'], original_parameters, parameters, expanded=expanded))
        spans = sorted((tokens[line][i][1:] for i in indices), reverse=True)
        for start, end in spans:
            text = text[:start] + value + text[end:]
    updated = text.encode('utf-8')
    if updated == data or len(updated) > MAX_BYTES:
        raise ValueError('An actual bounded native revision is required')
    return updated
