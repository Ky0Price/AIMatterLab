"""Shared native MAGUS route: all registered plugins, one project manifest and one result contract."""
from pathlib import Path
import re

DRIVER='magus_native_driver.py'
REPORT='native-operation.json'
ARCHIVE='native-artifacts.zip'
PUBLIC_OUTPUTS=(REPORT,ARCHIVE,'magus-receipt.json','native-log.txt','native-failure.json','out.traj','final-generation.traj','magus-frames.jsonl')
PIN='eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST='abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'
CALCULATORS=('abacus','ani','castep','chgnet','confine','dp-noselect','dftb','dp','dp-otf','emt','espresso','qe','gaussian','gromacs','gulp','intermol_lmp','kim','KIM','lammps','lj','m3gnet','mace-noselect','mace-cluster','mace','mattersim-noselect','mattersim','miao','mtp-noselect','mtp','mtp2','mtp-lammps','nep-noselect','nep','quip','siesta','tblite','vasp','vaspc','xtb')
CONNECTORS=('naive','share-trainset')
PROGRAMS=('abacus','castep','gaussian','gmx','gulp','siesta','mlp','dp','mace_run_train','vasp','vasp_confine','lmp','lmp_mtp','pw','dftb','nep','intermol','magus_runtime')
RECIPES={'magus-native-'+fn+'-'+dev:(fn,dev) for fn in ('calculate','search') for dev in ('cpu','cuda')}
HELPERS=('magus_native_plan.py','magus_native_compat.py','magus_native_plugins.py','magus_native_training.py','magus_native_models.py','magus_native_process.py','magus_cpu_input.py','magus_cpu_output.py','magus_frames.py','source_git_identity.py')
NAME=re.compile(r'[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}')
HEX=re.compile(r'[a-f0-9]{64}')


def operation(function,p):
    if function not in ('calculate','search') or set(p)-{'native_plugin','native_ml','model_device','mode'} or p.get('native_plugin') not in (*CALCULATORS,*CONNECTORS):raise ValueError('Select a native calculator or connector for calculate/search')
    device=p.get('model_device','cpu');mode=p.get('mode','relax');ml=p.get('native_ml',False)
    if device not in ('cpu','cuda') or mode not in ('scf','relax') or type(ml) is not bool:raise ValueError('Use CPU or a single CUDA device, SCF/relax and boolean native_ml')
    return {'function':function,'plugin':p['native_plugin'],'device':device,'mode':mode,'ml':ml}


def ports(function):
    return {'config':('config.yaml','yaml'),'models':('native-models.yaml','yaml'),**({'structures':('structures.traj','ase-traj')} if function=='calculate' else {})}


def filenames(function,names):
    names=set(names);required={n for n,_ in ports(function).values()}
    if not required<=names or len(names)>128:raise ValueError('Bind config.yaml, native-models.yaml and the calculation trajectory; use a project manifest for extra native inputs')
    for name in names:
        if not isinstance(name,str) or len(name)>240 or any(not NAME.fullmatch(part) or part in ('.','..') for part in name.split('/')):raise ValueError('Use portable relative native filenames')
        if '/' in name and name.split('/')[0] not in ('inputFold','Seeds','blocks','data'):raise ValueError('Stage native project data under inputFold, Seeds, blocks or data')
        if '/' not in name and name not in ('config.yaml','native-models.yaml','structures.traj','formula-pool.txt','seed.vasp','POSCARS','seeds.traj'):raise ValueError('Use declared root inputs or stage extra data under inputFold')
        if name.lower().endswith(('.py','.sh','.so','.dll','.exe','.pth','.pt','.model','.pb','.pkl','.pickle','.ckpt','.bin','.tar','.pt2')) or name.split('/')[-1]=='POTCAR':raise ValueError('Select serialized models, scripts and licensed PAW data from the resource catalog, not project uploads: '+name)
    return names


def config(plan,cfg,names):
    if not isinstance(cfg,dict):raise ValueError('Expected a MAGUS configuration mapping')
    key='MLCalculator' if plan['ml'] else 'MainCalculator';selected=cfg.get(key)
    if not isinstance(selected,dict):raise ValueError('Set '+key+' to the selected native calculator')
    actual=selected.get('connect','naive') if isinstance(selected.get('calculator'),list) or isinstance(selected.get('jobPrefix'),list) else selected.get('calculator')
    if actual!=plan['plugin']:raise ValueError('Selected native plugin differs from '+key)
    stages=[]
    def collect(value,role):
        if not isinstance(value,dict):raise ValueError('Each calculator configuration must be a mapping')
        effective={**{k:cfg[k] for k in ('mode','preProcessing','pre_processing','exeCmd','exe_cmd') if k in cfg},**value}
        value=effective
        prefixes=value.get('jobPrefix');plugins=value.get('calculator');prefixes=prefixes if isinstance(prefixes,list) else [prefixes];plugins=plugins if isinstance(plugins,list) else [plugins]*len(prefixes)
        if len(plugins)!=len(prefixes):raise ValueError('Calculator names and stage names must correspond')
        for i,(prefix,plugin) in enumerate(zip(prefixes,plugins)):
            if plugin not in CALCULATORS or not isinstance(prefix,str) or not NAME.fullmatch(prefix) or prefix in ('.','..'):raise ValueError('Use a registered plugin and a portable jobPrefix')
            c=dict(value)
            for k,v in value.items():
                if isinstance(v,list) and k in ('calculator','jobPrefix','mode','eps','maxStep','optimizer','maxMove','relaxLattice','pressure'):
                    if len(v)!=len(prefixes):raise ValueError('Stage option lists must match jobPrefix length')
                    c[k]=v[i]
            if c.get('mode','serial')!='serial':raise ValueError('Native plugins execute inside this allocation; set their mode to serial, without nested queue submission')
            for k in ('exeCmd','exe_cmd','preProcessing','pre_processing','mtpRunner','mtp_runner','maceRunner','mace_runner','msimRunner','msim_runner'):
                if k in c and c[k] not in ('',None):raise ValueError('Programs are selected from the registered resource, not '+k)
            stages.append({'role':role,'plugin':plugin,'stage':prefix,'options':c})
    collect(cfg.get('MainCalculator'),'main')
    if plan['ml']:collect(cfg.get('MLCalculator'),'ml')
    if not plan['ml'] and any(s['plugin'] in ('dp-otf','mace','mattersim','nep','mtp','mtp2','mtp-lammps') for s in stages):raise ValueError('Active calculators require the reference MainCalculator and selection as MLCalculator')
    if len({s['stage'] for s in stages})!=len(stages):raise ValueError('Use a distinct jobPrefix for each native stage')
    generator=cfg.get('generator',{})
    if isinstance(generator,dict) and generator.get('mode','serial')!='serial':raise ValueError('Use serial generation in this native allocation; the existing queue-generation entry remains separate')
    return stages


def programs(definition,profile):
    if definition['id'] not in RECIPES:return None
    exe=profile['environment']['executables']
    if definition.get('dependencies')!=['bwrap'] or not exe.get('bwrap'):raise ValueError('Register bwrap for this allocation-local native route')
    from .magus_external import identities
    return identities({k:exe[k] for k in (*PROGRAMS,'bwrap') if k in exe})


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());cmd=run.get('command') or [];version=(run.get('bound_invocation') or {}).get('version',{})
    if len(cmd)!=6 or cmd[1:3]!=[entry,'queue'] or (cmd[3],cmd[4]) not in RECIPES.values() or version.get('tool_executable')!=entry:return ()
    names=[REPORT,ARCHIVE,'magus-receipt.json','native-log.txt','native-failure.json']
    if cmd[3]=='calculate':names+=['out.traj','magus-frames.jsonl']
    else:names+=['final-generation.traj','magus-frames.jsonl']
    return tuple('simulation/'+n for n in names)
