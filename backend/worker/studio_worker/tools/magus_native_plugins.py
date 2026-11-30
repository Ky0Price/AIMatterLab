"""Focused serial adapters for upstream plugins with missing or broken native entry points."""
import importlib
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess


def bind(root, names, device, programs, patch, executable, stage_file):
    import numpy as np
    from ase.io import read, write
    from ase.units import GPa, kJ, mol, nm
    from ase.calculators.calculator import Calculator, all_changes
    from ase.stress import full_3x3_to_voigt_6_stress

    if 'chgnet' in names:
        from chgnet.model.model import CHGNet
        import chgnet.model.dynamics as dynamics
        factory=dynamics.CHGNetCalculator
        def chgnet(*args, _factory=factory, **kwargs):
            folder=Path(os.environ['AIMATTERLAB_NATIVE_STAGE'])
            kwargs.update(model=CHGNet.from_file(str(folder/'chgnet.pth.tar')), use_device=device)
            return _factory(*args, **kwargs)
        patch(dynamics,'CHGNetCalculator',chgnet)

    if 'ani' in names:
        import torchani
        def ani(*args,**kwargs):
            import torch
            model=torch.load(Path(os.environ['AIMATTERLAB_NATIVE_STAGE'])/'ani-model.pt',map_location=device,weights_only=False)
            return model.to(device)
        patch(torchani.models,'ANI1ccx',ani)

    if 'm3gnet' in names:
        module=importlib.import_module('magus.calculators.m3gnet');pes=module.PESCalculator
        def m3gnet(potential,_factory=pes,**kwargs):return _factory(potential.to(device),**kwargs)
        patch(module,'PESCalculator',m3gnet)

    if 'miao' in names:
        module=importlib.import_module('magus.calculators.hotpp')
        calculate=module.MiaonetCalculator.calculate
        def miao(self, atoms=None, properties=None, system_changes=all_changes, _calculate=calculate):
            _calculate(self, atoms, properties, system_changes)
            # The upstream code transposes a flattened virial, losing tensor symmetrization.
            if 'stress' in self.results and atoms.pbc.any():
                import torch
                from ase.neighborlist import neighbor_list
                i,j,offset=neighbor_list('ijS',atoms,self.cutoff,self_interaction=False)
                data={'atomic_number':torch.tensor(atoms.numbers,dtype=torch.long,device=self.device),
                      'idx_i':torch.tensor(i,dtype=torch.long,device=self.device),'idx_j':torch.tensor(j,dtype=torch.long,device=self.device),
                      'coordinate':torch.tensor(atoms.positions,dtype=torch.double,device=self.device),
                      'n_atoms':torch.tensor([len(atoms)],dtype=torch.long,device=self.device),
                      'offset':torch.tensor(offset@atoms.cell,dtype=torch.double,device=self.device),
                      'scaling':torch.eye(3,dtype=torch.double,device=self.device).view(1,3,3),
                      'batch':torch.zeros(len(atoms),dtype=torch.long,device=self.device)}
                self.model(data,['stress'],create_graph=False)
                virial=data['virial_p'].detach().cpu().numpy().reshape(3,3)
                self.results['stress']=full_3x3_to_voigt_6_stress((virial+virial.T)/2/atoms.get_volume())
        patch(module.MiaonetCalculator,'calculate',miao)

    if 'castep' in names:
        module=importlib.import_module('magus.calculators.castep')
        def castep(self, frames, scf=False, _mod=module):
            self.cp_input_to()
            setup={**self.castep_setup,'castep_command':shlex.split(executable('castep'))[0],'castep_pp_path':self.input_dir}
            if scf:setup['scf']=True
            # Native SinglePoint still asks for .geom; use the actual .castep result if absent.
            native_read=_mod.read
            def images(path, *args, **kwargs):
                if str(path).endswith('.geom') and not Path(path).exists() and scf:
                    return native_read(str(path).removesuffix('.geom')+'.castep',format='castep-castep',index=':')
                return native_read(path,*args,**kwargs)
            _mod.read=images
            try:return _mod.calc_castep(setup,frames)
            finally:_mod.read=native_read
        patch(module.CastepCalculator,'scf_serial',lambda self,frames:castep(self,frames,True))
        patch(module.CastepCalculator,'relax_serial',castep)

    if 'siesta' in names:
        module=importlib.import_module('magus.calculators.siesta');factory=module.Relaxsiesta
        class Siesta(factory):
            def __init__(self,**kwargs):
                kwargs.update(command=executable('siesta')+' < PREFIX.fdf > PREFIX.out',pseudo_path=os.environ['AIMATTERLAB_NATIVE_STAGE'],symlink_pseudos=False)
                super().__init__(**kwargs)
            def set(self,**kwargs):
                if 'nsw' in kwargs:
                    kwargs.pop('nsw');kwargs['fdf_arguments']={**self.parameters.get('fdf_arguments',{}),'MD.NumCGsteps':0}
                return super().set(**kwargs)
        patch(module,'Relaxsiesta',Siesta)
        def append(self,atoms,properties=None,system_changes=None):
            from ase.calculators.siesta import Siesta as Base
            extra=getattr(self,'append_fdf',None);Base.write_input(self,atoms,properties=properties,system_changes=system_changes)
            if extra:
                path=Path(self.getpath(ext='fdf'))
                with path.open('a') as output:output.write('\n'+Path(extra).read_text()+'\n')
        patch(Siesta,'write_input',append)
        get_calc=module.get_calc
        def siesta(setup, _get=get_calc):
            previous=os.environ.get('AIMATTERLAB_NATIVE_STAGE');os.environ['AIMATTERLAB_NATIVE_STAGE']=setup['_stage']
            try:return _get(setup)
            finally:
                if previous is None:os.environ.pop('AIMATTERLAB_NATIVE_STAGE',None)
                else:os.environ['AIMATTERLAB_NATIVE_STAGE']=previous
        patch(module,'get_calc',siesta)

    if names & {'vasp','vaspc','confine'}:
        # A resource catalog directory named paw-library contains PBE/PW91/LDA PAW trees.
        def vasp(self,frames,scf=False):
            self.cp_input_to();folder=Path(self.input_dir);confined=self.all_parameters['calculator']!='vasp'
            setup=dict(self.vasp_setup)
            if confined:
                formatter=importlib.import_module('magus.formatting.vaspc');incar=formatter.load_incar()
                setup['pp_dir']=str(folder/'paw-library')+'/'
                for key in ('LJD','LJA','LJW'):
                    setup[key]=setup.get(key) or dict(zip(self.symbols,self.all_parameters[{'LJD':'LJ_D','LJA':'LJ_A','LJW':'LJ_W'}[key]]))
            from ase.calculators.vasp import Vasp
            result=[];program=executable('vasp_confine' if confined else 'vasp')
            for index,source in enumerate(frames):
                atoms=source.copy();atoms.pbc=True
                if confined:
                    formatter.dump_vaspc(atoms,setup,incar)
                    if scf:
                        with open('INCAR','a') as stream:stream.write('\nNSW = 0\nIBRION = -1\n')
                    with open('vasp-native.log','ab') as stream:subprocess.run(shlex.split(program),check=True,stdout=stream,stderr=subprocess.STDOUT)
                    final=read('OUTCAR',format='vasp-out',index=-1)
                else:
                    calc=Vasp(command=program,pp=str(folder/'paw-library'),setups=setup['pp_setup'])
                    calc.read_incar('INCAR')
                    if Path('KPOINTS').exists():calc.read_kpoints('KPOINTS')
                    calc.set(pstress=self.pressure*10,lwave=False,lcharg=False)
                    if scf:calc.set(nsw=0)
                    atoms.calc=calc;atoms.get_potential_energy();final=read('OUTCAR',format='vasp-out',index=-1)
                final.info.update(source.info);final.info.update(energy=float(final.get_potential_energy()),forces=final.get_forces(),stress=final.get_stress())
                final.info['enthalpy']=(final.info['energy']+self.pressure*GPa*final.get_volume())/len(final)
                final.pbc=source.pbc;final.calc=None;result.append(final);shutil.copyfile('OUTCAR',f'OUTCAR-{index}')
            return result
        for key in names & {'vasp','vaspc','confine'}:
            cls=importlib.import_module('magus.calculators.'+key).VaspCalculator
            patch(cls,'scf_serial',lambda self,frames:vasp(self,frames,True));patch(cls,'relax_serial',vasp)

    if 'gromacs' in names:
        gmx_module=importlib.import_module('magus.calculators.gromacs')
        class Gromacs(Calculator):
            implemented_properties=['energy','forces','stress']
            def __init__(self,pressure=0,top='',smiles=(),**kwargs):
                super().__init__();self.top=top;self.smiles=smiles;self.pressure=pressure
            def calculate(self,atoms=None,properties=None,system_changes=all_changes):
                super().calculate(atoms,properties,system_changes)
                folder=Path(self.top).parent;original=atoms.copy();standard=atoms.copy()
                expand,expanded=gmx_module.prepare(standard,self.smiles)
                rotation=np.linalg.solve(original.cell.array,standard.cell.array)
                volume=expanded.get_volume();copies=int(np.prod(expand));write('str_.gro',expanded)
                # Expand only the molecule counts, not arbitrary comment markers.
                lines=[];section=''
                for line in Path(self.top).read_text().splitlines():
                    match=re.match(r'\s*\[\s*([^]]+)\s*\]',line)
                    if match:section=match[1].strip().lower()
                    words=line.split(';',1)[0].split()
                    if section=='molecules' and len(words)==2 and not match:line=words[0]+' '+str(int(words[1])*copies)
                    lines.append(line)
                Path('native.top').write_text('\n'.join(lines)+'\n')
                for source in folder.iterdir():
                    if source.is_file() and source.suffix in ('.itp','.gro') and not Path(source.name).exists():shutil.copyfile(source,source.name)
                mdp=(folder/'scf.mdp').read_text();overrides={'integrator':'md','gen-vel':'no','continuation':'no','nsteps':'0','nstfout':'1','nstenergy':'1','nstcalcenergy':'1'}
                mdp='\n'.join(line for line in mdp.splitlines() if line.split('=',1)[0].strip().lower() not in overrides)
                Path('native.mdp').write_text(mdp+'\n'+'\n'.join(k+' = '+v for k,v in overrides.items())+'\n')
                gmx=shlex.split(executable('gmx'))
                subprocess.run([*gmx,'grompp','-c','str_.gro','-f','native.mdp','-p','native.top','-o','str_.tpr'],check=True)
                subprocess.run([*gmx,'mdrun','-deffnm','str_','-ntmpi','1','-nb','gpu' if device=='cuda' else 'cpu'],check=True)
                terms=['Potential',*['Vir-'+i+j for i in ('X','Y','Z') for j in ('X','Y','Z')]]
                subprocess.run([*gmx,'energy','-f','str_.edr','-o','native-energy.xvg'],input='\n'.join([*terms,'0','']),text=True,check=True)
                rows=[line for line in Path('native-energy.xvg').read_text().splitlines() if line and line[0] not in '#@']
                values=np.asarray([float(v) for v in rows[-1].split()[1:]])
                if len(values)!=10:raise ValueError('GROMACS did not return energy and all nine virial components')
                dump=subprocess.check_output([*gmx,'dump','-f','str_.trr'],text=True)
                forces=np.asarray([[float(v) for v in m] for m in re.findall(r'f\[\s*\d+\]\s*=\s*\{\s*([^,]+),\s*([^,]+),\s*([^}]+)\}',dump)])
                tags=expanded.arrays['is_reduced_cell'];ids=np.flatnonzero(tags>=0);ids=ids[np.argsort(tags[ids])]
                if forces.shape!=(len(expanded),3) or len(ids)!=len(original):raise ValueError('GROMACS force dump does not match the native atom map')
                # GROMACS P=2(Ekin-Xi)/V. ASE tensile-positive stress at zero kinetic energy is 2 Xi/V.
                tensor=values[1:].reshape(3,3)*2*(kJ/mol)/volume
                tensor=rotation@((tensor+tensor.T)/2)@rotation.T
                self.results.update(energy=values[0]*(kJ/mol)/copies,forces=(forces[ids]*(kJ/mol/nm))@rotation.T,stress=full_3x3_to_voigt_6_stress(tensor))
        patch(gmx_module,'GROMACS',Gromacs)

    if 'intermol_lmp' in names:
        module=importlib.import_module('magus.calculators.intermol_lmp');prepare=module.prepare;native=module.calc_lmps
        def intermol_prepare(atoms,*args,**kwargs):
            atoms.arrays['is_reduced_cell']=np.arange(len(atoms));result=prepare(atoms,*args,**kwargs)
            result.arrays['residuenumbers']=np.zeros(len(result),dtype=int);result.arrays['residuenames']=np.array(['MOL']*len(result));return result
        patch(module,'prepare',intermol_prepare)
        def intermol(setup,frames,**kwargs):
            result=native(setup,frames,**kwargs)
            for atoms in result or []:
                # Native metal-unit pressure is bar; upstream stores GPa rather than ASE units.
                stress=np.asarray(atoms.info['stress'])
                if np.array_equal(stress,[-1]*6):raise ValueError('LAMMPS did not report the full stress tensor')
                atoms.info['stress']=stress*GPa
            return result
        patch(module,'calc_lmps',intermol)
