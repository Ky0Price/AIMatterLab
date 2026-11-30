"""Native search log semantics shared by the Worker and the isolated queue interpreter."""
import hashlib
import math
import re

LOG_LIMIT = 16 * 1024 * 1024
GEN_LINE = re.compile(rb'^=+ Generation ([1-9][0-9]*) =+$')


def log_bytes(path):
    if path.resolve(strict=True) != path or not path.is_file():
        raise ValueError('Missing or linked MAGUS search log')
    with path.open('rb') as stream:
        data = stream.read(LOG_LIMIT + 1)
    if len(data) > LOG_LIMIT:
        raise ValueError('Search log exceeds the inspection budget')
    return data


def generation(log):
    # Upstream uses the last lines containing Generation / volRatio, not the number of files.
    lines = log.splitlines()
    gen = next((s for s in reversed(lines) if b'Generation' in s), b'')
    ratio = next((s for s in reversed(lines) if b'volRatio' in s), b'')
    match = GEN_LINE.fullmatch(gen)
    if not match or not 2 <= int(match[1]) <= 100:
        raise ValueError('No interrupted generation with a previous population in the native MAGUS log')
    try:
        value = float(ratio.split()[-1])
    except (IndexError, ValueError):
        raise ValueError('MAGUS restart needs a logged native volRatio') from None
    if not math.isfinite(value) or value <= 0:
        raise ValueError('Invalid volume ratio in the native checkpoint')
    return int(match[1]), value


def continued(state, old, log, observation, digest):
    if hashlib.sha256(old).hexdigest() != state['files']['log.txt'] or not log.startswith(old):
        raise ValueError('Search did not retain the native parent log prefix')
    added = log[len(old):]
    end = added.rfind(b'Maximum number of generation reached')
    marker = added.find(b'RESTART HERE!')
    matches = [(line, int(m[1])) for line in added.splitlines() if (m := GEN_LINE.fullmatch(line))]
    gen = state['generation']
    if (not matches or marker < 0 or not marker < added.index(matches[0][0]) <= added.rfind(matches[-1][0]) < end
            or matches[-1][1] > 100 or [n for _, n in matches] != list(range(gen, matches[-1][1]+1))
            or observation['path'] != f'results/gen{matches[-1][1]}.traj'):
        raise ValueError('No new native restart and continuous generation receipts')
    for name, sha in state['files'].items():
        if name not in ('log.txt', 'results/best.traj', 'results/good.traj') and digest(name) != sha:
            raise ValueError('Native restart changed completed search history: '+name)
    return {'parent_run':state['parent_run'], 'from_generation':gen, 'last_generation':matches[-1][1],
            'volume_ratio':state['volume_ratio'], 'checkpoint_files':len(state['files']),
            'parent_log_sha256':state['files']['log.txt'], 'new_log_sha256':hashlib.sha256(added).hexdigest()}
