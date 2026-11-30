"""Allocation-local process binding for native MAGUS plugins; no scheduler submissions."""
from contextlib import contextmanager
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys

ALIASES={'pw.x':'pw','dftb+':'dftb','gmx':'gmx','lmp':'lmp','lmp_mtp':'lmp_mtp','mlp':'mlp','dp':'dp','mace_run_train':'mace_run_train','nep':'nep','abacus':'abacus','castep':'castep','gulp':'gulp','siesta':'siesta','g16':'gaussian','vasp_std':'vasp','vasp_gam':'vasp','vasp_ncl':'vasp'}
UTILITIES={'cat','cp','mv','rm','mkdir','touch','head','tail','grep','awk','echo','printf','sleep','true','test','['}


def isolation(root,program,argv,device):
    from magus_native_models import sha
    p=Path(program['path'])
    if sha(p)!=program['sha256']:raise ValueError('Registered bwrap changed')
    cmd=[str(p),'--unshare-user','--unshare-pid','--unshare-ipc','--unshare-net','--disable-userns','--new-session','--die-with-parent','--cap-drop','ALL','--ro-bind','/','/','--proc','/proc','--dev','/dev','--bind',str(root),str(root),'--tmpfs','/tmp','--tmpfs','/dev/shm','--chdir',str(root)]
    if device=='cuda':
        from glob import glob
        for node in sorted(set(glob('/dev/nvidia*')+glob('/dev/dxg'))):
            if Path(node).is_file() or Path(node).is_char_device():cmd+=['--dev-bind',node,node]
        if Path('/dev/nvidia-caps').is_dir():cmd+=['--dev-bind','/dev/nvidia-caps','/dev/nvidia-caps']
    return [*cmd,'--',*argv]


@contextmanager
def binding(root,programs,events):
    from magus_native_models import sha
    original={k:getattr(subprocess,k) for k in ('Popen','run','call','check_call','check_output')};old_system=os.system;old_popen=os.popen
    # Keep canonical launchers in a run-owned directory, not PATH inherited from a login shell.
    bindir=root/'.native-bin';bindir.mkdir(exist_ok=True)
    for alias,key in ALIASES.items():
        if key in programs:
            p=Path(programs[key]['path'])
            if sha(p)!=programs[key]['sha256']:raise ValueError('Registered program changed: '+key)
            dst=bindir/alias
            if not dst.exists():dst.symlink_to(p)
    oldpath=os.environ.get('PATH','');os.environ['PATH']=str(bindir)+':'+str(Path(sys.executable).parent)+':/usr/bin:/bin'
    def python_script(args):
        import json
        if len(args)<2 or args[1].startswith('-'):raise ValueError('Native Python subprocess requires a reviewed script')
        script=Path(args[1]).resolve(strict=True)
        if script==Path(programs.get('intermol',{}).get('path','/not-registered')):return
        trusted=[Path(n) for n in json.loads(os.environ.get('AIMATTERLAB_NATIVE_TRUSTED','[]'))]
        if not any(p.is_file() and p.suffix=='.py' and p.name==script.name and sha(p)==sha(script) for p in trusted):raise ValueError('Python script must come from the registered resource catalog')
    def command(value,shell):
        text=value if isinstance(value,str) else shlex.join(map(str,value))
        if 'mlp' in programs:
            # Native MTP always emits '-n N' even when its MPI runner is empty.
            mlp=shlex.quote(programs['mlp']['path']);text=re.sub(r'(?m)^\s*-n\s+[0-9]+\s+(?='+re.escape(mlp)+r'(?:\s|$))','',text)
        if re.search(r'\b(?:sbatch|srun|bsub|qsub|ssh|scp|curl|wget|pip|mpirun|mpiexec)\b',text):raise ValueError('Native route runs inside one allocation; a nested launcher or network command was requested: '+text[:200])
        if shell:
            # Only native program names and ordinary data-file operations are admitted as shell commands.
            if any(x in text for x in ('`','$(','${','\x00')):raise ValueError('Shell expansion is not a native program parameter')
            words=shlex.shlex(text,posix=True,punctuation_chars=';&|<>\n');words.whitespace=' \t\r';words.whitespace_split=True;tokens=list(words);commands=[[]]
            for token in tokens:
                if re.fullmatch(r'[;&|\n]+',token):
                    if '&' in token and token not in ('&&',):raise ValueError('Native child processes must finish inside this allocation')
                    commands.append([])
                else:commands[-1].append(token)
            for args in commands:
                if not args:continue
                token=args[0];base=Path(token).name
                if base not in UTILITIES and base not in ALIASES and base not in ('python','python3',Path(sys.executable).name) and token not in [p['path'] for p in programs.values()]:raise ValueError('Native shell requested an unregistered program: '+token)
                if base in ALIASES:
                    key=ALIASES[base]
                    if key not in programs:raise ValueError('Register '+key+' for this native operation')
                    if '/' in token and Path(token).resolve()!=Path(programs[key]['path']):raise ValueError('Native program differs from its resource registration')
                if base in ('python','python3',Path(sys.executable).name):
                    if '/' in token and Path(token).resolve()!=Path(sys.executable).resolve():raise ValueError('Use the registered MAGUS interpreter')
                    python_script(args)
                if base in UTILITIES and '/' in token and token not in ('/bin/'+base,'/usr/bin/'+base):raise ValueError('A project path cannot replace a system data utility')
            # Alias symlinks in the reviewed PATH avoid rewriting quoted data arguments.
            return ['/bin/bash','-e','-o','pipefail','-c',text]
        args=shlex.split(value) if isinstance(value,str) else list(map(str,value));base=Path(args[0]).name if args else ''
        if base in ALIASES:
            key=ALIASES[base]
            if key not in programs:raise ValueError('Register '+key+' on this resource')
            args[0]=programs[key]['path']
        elif base in ('python','python3',Path(sys.executable).name):
            if '/' in args[0] and Path(args[0]).resolve()!=Path(sys.executable).resolve():raise ValueError('Use the registered MAGUS interpreter')
            args[0]=sys.executable
        elif base in UTILITIES:
            if '/' in args[0] and args[0] not in ('/bin/'+base,'/usr/bin/'+base):raise ValueError('A project path cannot replace a system data utility')
        elif base not in UTILITIES and args and args[0]!=sys.executable and args[0] not in [p['path'] for p in programs.values()]:raise ValueError('Unregistered native subprocess: '+args[0])
        if args and args[0]==sys.executable:python_script(args)
        return args
    def popen(args,*a,**kw):
        shell=kw.pop('shell',False);cmd=command(args,shell);cwd=Path(kw.get('cwd') or Path.cwd()).resolve()
        if not cwd.is_relative_to(root):raise ValueError('Native subprocess left its run directory')
        if kw.get('executable') is not None:raise ValueError('Subprocess executable overrides are not project inputs')
        events.append({'kind':'process','cwd':cwd.relative_to(root).as_posix(),'argv':[v[:512] for v in cmd[:16]]});return original['Popen'](cmd,*a,**kw)
    def system(text):return subprocess.run(text,shell=True,stdin=subprocess.DEVNULL,check=True).returncode
    def pipe(text,mode='r',buffering=-1):
        import io
        if mode!='r':raise ValueError('Native process pipe is read-only')
        return io.StringIO(subprocess.check_output(text,shell=True,text=True))
    subprocess.Popen=popen;os.system=system;os.popen=pipe
    try:yield
    finally:
        subprocess.Popen=original['Popen'];os.system=old_system;os.popen=old_popen;os.environ['PATH']=oldpath
