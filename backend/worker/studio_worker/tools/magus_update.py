"""Build an isolated MAGUS installation from the reviewed Git objects, never update a registered Python.

The native updater and its real pip run without network or host write access. This is a pinned
reinstallation, not an online version check. A candidate does not inherit any project grants.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

PIN = 'eff10ec6c1edf641b57fc320883f01ae21b51e5c'
SUBMODULES = {'gensym':'2f4e050a46934772251d0261e3521ae0de669ae2','nepdes':'7f67633fc2f46a0ba56c5a9568fd66c3b35a8cf5','pybind11':'b3a43d137c6c9ecf271a2a3d51a51b2fd1c3e8f6'}
REPORT = 'update-candidate.json'
LOG = 'update-native.log'


def flags(params):
    if not isinstance(params,dict) or set(params)-{'user','force'} or any(type(v) is not bool for v in params.values()):
        raise ValueError('Select boolean user and force options for the isolated candidate')
    return [flag for name,flag in (('user','--user'),('force','--force')) if params.get(name,False)]


def checked_root(root):
    if root.resolve(strict=True)!=root or not root.is_dir() or root==Path('/'):
        raise ValueError('Expected an absolute non-linked source or runtime directory')
    return root


def sandbox_tool(python=None):
    # Only the registered environment or the system may provide the isolation tool, not PATH/project inputs.
    for path in (Path('/usr/bin/bwrap'),Path(python or sys.executable).with_name('bwrap')):
        if path.is_file() and path.resolve()==path and os.access(path,os.X_OK):return path
    raise ValueError('Install bubblewrap in the selected Linux environment to build an isolated MAGUS candidate')


def layout(root,source):
    runtime={checked_root(Path(sys.prefix)),checked_root(Path(sys.base_prefix)),checked_root(source)}
    if len(root.parts)<3 or any(root==p or root.is_relative_to(p) or p.is_relative_to(root) for p in runtime):
        raise ValueError('The update destination must be separate from all registered installations')
    mounts=['--ro-bind','/usr','/usr']
    for name in ('bin','sbin','lib','lib64'):
        path=Path('/')/name
        if path.is_symlink():mounts+=['--symlink',os.readlink(path),str(path)]
        elif path.is_dir():mounts+=['--ro-bind',str(path),str(path)]
    for p in sorted(runtime,key=lambda v:len(v.parts)):
        if p in (Path('/tmp'),Path('/home'),Path('/mnt'),Path('/var')):raise ValueError('Select a dedicated source and Python prefix')
        if not p.is_relative_to('/usr'):mounts+=['--ro-bind',str(p),str(p)]
    # A venv may link through another venv. Recreate only its intermediate executable links.
    exe=Path(sys.executable)
    for _ in range(32):
        if not exe.is_symlink():break
        target=os.readlink(exe)
        if not any(exe.is_relative_to(prefix) for prefix in (*runtime,Path('/usr'))):mounts+=['--symlink',target,str(exe)]
        exe=Path(os.path.normpath(exe.parent/target))
    if not any(exe.is_relative_to(prefix) for prefix in (*runtime,Path('/usr'))):raise ValueError('Interpreter target is outside the selected Python installation')
    return mounts


def observe(root,params):
    from studio_worker.infrastructure.util import stable_file_snapshot
    if root.resolve()!=root:raise ValueError('Invalid update result directory')
    def identity(p,limit):
        if p.resolve()!=p or not p.is_file():raise ValueError('Invalid update artifact: '+p.name)
        return stable_file_snapshot(p,max_bytes=limit)
    meta,data=stable_file_snapshot(root/REPORT,include_bytes=True,max_bytes=32768)
    artifacts={REPORT:meta,LOG:identity(root/LOG,16*1024*1024)};proof=json.loads(data);candidate=root/'update-candidate'
    if not isinstance(proof,dict) or not all(isinstance(proof.get(k),str) for k in ('module','extension','cli','python','version')):raise ValueError('Incomplete isolated update receipt')
    if (proof.get('commit')!=PIN or proof.get('submodules')!=SUBMODULES or proof.get('flags')!=flags(params) or proof.get('network')!='disabled' or proof.get('registered') is not False or proof.get('log_sha256')!=artifacts[LOG]['sha256']):raise ValueError('Invalid isolated update receipt')
    for key in ('module','extension','cli'):
        p=Path(proof[key]);record=identity(p,128*1024*1024) if p.is_relative_to(candidate) else None
        if not record or record['sha256']!=proof[key+'_sha256']:raise ValueError('Changed candidate installation: '+key)
    return {'status':'passed','path':REPORT,'candidate':proof,'artifacts':artifacts,'scientific_status':'not_run','scope':'Fresh isolated MAGUS installation and import verification; no project activation'}


def run(root,source,params):
    options=flags(params);root=checked_root(root);bwrap=sandbox_tool();mounts=layout(root,source)
    # The only writable host mount is a newly created child of the Worker-owned results directory.
    candidate=root/'update-candidate';candidate.mkdir(mode=0o700)
    helper=Path(__file__).resolve();cmd=[str(bwrap),'--unshare-user','--unshare-pid','--unshare-ipc','--unshare-net','--unshare-uts','--die-with-parent','--disable-userns','--cap-drop','ALL',
        '--tmpfs','/tmp',*mounts,'--proc','/proc','--dev','/dev','--bind',str(candidate),str(candidate),'--ro-bind',str(helper),'/driver.py','--chdir',str(candidate),
        str(sys.executable),'-I','-B','/driver.py','--inside',str(source),*options]
    with (root/LOG).open('xb') as log:
        result=subprocess.run(cmd,env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','LC_ALL':'C.UTF-8'},stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT)
    if result.returncode:raise ValueError('Isolated update failed; see '+LOG+' (no project environment was changed)')
    proof=candidate/'installation.json'
    if proof.resolve()!=proof or not proof.is_file() or proof.stat().st_size>32768:raise ValueError('Missing isolated installation proof')
    report=json.loads(proof.read_bytes())
    if (report.get('commit')!=PIN or report.get('flags')!=options or report.get('submodules')!=SUBMODULES or report.get('registered') is not False
            or not Path(report['module']).is_relative_to(candidate)):raise ValueError('Candidate provenance differs from the reviewed update')
    report['log_sha256']=hashlib.sha256((root/LOG).read_bytes()).hexdigest()
    with (root/REPORT).open('x') as out:json.dump(report,out,sort_keys=True)
    return report


def inside(source,options):
    import venv
    source=checked_root(source);cwd=Path.cwd();env_dir=cwd/'venv';home=cwd/'home';home.mkdir();userbase=cwd/'user-site'
    env={'PATH':'/usr/bin:/bin','HOME':str(home),'LANG':'C.UTF-8','LC_ALL':'C.UTF-8','TMPDIR':'/tmp','OPENBLAS_NUM_THREADS':'1','OMP_NUM_THREADS':'1',
         'PYTHONDONTWRITEBYTECODE':'1','PYTHONUSERBASE':str(userbase),'GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_TERMINAL_PROMPT':'0',
         'GIT_ALLOW_PROTOCOL':'file','PIP_CONFIG_FILE':'/dev/null','PIP_NO_INDEX':'1','PIP_DISABLE_PIP_VERSION_CHECK':'1','PIP_NO_CACHE_DIR':'1','PIP_NO_BUILD_ISOLATION':'1','PIP_NO_INPUT':'1'}
    os.environ.clear();os.environ.update(env)
    cli=Path(sys.executable).with_name('magus');mirrors=Path('/tmp/update-mirrors');mirrors.mkdir();configs=[]
    def git(*args):return subprocess.check_output(['/usr/bin/git','--no-optional-locks',*map(str,args)],env=env,text=True,timeout=120).strip()
    for name,commit in {'magus':PIN,**SUBMODULES}.items():
        repo=source if name=='magus' else source/name
        if git('-C',repo,'rev-parse','HEAD')!=commit or (name!='magus' and git('-C',source,'rev-parse','HEAD:'+name)!=commit):raise ValueError('Wrong reviewed source for '+name)
        mirror=mirrors/(name+'.git');git('init','-q','--bare',mirror);git('-C',mirror,'fetch','-q','--no-tags',repo.as_uri(),commit+':refs/heads/reviewed');git('-C',mirror,'symbolic-ref','HEAD','refs/heads/reviewed');git('-C',mirror,'config','uploadpack.allowFilter','true')
        for prefix in (['ssh://git@gitlab.com/bigd4/','https://gitlab.com/bigd4/'] if name=='magus' else ['https://gitlab.com/bigd4/']):configs.append(('url.'+mirror.as_uri()+'.insteadOf',prefix+name+'.git'))
    for i,(key,value) in enumerate(configs):env[f'GIT_CONFIG_KEY_{i}']=key;env[f'GIT_CONFIG_VALUE_{i}']=value
    env['GIT_CONFIG_COUNT']=str(len(configs));venv.EnvBuilder(with_pip=True,system_site_packages=True,symlinks=True).create(env_dir)
    env['PATH']=str(env_dir/'bin')+':'+str(Path(sys.base_prefix)/'bin')+':/usr/bin:/bin'
    # Call the unmodified registered console entry point. Its PATH-selected pip must belong to the new venv.
    import shutil
    if Path(shutil.which('pip',path=env['PATH']))!=env_dir/'bin/pip':raise ValueError('Candidate pip unavailable')
    result=subprocess.run([str(cli),'update',*options],env=env,stdin=subprocess.DEVNULL)
    print('Native MAGUS update exit:',result.returncode,flush=True)
    if result.returncode:raise ValueError('MAGUS update exited '+str(result.returncode))
    site=userbase/'lib'/f'python{sys.version_info.major}.{sys.version_info.minor}'/'site-packages' if '--user' in options else env_dir/'lib'/f'python{sys.version_info.major}.{sys.version_info.minor}'/'site-packages'
    # The console command may return 0 on pip failure. Inspect distribution identity and fresh imports independently.
    from importlib.metadata import distributions
    matches=[d for d in distributions(path=[str(site)]) if d.metadata['Name'].lower()=='magus-kit']
    if len(matches)!=1:raise ValueError('Native update did not install magus-kit at the requested candidate destination')
    dist=matches[0];direct=json.loads(dist.read_text('direct_url.json') or '{}');commit=direct.get('vcs_info',{}).get('commit_id')
    if commit!=PIN or direct.get('vcs_info',{}).get('vcs')!='git':raise ValueError('Installed commit differs from the fixed source')
    probe='import json,magus,magus.fingerprints.nepdes as n,gensym; print(json.dumps([magus.__version__,magus.__file__,n.__file__,gensym.__version__]))'
    python=env_dir/'bin/python';version,module,extension,gensym_version=json.loads(subprocess.check_output([str(python),'-B','-c',probe],env=env,text=True))
    if not all(Path(p).resolve().is_relative_to(site) for p in (module,extension)) or version!=dist.version:raise ValueError('Candidate imports resolved outside the installation')
    executable=(userbase if '--user' in options else env_dir)/'bin/magus'
    if subprocess.check_output([str(executable),'--version'],env=env,text=True).strip()!=version:raise ValueError('Installed CLI did not report the candidate version')
    proof={'commit':commit,'submodules':SUBMODULES,'flags':options,'version':version,'python':str(python),'cli':str(executable),'module':module,'extension':extension,'extension_sha256':hashlib.sha256(Path(extension).read_bytes()).hexdigest(),'gensym_version':gensym_version,'userbase':str(userbase) if '--user' in options else None,'registered':False,'network':'disabled','source':'reviewed local Git objects'}
    for key in ('cli','module'):proof[key+'_sha256']=hashlib.sha256(Path(proof[key]).read_bytes()).hexdigest()
    with (cwd/'installation.json').open('x') as out:json.dump(proof,out,sort_keys=True)


if __name__=='__main__':
    if sys.argv[1:]==['--check']:
        source=checked_root(Path(json.load(sys.stdin)['source']));tool=sandbox_tool();env={'LANG':'C.UTF-8','PATH':'/usr/bin:/bin'}
        for name,pin in SUBMODULES.items():
            observed=subprocess.check_output(['/usr/bin/git','--no-optional-locks','-C',str(source/name),'rev-parse','HEAD'],env=env,text=True).strip()
            if observed!=pin:raise ValueError('Missing fixed submodule: '+name)
        subprocess.run([str(tool),'--unshare-user','--unshare-net','--unshare-pid','--disable-userns','--ro-bind','/','/','/usr/bin/true'],env=env,check=True,timeout=8)
        print(json.dumps({'status':'passed','scope':'Verified isolated build prerequisites; nothing installed','isolation_sha256':hashlib.sha256(tool.read_bytes()).hexdigest(),'driver_sha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}));sys.exit(0)
    action,source,*options=sys.argv[1:]
    if len(options)!=len(set(options)) or set(options)-{'--force','--user'}:raise ValueError('Unknown update flags')
    if action=='--inside':inside(Path(source),options)
    elif action=='--build':run(Path.cwd(),Path(source),{x[2:]:True for x in options})
    else:raise ValueError('Unknown update action')
