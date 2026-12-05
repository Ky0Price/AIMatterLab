import argparse
import csv
import io
import json
import re
import runpy
from collections import Counter
from pathlib import Path, PurePosixPath


INVENTORY = runpy.run_path(str(Path(__file__).with_name('inventory.py')))
AUDIT = INVENTORY['AUDIT']
RELEASE_VERSION = re.compile(r'(?:aimatterlab-|v)(\d+\.\d+(?:\.\d+)?(?:-(?:dev|alpha|beta|rc)\.\d+)?)')
MENTIONED_VERSION = re.compile(r'(?<![\d.])v?\d+\.\d+\.\d+(?:-(?:dev|alpha|beta|rc)\.\d+)?|\bdev\.\d+\b', re.I)
USAGE = re.compile(r'(恢复|如何|下载与升级|安装与更新|安装入口|使用方式|获取与使用|首次使用|配置步骤|操作步骤|'
                   r'兼容与数据保留|手工核对|manual recovery|how to|upgrade steps|installation instructions)', re.I)
UPGRADE = re.compile(r'升级|重装|重启|回滚|签名|块索引|旧版|新版|更新|upgrade|rollback|reinstall|update|restart', re.I)
RECOVERY = re.compile(r'恢复|续算|重连|丢失|未知提交|不确定|原连接|原作业|recover|reconnect|resume|unconfirmed', re.I)
OPERATION = re.compile(r'从.{1,36}(进入|选择|打开|启动|下载|查阅|运行|升级)|用户可(从|在|用|点击|选择|进入)|'
                       r'(如果|若|遇到|当|要|一旦).{1,45}(先|再|需|须|尝试|点击|可选)|'
                       r'(请先|必须|不得|无需|按原|不要|先核对|应先|可重新|再确认|再选择|优先复用|保留原)|'
                       r'\b(before|after|if)\b.{1,60}\b(use|run|verify|check|select|open|retry|confirm)\b', re.I)
RECEIPT = re.compile(r'\b(?:passed|failed|blocked|not_run)\b|已(通过|验证|复验|复核|实测|确认|完成)|'
                     r'测试.{0,20}(通过|失败|未运行)|已发布|验收记录|返回.{0,6}退出码|复现了|首次实测|'
                     r'\d+\s*/\s*\d+\s*(通过|成功)|^\d{4}[-年]\d{1,2}[-月]|正常退出|返回\s*0\b|'
                     r'退出\s*0\b|逐字节相同|引用的运行日志|首次验证日志|此前检查记录', re.I)
EVIDENCE_SECTION = re.compile(r'验收|回归|实测|复验|结果|证据|测试|validation|regression|receipt|evidence', re.I)
DIRECT_ADDRESS = re.compile(r'请先|请按|请从|必须|不得|若.{0,38}(须|先|需|请)|\b(?:must|should|please)\b', re.I)
MANUALLY_LOCATED = {
    ('docs/releases/aimatterlab-0.2.19.md', 49): (
        r'核对|选择|先在原桌面',
        'judgment', 'tests/frontend/ssh-workspace-service-recovery.test.mjs',
        '现场恢复段面向含修复桌面，明确指出截图的 0.2.18 缺少新按钮。需判断同一原资源、目录歧义及当前恢复入口。'),
    ('docs/releases/aimatterlab-0.2.20.md', 5): (
        r'粘贴|搜索|查阅',
        'restates', 'agent/context/user-interface-guide.mjs#L217-L250',
        '该版给出版本化诊断的查询步骤。现有指南接受版本化编号，但对旧条目的具体匹配仍由对应版本证据决定。'),
    ('docs/releases/aimatterlab-0.3.0.md', 29): (
        r'升级使用',
        'mechanizable', 'desktop/platform/layered-update.mjs | tests/integration/layered-update.test.mjs',
        '明确 0.2.18／0.2.20 到 0.3.0 的更新路径。候选校验是 ABI 与签名附件类型配对。'),
    ('docs/releases/v1.0.2-dev.33.md', 5): (
        r'核对|核查|继续使用|保留原',
        'mechanizable', 'backend/main/compute/service-update-review.mjs | tests/backend/ssh-service-lifecycle.test.mjs',
        '旧 worker 只读健康检查、当前认证连接及目标一致可分别验证，无法核对时应按本次版本要求保留原连接。'),
}


def report_version(path):
    filename = PurePosixPath(path).stem
    if filename.endswith('-unreleased'):
        return '未发布'
    if version := RELEASE_VERSION.search(filename):
        return version[1]
    return '未以单一版本命名'


def source_terms(heading, excerpt):
    return ', '.join(dict.fromkeys(MENTIONED_VERSION.findall(heading + ' ' + excerpt)))


def how_to(clause, heading):
    unmarked = INVENTORY['strip_prose_prefix'](clause)
    if RECEIPT.search(clause) or (EVIDENCE_SECTION.search(heading) and not DIRECT_ADDRESS.search(clause)):
        return False
    if OPERATION.search(clause):
        return True
    return bool(USAGE.search(heading) and INVENTORY['DIRECTIVE'].search(unmarked))


def current_navigation(clause):
    if UPGRADE.search(clause):
        return 'docs/development/windows-update-release.md'
    if RECOVERY.search(clause):
        return 'agent/builtin-skills/studio-compute-workflow/references/connection-recovery.md'
    return ''


def historical_rows():
    blobs = INVENTORY['tree']()
    paths = {path for path in blobs if INVENTORY['role'](path) and INVENTORY['role'](path)[0] == 'history-or-evidence'}
    markdown = {path for path in paths if PurePosixPath(path).suffix.lower() in INVENTORY['TEXT_DOCS']}
    bodies = INVENTORY['read_blobs'](markdown | {'package.json', 'agent/skills/scientific-skill-map.json'}, blobs)
    commands = json.loads(bodies['package.json'])['scripts']
    routes = {item['id'] for item in json.loads(bodies['agent/skills/scientific-skill-map.json'])['functions']}
    yield ('path', 'lines', 'record_version', 'explicit_versions', 'role', 'class', 'status', 'section',
           'source_excerpt', 'owner_hint', 'basis')
    for path in sorted(paths):
        report = report_version(path)
        if path not in markdown:
            yield (path, '', report, '', 'historical-artifact', 'not-applicable', 'indexed', '', '', '', '历史快照或非 Markdown 证据文件')
            continue
        body = bodies[path]
        lines = body.splitlines()
        for low, high, heading, form in INVENTORY['prose_spans'](body):
            locator = str(low) if low == high else f'{low}-{high}'
            block = lines[low - 1:high]
            if form == 'fence':
                nearby = ' '.join(lines[max(0, low - 5):low - 1])
                usage = USAGE.search(heading) or re.search(r'执行以下|运行以下|使用以下命令|run the following', nearby, re.I)
                shell = re.search(r'`{3,}\s*(?:powershell|ps1|sh|bash|cmd|bat)\b', block[0], re.I)
                if usage and shell and not RECEIPT.search(nearby):
                    excerpt = next((line.strip() for line in block[1:-1] if line.strip()), '')
                    yield (path, locator, report, source_terms(heading, excerpt), 'historical-operation', 'mechanizable',
                           'historical-candidate-unverified', heading, excerpt, current_navigation(heading),
                           '旧版操作示例。围栏定位保留整段，第一行只作定位，运行条件待核对。')
                else:
                    yield (path, locator, report, source_terms(heading, ''), 'historical-example', 'not-applicable',
                           'indexed', heading, '', '', '历史示例的完整围栏位置')
                continue
            clauses = list(INVENTORY['sentences'](block))
            evidence = False
            manual = MANUALLY_LOCATED.get((path, low))
            for clause in clauses:
                applicable = source_terms(heading, clause)
                located = manual and re.search(manual[0], clause)
                if located or how_to(clause, heading):
                    inferred, hint, note = INVENTORY['triage'](path, clause, commands, routes, blobs)
                    category, owner, basis = manual[1:] if located else (
                        inferred if inferred != 'unknown' else 'judgment', hint or current_navigation(clause),
                        '版本性操作句，复用前核对原版本、路径以及运行条件。' + note)
                    status = 'historical-source-checked' if located else 'historical-candidate-unverified'
                    yield (path, locator, report, applicable, 'historical-operation', category, status, heading, clause, owner, basis)
                else:
                    evidence = True
            if evidence:
                terms = source_terms(heading, ' '.join(block))
                yield (path, locator, report, terms, 'historical-evidence', 'not-applicable', 'indexed', heading, '', '',
                       '该段含历史事实、日期、变更说明或测试收据。按原文件和版本复查。')


def main():
    parser = argparse.ArgumentParser(description='Index archived AIMatterLab operations and receipt locations')
    parser.add_argument('--output', type=Path, default=AUDIT / 'inventory-history.tsv')
    parser.add_argument('--check', action='store_true', help='compare the generated history table without writing it')
    args = parser.parse_args()
    rows = list(historical_rows())
    output = io.StringIO(newline='')
    csv.writer(output, delimiter='\t', lineterminator='\n').writerows(rows)
    data = output.getvalue().encode()
    if args.check:
        if args.output.read_bytes() != data:
            raise SystemExit('history inventory differs')
    else:
        args.output.write_bytes(data)
    print(json.dumps({'files': len({row[0] for row in rows[1:]}), 'rows': Counter(row[4] for row in rows[1:]),
                      'verification': Counter(row[6] for row in rows[1:])}, sort_keys=True))


if __name__ == '__main__':
    main()
