"""Capture the installed MAGUS CLI contract without executing a subcommand.

Run with the pinned checkout's Python. This records advertised interfaces, not
installation of optional backends or successful scientific execution.
"""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import subprocess
from unittest.mock import patch


class ParserCaptured(Exception):
    pass


def collect():
    from magus.entrypoints import main as cli

    root = Path(cli.__file__).resolve().parents[2]
    commit = subprocess.check_output(['git', '-C', str(root), 'rev-parse', 'HEAD'], text=True).strip()
    if subprocess.check_output(['git', '-C', str(root), 'status', '--porcelain'], text=True).strip():
        raise ValueError('Capture interfaces from an unmodified MAGUS checkout')
    captured = []

    def capture(parser, *args, **kwargs):
        captured.append(parser)
        raise ParserCaptured

    with patch.object(argparse.ArgumentParser, 'parse_args', capture):
        try:
            cli.parse_args()
        except ParserCaptured:
            pass
    parser, = captured
    sub, = [item for item in parser._actions if isinstance(item, argparse._SubParsersAction)]

    def arguments(owner):
        return [dict(dest=a.dest, flags=a.option_strings, action=type(a).__name__,
                     required=a.required, nargs=a.nargs, default=a.default,
                     type=getattr(a.type, '__name__', None), choices=a.choices, help=a.help)
                for a in owner._actions if a is not sub and a.dest != 'help']

    file = root / 'magus/calculators/__init__.py'
    registries = {node.targets[0].id: ast.literal_eval(node.value) for node in ast.parse(file.read_text(encoding='utf-8')).body
                  if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
                  and node.targets[0].id in ('CALCULATOR_MODULES', 'CALCULATOR_CONNECT_MODULES')}
    sources = [Path(cli.__file__).resolve(), file, root/'magus/entrypoints/mutate.py',
               root/'magus/reconstruct/entrypoints.py', root/'magus/host_guest_config.py']
    return dict(schema_version=1, source_commit=commit,
                source_sha256={p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in sources},
                global_arguments=arguments(parser), commands={name: arguments(p) for name, p in sub.choices.items()},
                calculators=registries['CALCULATOR_MODULES'], connectors=registries['CALCULATOR_CONNECT_MODULES'])


if __name__ == '__main__':
    opt = argparse.ArgumentParser(description=__doc__)
    opt.add_argument('--output', type=Path, required=True)
    opt.add_argument('--check', action='store_true')
    args = opt.parse_args()
    inventory = collect()
    text = json.dumps(inventory, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + '\n'
    if args.check:
        if not args.output.exists() or json.loads(args.output.read_bytes()) != inventory:
            raise SystemExit('Stored MAGUS interface inventory differs from the selected checkout')
    else:
        with args.output.open('x', encoding='utf-8', newline='\n') as stream:
            stream.write(text)
    print(json.dumps(dict(commit=inventory['source_commit'], commands=list(inventory['commands']),
                          calculator_names=len(inventory['calculators']), connectors=list(inventory['connectors']))))
