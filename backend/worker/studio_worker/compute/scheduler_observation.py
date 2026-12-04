"""Read-only reconciliation sent to the recorded SSH target as standalone Python."""
import json
import os
from pathlib import Path
import pwd
import re
import stat
import subprocess


def job_number(value):
    return isinstance(value, (str, int)) and re.fullmatch(r'[0-9]+', str(value)) is not None


def read_record(path, *, text=False, limit=65536):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as stream:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return 'invalid', None
            data = stream.read(limit + 1)
        if len(data) > limit:
            return 'invalid', None
        if text:
            return 'read', data.decode()
        value = json.loads(data)
        return ('read', value) if isinstance(value, dict) else ('invalid', None)
    except FileNotFoundError:
        return 'missing', None
    except (OSError, ValueError, RecursionError):
        return 'invalid', None


def receipt(directory, request, *, submission):
    status, value = read_record(directory / ('.submission-receipt.json' if submission else 'exit.json'))
    if value is None:
        return status, None
    if value.get('nonce') != request['nonce'] or value.get('id', None if submission else request['id']) != request['id']:
        return 'foreign', None
    if (submission or 'job_id' in value) and not job_number(value.get('job_id')):
        return 'invalid', None
    if not submission and type(value.get('exit_code')) is not int:
        return 'invalid', None
    return 'verified', value


def queue_output(command, timeout):
    try:
        result = subprocess.run(command, capture_output=True, text=True, errors='replace', timeout=timeout)
        if result.returncode == 0:
            return result.stdout
    except (OSError, subprocess.TimeoutExpired):
        pass
    return None


def queue_rows(request, job_id):
    name = request['name']
    try:
        owner = pwd.getpwuid(os.geteuid()).pw_name
    except KeyError:
        return False, []
    timeout = request['query_timeout']
    if request['scheduler'] == 'lsf':
        selector = ['-l', job_id] if job_id else ['-J', name, '-l']
        output = queue_output(['bjobs', '-a', '-u', owner, *selector], timeout)
        rows = []
        for block in re.split(r'(?=^\s*Job\s*<[0-9]+>)', output or '', flags=re.MULTILINE):
            owner_stop = bool(re.search(r'(?:^|;)\s*TERM_OWNER\s*:', block, re.MULTILINE))
            block = re.sub(r'\n[ \t]+', '', block)
            jid = re.search(r'Job\s*<([0-9]+)>', block)
            label = re.search(r'Job Name\s*<([^>]+)>', block)
            state = re.search(r'Status\s*<([^>]+)>', block)
            if jid and label and state:
                rows.append((jid[1], state[1], label[1], owner_stop))
        return output is not None, rows

    selector = ['-j', job_id] if job_id else ['--name', name]
    def rows(output):
        result = []
        for line in (output or '').splitlines():
            fields = [field.strip() for field in line.split('|')]
            if len(fields) >= 3 and job_number(fields[0]) and fields[1]:
                result.append((fields[0], fields[1].split()[0], fields[2], False))
        return result
    active = queue_output(['squeue', '-h', '-u', owner, *selector, '-o', '%i|%T|%j'], timeout)
    active_rows = rows(active)
    if active_rows:
        return True, active_rows
    history = queue_output(['sacct', '-X', '-n', '-P', '-u', owner, *selector, '--format=JobIDRaw,State,JobName%80'], timeout)
    return history is not None, rows(history)


def observe(request):
    directory = Path(request['root']).expanduser().resolve() / request.get('directory', request['id'])
    evidence = {}
    out = {'job_id': request.get('job_id'), 'reconciliation_evidence': evidence}
    evidence['submission'], submission = receipt(directory, request, submission=True)
    evidence['exit'], exit_record = receipt(directory, request, submission=False)
    pinned = request.get('job_id')
    ids = {pinned} if pinned else set()
    for channel, record in (('submission', submission), ('exit', exit_record)):
        if record and record.get('job_id') is not None:
            job_id = str(record['job_id'])
            ids.add(job_id)
            evidence[channel + '_job_id'] = job_id
    marker_status, nonce = read_record(directory / '.submit-attempt', text=True)
    evidence['attempt'] = ('verified' if nonce == request['nonce'] else 'foreign') if nonce is not None else marker_status
    # With a lost reply, the exact generated name and this attempt's nonce
    # permit discovering the allocation independently of a torn receipt.
    selector = pinned or (None if evidence['attempt'] == 'verified' else next(iter(ids), None))
    available, rows = queue_rows(request, selector) if selector or evidence['attempt'] == 'verified' else (False, [])
    # The allocation can finish while the scheduler query is in flight. Read
    # its last write before committing a queue-only terminal observation.
    if exit_record is None:
        evidence['exit'], exit_record = receipt(directory, request, submission=False)
        if exit_record and exit_record.get('job_id') is not None:
            evidence['exit_job_id'] = str(exit_record['job_id'])
            ids.add(evidence['exit_job_id'])
    matches = {row for row in rows if row[2] == request['name'] and (not selector or row[0] == selector)}
    ids.update(row[0] for row in matches)
    if matches:
        evidence['queue_job_ids'] = sorted({row[0] for row in matches})[:16]
    evidence['queue'] = ('verified' if len(matches) == 1 else 'ambiguous') if matches else (
        'foreign' if rows else 'missing' if available else 'unavailable')
    if len(ids) > 1 or len(matches) > 1:
        evidence['conflict'] = 'job_id_mismatch' if len(ids) > 1 else 'scheduler_state_mismatch'
        evidence['job_ids'] = sorted(ids)[:16]
        return out
    out['job_id'] = next(iter(ids), None)
    if out['job_id'] and not pinned:
        if submission:
            out['job_id_source'] = 'submission_receipt'
        elif matches:
            out['job_id_source'] = 'scheduler_queue'
        else:
            out['job_id_source'] = 'exit_receipt'
    if matches:
        _, state, _, owner_stop = next(iter(matches))
        out.update(scheduler_state=state, identity_verified=True, cancelled_by_owner=state == 'EXIT' and owner_stop)
    if exit_record:
        out['exit'] = exit_record
    for key, filename in (('validation', 'validation.json'), ('execution_check', 'execution-check.json')):
        status, report = read_record(directory / filename, limit=1024 * 1024)
        evidence[key] = status
        if report is not None:
            out[key] = report
    return out
