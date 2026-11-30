"""Offline contract checks; no science imports, program execution, SSH or job-service calls."""
import ast
import json
import sys
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend/worker'))
from studio_worker.tools import magus_adapter as adapter, magus_external as ext
from studio_worker.tools.magus_queue_recipes import recipes
from studio_worker.tools.resource_tool_manifest import args_for, manifest


def rejected(fn,*args):
    try:fn(*args)
    except ValueError:return
    raise AssertionError('Expected rejected binding: '+str(args))


def check_cards(source):
    from tempfile import TemporaryDirectory
    from zipfile import ZipFile
    from hashlib import sha256
    from types import SimpleNamespace
    from studio_worker.tools import magus_external_cards as cards,magus_external_card_runs as runs
    example=source/'examples/03--4-MgAlO-fix-GULP/inputFold'
    # Native reads the first relaxation line even on the scf_serial path. Verify that AST fact without importing MAGUS.
    tree=ast.parse((source/'magus/calculators/gulp.py').read_bytes());native=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='calc_gulp')
    opens=[n.args[0].value for n in ast.walk(native) if isinstance(n,ast.Call) and getattr(n.func,'id',None)=='open' and isinstance(n.args[0],ast.Constant)]
    assert 'goption.relax' in opens and 'goption.scf' not in opens
    siesta_tree=ast.parse((source/'magus/calculators/siesta.py').read_bytes());siesta_cls=next(n for n in siesta_tree.body if isinstance(n,ast.ClassDef) and n.name=='siestaCalculator')
    serial=next(n for n in siesta_cls.body if isinstance(n,ast.FunctionDef) and n.name=='scf_serial');assert any(isinstance(n,ast.keyword) and n.arg=='nsw' and isinstance(n.value,ast.Constant) and n.value.value==0 for n in ast.walk(serial))
    assert [p.name for p in sorted(example.glob('Gulp*'))]==['Gulp1','Gulp2','Gulp3','Gulp4']
    for d in sorted(example.glob('Gulp*')):
        assert cards.gpot((d/'gpot').read_text(),['Mg','Al','O'])['pair_terms']==(3 if d.name=='Gulp4' else 9)
        if 'opti' in (line:=(d/'goption.relax').read_text()).split():
            cards.gulp_options(line,'relax');rejected(cards.gulp_options,line,'scf')
    rejected(cards.gpot,'species\nSi 0\nlibrary external.lib',['Si']);rejected(cards.gulp_options,'opti\ninput other','relax')
    two={'symbols':['Si','O'],'MainCalculator':{'calculator':'siesta','mode':'serial','jobPrefix':'Sample','append_fdf':'preset.fdf'}};files={'config.yaml','structures.traj',*('inputFold/Sample/'+n for n in ('Si.psf','O.psf','preset.fdf'))}
    assert len(ext.settings('siesta','scf',two,files)['pseudopotentials'])==2
    rejected(ext.settings,'siesta','scf',two,files-{'inputFold/Sample/O.psf'});rejected(ext.settings,'siesta','scf',{**two,'pressure':1},files)
    fdf='MD.TypeOfRun CG\nMD.NumCGsteps 50\nMD.MaxForceTol 0.03 eV/Ang\n';assert cards.fdf(fdf,'relax')['MD.NumCGsteps']=='50' and cards.fdf('MD.NumCGsteps 0\n','scf')
    for bad in ('%include other','MD.NumCGsteps 1','MD.TypeOfRun Lua','MD.VariableCell true','DM.Tolerance NaN','MD.NumCGsteps 0\nmd.numcgsteps 0'):rejected(cards.fdf,bad,'scf')
    from studio_worker.tools import magus_castep as cp
    castep_tree=ast.parse((source/'magus/calculators/castep.py').read_bytes());native_cls=next(n for n in castep_tree.body if isinstance(n,ast.ClassDef) and n.name=='CastepCalculator')
    assert not {'relax_serial','scf_serial'}&{getattr(n,'name',None) for n in native_cls.body}
    assert cp.parameters('calculate_stress: true\nmax_scf_cycles : 90','scf')=={'calculate_stress':True,'max_scf_cycles':90}
    for card in ('# ASE_INTERFACE _directory : elsewhere','continuation : default','task : BandStructure','calculate_stress: false','geom_max_iter: 12','calculate_stress: true'):rejected(cp.parameters,'calculate_stress: true\n'+card,'scf')
    with TemporaryDirectory() as td:
        root=Path(td);p=root/'raw.castep';p.write_text('Files used for pseudopotentials:\n Si Si_00PBE.usp\n O O_00PBE.usp\n\n')
        cp.reported_potentials(p,{'Si':'Si_00PBE.usp','O':'O_00PBE.usp'});rejected(cp.reported_potentials,p,{'Si':'different.usp','O':'O_00PBE.usp'})
        folder=root/'owned frame';folder.mkdir();(folder/'input').write_text('reviewed data');program='/registered path/not executed'
        def sink(argv,**kw):
            assert argv==[program] and kw['cwd']==folder and kw['stdin'].read()==b'reviewed data' and 'shell' not in kw;kw['stdout'].write(b'placeholder');return SimpleNamespace(returncode=0)
        with patch.object(runs.subprocess,'run',side_effect=sink) as proc:runs._run(program,folder,'input','output');assert proc.call_count==1
        with ZipFile(root/'raw.zip','x') as z:rec=runs.Records(root,z);rec.save(0,folder,['input','output']);rejected(rec.save,0,folder,['input'])
        with ZipFile(root/'raw.zip') as z:assert rec.frames[0]['input']['sha256']==sha256(z.read('frame-0000/input')).hexdigest()


def check(source):
    upstream=json.loads((source/'aimlab-tools/manifest.json').read_bytes())
    inventory=json.loads((ROOT/'contracts/tools/magus-native-inventory.json').read_bytes())
    mods=source/'magus/calculators'; registry=ast.parse((mods/'__init__.py').read_bytes())
    names=next(ast.literal_eval(n.value) for n in registry.body if isinstance(n,ast.Assign) and getattr(n.targets[0],'id',None)=='CALCULATOR_MODULES')
    assert names==inventory['calculators']
    for k,expected in [('gaussian',{'_new_calculator','scf_calc','relax_calc'}),('abacus',{'build_profile','get_calc','scf_serial','relax_serial'}),('castep',{'scf_job','relax_job','calc_castep'}),('siesta',{'get_calc','calc_siesta','scf_serial','relax_serial'}),('gulp',{'calc_gulp','scf_serial','relax_serial'})]:
        assert expected<={n.name for n in ast.walk(ast.parse((mods/(names[k]+'.py')).read_bytes())) if isinstance(n,ast.FunctionDef)}
    commands={'magus':'/static/magus','python':'/static/python'}
    env={'executables':commands,'magus_source':{'source_commit':inventory['source_commit']},'magus_registered_runtime':{'programs':{ext.program_key(k):{'path':'/static/'+ext.program_key(k)} for k in ext.BACKENDS}}}
    env['magus_registered_runtime']['programs']['dp']['deepmd']={'models':{'Si':{'sha256':'a'*64,'type_map':['Si']}}}
    rows=[r for r in recipes(Path('/static/fixtures')) if ext.recipe_backend(r['id'])];assert {r['id'] for r in rows}=={'magus-calculate-external-'+k+s for k in ext.BACKENDS for s in (('','-cuda') if k in ext.cards.DEEPMD else ('',))}
    for r in rows:
        manifest(r,'custom');name=ext.recipe_backend(r['id']);driver=r['source']['executable'];assert all((Path(driver).parent/f).is_file() for f in r['support_files'])
        assert r['dependencies']==ext.dependencies(name)
        rejected(ext.queue_identity,r,{'environment':{'executables':{}}})
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as temp:
            binary=Path(temp)/'program';binary.write_bytes(b'non-executed placeholder');binary.chmod(0o700)
            profile={'environment':{'executables':{k:str(binary) for k in ext.dependencies(name)}}}
            if name in ext.cards.DEEPMD:
                from hashlib import sha256
                binary.with_name(binary.name+'.models.json').write_text(json.dumps({'schema':'aimatterlab-deepmd-tf-v1','program_sha256':sha256(binary.read_bytes()).hexdigest(),'versions':{'deepmd-kit':'fixture','tensorflow':'fixture'},'models':{'Si':{'path':'/site/Si.pb','sha256':'a'*64,'type_map':['Si']}}}))
            if name=='confine':
                from hashlib import sha256
                binary.with_name(binary.name+'.confine.json').write_text(json.dumps({'schema':'aimatterlab-confined-vasp-v1','patch':'fixture','program_sha256':sha256(binary.read_bytes()).hexdigest(),'potentials':{'Si':{'path':'/licensed/Si/POTCAR','sha256':'a'*64}}}))
            old=ext.queue_identity(r,profile);assert old[ext.program_key(name)]['size']==binary.stat().st_size and old[ext.program_key(name)]['path']==str(binary)
            binary.write_bytes(b'changed')
            if name in ('confine',*ext.cards.DEEPMD):rejected(ext.queue_identity,r,profile)
            else:assert old!=ext.queue_identity(r,profile)
            if 'bwrap' in r['dependencies']:del profile['environment']['executables']['bwrap'];rejected(ext.queue_identity,r,profile)
        for mode in ('scf','relax'):
            fs={f['filename']:'unused' for f in r['inputs'].values()};opts={'external_backend':name,'mode':mode};cfg={'symbols':['Si'],'MainCalculator':{'calculator':name,'jobPrefix':'ABACUS' if name=='abacus' else 'G','mode':'serial'}};c=cfg['MainCalculator']
            if name=='abacus':c.update(pp_map={'Si':'species.upf'},parameters={'calculation':'scf' if mode=='scf' else 'cell-relax','ecutwfc':60})
            elif name in ext.cards.DEEPMD:
                c.update(jobPrefix='DP');opts['model_device']='cuda' if r['id'].endswith('-cuda') else 'cpu'
            elif name=='castep':c.update(jobPrefix='Castep',kpts=[2,2,2])
            elif name=='confine':c.update(jobPrefix='Confine',structureType='confined_1d',LJ_D=[1],LJ_A=[2],LJ_W=[3])
            elif name=='siesta':c.update(jobPrefix='SIESTA',append_fdf='preset.fdf',xc='PBE')
            elif name=='gulp':c.update(jobPrefix='Gulp')
            elif name=='mtp-noselect':c.update(jobPrefix='MTP')
            else:c.update(relaxLattice=False,basis='6-31+G*',xc='B3LYP',scf='maxcycle=100')
            assert ext.settings(name,mode,cfg,fs)['mode']==mode
            run={'engine':'magus.calculate','parameters':opts,'inputs':fs}
            with patch.object(adapter,'source_manifest',return_value=(source,upstream)),patch.object(adapter,'executables',return_value=(commands['magus'],commands['python'])):
                local=adapter.prepare('magus.calculate',run,env)
                rejected(adapter.prepare,'magus.calculate',run,{**env,'magus_registered_runtime':{}})
            suffix='-cuda' if opts.get('model_device')=='cuda' else '';queued=[commands['python'],driver,*args_for(r,{'mode':mode})];assert local==[commands['python'],'-I','-B',driver,'local'+suffix,name,mode];assert queued[2:]==['queue'+suffix,name,mode];assert ext.native_args(*local[-2:])==ext.native_args(*queued[-2:])
            assert len(ext.collection({'bound_invocation':{'version':{'tool_executable':driver}},'command':queued}))==4+(name in ext.cards.NAMES)
            rejected(ext.settings,name,mode,{**cfg,'MainCalculator':{**c,'mode':'parallel'}},fs)
            rejected(ext.settings,name,mode,{**cfg,'MainCalculator':{**c,'exeCmd':'user command'}},fs)
            rejected(ext.settings,name,mode,cfg,{**fs,'unbound.dat':'ignored'})
            if name=='abacus':
                two={**cfg,'symbols':['Si','O'],'MainCalculator':{**c,'pp_map':{'Si':'species.upf','O':'O.upf'},'basis_map':{'Si':'Si.orb','O':'O.orb'},'parameters':{**c['parameters'],'basis_type':'lcao'}}};more={*fs,*('inputFold/ABACUS/'+f for f in ('O.upf','Si.orb','O.orb'))};assert ext.settings(name,mode,two,more)['symbols']==['Si','O'];rejected(ext.settings,name,mode,two,fs)
            else:rejected(ext.settings,name,mode,{**cfg,'MainCalculator':{**c,'basis':'gen'}},fs)
    check_cards(source)
    print(f'Passed: {len(rows)} native backends × two modes, local/queue/declaration binding, input cards, program identities and archival. No science or scheduling.')


if __name__=='__main__':
    check(Path(sys.argv[1]).resolve(strict=True))
