"""Read BeautifulReport's native MAGUS test result as data. Never execute report HTML or JS."""
import hashlib
import json
import re
from collections import Counter

HTML = 'MagusTestReport.html'
SUMMARY = 'selftest-results.json'
STATES = {'成功':'passed','失败':'failed','错误':'error','跳过':'skipped'}


def selector(params):
    if not isinstance(params,dict) or set(params)-{'totest'}:
        raise ValueError('Select a native MAGUS test suite')
    value=params.get('totest','*')
    # unittest.discover matches test_<value>.py in the installed test directory.
    if not isinstance(value,str) or not re.fullmatch(r'[a-zA-Z0-9_*?\[\]!\-]{1,80}',value) or value.startswith('-'):
        raise ValueError('Use a suite basename or file pattern, not an option or path')
    return value


def verify_suite_tree(source):
    import subprocess
    directory=source/'magus/tests'
    # unittest also descends into importable subpackages. Do not let ignored files
    # extend the fixed suite, even when git status considers the checkout clean.
    tracked=subprocess.check_output(['git','--no-optional-locks','-C',str(source),'ls-tree','--name-only','HEAD:magus/tests'],text=True,timeout=5).splitlines()
    modules={name for name in tracked if name.endswith('.py')}
    if (directory.resolve()!=directory or {p.name for p in directory.glob('*.py')}!=modules
            or any((directory/name).is_symlink() for name in modules)
            or any(p.is_dir() and (p/'__init__.py').exists() for p in directory.iterdir())):
        raise ValueError('Native MAGUS test discovery differs from the pinned suite')
    return sorted(name[5:-3] for name in modules if name.startswith('test_'))


def preflight(source):
    from BeautifulReport import BeautifulReport
    import magus
    from pathlib import Path
    if not callable(BeautifulReport) or Path(magus.__file__).resolve().parents[1]!=source:
        raise ValueError('Use the selected MAGUS installation and BeautifulReport')
    return {'status':'passed','scope':'Installed native test modules and HTML reporter only','available_suites':verify_suite_tree(source)}


def parse(data, selection):
    text=data.decode('utf-8');anchors=list(re.finditer(r'^[ \t]*var resultData\s*=\s*',text,re.M))
    if len(anchors)!=1:raise ValueError('Expected one BeautifulReport data record')
    start=anchors[0].end();record,end=json.JSONDecoder().raw_decode(text,start)
    if not text[end:].lstrip().startswith(';') or not isinstance(record,dict) or record.get('testName')!='MagusTest':
        raise ValueError('Invalid native MAGUS test report')
    counts=[record.get(k) for k in ('testAll','testPass','testFail','testError','testSkip')]
    if any(type(n) is not int or not 0<=n<=4096 for n in counts):raise ValueError('Invalid BeautifulReport counts')
    total,passed,failed,errors,skipped=counts
    rows=record.get('testResult');cases=[]
    if not isinstance(rows,list) or len(rows)!=total:raise ValueError('Native test counts differ from the case list')
    for row in rows:
        if not isinstance(row,dict) or not all(isinstance(row.get(k),str) and 0<len(row[k])<=200 for k in ('className','methodName')):raise ValueError('Invalid native test case')
        cases.append({'class_name':row['className'],'method':row['methodName'],'status':STATES.get(row.get('status'),'unknown')})
    actual=Counter(c['status'] for c in cases)
    # BeautifulReport 0.1.3 counts addError in testFail. Preserve the original
    # counters and count errors and assertion failures separately from its case rows.
    consistent=(not actual['unknown'] and passed==actual['passed'] and skipped==actual['skipped'] and
        ((failed==actual['failed'] and errors==actual['error']) or (errors==0 and failed==actual['failed']+actual['error'])))
    verdict=('inconsistent' if not consistent else 'empty' if not total else 'failed' if failed or errors else
             'skipped' if not passed else 'passed_with_skips' if skipped else 'passed')
    return {'selection':selection,'verdict':verdict,'total':total,'passed':actual['passed'],'failed':actual['failed'],
            'errors':actual['error'],'skipped':actual['skipped'],'native_counts':{k:record[k] for k in ('testAll','testPass','testFail','testError','testSkip')},'cases':cases,'source':HTML,'sha256':hashlib.sha256(data).hexdigest()}


def observe(directory,params):
    path=directory/HTML
    if path.resolve()!=path or not path.is_file() or not 0<path.stat().st_size<=16*1024*1024:
        raise ValueError('Native HTML report missing, linked or over the inspection limit')
    raw=path.read_bytes();report=parse(raw,selector(params));payload=(json.dumps(report,ensure_ascii=False,sort_keys=True)+'\n').encode()
    output=directory/SUMMARY
    try:
        with output.open('xb') as stream:stream.write(payload)
    except FileExistsError:
        if output.resolve()!=output or not output.is_file() or output.stat().st_size!=len(payload) or output.read_bytes()!=payload:
            raise ValueError('Self-test summary differs from the original HTML report')
    ok=report['verdict'] in ('passed','passed_with_skips')
    return {'status':'passed' if ok else 'failed','path':SUMMARY,'selftest':report,'artifacts':{
        HTML:{'size':len(raw),'sha256':report['sha256']},SUMMARY:{'size':len(payload),'sha256':hashlib.sha256(payload).hexdigest()}},
        'scope':'Native MAGUS software self-test: '+report['verdict'],'scientific_status':'not_run'}


if __name__=='__main__':
    import sys
    from pathlib import Path
    try:result=preflight(Path(json.load(sys.stdin)['source']))
    except (OSError,ValueError,ImportError) as exc:result={'status':'failed','message':str(exc)}
    print(json.dumps(result))
