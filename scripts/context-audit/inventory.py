import argparse
import csv
import hashlib
import io
import json
import re
import subprocess
from collections import Counter, defaultdict
from pathlib import Path, PurePosixPath
from posixpath import normpath


ROOT = Path(__file__).resolve().parents[2]
BASELINE = 'decd6092ff8d05d836df5188bb899d923da083d0'
AUDIT = ROOT / 'docs' / 'context-audit'
EVIDENCE = (Path(__file__).with_name('inventory-evidence.tsv'), Path(__file__).with_name('inventory-product.tsv'))
SEMANTIC_REVIEW = Path(__file__).with_name('semantic-review.jsonl')
TEXT_DOCS = {'.md', '.mdx', '.adoc', '.rst', '.txt'}
SPECIAL = {
    'AGENTS.md': ('development-rule', '开发会话入口'),
    'agent/context/AGENTS.md': ('runtime-rule', 'agent/context/agent-settings.mjs#L21'),
    'docs/development/README.md': ('development-rule', 'AGENTS.md'),
    'docs/development/windows-update-release.md': ('development-runbook', 'AGENTS.md'),
    'docs/software-specification.md': ('product-specification', 'AGENTS.md'),
    'INSTALL_AGENT.md': ('optional-install-prompt', 'README.md'),
    'installation/workspace-guide.md': ('workspace-template', 'build/workspace-installer.nsh#L212-L214'),
    'developer/README.md': ('developer-guide', 'AGENTS.md'),
    'tests/README.md': ('development-runbook', 'docs/development/README.md'),
    'agent/context/user-interface-guide.json': ('generated-reference', 'scripts/fsm/user-interface-guide.mjs'),
    'developer/frontend-state-machine.html': ('generated-reference', 'scripts/fsm/build-canvas.mjs'),
    'agent/skills/scientific-skill-map.json': ('routing-with-prose', 'agent/skills/scientific-skill-router.mjs'),
}
PROMPT_SOURCE = {
    'agent/context/agent-settings.mjs': r'STUDIO_INSTRUCTIONS|Local workspace AGENTS\.md|CHAT_INSTRUCTIONS|ITERATION_INSTRUCTIONS',
    'agent/context/interaction-mode.mjs': r'^\s*(?:[\'"`]|const (?:current|boundary|progress)=|chat:|terminal:|return )',
    'agent/context/private-task-context.mjs': r'text:|\breturn [\'"`]',
    'agent/context/source-context.mjs': r'Sources|Before defining',
    'agent/context/task-turn-context.mjs': r'text:|Instructions|Guidance|Do not|Only |const mode=|const scienceMode=|Preserve|Report each|When planning',
    'agent/context/user-interface-guide.mjs': r'^\s+description:',
    'agent/providers/dsh-policy.mjs': r'systemPrompt\.section|const instructions=',
    'agent/sessions/conversation-title-reviews.mjs': r'Prompt|currentName|titleReviewPrefix|Summarize the conversation|description:',
    'agent/sessions/resource-routing.mjs': r'^\s+[\'"`]|\bcontext\b',
    'agent/sessions/scientific-turn.mjs': r'text:|Instructions|Guidance',
    'agent/sessions/terminal-turn.mjs': r'text:|\breturn [\'"`]|const selected=',
    'agent/sessions/turn-input-manifest.mjs': r'text:|[Pp]rompt|[Ii]nstructions',
    'agent/sessions/workflow-context.mjs': r'text:|\breturn [\'"`]',
    'agent/skills/project-skills.mjs': r'const PROJECT_GUIDE',
    'agent/skills/scientific-skill-router.mjs': r'focused_read:|\bThis route\b',
    'agent/skills/scientific-skills.mjs': r'\bdescription:',
    'agent/skills/selected-managed-guidance.mjs': r'const text=|Read another supporting document',
    'agent/tools/tool-failure.mjs': r'^\s*\[\x27',
    'backend/main/compute/ssh-service-environment-guide.mjs': r'guide:|instruction|Use |Do not',
    'desktop/platform/codex-isolation.mjs': r'^const PUBLIC_INSTRUCTIONS=',
    'desktop/platform/provider-runtime.mjs': r'append-system-prompt|SYSTEM\.md',
    'scripts/localize-skill.mjs': r'const skill=',
}
MACHINE_RULES = {
    '.gitattributes', '.gitignore', '.gitlab-ci.yml', 'package.json', 'pnpm-workspace.yaml',
    'tsconfig.json', 'vite.config.ts', 'backend/worker/pyproject.toml', 'installation/manifest.json',
    'installation/tool-sources.json', 'backend/worker/studio_worker/engine_contracts.json',
    'backend/worker/studio_worker/tool_package.schema.json', 'desktop/platform/codex-model-ceiling.mjs',
    'scripts/check-bundled-guidance.mjs', 'scripts/check-doc-links.mjs', 'scripts/check-skill-contracts.mjs',
    'build/workspace-installer.nsh', 'installation/config.example.json',
}
SKILLS = {
    'agent/builtin-skills/': 'agent/skills/scientific-skill-router.mjs',
    'developer/skills/': 'scripts/package-developer-kit.py',
    'docs/development/skills/': 'AGENTS.md',
}
LOCAL_SKILL_ROOT = '.agents/skills/'
LOCAL_REVIEW_DIGESTS = {
    '.agents/skills/dev-orchestrator/SKILL.md': 'abede2c934a2fcd356656a2dbc1fa5f9ce8e45a003581bf702b36af9e9d90aaa',
    '.agents/skills/drift-auditor/SKILL.md': '9237219a1620ed5ddd62d970c37a9cbdcc631942cbebdcd1337c3a52b217a852',
    '.agents/skills/spec-architect/SKILL.md': '5d2c0cf7f77a984691256cd66787193586d9870e1c2404913385dd62703c6ef7',
    '.agents/skills/spec-architect/references/local-development-policy.md': 'd2e0b30624fdd17f5d229b9b40b7b510883affea5e938519914f2eeb1ae7ff1b',
    '.git/info/exclude': '036e8e518edf1b29c2e5ddd83992746c04afd62d7cca9a0504350e768b03df33',
}
ARCHIVE = ('docs/releases/', 'docs/iterations/', 'docs/development/implicit-invariants/')
ARCHIVE_EXACT = {
    'CHANGELOG.md', 'docs/v1.0.md', 'docs/aimlab-tools-validation-log.md', 'docs/audit-20261017.md',
    'docs/development/frontend-button-review-20261201.md',
    'docs/development/historical-bug-property-coverage.md', 'docs/development/software-spec-invariants.md',
}
CLASSES = {'restates', 'mechanizable', 'judgment'}
INDEX_ONLY = {'generated-reference', 'machine-rule', 'skill-artifact', 'document-artifact',
              'history-or-evidence', 'test-fixture'}
PRESERVE = re.compile(r'`[^`\n]+`|https?://\S+|\b(?:e\.g\.|i\.e\.|etc\.)')
SENTENCE = re.compile(r'(?<=[。！？；])\s*|(?<=[.!?;])\s+(?=[A-Za-z`“「])')
JUDGMENT = re.compile(
    r'\b(?:meaning|prefer|intent|interpret|when appropriate|decide|clarify|ambig\w*|trade.off|compare|choose|'
    r'investigat\w*|useful|agree|depends on|applicab\w*|scientific judgment|when needed|current goal|consent|'
    r'user.s language|diagnose|derive|current delegation)\b|选择|判断|用户意图|权衡|必要时|优先|按需|审阅|科学判据|权利|证据.*适用', re.I)
MECHANIZABLE = re.compile(
    r'\b(?:must|never|required|reject|only|ensure|validate|assert|verify|schema|permit|guard|tests?|cannot|'
    r'return|report|format|exact|bind|record|read back|idempotenc\w*|same input|append|build|submit|run|'
    r'reconcile|save|check|outputs?|counts?|block|prevent)\b|不得|必须|禁止|校验|测试|断言|验证|确认|权限|'
    r'检查|拒绝|仅|要求|返回|保留|报告|版本|产物|记录|运行|创建|绑定|保存|写入|提交|读取|显示|匹配|字段', re.I)
DIRECTIVE = re.compile(
    r'^(?:use|do|never|keep|reuse|select|follow|avoid|list|retain|preserve|check|report|prefer|record|read|'
    r'verify|inspect|match|write|save|mark|collect|derive|label|build|add|continue|obtain|ask|honor|run|fetch|'
    r'supply|confirm|map|translate|start|treat|stop|choose|only|show|consider|distinguish|explain|set|apply|'
    r'review|give|present|resolve|document|support|define|prepare|first|before|avoid|complete|respect)\b|'
    r'^(?:请|用|按|须|需|采用|选择|读取|使用|优先|保持|记录|禁止|不应|不要|保留|核对|查看|测试|验证|检查|确认|运行|先|再|将)|'
    r'\b(?:must|should|requires|never)\b|须|不得|应当|必须|只能|仅可', re.I)
QUOTED_SOURCE = re.compile(r'''(['"])((?:\\.|(?!\1)[^\\])*)\1''')
TABLE_RULE = re.compile(r'^\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|$')
LINK = re.compile(r'\[[^\]]+\]\(([^)\s]+)\)')
FENCED_AGENT_QUOTE = {('docs/one-prompt-install.md', 5)}
LITERAL_OWNERS = {
    'acquire_compute_resource': 'contracts/agent/managed-compute-capabilities.mjs',
    'list_compute_resources': 'contracts/agent/managed-compute-capabilities.mjs',
    'run_compute_command': 'contracts/agent/managed-compute-capabilities.mjs',
    'prepare_compute_run': 'contracts/agent/managed-compute-capabilities.mjs',
    'target_selected': 'backend/main/compute/managed-compute-resources.mjs#L673',
    'describe_engine': 'contracts/tools/engine-contracts.json',
    'lookup_user_interface_guide': 'agent/context/user-interface-guide.mjs#L13-L24',
    'version_status': 'agent/context/user-interface-guide.mjs#L246-L250',
    'no_match': 'agent/context/user-interface-guide.mjs#L246-L250',
    'propose_custom_cv': 'backend/main/workspace/task-custom-cv.mjs#L36',
    'render_pygas_workflow': 'backend/main/workspace/task-pygas.mjs#L111',
    'present_task': 'contracts/workflows/task-draft.schema.json',
    'missing_fields': 'contracts/workflows/task-draft.schema.json',
    'project_skill_catalog': 'agent/skills/project-skills.mjs#L339-L341',
    'read_project_skill': 'agent/skills/project-skills.mjs',
    'scientific_skill_catalog': 'agent/skills/scientific-skills.mjs#L43-L44',
    'read_scientific_skill': 'agent/skills/scientific-skills.mjs#L43-L44',
    'document_id': 'agent/skills/scientific-skills.mjs#L43-L44',
}


def git(*args, data=None):
    return subprocess.check_output(['git', *args], cwd=ROOT, input=data)


def tree():
    result = {}
    for entry in git('ls-tree', '-rlz', BASELINE).split(b'\0'):
        if not entry:
            continue
        header, path = entry.split(b'\t', 1)
        _, kind, oid, size = header.decode().split()
        if kind == 'blob':
            result[path.decode()] = (oid, int(size))
    return result


def role(path):
    suffix = PurePosixPath(path).suffix.lower()
    if path in SPECIAL:
        return SPECIAL[path]
    if path in PROMPT_SOURCE:
        return 'prompt-bearing-source', path
    for prefix, consumer in SKILLS.items():
        if path.startswith(prefix):
            return ('skill-prose' if suffix in TEXT_DOCS else 'skill-artifact'), consumer
    if (path in MACHINE_RULES or path.startswith('.github/') or
            re.search(r'(?:^|/)(?:AGENTS(?:\.override)?\.md|\.gitignore|\.gitattributes|CLAUDE\.md|GEMINI\.md|\.editorconfig)$', path) or
            path.startswith(('contracts/', 'installation/')) and suffix in {'.json', '.yaml', '.yml', '.toml'}):
        return 'machine-rule', path
    if (path.startswith(ARCHIVE) or path in ARCHIVE_EXACT or
            path.startswith('docs/development/') and re.search(r'0\.[12]\.|20\d{6}|/pr\d', path)):
        return 'history-or-evidence', '该报告或版本的原始记录'
    if path.startswith(('docs/', 'developer/')) and suffix in {'.html', '.svg', '.png', '.ico', '.zip', '.pdf'}:
        return 'document-artifact', '相邻文档或生成入口'
    if path.startswith(('backend/worker/tests/', 'tests/fixtures/')) and suffix in TEXT_DOCS:
        return 'test-fixture', '引用该夹具的测试'
    if suffix in TEXT_DOCS:
        return 'reference-doc', '正文或链接'
    return None


def read_blobs(paths, blobs):
    wanted = sorted(paths)
    header_input = ''.join(f'{blobs[path][0]}\n' for path in wanted).encode()
    stream = io.BytesIO(git('cat-file', '--batch', data=header_input))
    result = {}
    for path in wanted:
        expected_oid, expected_size = blobs[path]
        oid, kind, size = stream.readline().decode().split()
        if (oid, kind, int(size)) != (expected_oid, 'blob', expected_size):
            raise ValueError(f'different blob for {path}')
        result[path] = stream.read(expected_size).decode('utf-8-sig')
        if stream.read(1) != b'\n':
            raise ValueError(f'missing record delimiter for {path}')
    return result


def local_rules():
    exclude = Path(git('rev-parse', '--git-path', 'info/exclude').decode().strip())
    if not exclude.is_absolute():
        exclude = ROOT / exclude
    candidates = {'.git/info/exclude': exclude}
    for file in (ROOT / LOCAL_SKILL_ROOT).glob('**/*.md'):
        if any(parent.is_symlink() for parent in file.parents if parent.is_relative_to(ROOT)):
            continue
        candidates[file.relative_to(ROOT).as_posix()] = file
    result = {}
    for name, file in candidates.items():
        if file.is_file() and not file.is_symlink():
            content = file.read_bytes()
            result[name] = (content, hashlib.sha256(content).hexdigest())
    return result


def review_rows():
    reviewed = []
    for file in EVIDENCE:
        if file.is_file():
            with file.open(encoding='utf-8-sig', newline='') as reader:
                reviewed.extend(csv.DictReader(reader, delimiter='\t'))
    return reviewed


def semantic_categories():
    if not SEMANTIC_REVIEW.is_file():
        return {}
    categories = {}
    with SEMANTIC_REVIEW.open(encoding='utf-8-sig') as source:
        for number, line in enumerate(source, 1):
            if not line.strip():
                continue
            row = json.loads(line)
            if (not isinstance(row, dict) or row.keys() != {'path', 'excerptSha256', 'class'} or
                    not isinstance(row['path'], str) or not isinstance(row['excerptSha256'], str) or
                    not re.fullmatch(r'[0-9a-f]{64}', row['excerptSha256']) or
                    not isinstance(row['class'], str) or row['class'] not in CLASSES | {'non-claim'}):
                raise ValueError(f'invalid semantic classification at line {number}')
            key = row['path'], row['excerptSha256']
            if categories.setdefault(key, row['class']) != row['class']:
                raise ValueError(f'conflicting semantic classifications at line {number}')
    return categories


def checked_review(reviewed, blobs, bodies, local):
    result = defaultdict(dict)
    for row in reviewed:
        path = row['path']
        if path.startswith(('.agents/', '.git/')):
            if path not in local or local[path][1] != LOCAL_REVIEW_DIGESTS.get(path):
                continue
        start, _, end = row['lines'].partition('-')
        start, end = int(start), int(end or start)
        if not 1 <= start <= end <= len(bodies.get(path, '').splitlines()):
            raise ValueError(f'missing source lines: {path}:{row["lines"]}')
        triage_flag = row.get('static_triage') or 'true'
        if (row['class'] not in CLASSES or triage_flag not in {'true', 'false'} or
                any(not row.get(field) for field in ('path', 'lines', 'class', 'claim', 'owner', 'basis'))):
            raise ValueError(f'invalid reviewed classification: {row}')
        for ref in row['owner'].split(' | '):
            match = re.fullmatch(r'([^#]+)(?:#L(\d+)(?:-L(\d+))?)?', ref)
            if not match or match[1] not in (blobs.keys() | local.keys()):
                raise ValueError(f'missing owner: {ref}')
            if match[2] and match[1] in bodies:
                if int(match[3] or match[2]) > len(bodies[match[1]].splitlines()):
                    raise ValueError(f'owner range outside file: {ref}')
        entry = (start, end, row['class'], row['claim'], row['owner'], row['basis'])
        result[path][entry] = result[path].get(entry, True) and triage_flag == 'true'
    return result


def prose_spans(body):
    """Locate paragraphs, list items, data rows and fenced examples, preserving roles."""
    start = None
    heading = ''
    fence = None
    frontmatter = False
    lines = [*body.splitlines(), '']
    for number, line in enumerate(lines, 1):
        stripped = line.strip()
        if number == 1 and stripped == '---':
            frontmatter = True
            continue
        if frontmatter:
            frontmatter = stripped != '---'
            continue
        fence_match = re.match(r'(`{3,}|~{3,})', stripped)
        heading_match = re.fullmatch(r'#{1,6}\s+(.+)', stripped)
        new_item = re.match(r'(?:[-*+]|\d+[.)])\s|\|', stripped)
        if start is not None and (not stripped or new_item or heading_match or fence_match):
            yield start, number - 1, heading, 'paragraph'
            start = None
        if fence_match:
            marker = fence_match[1]
            if fence is None:
                fence = marker, number
            elif marker[0] == fence[0][0] and len(marker) >= len(fence[0]) and stripped == marker:
                yield fence[1], number, heading, 'fence'
                fence = None
            continue
        if fence or not stripped or re.fullmatch(r'[ |:\-]+', stripped):
            continue
        if heading_match:
            heading = heading_match[1]
            continue
        if stripped.startswith('|'):
            if not TABLE_RULE.fullmatch(lines[number].strip()):
                yield number, number, heading, 'table-row'
        elif start is None:
            start = number
    if fence:
        yield fence[1], len(lines) - 1, heading, 'fence'


def anchors(path, kind, body):
    if kind == 'routing-with-prose':
        expression, label = r'^\s*"adaptation"\s*:', '路由 adaptation'
    elif kind == 'prompt-bearing-source':
        expression, label = PROMPT_SOURCE[path], '提示语或拼装入口候选'
    elif kind == 'local-ignore-rule':
        expression, label = r'^[^#\s]', '有效排除项'
    else:
        yield from prose_spans(body)
        return
    for number, line in enumerate(body.splitlines(), 1):
        if re.search(expression, line):
            yield number, number, label, 'source'


def sentences(lines):
    text = ' '.join(line.strip() for line in lines).strip()
    text = re.sub(r'^\|\s*|\s*\|$', '', text)
    protected = PRESERVE.sub(lambda match: '¤' * len(match[0]), text)
    ends = [match.end() for match in SENTENCE.finditer(protected)]
    for start, end in zip([0, *ends], [*ends, len(text)]):
        result = text[start:end].strip()
        if result and not re.fullmatch(r'\d+[.)]', result):
            yield result


def triage(path, clause, commands, routes, blobs):
    code_owner = ''
    if match := re.search(r'`(?:pnpm run|npm run) ([\w:-]+)`', clause):
        if match[1] in commands:
            code_owner = 'package.json'
    for literal in re.findall(r'[A-Za-z_][\w.:-]*', clause):
        if literal.rstrip('.') in routes:
            code_owner = 'agent/skills/scientific-skill-map.json'
            break
        if literal.rstrip('.') in LITERAL_OWNERS:
            code_owner = LITERAL_OWNERS[literal.rstrip('.')]
            break
    if JUDGMENT.search(clause):
        return 'judgment', code_owner, '词法初筛识别意图、证据适用性或取舍'
    if code_owner:
        return 'restates', code_owner, '命中实际命令、路由或工具字段；完整语义待核对'
    for ref in LINK.findall(clause):
        link_path = normpath(str(PurePosixPath(path).parent / ref.split('#', 1)[0]))
        if link_path in blobs and not code_owner:
            code_owner = link_path
    if MECHANIZABLE.search(clause):
        return 'mechanizable', code_owner, '词法初筛识别约束、动作、读回或测试；完整契约待核对'
    if DIRECTIVE.search(strip_prose_prefix(clause)):
        return 'judgment', code_owner, '指令未指向可验证的状态或契约，暂按情境性动作复核'
    return 'unknown', '', '未从文字可靠识别三类中的任何一类'


def strip_prose_prefix(clause):
    return re.sub(r'^(?:\s*[>+*-]\s*|\d+[.)]\s*)+', '', clause).strip('* ')


def use_of(path, kind, clause, structure):
    unmarked = strip_prose_prefix(clause)
    if re.fullmatch(r'(?:\s*\|?\s*\[[^\]]+\]\([^)]+\)[ ·、，,]*)+', unmarked):
        return 'navigation'
    if structure == 'table-row' and len(unmarked) <= 35 and '|' not in unmarked and not DIRECTIVE.search(unmarked):
        return 'fragment-of-table'
    if kind == 'product-specification':
        return 'product-commitment'
    if kind == 'optional-install-prompt':
        return 'opt-in-install-instruction'
    if kind == 'runtime-rule':
        return 'agent-guidance'
    if DIRECTIVE.search(unmarked):
        if kind == 'workspace-template':
            return 'workspace-template-instruction'
        if kind in {'routing-with-prose', 'prompt-bearing-source'} or path.startswith('agent/builtin-skills/'):
            return 'agent-guidance'
        return 'developer-or-operator-instruction'
    if kind in {'development-rule', 'development-runbook'}:
        return 'development-policy'
    if path.startswith('agent/builtin-skills/') or kind in {'routing-with-prose', 'prompt-bearing-source'}:
        return 'agent-reference-claim'
    return 'reference-claim'


def claim_rows(path, kind, body, reviewed, commands, routes, blobs):
    lines = body.splitlines()
    local = path.startswith(('.agents/', '.git/'))
    for low, high, category, claim, owner, basis in sorted(reviewed):
        excerpt = '' if local else ' '.join(line.strip() for line in lines[low - 1:high])
        yield (low, high, category, 'source-checked', 'reviewed-claim', claim, excerpt, owner, basis)
    if kind in INDEX_ONLY or local:
        return
    reviewed_lines = defaultdict(set)
    for (low, high, category, _, owner, _), static_triage in reviewed.items():
        if static_triage:
            for line in range(low, high + 1):
                reviewed_lines[line].add((category, owner))
    for low, high, heading, structure in anchors(path, kind, body):
        relevant = {entry for line in range(low, high + 1) for entry in reviewed_lines.get(line, ())}
        source = lines[low - 1:high]
        fenced_quote = (path, low) in FENCED_AGENT_QUOTE
        if structure == 'fence':
            if fenced_quote:
                source = source[1:-1]
            else:
                example = next((line.strip()[:180] for line in source[1:-1] if line.strip()), '')
                yield (low, high, 'not-applicable', 'context-only', 'fenced-example', heading or '示例', example, '', '围栏内容为示例、代码、引用或数据；完整位置见源文件')
                continue
        if kind == 'prompt-bearing-source':
            source = [match[2].replace(r'\n', ' ') for line in source for match in QUOTED_SOURCE.finditer(line)
                      if re.search(r'[A-Za-z]+ [A-Za-z]+', match[2])]
        if kind == 'routing-with-prose':
            source = [''.join(line.split(':', 1)[1:]).strip().strip(',').strip('"') for line in source]
        for clause in sentences(source):
            use = 'opt-in-install-instruction' if fenced_quote else use_of(path, kind, clause, structure)
            if use in {'navigation', 'fragment-of-table'}:
                yield (low, high, 'not-applicable', 'context-only', use, heading or '正文', clause, '', '导航或表格片段，完整位置见源文件')
                continue
            category, owner, basis = triage(path, clause, commands, routes, blobs)
            if category == 'unknown' and len(relevant) == 1:
                category, owner = next(iter(relevant))
                basis = '关联到本段唯一人工核对主题；该分句尚待逐项核对'
            elif relevant:
                basis = '同段含人工核对项；具体范围见 source-checked 行。' + basis
            yield (low, high, category, 'candidate-unverified', use, heading or '正文', clause, owner, basis)


def collect(with_local, *, include_semantic=True):
    blobs = tree()
    inventory = {path: item for path in sorted(blobs) if (item := role(path))}
    local = local_rules() if with_local else {}
    for path in local:
        if path not in inventory:
            inventory[path] = ('local-ignore-rule', 'Git info/exclude') if path == '.git/info/exclude' else ('local-development-skill', '仓库检出的 Codex skill')
    text_kinds = {'routing-with-prose', 'prompt-bearing-source', 'local-ignore-rule'}
    evidence = review_rows()
    anchored_owners = {owner.split('#', 1)[0] for row in evidence for owner in row['owner'].split(' | ') if '#L' in owner}
    body_paths = {'package.json'} | {path for path, (kind, _) in inventory.items() if path in blobs and
                                   (kind in text_kinds or PurePosixPath(path).suffix.lower() in TEXT_DOCS)}
    bodies = read_blobs(body_paths | (anchored_owners & blobs.keys()), blobs)
    bodies.update({path: raw.decode('utf-8-sig') for path, (raw, _) in local.items() if path not in blobs})
    reviewed = checked_review(evidence, blobs, bodies, local)
    if reviewed.keys() - inventory.keys():
        raise ValueError(f'reviewed paths missing from index: {reviewed.keys() - inventory.keys()}')
    commands = json.loads(bodies['package.json'])['scripts']
    routes = {route['id'] for route in json.loads(bodies['agent/skills/scientific-skill-map.json'])['functions']}
    semantic = semantic_categories() if include_semantic else {}
    files = [('path', 'bytes', 'identity', 'kind', 'consumer_or_navigation', 'purpose', 'reviewed', 'unverified_candidates', 'semantic_triage')]
    claims = [('path', 'lines', 'class', 'status', 'kind', 'use', 'claim_or_section', 'source_excerpt', 'owner', 'basis')]
    for path, (kind, consumer) in sorted(inventory.items()):
        if path in blobs:
            digest, size = blobs[path]
            identity = 'git-blob:' + digest
        else:
            content, digest = local[path]
            size, identity = len(content), 'working-sha256:' + digest
        body = bodies.get(path, '')
        title = re.search(r'^#\s+(.+)$', body, re.MULTILINE) if PurePosixPath(path).suffix.lower() in TEXT_DOCS else None
        purpose = title[1].strip() if title and (path not in local or local[path][1] == LOCAL_REVIEW_DIGESTS.get(path)) else PurePosixPath(path).name
        counts = Counter()
        rows = claim_rows(path, kind, body, reviewed.get(path, {}), commands, routes, blobs)
        for low, high, classification, status, use, claim, excerpt, owner, basis in sorted(rows, key=lambda row: (row[0], row[1], row[3] != 'source-checked')):
            anchor = str(low) if low == high else f'{low}-{high}'
            if status == 'candidate-unverified' and classification == 'unknown':
                key = path, hashlib.sha256(excerpt.encode()).hexdigest()
                if key in semantic:
                    classification, status = semantic[key], 'semantic-triage'
                    basis = '模型对原文分句的初步分类；未核实实现、适用范围及 owner'
                    if classification == 'non-claim':
                        classification, use = 'not-applicable', 'semantic-non-claim'
            claims.append((path, anchor, classification, status, kind, use, claim, excerpt, owner, basis))
            counts[status] += 1
        files.append((path, size, identity, kind, consumer, purpose,
                      counts['source-checked'], counts['candidate-unverified'], counts['semantic-triage']))
    return files, claims


def main():
    parser = argparse.ArgumentParser(description=f'Index AIMatterLab guidance and documents at {BASELINE}')
    parser.add_argument('--local', action='store_true', help='include this checkout’s local development skills and Git exclude file')
    parser.add_argument('--no-semantic', action='store_true', help='regenerate the static audit independently of semantic classification receipts')
    parser.add_argument('--output', type=Path, default=AUDIT)
    parser.add_argument('--check', action='store_true', help='compare the generated tables without changing files')
    args = parser.parse_args()
    files, claims = collect(args.local, include_semantic=not args.no_semantic)
    for name, rows in {'inventory-files.tsv': files, 'inventory-claims.tsv': claims}.items():
        output = io.StringIO(newline='')
        csv.writer(output, delimiter='\t', lineterminator='\n').writerows(rows)
        payload = output.getvalue().encode()
        if args.check:
            if (args.output / name).read_bytes() != payload:
                raise SystemExit(f'inventory differs: {name}')
        else:
            args.output.mkdir(parents=True, exist_ok=True)
            (args.output / name).write_bytes(payload)
    print(json.dumps({'baseline': BASELINE, 'files': len(files) - 1,
                      'claims': Counter(row[3] for row in claims[1:])}, sort_keys=True))


if __name__ == '__main__':
    main()
