"""Compatibility repairs around the pinned plugins; the scientific checkout stays unchanged."""
from contextlib import contextmanager
import importlib
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys



@contextmanager
def bind(root,stages,programs,device,events):
    import numpy as np
    import yaml
    from ase.io import read,write
    from ase.units import GPa
    import magus.calculators as registry
    import magus.calculators.base as base
    from magus_native_models import sha
    restores=[]
    def patch(obj,key,value):
        missing=object();old=getattr(obj,key,missing);setattr(obj,key,value)
        restores.append(lambda:delattr(obj,key) if old is missing else setattr(obj,key,old))
    def file(stage,name):
        p=root/'inputFold'/stage/name
        if not p.resolve(strict=True).is_relative_to(root/'inputFold'/stage):raise ValueError('Native input path left its stage: '+name)
        return str(p)
    def executable(key):
        if key not in programs:raise ValueError('Register '+key+' in this resource environment')
        row=programs[key]
        if sha(Path(row['path']))!=row['sha256']:raise ValueError('Native program changed: '+key)
        return shlex.quote(row['path'])
    def labels(frames):
        for a in frames:
            if a.calc is not None:
                for k in ('energy','forces','stress'):
                    if k not in a.info and k in a.calc.results:a.info[k]=a.calc.results[k]
        return frames
    class Allocation:
        def sub(self,text,**kwargs):
            # A native trainer's JobManager call becomes a foreground process in this allocation.
            log=Path.cwd()/str(kwargs.get('out','native-trainer.log')).replace('%j','allocation')
            with log.open('ab') as out:subprocess.run(text,shell=True,check=True,stdin=subprocess.DEVNULL,stdout=out,stderr=subprocess.STDOUT)
        def wait_jobs_done(self,_):pass
        def clear(self):pass
    # PyTorch objects may be loaded only from the reviewed stage copies or freshly generated run files.
    if any(s['plugin'] in ('ani','mace','mace-noselect','mace-cluster','m3gnet','miao','mattersim','mattersim-noselect','chgnet') for s in stages):
        import torch
        load=torch.load
        def trusted_load(f,*a,_load=load,**kw):
            name=getattr(f,'name',f);p=Path(name).resolve() if isinstance(name,(str,Path)) else None
            import json
            trusted=[Path(n) for n in json.loads(os.environ.get('AIMATTERLAB_NATIVE_TRUSTED','[]'))]
            if p is None or not (p.is_relative_to(root/'mlFold') or any(p==item or item.is_dir() and p.is_relative_to(item) for item in trusted)):raise ValueError('Select model weights through native-models.yaml; project uploads are not executable checkpoints')
            kw['weights_only']=False;return _load(f,*a,**kw)
        patch(torch,'load',trusted_load)
    # Patch only the plugins actually selected. Missing optional dependencies remain readable import errors.
    names=set(s['plugin'] for s in stages)
    if names&{'mace','mace-noselect','mace-cluster'}:
        api=importlib.import_module('mace.calculators')
        for key in ('mace_mp','mace_off','mace_anicc'):
            if not hasattr(api,key):
                def missing(**kwargs):raise ValueError('Bind an explicit local MACE model')
                patch(api,key,missing)  # Rebound to the local-model factory below.
        mod=importlib.import_module('magus.calculators.mace');factory=mod.MACEAseCalculator
        mace_module=mod
        # The cluster wrapper omits task. Preserve its native calc_mace implementation after filling it.
        cls=mod.MACEFIXCalculator
        def cluster_scf(self,frames):
            self.cp_input_to();return mace_module.calc_mace({**self.mace_setup,'task':'scf'},frames)
        def cluster_relax(self,frames):
            self.cp_input_to();return mace_module.calc_mace({**self.mace_setup,'task':'relax'},frames)
        patch(cls,'scf_serial',cluster_scf);patch(cls,'relax_serial',cluster_relax)
        native_train=mod.MACECalculator.train
        def mace_train(self,_train=native_train,**kwargs):
            before=Path.cwd()
            try:return _train(self,**kwargs)
            finally:os.chdir(before)
        patch(mod.MACECalculator,'train',mace_train)
        # Keep constructor factories distinct when a reference stage uses another model family.
        mace_ase=factory
        def bound_mace(*a,_factory=mace_ase,**kw):
            kw.pop('modelType',None);kw['device']=device
            paths=kw.get('model_paths',a[0] if a else None);paths=paths if isinstance(paths,list) else [paths]
            if not paths or None in paths or any(not Path(p).resolve().is_relative_to(root) for p in paths):raise ValueError('Bind MACE models through the resource catalog')
            return _factory(*a,**kw)
        patch(mace_module,'MACEAseCalculator',bound_mace)
        def bound_foundation(**kw):
            model=kw.pop('model',None)
            if model:kw.setdefault('model_paths',model)
            return bound_mace(**kw)
        for key in ('mace_mp','mace_off','mace_anicc'):patch(mace_module,key,bound_foundation)
    if 'm3gnet' in names:
        mod=importlib.import_module('magus.calculators.m3gnet');load=mod.matgl.load_model
        patch(mod.matgl,'load_model',lambda _,_load=load:_load(str(Path(os.environ['AIMATTERLAB_NATIVE_STAGE'])/'matgl-model')))
    if 'miao' in names:
        mod=importlib.import_module('magus.calculators.hotpp');ctor=mod.MiaonetCalculator
        class BoundMiao(ctor):
            def __init__(self,*args,**kwargs):super().__init__(model_file=str(Path(os.environ['AIMATTERLAB_NATIVE_STAGE'])/'model.pt'),device=device)
        patch(mod,'MiaonetCalculator',BoundMiao)
    if names&{'mattersim','mattersim-noselect'}:
        mod=importlib.import_module('magus.calculators.mattersim');factory=mod.MatterSimCalculator
        class BoundMatterSim:
            def __new__(cls,*args,**kw):raise ValueError('Select msim_pot.pth explicitly; no implicit MatterSim download')
            @classmethod
            def from_checkpoint(cls,path,*args,_factory=factory,**kw):
                p=Path(path).resolve()
                if not p.is_relative_to(root):raise ValueError('Select MatterSim weights through the resource catalog')
                kw['device']=device;return _factory.from_checkpoint(str(p),*args,**kw)
        patch(mod,'MatterSimCalculator',BoundMatterSim)
        msim_module=mod
        # The pinned active plugin has serial methods missing; use its own task worker in this allocation.
        for method,task in (('scf_serial','scf'),('relax_serial','relax')):
            def serial(self,frames,_task=task):
                return msim_module.calc_msim({**self.msim_setup,'task':_task},frames)
            patch(mod.MSIMCalculator,method,serial)
    if names&{'dp','dp-noselect','dp-otf'}:
        try:from deepmd.infer import DeepPot
        except ImportError:from deepmd.tf.infer import DeepPot
        import dpdata
        mod=importlib.import_module('magus.calculators.dpmd')
        class NativePotential:
            def __init__(self,path):self.model=DeepPot(path)
            def get_type_map(self):return self.model.get_type_map()
            def get_ntypes(self):return self.model.get_ntypes()
            def eval(self,coords,cells,atom_types,keep_prob=1.):
                if keep_prob!=1.:
                    # Legacy dropout graphs must actually implement keep_prob; never emulate uncertainty.
                    try:return self.model.eval(coords,cells,atom_types,keep_prob=keep_prob)
                    except TypeError as exc:raise ValueError('This active DP configuration needs a dropout-capable graph; choose keepProb: 1 for deterministic graphs') from exc
                return self.model.eval(coords,cells,atom_types)
        patch(mod,'DeepPotential',NativePotential)
        old=mod.ASEDPData
        class Dataset(old,dpdata.MultiSystems):
            def __init__(self,*args,**kwargs):
                kwargs.setdefault('type_map',yaml.safe_load((root/'config.yaml').read_bytes())['symbols']);super().__init__(*args,**kwargs)
        patch(mod,'ASEDPData',Dataset)
        patch(mod,'LabeledSystem',lambda *,data:dpdata.LabeledSystem(data={**data,'orig':np.zeros(3)}))
        cls=mod.OTFDPCalculator;dp_train_native=cls.train;dp=mod.DPCalculator;dp_module=mod
        def dp_train(self,epoch=None,**kwargs):
            before=Path.cwd()
            try:return dp_train_native(self,epoch)
            finally:os.chdir(before)
        patch(cls,'train',dp_train)
        def fixed(self):
            p={**self.all_parameters,'work_dir':self.work_dir,'job_prefix':self.job_prefix,'calculator':'dp','model_file_name':self.model_file_name,'n_ensemble':self.n_ensemble,'keep_prob':self.keep_prob}
            # Native DPCalculator builds the filename beneath input_dir. Point to this freshly trained graph.
            obj=dp.__new__(dp);base.ASECalculator.__init__(obj,**p)
            obj.scf_calc=obj.relax_calc=dp_module.DPEnsemble(str(Path(self.ml_dir)/self.model_file_name),{s:i for i,s in enumerate(self.symbols)},self.n_ensemble,self.keep_prob)
            return obj
        def scf(self,frames):return fixed(self).scf(frames)
        def relax(self,frames):
            calc=fixed(self);original=calc.relax_;records=[]
            def evaluate(atoms=None,properties=('energy',),system_changes=None):
                calculate(atoms,properties,system_changes)
                records.append((atoms.copy(),float(calc.scf_calc.results['max_force_std'])))
            calculate=calc.scf_calc.calculate;calc.scf_calc.calculate=evaluate
            # Upstream OTF preselect consumes per-step trajectories that ASECalculator otherwise discards.
            result=[]
            for i,a in enumerate(frames):
                out=original([a],logfile=f'active-{i}.log',trajname=f'active-{i}.traj')
                if out:
                    hist=read(Path(calc.calc_dir)/f'active-{i}.traj',':')
                    for image in hist:
                        matched=[std for geometry,std in records if np.array_equal(geometry.numbers,image.numbers) and np.allclose(geometry.positions,image.positions,rtol=0,atol=1e-9) and np.allclose(geometry.cell,image.cell,rtol=0,atol=1e-9)]
                        if not matched:raise ValueError('Missing per-step DP uncertainty for the native active-learning trajectory')
                        image.info['max_force_std']=matched[-1];image.info.setdefault('identification',a.info.get('identification',i))
                    out[0].info['trajs']=hist;result+=out
            return result
        patch(cls,'scf_',scf);patch(cls,'relax_with_dp',relax)
        if 'dp-noselect' in names:
            try:from deepmd.calculator import DP
            except ImportError:from deepmd.tf.calculator import DP
            patch(importlib.import_module('magus.calculators.deeppot'),'DP',DP)
    if names&{'mtp','mtp2','mtp-lammps','mtp-noselect'}:
        mod=importlib.import_module('magus.calculators.mtp')
        # Correct two upstream fixed-potential source paths while retaining native CFG conversion.
        def mtp_scf(self,frames):
            work=Path(self.calc_dir)/'epoch00';work.mkdir(exist_ok=True);source=Path(getattr(self,'ml_dir',self.input_dir))/'pot.mtp';shutil.copyfile(source,work/'pot.mtp')
            mtp_module.dump_cfg(frames,str(work/'to_scf.cfg'),self.symbol_to_type)
            subprocess.run([shlex.split(executable('mlp'))[0],'calc-efs',str(work/'pot.mtp'),str(work/'to_scf.cfg'),str(work/'scf_out.cfg')],check=True)
            result=mtp_module.load_cfg(str(work/'scf_out.cfg'),self.type_to_symbol)
            for a in result:a.info['enthalpy']=(a.info['energy']+self.pressure*GPa*a.get_volume())/len(a)
            return result
        mtp_module=mod
        patch(mod.MTPNoSelectCalculator,'scf_',mtp_scf);patch(mod.MTPSelectCalculator,'scf_',mtp_scf)
    from magus_native_plugins import bind as plugin_binding
    from magus_native_training import bind as training_binding
    plugin_binding(root,names,device,programs,patch,executable,file)
    training_binding(root,names,device,patch,executable)
    original=registry.get_one_calculator
    def create(params):
        from magus.config_names import camel2snake
        p={**params,**{camel2snake(k):v for k,v in params.items()}};name=p.get('calculator');stage=p.get('job_prefix');folder=root/'inputFold'/stage
        folder.mkdir(parents=True,exist_ok=True)
        os.environ['AIMATTERLAB_NATIVE_STAGE']=str(folder)
        events.append({'kind':'calculator','calculator':name,'stage':stage,'status':'constructing'})
        p['mode']='serial';p['device']=device
        if name=='ani' and not (folder/'ani.yaml').exists():(folder/'ani.yaml').write_text('{}\n')
        if name in ('emt','lj') and not (folder/(name+'.yaml')).exists():(folder/(name+'.yaml')).write_text('{}\n')
        if name in ('mace','mace-noselect','mace-cluster'):
            if name!='mace':p['mace_setup_file']=file(stage,'mace_setting.yaml')
            else:p['mace_runner']=''
            card=folder/'mace_setting.yaml'
            if card.exists():
                config=yaml.safe_load(card.read_bytes()) or {};config['device']=device
                if 'optimizer' in config:p['optimizer']=config.pop('optimizer')
                for key in ('model_paths','model'):
                    if key in config:
                        value=config[key];config[key]=[file(stage,Path(n).name) for n in value] if isinstance(value,list) else file(stage,Path(value).name)
                card.write_text(yaml.safe_dump(config))
        if name=='miao':file(stage,'model.pt')
        if name in ('mattersim','mattersim-noselect'):
            p['msim_runner']=shlex.quote(sys.executable)
            card=folder/'mattersim_setting.yaml'
            if card.exists():
                config=yaml.safe_load(card.read_bytes()) or {};config['potFile']=file(stage,'msim_pot.pth')
                if 'optimizer' in config:p['optimizer']=config.pop('optimizer')
                card.write_text(yaml.safe_dump(config))
        if name in ('mtp','mtp2','mtp-lammps','mtp-noselect'):p.update(mtp_runner='',mtp_exe=executable('mlp'))
        if name in ('lammps','intermol_lmp'):p['exe_cmd']=executable('lmp')+' -in in.lammps' if name=='lammps' else executable('lmp')+' '
        if name in ('gromacs','intermol_lmp'):
            p['top']=file(stage,Path(p['top']).name);p['smiles']=[file(stage,Path(n).name) for n in p.get('smiles',[])]
            if name=='intermol_lmp':
                executable('intermol');p['intermol_path']=str(Path(programs['intermol']['path']).parent)
        if name in ('espresso','qe'):p['exe_cmd']=executable('pw')+' < input > output'
        if name=='confine':p['exe_cmd']=executable('vasp_confine')
        if name=='nep':
            for n in ('train.xyz','test.xyz'):(folder/n).touch(exist_ok=True)
        if name=='abacus':p.update(abacus_exe=shlex.split(executable('abacus'))[0],mpi_cmd='',pseudo_dir=str(folder),basis_dir=str(folder))
        if name=='dftb':os.environ['ASE_DFTB_COMMAND']=executable('dftb')+' > PREFIX.out';os.environ['DFTB_PREFIX']=str(folder)+'/'
        if name=='gaussian':os.environ['ASE_GAUSSIAN_COMMAND']=executable('gaussian')+' < PREFIX.com > PREFIX.log'
        obj=original(p)
        if name=='gromacs':
            gm=importlib.import_module('magus.calculators.gromacs');obj.scf_calc=obj.relax_calc=gm.GROMACS(pressure=obj.pressure,top=p['top'],smiles=p['smiles'])
        if name=='siesta':obj.siesta_setup['_stage']=str(folder)
        if name=='castep':
            for k in ('xc_functional','pspot','suffix','cut_off_energy'):obj.castep_setup.setdefault(k,getattr(obj,k))
            obj.castep_setup.setdefault('kpts',{'density':10,'gamma':True,'even':False})
        if name=='gulp':obj.gulp_setup['exe_cmd']=executable('gulp')+' < input > output'
        if name in ('mace','mattersim','nep','dp-otf'):obj.J=Allocation();obj.wait_time=0
        if name=='mtp-lammps':obj.lammps_setup.update(exe_cmd=executable('lmp_mtp')+' -in in.lammps',units='metal',write_mass=True)
        if hasattr(obj,'updatedataset'):
            update=obj.updatedataset
            obj.updatedataset=lambda frames:update(labels(frames))
        def scoped(method,key):
            def call(*args,**kwargs):
                previous=Path.cwd();active=os.environ.get('AIMATTERLAB_NATIVE_STAGE');os.environ['AIMATTERLAB_NATIVE_STAGE']=str(folder)
                try:
                    if key in ('scf_','relax_'):
                        os.chdir(obj.calc_dir);obj.cp_input_to()
                    return method(*args,**kwargs)
                finally:
                    os.chdir(previous)
                    if active is None:os.environ.pop('AIMATTERLAB_NATIVE_STAGE',None)
                    else:os.environ['AIMATTERLAB_NATIVE_STAGE']=active
            return call
        for method in ('scf_','relax_','train','select','updatedataset','get_loss','calc_efs','expand_perturb'):
            if callable(getattr(obj,method,None)):setattr(obj,method,scoped(getattr(obj,method),method))
        events.append({'kind':'calculator','calculator':name,'stage':stage,'status':'ready'})
        return obj
    patch(registry,'get_one_calculator',create);patch(base,'get_one_calculator',create)
    try:yield
    finally:
        for restore in reversed(restores):restore()
