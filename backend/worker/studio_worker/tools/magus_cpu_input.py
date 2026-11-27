"""Inspect snapshotted MAGUS inputs in the registered interpreter; do not run MAGUS."""
import json
import math
import re
import sys
from pathlib import Path

import yaml


class InputLoader(yaml.SafeLoader):
    def compose_node(self, parent, index):
        if self.check_event(yaml.AliasEvent):
            raise ValueError('YAML aliases are not supported by the local MAGUS adapter')
        return super().compose_node(parent, index)

    def construct_mapping(self, node, deep=False):
        result = {}
        for key, value in node.value:
            key = self.construct_object(key, deep=deep)
            if not isinstance(key, str) or key in result:
                raise ValueError('MAGUS YAML requires unique string keys')
            result[key] = self.construct_object(value, deep=deep)
        return result


def mapping(path, fields):
    with path.open('rb') as handle:
        data = handle.read(128 * 1024 + 1)
    if len(data) > 128 * 1024:
        raise ValueError('MAGUS YAML exceeds 128 KiB')
    value = yaml.load(data, Loader=InputLoader)
    if not isinstance(value, dict) or fields is not None and set(value) - fields:
        raise ValueError('Unsupported local CPU MAGUS fields in ' + path.name)
    return value


GENERATION = {'symbols', 'formula', 'min_n_atoms', 'max_n_atoms', 'formulaType', 'structureType',
              'spacegroup', 'volRatio', 'dRatio', 'bondRatio', 'symprec'}
POPULATION = {'initSize', 'popSize', 'numGen', 'saveGood', 'goodSize', 'randRatio'}
CALCULATOR = {'calculator', 'jobPrefix', 'mode', 'relaxLattice', 'maxStep', 'eps', 'maxMove', 'pressure'}


def check(function, parameters, directory):
    target = parameters.get('target', 'search') if function == 'validate' else function
    if target not in ('generate', 'calculate', 'search'):
        return {'status': 'passed', 'scope': 'No calculator configuration for this diagnostic'}
    fields = GENERATION | (POPULATION if target == 'search' else set())
    if target in ('generate', 'search'):
        fields |= {'HGDectector', 'OffspringCreator', 'distanceMatrix'}
    if target != 'generate':
        fields |= {'MainCalculator'}
    config = mapping(directory / 'config.yaml', None if function == 'validate' else fields)
    if function == 'validate':
        # Native validate is read-only; return its findings, not a substitute verdict.
        return {'status': 'passed', 'scope': 'Snapshotted safe YAML for native MAGUS preflight'}
    if 'OffspringCreator' in config or 'HGDectector' in config or (directory / 'seed.vasp').exists():
        from magus.host_guest_config import HG_OPERATORS, host_guest_operator_settings
        operators = config.get('OffspringCreator', {})
        if not isinstance(operators, dict) or set(operators) - set(HG_OPERATORS):
            raise ValueError('Use declared host–guest operators for this CPU route')
        enabled, settings = host_guest_operator_settings(config)
        if (directory / 'seed.vasp').exists():
            from ase.io import read
            ratios = settings.get('guestperiod', {}).get('ratios', [])
            if not enabled or not 1 <= len(ratios) <= 1000 or parameters.get('number', len(ratios)) != len(ratios):
                raise ValueError('Seeded generation requires recognition and one frame per configured repeat pair')
            seed = read(directory / 'seed.vasp', format='vasp')
            if seed.constraints or len(set(seed.numbers)) != 1 or not 1 <= len(seed) <= 256 or not seed.pbc.all() or seed.cell.rank != 3:
                raise ValueError('Supply one unconstrained single-element bulk POSCAR seed')
    if config.get('structureType', 'bulk') != 'bulk':
        raise ValueError('Local CPU MAGUS currently supports bulk structures only')
    for key, bound in {'min_n_atoms': 256, 'max_n_atoms': 256, 'initSize': 128, 'popSize': 128, 'numGen': 100, 'saveGood': 128, 'goodSize': 128}.items():
        if key in config and (type(config[key]) is not int or not 1 <= config[key] <= bound):
            raise ValueError('MAGUS CPU input exceeds supported range: ' + key)
    if target == 'generate':
        return {'status': 'passed', 'scope': 'Supported local bulk generation configuration only'}
    calculator = config.get('MainCalculator')
    if not isinstance(calculator, dict) or set(calculator) - CALCULATOR:
        raise ValueError('Explicit local EMT/LJ MainCalculator required')
    prefixes, names = calculator.get('jobPrefix'), calculator.get('calculator')
    chain = isinstance(prefixes, list)
    if not chain:
        prefixes, names = [prefixes], [names]
    if (not isinstance(names, list) or not 1 <= len(prefixes) == len(names) <= 4
            or not all(isinstance(name, str) and name in ('emt', 'lj') for name in names)
            or not all(isinstance(prefix, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}', prefix) for prefix in prefixes)
            or len(set(prefixes)) != len(prefixes)):
        raise ValueError('Use one to four explicit EMT/LJ stages and safe distinct jobPrefix values')
    # MAGUS defaults EMT to parallel when no mode is supplied. Never allow that
    # default, and do not accept any form that can select a nested scheduler.
    modes = calculator.get('mode')
    if modes != 'serial' and (not chain or modes != ['serial'] * len(names)):
        raise ValueError('Specify serial mode for every MAGUS CPU calculator stage')
    for prefix, name in zip(prefixes, names):
        path = directory / 'inputFold' / prefix / (name + '.yaml')
        if not path.is_file() or path.resolve() != path:
            raise ValueError('Missing snapshotted calculator template: ' + str(path.relative_to(directory)))
        options = mapping(path, {'sigma', 'epsilon', 'rc', 'ro', 'smooth'} if name == 'lj' else set())
        if any((type(value) is not bool if key == 'smooth' else
                type(value) not in (int, float) or not math.isfinite(value)) for key, value in options.items()):
            raise ValueError('Lennard-Jones template options must be finite scalars')
    return {'status': 'passed', 'scope': 'Local bulk CPU configuration, serial EMT/LJ and calculator template paths only'}


if __name__ == '__main__':
    try:
        value = json.load(sys.stdin)
        result = check(value['function'], value['parameters'], Path(value['directory']))
    except (OSError, TypeError, ValueError, RecursionError, yaml.YAMLError) as error:
        result = {'status': 'failed', 'message': str(error)[:1000]}
    print(json.dumps(result))
