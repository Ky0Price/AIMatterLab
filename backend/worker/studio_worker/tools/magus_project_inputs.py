"""Resolve a portable list of MAGUS project files. No extraction, engine imports or execution."""
import json
import re

from studio_worker.infrastructure.util import contained, stable_file_snapshot

SCHEMA = 'aimatterlab-magus-inputs-v1'
MAX_FILES = 128
NAME_PART = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.+\-]{0,99}')


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate key in MAGUS input manifest: ' + key)
        result[key] = value
    return result


def relative(value, *, dest=False):
    if not isinstance(value, str) or not 0 < len(value) <= 240 or '\\' in value or ':' in value:
        raise ValueError('Use portable project-relative paths in the input manifest')
    parts = value.split('/')
    if any(p in ('', '.', '..') or any(ord(c) < 32 or ord(c) == 127 for c in p) for p in parts):
        raise ValueError('Input manifest paths must be relative to their directory, without traversal')
    if dest and not all(NAME_PART.fullmatch(p) for p in parts):
        raise ValueError('Invalid native run filename: ' + value)
    return value


def parse(raw):
    doc = json.loads(raw.decode('utf-8-sig'), object_pairs_hook=unique)
    if not isinstance(doc, dict) or set(doc) != {'schema', 'files'} or doc['schema'] != SCHEMA:
        raise ValueError('Expected a versioned MAGUS project input manifest with schema and files only')
    files = doc['files']
    if not isinstance(files, dict) or not 1 <= len(files) <= MAX_FILES:
        raise ValueError('Bind 1–128 project files in the input manifest')
    result = {relative(n, dest=True): relative(src) for n, src in files.items()}
    for n in result:
        if any('/'.join(n.split('/')[:i]) in result for i in range(1, n.count('/') + 1)):
            raise ValueError('A native run file cannot also be a directory: ' + n)
    return result


def load(source, roots, names=None):
    if not isinstance(source, str) or not source.startswith('/') or source.startswith('//') or len(source) > 4096 or any(ord(c)<32 or ord(c)==127 for c in source):
        raise ValueError('Select the absolute manifest path on this project resource')
    manifest = contained(source, roots)
    if not manifest.is_file():
        raise ValueError('MAGUS project manifest is not a regular file')
    info, raw = stable_file_snapshot(manifest, include_bytes=True, max_bytes=128*1024)
    files = parse(raw)
    if names is not None and set(files) != set(names):
        raise ValueError('Manifest filenames differ from this activation: ' + ', '.join(sorted(set(files)^set(names))))
    resolved = {}
    for name, value in files.items():
        p = contained(manifest.parent / value, roots)
        if not p.is_file() or p == manifest:
            raise ValueError('Missing, recursive or non-file manifest input: ' + name)
        resolved[name] = str(p)
    return resolved, {'schema': SCHEMA, 'source': str(manifest), 'sha256': info['sha256'], 'size': info['size'], 'files': files}
