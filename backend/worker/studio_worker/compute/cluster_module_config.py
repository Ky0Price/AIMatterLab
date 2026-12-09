"""One flat OPES log-cadence setting at the registered GPUMD pin.

This is not a YAML editor or validation of the executable, bias, or run.
See studio-md-workflow/references/gpumd-native-input.json:115–124,133–160.
"""
import re


SCHEMA = 1
NAME = 'GAScfg.yaml'
KIND = 'opes_cv_log_interval'
_HASH = re.compile('[0-9a-f]{64}')
_BASENAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]*')
_KEY = re.compile(r'[ \t]*cv_log_interval[ \t]*:')
_VALUE = re.compile(r'[ \t]*(\+?[0-9]{1,128})[ \t]*(?:#[^\r\n]*)?')


def _cadence(value):
    # Restrict the editable subset to a positive signed-int value; never rely
    # on the native reader clipping an overflow or accepting a numeric prefix.
    return (isinstance(value, str) and re.fullmatch(r'\+?[0-9]{1,128}', value) is not None
            and 0 < int(value) <= 2**31 - 1)


def parse_patch(patch, limit):
    def line(value):
        return type(value) is int and 1 <= value <= limit

    def sha(value):
        return isinstance(value, str) and _HASH.fullmatch(value)

    if (set(patch) != {'kind', 'name', 'sha256', 'run_in', 'line', 'old', 'value'}
            or patch['kind'] != KIND or patch['name'] != NAME or not line(patch['line']) or not sha(patch['sha256'])
            or not _cadence(patch['old']) or not _cadence(patch['value'])):
        raise ValueError('Exact OPES cv_log_interval revision required')
    control = patch['run_in']
    if not isinstance(control, dict) or set(control) != {'line', 'sha256'} or not line(control['line']) or not sha(control['sha256']):
        raise ValueError('Exact original OPES run.in reference required')
    return patch


def opes_line(rows):
    """One actual directive with a following run, not a filename or stage guess."""
    matches = [(line, row) for line, row in enumerate(rows, 1) if row and row[0] == 'OPES']
    if len(matches) != 1:
        raise ValueError('Expected one original OPES directive')
    line, row = matches[0]
    if (len(row) not in (3, 4) or row[2] != NAME or not _BASENAME.fullmatch(row[1]) or
            not row[1].endswith(('.pt', '.pt2')) or len(row) == 4 and not _BASENAME.fullmatch(row[3]) or
            not any(len(words) == 2 and words[0] == 'run' and re.fullmatch(r'\+?[0-9]{1,128}', words[1])
                    and 0 < int(words[1]) <= 2**53 - 1 for words in rows[line:])):
        raise ValueError('Unverified original OPES configuration reference')
    # Another reference to this same file would make the edited scope shared.
    if any(word.replace('\\', '/').rsplit('/', 1)[-1] == NAME
           for i, words in enumerate(rows, 1) for j, word in enumerate(words) if (i, j) != (line, 2)):
        raise ValueError('OPES configuration is referenced more than once')
    return line


def setting(text):
    if re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufeff]|\r(?!\n)', text):
        raise ValueError('Unverified flat GAScfg text')
    offset = 0
    found = None
    for line, raw in enumerate(text.split('\n'), 1):
        key = _KEY.match(raw)
        if key:
            if found is not None:
                raise ValueError('Expected one existing cv_log_interval key')
            found = (line, offset, _VALUE.fullmatch(raw.rstrip('\r'), key.end()))
        offset += len(raw) + 1
    if found is None:
        raise ValueError('Expected one existing cv_log_interval key')
    line, offset, match = found
    if not match or not _cadence(match[1]):
        raise ValueError('Expected a positive integer cv_log_interval')
    return line, match[1], offset + match.start(1), offset + match.end(1)


def patch_text(text, patch):
    line, old, start, end = setting(text)
    if (line, old) != (patch['line'], patch['old']):
        raise ValueError('Original cv_log_interval line or value changed')
    if int(patch['value']) == int(old):
        raise ValueError('An actual cv_log_interval change is required')
    return text[:start] + patch['value'] + text[end:]
