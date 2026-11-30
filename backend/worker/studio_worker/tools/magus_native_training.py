"""Allocation-local trainers and selection helpers; native scientific implementations stay authoritative."""
import importlib
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess


def bind(root,names,device,patch,executable):
    import numpy as np
    from magus.populations.populations import Population
    from magus.utils import apply_perturb

    def preserve_cwd(method):
        def call(self,*args,**kwargs):
            previous=Path.cwd()
            try:return method(self,*args,**kwargs)
            finally:os.chdir(previous)
        return call

    def perturb(self,frames):
        p=getattr(self,'all_parameters',{});n=p.get('n_perturb',p.get('nPerturb',0))
        if not n:return frames
        result=apply_perturb(frames,n,p.get('amp_atom_move',p.get('ampAtomMove',.05)),p.get('amp_lat_move',p.get('ampLatMove',.05)),p.get('perturb_keep_init',p.get('perturbKeepInit',True)),rndType=p.get('shake_type',p.get('shakeType','uniform')))
        return frames.__class__(result) if isinstance(frames,Population) else result

    # Native naive handles relaxation chaining only. Forward ML lifecycle operations to its stages.
    from magus.calculators.base import AdjointCalculator
    def chain_train(self,**kwargs):
        for calc in self.calclist:
            if callable(getattr(calc,'train',None)):calc.train(**kwargs)
    def chain_update(self,frames):
        for calc in self.calclist:
            if callable(getattr(calc,'updatedataset',None)):calc.updatedataset(frames)
    patch(AdjointCalculator,'train',chain_train);patch(AdjointCalculator,'updatedataset',chain_update)
    patch(AdjointCalculator,'trainset',property(lambda self:self.calclist[-1].trainset))
    patch(AdjointCalculator,'init_times',property(lambda self:max(getattr(c,'init_times',0) for c in self.calclist)))
    for key in ('select','expand_perturb','get_loss','calc_efs'):
        def forward(self,*args,_key=key,**kwargs):return getattr(self.calclist[-1],_key)(*args,**kwargs)
        patch(AdjointCalculator,key,forward)

    if 'mace' in names:
        module=importlib.import_module('magus.calculators.mace')
        def descriptors(self,frames,_mod=module):
            calc=_mod.MACEAseCalculator(model_paths=str(Path(self.ml_dir)/'mace_desc.model'),device=device)
            result=[]
            for source in frames:
                atoms=source.copy();atoms.info['descriptor']=np.mean(calc.get_descriptors(atoms),axis=0);result.append(atoms)
            return frames.__class__(result) if isinstance(frames,Population) else result
        patch(module.MACECalculator,'desc_',descriptors)
        patch(module.MACECalculator,'select',preserve_cwd(module.MACECalculator.select))
        def mace_loss(self,frames):
            predicted=self.calc_efs(frames)
            target=[a.info['energy']/len(a) if 'energy' in a.info else a.get_potential_energy()/len(a) for a in frames]
            return [float(np.mean(np.abs(np.asarray(target)-[a.info['energy']/len(a) for a in predicted])))]
        patch(module.MACECalculator,'get_loss',mace_loss)

    if 'mattersim' in names:
        module=importlib.import_module('magus.calculators.mattersim')
        patch(module.MSIMCalculator,'train',preserve_cwd(module.MSIMCalculator.train))
        patch(module.MSIMCalculator,'select',preserve_cwd(module.MSIMCalculator.select))
        def loss(self,frames):
            predicted=self.calc_efs(frames)
            target=[a.info['energy']/len(a) if 'energy' in a.info else a.get_potential_energy()/len(a) for a in frames]
            return [float(np.mean(np.abs(np.asarray(target)-[a.info['energy']/len(a) for a in predicted])))]
        patch(module.MSIMCalculator,'get_loss',loss)

    if 'nep' in names:
        module=importlib.import_module('magus.calculators.nep');native=module.PyNEPCalculator.train
        def train(self,_native=native,**kwargs):
            previous=Path.cwd()
            try:return _native(self)
            finally:os.chdir(previous)
        patch(module.PyNEPCalculator,'train',train)
        patch(module.PyNEPCalculator,'expand_perturb',perturb)

    if 'dp-otf' in names:
        module=importlib.import_module('magus.calculators.dpmd')
        def train(self,epoch=None,**kwargs):
            from importlib.metadata import version
            folder=Path(self.ml_dir);card=folder/'input.json';config=json.loads(card.read_bytes());training=config.setdefault('training',{})
            training['numb_steps']=int(self.n_epoch if epoch is None else epoch)
            config.setdefault('model',{})['type_map']=list(self.symbols)
            # Point the native exporter and trainer at the same composition systems.
            self.dpdata.to_deepmd_npy(str(folder/'data'))
            systems=[str(p.parent) for p in sorted((folder/'data').rglob('type.raw'))]
            if not systems:raise ValueError('DeePMD training requires labeled structures')
            if 'training_data' in training:training['training_data']['systems']=systems
            else:training['systems']=systems
            card.write_text(json.dumps(config,indent=2)+'\n');program=[*shlex.split(executable('dp')),*(['--tf'] if version('deepmd-kit').split('.',1)[0]=='3' else [])]
            cmd=[*program,'train','input.json'];model=folder/self.model_file_name
            if model.exists():cmd+=['-f',self.model_file_name]
            with (folder/'native-train.log').open('ab') as log:
                subprocess.run(cmd,cwd=folder,stdout=log,stderr=subprocess.STDOUT,check=True)
                subprocess.run([*program,'freeze','-o',self.model_file_name],cwd=folder,stdout=log,stderr=subprocess.STDOUT,check=True)
        patch(module.OTFDPCalculator,'train',train)
        patch(module.OTFDPCalculator,'expand_perturb',perturb)

    if names & {'mtp','mtp2','mtp-lammps','mtp-noselect'}:
        module=importlib.import_module('magus.calculators.mtp')
        def relax(self):
            program=shlex.split(executable('mlp'))
            args=['relax','mlip.ini',f'--pressure={self.pressure}','--cfg-filename=to_relax.cfg',f'--force-tolerance={self.force_tolerance}',f'--stress-tolerance={self.stress_tolerance}',f'--min-dist={self.min_dist}','--log=mtp_relax.log','--save-relaxed=relaxed.cfg']
            if hasattr(self,'ml_dir'):args += [f'--iteration-limit={self.mtp_relax_step}','--save-unrelaxed=unrelaxed.cfg']
            subprocess.run([*program,*args],check=True)
            # Serial and MPI-capable builds differ in whether they produce rank suffixes.
            for name in ('relaxed.cfg','unrelaxed.cfg','B-preselected.cfg'):
                target=Path(name);parts=sorted(Path.cwd().glob(name+'?*'))
                if parts:
                    with target.open('wb') as output:
                        for part in parts:
                            with part.open('rb') as stream:shutil.copyfileobj(stream,output)
                elif not target.exists() and name!='relaxed.cfg':target.touch()
            if hasattr(self,'ml_dir'):
                with Path('all_after_relax.cfg').open('wb') as output:
                    for name in ('relaxed.cfg','unrelaxed.cfg'):
                        with Path(name).open('rb') as stream:shutil.copyfileobj(stream,output)
        patch(module.MTPNoSelectCalculator,'relax_with_mtp',relax);patch(module.MTPSelectCalculator,'relax_with_mtp',relax)
        native_train=module.MTPSelectCalculator.train
        patch(module.MTPSelectCalculator,'train',lambda self,epoch=None,**kwargs:native_train(self,epoch))
        for cls in (module.MTPSelectCalculator,module.TwoShareMTPCalculator):patch(cls,'expand_perturb',perturb)
        shared_train=module.TwoShareMTPCalculator.train
        patch(module.TwoShareMTPCalculator,'train',lambda self,**kwargs:shared_train(self))
