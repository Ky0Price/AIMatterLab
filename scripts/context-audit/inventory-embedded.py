import argparse
import csv
import io
import json
import re
import runpy
from collections import Counter, defaultdict
from pathlib import Path


INVENTORY = runpy.run_path(str(Path(__file__).with_name('inventory.py')))
AUDIT = INVENTORY['AUDIT']
MAP = 'agent/skills/scientific-skill-map.json'
BUILTIN = 'agent/builtin-skills/'
SOURCE_FIELDS = {'source_receipt', 'tutorials', 'source_fallback', 'packaged_source_fallback', 'copyright', 'language_scope'}
STRUCTURAL_KEYS = {'$schema', '$ref', 'const', 'enum', 'type', 'required', 'additionalProperties', 'url', 'urls', 'sha256',
                   'observed_commit', 'observed_at', 'retrieved_at', 'observed_on', 'commit', 'revision', 'source_id',
                   'software', 'engine', 'contract', 'aimlab_tool_id', 'path', 'paths', 'title'}
NON_PROSE = re.compile(r'^(?:https?://\S+|[a-f0-9]{32,}|\d{4}-\d{2}-\d{2}\S*|[\w./:+*?()\[\]$=%-]+)$', re.I)
PROSE = re.compile(r'[\u3400-\u9fff]{4}|[A-Za-z]+(?:[\s-]+[A-Za-z]+){2}')
CONTRACT_FACT = re.compile(r'\b(?:returns?|accepts?|recogniz\w+|key|schema|enum|format|syntax|default|command)\b|'
                           r'返回|接受|键|字段|默认值|语法|命令', re.I)
MATERIALS_PROJECT = 'agent/builtin-skills/studio-data-workflow/references/materials-project.json'
ASE = 'agent/builtin-skills/studio-data-workflow/references/ase.json'
VIEWER = 'agent/builtin-skills/studio-data-workflow/references/studio-viewer.json'
NEB = 'agent/builtin-skills/studio-neb-workflow/references/neb.json'


def leaves(value, parts=()):
    if isinstance(value, dict):
        for key, item in value.items():
            yield from leaves(item, (*parts, key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from leaves(item, (*parts, str(index)))
    elif isinstance(value, str):
        yield parts, value


def pointer(parts):
    return ''.join('/' + part.replace('~', '~0').replace('/', '~1') for part in parts)


def prose(parts, value):
    if not value.strip() or parts[-1] in STRUCTURAL_KEYS or NON_PROSE.fullmatch(value.strip()):
        return False
    if any(part in {'enum', 'const', 'required', 'line_ranges'} for part in parts[:-1]):
        return False
    return bool(PROSE.search(value))


def delivery_routes(scientific_map):
    skills = {item['id']: item for item in scientific_map['skills']}
    references = defaultdict(list)
    for route in scientific_map['functions']:
        external = sorted({skills[skill]['source'] for skill in route['skills']} - {'studio'})
        conditions = []
        if route['phase'] in {'installation', 'setup', 'toolchain'}:
            conditions.append('trusted-setup-or-repair-grant')
        if external:
            conditions.append('sharing-and-source:' + '+'.join(external))
        if external and route.get('ordinary_bundled_fallback'):
            conditions.append('bundled-only-ordinary-fallback')
        for skill_id, docs in route.get('reference_files', {}).items():
            skill = skills[skill_id]
            if skill['source'] == 'studio':
                for name in docs:
                    if name.endswith('.json'):
                        path = BUILTIN + skill['folder'] + '/' + name
                        references[path].append((route['id'], ','.join(conditions) or 'ordinary-read'))
    return references


def file_owner_hints(document, path, blobs):
    source_hints = []
    for row in document.get('source_receipt', {}).get('local_files', []):
        ref = row.get('path', '')
        if row.get('source_id') == 'studio-worker':
            ref = 'backend/worker/' + ref
        if ref in blobs:
            source_hints.append(ref)
    return ' | '.join(dict.fromkeys(source_hints)) or (path + '#/source_receipt' if 'source_receipt' in document else '')


def recommend(path, parts, clause, commands, route_ids, blobs, hint):
    location = pointer(parts)
    if parts[0] in SOURCE_FIELDS:
        return 'not-applicable', 'context-only', 'source-reference', hint, '来源、教程、版本或许可说明随同正文返回'
    if path == MATERIALS_PROJECT:
        owner = 'backend/main/tools/materials-project.mjs'
        if location == '/rules/en/0':
            return 'restates', 'source-checked', 'guidance', owner + '#L55-L56', '精确查询和导入参数均由实际工具 schema 声明'
        if location == '/rules/en/1':
            return 'restates', 'source-checked', 'guidance', owner + '#L29-L34', '读取加密密钥、环境变量与缺失提示由服务实现'
        if location == '/rules/zh-CN/0':
            return 'restates', 'source-checked', 'guidance', owner + '#L29-L34 | ' + owner + '#L55-L58', '双语说明中的搜索、导入、授权与密钥使用对应接口'
        if location in {'/rules/en/2', '/rules/zh-CN/1'}:
            return 'judgment', 'candidate-unverified', 'guidance', owner + '#L55-L56', '结构来源可记录，科学适用性要看实际结构、势模型和目标'
    if path == ASE and location in {'/rules/en/0', '/rules/zh-CN/2'}:
        return 'restates', 'source-checked', 'guidance', 'backend/worker/studio_worker/tools/structure_tools.py#L19-L47', 'ASE 可用结构输入、回读和真实哈希由作者工具的实现提供'
    if path == VIEWER and location in {'/rules/en/1', '/rules/zh-CN/1'}:
        if re.search(r'frame.{0,14}(zero|0)|zero-based integer|换选文件时从第 0 帧|从 0 开始的整数帧号', clause, re.I):
            return 'restates', 'source-checked', 'guidance', 'frontend/features/runs/RunDetail.tsx#L76 | frontend/features/runs/RunDetail.tsx#L219 | frontend/features/runs/RunDetail.tsx#L379', '实际运行详情校验非负整数，点击相应扩展名预览，另选文件时重置帧'
    if path == NEB:
        if location in {'/rules/en/1', '/rules/zh-CN/1'} and 'neb_run fire' in clause:
            return 'restates', 'source-checked', 'guidance', 'backend/worker/studio_worker/tools/neb_checks.py#L25-L33', 'NEB 入口检查唯一一条 FIRE、正的有限容差和正整数步数'
        if location in {'/rules/en/4', '/rules/zh-CN/4'}:
            return 'restates', 'source-checked', 'guidance', MAP + '#L652', '科学函数映射给出 PyDyn NEB 的 planning-only 状态'
    if parts[0] == 'display_policy' and parts[-1] in {'basic', 'details'}:
        return 'judgment', 'candidate-unverified', 'guidance', 'agent/context/interaction-mode.mjs', '展示顺序和重要性取决于当前用户的科学任务'
    category, owner, basis = INVENTORY['triage'](path, clause, commands, route_ids, blobs)
    if parts[0] in {'interface_authority', 'authority'} and re.search(r'take precedence|source.{0,10}authority|优先|public documentation', clause, re.I):
        category, basis = 'judgment', '当前注册源码、真实目标回执及文档适用性要按具体任务匹配'
    if category == 'unknown' and CONTRACT_FACT.search(clause):
        category, basis = 'restates', '字段、语法或默认值待与对应版本的接口合同对照，当前仅有来源入口'
    if category == 'unknown':
        category, basis = 'judgment', '语义、科学适用条件或说明范围仍需逐条核对'
    return category, 'candidate-unverified', 'guidance', owner or hint, basis


def embedded_rows():
    blobs = INVENTORY['tree']()
    paths = {path for path in blobs if path.startswith(BUILTIN) and path.endswith('.json')}
    texts = INVENTORY['read_blobs'](paths | {MAP, 'package.json'}, blobs)
    scientific_map = json.loads(texts[MAP])
    routes = delivery_routes(scientific_map)
    if paths != routes.keys():
        raise ValueError(f'JSON reference/map coverage differs: {paths ^ routes.keys()}')
    route_ids = {row['id'] for row in scientific_map['functions']}
    commands = json.loads(texts['package.json'])['scripts']
    yield ('path', 'json_pointer', 'field_bytes_utf8', 'clause', 'clause_bytes_utf8', 'document_id', 'focused_function_ids',
           'route_conditions', 'class', 'status', 'use', 'source_excerpt', 'owner_hint', 'basis')
    for path in sorted(paths):
        document = json.loads(texts[path])
        hint = file_owner_hints(document, path, blobs)
        functions = ', '.join(function for function, _ in routes[path])
        conditions = ' | '.join(function + ' ' + condition for function, condition in routes[path])
        for parts, value in leaves(document):
            if prose(parts, value):
                field_size = len(value.encode())
                for index, clause in enumerate(INVENTORY['sentences'](value.splitlines()), 1):
                    category, status, use, owner, basis = recommend(path, parts, clause, commands, route_ids, blobs, hint)
                    yield (path, pointer(parts), field_size, index, len(clause.encode()), path.removeprefix(BUILTIN), functions,
                           conditions, category, status, use, clause, owner, basis)


def main():
    parser = argparse.ArgumentParser(description='Index prose returned by focused reads of bundled JSON references')
    parser.add_argument('--output', type=Path, default=AUDIT / 'inventory-embedded.tsv')
    parser.add_argument('--check', action='store_true', help='compare the generated embedded prose table without writing it')
    args = parser.parse_args()
    rows = list(embedded_rows())
    output = io.StringIO(newline='')
    csv.writer(output, delimiter='\t', lineterminator='\n').writerows(rows)
    data = output.getvalue().encode()
    if args.check:
        if args.output.read_bytes() != data:
            raise SystemExit('embedded prose inventory differs')
    else:
        args.output.write_bytes(data)
    fields = {(row[0], row[1]): row[2] for row in rows[1:]}
    print(json.dumps({'files': len({row[0] for row in rows[1:]}), 'prose_fields': len(fields),
                      'prose_field_bytes_utf8': sum(fields.values()), 'clauses': Counter(row[9] for row in rows[1:])}, sort_keys=True))


if __name__ == '__main__':
    main()
