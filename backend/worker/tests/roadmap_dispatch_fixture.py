"""Small executable fixture for workflow edges and port evidence, without a GPUMD engine."""


def partial_md(root, plan, structure, *, invalid_thermo=False):
    executable = root / 'gpumd-fixture'
    executable.write_text('#!/bin/sh\nset -eu\ncat model.xyz > dump.xyz\n' +
                          ("printf '%s\\n' 'invalid thermo row' > thermo.out\n" if invalid_thermo else ''))
    executable.chmod(0o700)
    (root / 'nep.txt').write_text('nep4 1 H\n')
    (root / 'run.in').write_text('potential nep.txt\ntime_step 1\nvelocity 300 seed 42\nensemble nve\n'
                                'dump_thermo 1\ndump_exyz 1\nrun 2\n')
    initial = {'structure': structure, 'potential': root / 'nep.txt', 'control': root / 'run.in'}
    for key, path in initial.items():
        plan['parameters'][key] = str(path)
    graph = plan['roadmap']
    graph['inputs'] = list(initial)
    graph['outputs'].append('thermo')
    graph['resources'].extend([{'id': key, 'label': key, 'field': key, 'basis': 'user'} for key in initial])
    graph['resources'].append({'id': 'thermo', 'label': 'Thermodynamics', 'basis': 'user'})
    trajectory = graph['steps'][0]['inputs'][0]['resource']
    graph['resources'] = [{key: value for key, value in entry.items() if key != 'field'}
                          if entry['id'] == trajectory else entry for entry in graph['resources']]
    graph['steps'].append({'id': 'md', 'label': 'MD fixture', 'tool': 'gpumd.md',
                           'inputs': [{'port': key, 'resource': key} for key in initial],
                           'outputs': [{'port': 'trajectory', 'resource': trajectory},
                                       {'port': 'thermodynamics', 'resource': 'thermo'}]})
    return executable
