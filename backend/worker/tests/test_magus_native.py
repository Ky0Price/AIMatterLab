"""Pinned CLI binding and negative cases. No licensed binaries or potentials are used."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from studio_worker.tools import magus_utilities as utility
from studio_worker.tools.magus_queue_recipes import recipes
from studio_worker.tools.magus_vasp_input import inspect


class NativeMagus(unittest.TestCase):
    def test_confine_native_settings_and_partial_occupation(self):
        from studio_worker.tools import magus_external as e,magus_confine as c
        cfg={'symbols':['Sn','Se'],'structureType':'confined_1d','MainCalculator':{'calculator':'confine','mode':'serial','jobPrefix':'C','ppLabel':['_d',''],'LJ_D':[1,2],'LJ_A':[3,4],'LJ_W':[5,6]}}
        files={'config.yaml','structures.traj','inputFold/C/INCAR'};q=e.settings('confine','scf',cfg,files)
        self.assertEqual((q['optcell'],q['paw_labels'],q['wall']['LJ_A']),('001',{'Sn':'Sn_d','Se':'Se'},{'Sn':3,'Se':4}))
        for changes in ({'exeCmd':'vasp_std'},{'ppDir':'/tmp/'},{'LJ_W':[5]},{'structureType':'confined_2d'}):
            with self.assertRaises(ValueError):e.settings('confine','scf',{**cfg,'MainCalculator':{**cfg['MainCalculator'],**changes}},files)
        with self.assertRaises(ValueError):e.file_map('confine',files|{'inputFold/C/POTCAR'})
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)/'EIGENVAL';header='header\n'*5+'2 2 2\n';rows='\n0 0 0 0.5\n1 0.0 2.0\n2 2.0 0.0\n\n0 0 1 0.5\n1 1.0 2.0\n2 3.0 0.0\n';p.write_text(header+rows);gap=c.occupations(p)
            self.assertEqual((gap['direct_gap_eV'],gap['indirect_gap_eV']),(2.,1.));p.write_text(header+rows.replace('1 1.0 2.0','1 1.0 1.5'));self.assertIsNone(c.occupations(p)['indirect_gap_eV'])

    def test_dftb_ordered_pairs_and_model_independent_activation(self):
        from studio_worker.tools import magus_dftb_plan as d
        names={n for n,_ in d.files('HC','SCC2').values()};self.assertEqual(d.ports('HC',names),d.files('HC','SCC2'))
        trace='Reading SK-files:\n../../../inputFold/SCC2/C-H.skf\nDone.\n';self.assertEqual(d.reported_pairs(trace,'SCC2',names),['inputFold/SCC2/C-H.skf']);self.assertIsNone(d.reported_pairs('release 24.1','SCC2',names))
        with self.assertRaises(ValueError):d.reported_pairs(trace.replace('C-H','O-H'),'SCC2',names)
        for wrong in (names-{'inputFold/SCC2/H-C.skf'},names|{'inputFold/SCC2/O-H.skf'},(names-{'inputFold/SCC2/C-H.skf'})|{'inputFold/old/C-H.skf'}):
            with self.assertRaises(ValueError):d.ports('HC',wrong)
        entry='/worker/'+d.DRIVER;exe={'path':'/opt/bin/dftb+','size':100,'sha256':'a'*64};rt={'release':'24.1','program':exe['path'],'program_sha256':exe['sha256'],'libraries_sha256':'b'*64,'ase':'3.26','numpy':'2','ase_driver_sha256':'c'*64}
        v={'tool_executable':entry,'magus_programs':{'dftb':exe},'files':{'/tools/dftb':exe['sha256']},'resolved_files':{'/tools/dftb':exe['path']},'activation_id':'active','magus_dftb':rt};cmd=['/env/python',entry,'queue','HC'];b={'argv':cmd,'version':v,'owner':{'kind':'magus-job','activation_id':'active'}};r={'engine':'private.'+d.RECIPE,'resources':{'gpus':0},'command':cmd,'bound_invocation':b}
        self.assertEqual(d.authorize(r,'HC',entry),rt)
        for bad in ({**r,'engine':'installation.check'},{**r,'resources':{'gpus':1}},{**r,'command':[*cmd[:-1],'C']},{**r,'bound_invocation':{**b,'owner':{'kind':'configuration','id':'setup'}}}):
            with self.assertRaises(ValueError):d.authorize(bad,'HC',entry)

    def test_deepmd_frozen_graph_selection_and_device_evidence(self):
        from studio_worker.tools import magus_deepmd as dp
        from studio_worker.tools.magus_resource_jobs import recipe_gpus
        h='c'*64;m={'sha256':h,'type_map':['Si','O']};site={'models':{'oxide':m}}
        plan={'backend':'dp','mode':'scf','device':'cuda','model':'oxide','model_sha256':h,'symbols':['Si','O'],**dp.controls('dp','scf',{'nEnsemble':2})}
        row={'frame':0,'model_sha256':h,'type_map':m['type_map'],'device':'cuda','gpu_kernel':'descrpt/ProdEnvMatA','evaluations':3,'primary_evaluations':1,'repeated_evaluations':2,'repeat_force_std_eV_A':0.,'stress_eV_A3':[0.]*6,'enthalpy_eV_atom':-1.};dp.check_frame(plan,site,row,0)
        for change in ({'evaluations':2},{'gpu_kernel':None},{'type_map':['O','Si']},{'model_sha256':'a'*64}):
            with self.assertRaises(ValueError):dp.check_frame(plan,site,{**row,**change},0)
        for config in ({'keepProb':.5},{'modelFileName':'/other/model.pb'}):
            with self.assertRaises(ValueError):dp.controls('dp','scf',config)
        self.assertEqual([recipe_gpus('magus-calculate-external-dp-noselect'+suffix) for suffix in ('','-cuda')],[0,1])

    def test_native_fit_ports_devices_and_outputs(self):
        from studio_worker.tools import magus_fit_plan as f
        from studio_worker.tools.magus_resource_jobs import recipe_gpus
        for recipe,(plugin,device) in f.RECIPES.items():
            self.assertEqual(recipe_gpus(recipe),int(device=='cuda'))
            self.assertEqual(f.operation({'fit_plugin':plugin,'model_device':device}),(plugin,device))
        cfg=f.controls('mace',{'type_map':['Si'],'epochs':1,'batch_size':1,'seed':0,'cutoff_A':4})
        with self.assertRaises(ValueError):f.controls('mace',dict(cfg,foundation_model='project.model'))
        self.assertEqual(f.dp_backend('3.1.1'),['--tf']);self.assertEqual(f.dp_backend('2.2.11'),[])
        entry=str(Path(f.__file__).with_name(f.DRIVER).resolve());run={'command':['python',entry,'queue','mace','cuda'],'bound_invocation':{'version':{'tool_executable':entry}}}
        self.assertEqual(set(f.collection(run)),{'simulation/'+n for n in (*f.outputs('mace'),f.REPORT,'magus-receipt.json')})
        self.assertFalse(f.collection({**run,'command':['python',entry,'queue','mace','other']}))

    def test_deepmd_export_checks_composition_and_atom_lineage(self):
        from studio_worker.tools import magus_dataset_plan as dp
        controls=dp.dp_controls({'type_map':['O','Si'],'stress_unit':'eV/A^3'})
        self.assertEqual(dp.ports(True,dp.DP)['previous'][0],'previous/data.traj')
        with self.assertRaises(ValueError):dp.dp_controls({**controls,'split_ratios':[8,1,1]})
        with self.assertRaises(ValueError):dp.dp_controls({**controls,'type_map':['O','O']})
        refs=[['previous/data.traj',0],['labels.traj',0]];s='O1Si1';sub=s+'/set.000';group={'atoms':2,'counts':[1,1],'frames':2,'sets':{'set.000':2}}
        q={'previous':True,'previous_frames':1,'new_frames':1,'controls':controls,'counts':{'previous':1,'new':1,'total':2,'systems':1},'systems':{s:group},'composition_frames':{'1,1':2},'composition_sources_sha256':dp.source_digest({'1,1':refs})}
        members={'data/'+s+'/'+k:'a'*64 for k in ('type.raw','type_map.raw',*('set.000/'+k+'.npy' for k in ('box','coord','energy','force','virial')))}
        rows={'members':members,'files':{sub:[[*refs[0],[0,1]],[*refs[1],[1,0]]]}};dp.verify_dp(q,rows)
        with self.assertRaises(ValueError):dp.verify_dp(q,{**rows,'files':{sub:list(reversed(rows['files'][sub]))}})
        rows['files'][sub][1][-1]=[0,0]
        with self.assertRaises(ValueError):dp.verify_dp(q,rows)

    def test_dataset_update_matches_native_mix_even_after_append(self):
        from studio_worker.tools import magus_dataset_plan as ds
        controls=ds.controls({'seed':5,'stress_unit':'eV/A^3','train_mode':'mix','mix_ratio':1})
        q={'plugin':'mattersim','previous_counts':{'train':1,'valid':0,'test':0},'inputs':{},'new_frames':1,'controls':controls};a=['labels.traj',0];old=['previous/all_train.xyz',0];rows={n:[] for n in ds.files()}
        rows.update({'new_train.xyz':[a],'all_train.xyz':[old,a],'train.xyz':[a,a]});counts={k:{'previous':0,'new':0,'cumulative':0,'effective':0,'repeated_source_rows':0} for k in ds.PARTS};counts['train'].update(previous=1,new=1,cumulative=2,effective=2,repeated_source_rows=1)
        summary={**q,'counts':counts,'outputs':{},'model_fits':0,'reference_calculations':0};idx={'files':rows,'index_base':0,'inputs':{}}
        ds.verify_report(summary,q,{},idx)
        rows['train.xyz']=[old,old]
        with self.assertRaises(ValueError):ds.verify_report(summary,q,{},idx)
        with self.assertRaises(ValueError):ds.controls({'stress_unit':'GPa','seed':0})
        with self.assertRaises(ValueError):ds.operation({'dataset_plugin':'mace','model':'unreviewed.model'})

    def test_kim_queue_binds_operation_model_and_project(self):
        from studio_worker.tools import magus_kim_plan as kim
        rt={'model':{'id':'Si_M__MO_405512056662_005','path':'/opt/kim/pm.so','sha256':'a'*64},'driver':{'id':'Si_D__MD_405512056662_005','path':'/opt/kim/md.so','sha256':'b'*64},'api_version':'2.3','kimpy':'2.1','ase':'3.23','api_path':'/opt/kim/libkim-api.so.2','implementation_sha256':'c'*64}
        entry='/worker/'+kim.DRIVER;cmd=['/env/python',entry,'search','fixed'];v={'tool_executable':entry,'activation_id':'tested','magus_kim':rt}
        b={'argv':cmd,'owner':{'kind':'magus-job','activation_id':'tested'},'version':v};r={'engine':'private.magus-search-kim','resources':{'gpus':0},'bound_invocation':b,'command':cmd}
        self.assertEqual(kim.authorize(r,'search','fixed',entry),rt)
        for bad in ({**r,'engine':'private.magus-calculate-kim'},{**r,'bound_invocation':{**b,'owner':{'kind':'workflow'}}},{**r,'resources':{'gpus':1}},{**r,'command':[*cmd[:-1],'variable']}):
            with self.assertRaises(ValueError):kim.authorize(bad,'search','fixed',entry)
        cfg={'calculator':'KIM','mode':'serial','model':rt['model']['id'],'relaxLattice':False}
        kim.check_config({'MainCalculator':cfg},rt,'search','fixed')
        for settings in ({'model':'/project/pm.so'},{'mode':'parallel'},{'relaxLattice':True}):
            with self.assertRaises(ValueError):kim.check_config({'MainCalculator':{**cfg,**settings}},rt,'search','fixed')
        with self.assertRaises(ValueError):kim.options('search','scf')
        with self.assertRaises(ValueError):kim.binding({**rt,'driver':rt['model']})
        self.assertIn('final-generation.traj',kim.outputs('search'));self.assertNotIn('out.traj',kim.outputs('search'))
        self.assertEqual(kim.options('calculate','variable'),('relax',True))

    def test_stage_search_fitness_uses_native_keys_and_saved_rank(self):
        from studio_worker.tools import magus_search_fitness as fitness
        cfg={'Fitness':['Enthalpy','XRD'],'waveLength':1.54,'matchTol':2,'targetXrd':[[44.,38.],[47,100]]}
        plan=fitness.declaration(cfg);self.assertEqual(plan['xrd']['range_deg'],[36.,46.]);self.assertEqual(plan['xrd']['intensities'],[47,100])
        for patch_cfg in ({'targetXrd':[[44.,38.],[1]]},{'targetXrd':[[44.],[0]]},{'waveLength':0},{'Fitness':['Gap']},{'Fitness':['Ehull']},{'Fitness':['Enthalpy']},{'Fitness':['XRD','XRD']}):
            with self.assertRaises(ValueError):fitness.declaration({**cfg,**patch_cfg})
        info={'fitness':{'enthalpy':-2.,'XRD':-.25},'enthalpy':2.,'dominators':4,'MOGArank':5}
        row=fitness.saved(info,plan);ranges={};fitness.accumulate(ranges,row);self.assertEqual(ranges['XRD'],[-.25,-.25]);self.assertEqual(row['MOGArank'],5)
        counts={'population_calls':4,'frame_visits':18,'diffraction_matches':18}
        fitness.verify(plan,counts,[{'fitness_ranges':ranges}])
        with self.assertRaises(ValueError):fitness.verify(plan,{**counts,'diffraction_matches':17},[{'fitness_ranges':ranges}])
        with self.assertRaises(ValueError):fitness.saved({**info,'MOGArank':1},plan)
        with self.assertRaises(ValueError):fitness.saved({**info,'fitness':{'enthalpy':-2.,'XRD':.25}},plan)

    def test_stage_xrd_archive_binds_the_observed_pattern_to_the_target(self):
        from studio_worker.tools import magus_search_fitness as fitness
        from io import BytesIO
        from zipfile import ZipFile
        import numpy as np
        spec=fitness.declaration({'Fitness':['XRD'],'waveLength':1.54,'targetXrd':[[40.],[10]]})
        sample={'identity':'init1-0','geometry':{'numbers':[13],'cell_A':[[4,0,0],[0,4,0],[0,0,4]],'pbc':[True]*3,'positions_A':[[0,0,0]]},'peaks':np.array([[39.9,1.]]),'loss':0.}
        buf=BytesIO()
        with ZipFile(buf,'w') as z:meta=fitness.archive_sample(z,spec,sample)
        with ZipFile(buf) as z:
            fitness.verify_sample(z,spec,meta)
            for changed in ({'sha256':'0'*64},{'identity':'another'},{'loss':1.}):
                with self.assertRaises(ValueError):fitness.verify_sample(z,spec,{**meta,**changed})
            with self.assertRaises(ValueError):fitness.verify_sample(z,fitness.declaration({}),None)

    def test_mtp_fit_only_binds_rewritten_data_without_prediction(self):
        from studio_worker.tools import magus_mtp_shared as m
        from copy import deepcopy
        action='fit';names=m.ports(action);self.assertNotIn('structures',names)
        inputs={n:k*64 for k,(n,_) in zip('abcd',names.values(),strict=True)};cfg=inputs['shared-train.cfg'];accurate='e'*64
        checked={'inputs':inputs,'dataset_frames':2,'plan':{'epochs':7,'scales':[0.,1.],'weights':[1.,.1,.01]}}
        calls=[{'stage':s,'operation':'train','data_sha256':cfg if i==0 else accurate,'input_model_sha256':inputs[f'inputFold/{s}/pot.mtp'],'output_sha256':str(i)*64} for i,s in enumerate(m.LEVELS)]
        outputs={f"fitted-{r['stage'].lower()}.mtp":{'sha256':r['output_sha256']} for r in calls};outputs[m.ACCURATE_DATA]={'sha256':accurate}
        report={'outputs':outputs,'calls':calls,'shared_copies':[{'from':'Robust','to':'Accurate','sha256':cfg}], 'fit_report':{'shared_sha256':cfg,'accurate_data_sha256':accurate,'max_iterations':7,'weights':[1.,.1,.01],'force_scales':[0.,1.],'reference_calculations':0}}
        m.check_trace(action,checked,report)
        wrong=deepcopy(report);wrong['calls'][1]['data_sha256']=cfg
        for invalid in (wrong,{**report,'frames':2},{**report,'shared_copies':[]}):
            with self.assertRaises(ValueError):m.check_trace(action,checked,invalid)

    def test_queue_lammps_pair_style_and_stage_are_project_bound(self):
        from studio_worker.tools import magus_lammps_plan as lmp
        names=['config.yaml','structures.traj','inputFold/Alloy/in.scf'];pot='inputFold/Alloy/potential.eam.alloy'
        self.assertEqual(lmp.ports('eam/alloy',names+[pot])['potential'][0],pot)
        for style,inputs in [('lj/cut',names+[pot]),('eam/alloy',names),('eam/alloy',names+[pot.replace('/Alloy/','/Other/')])]:
            with self.assertRaises(ValueError):lmp.ports(style,inputs)
        version={'magus_programs':{'lmp':{'path':'/opt/lmp','sha256':'a'*64}},'magus_lammps':{'pair_style':'lj/cut','version':'fixture','program':'/opt/lmp','program_sha256':'a'*64,'libraries_sha256':'b'*64}}
        self.assertEqual(lmp.check_activation('lj/cut',version)['program'],'/opt/lmp')
        with self.assertRaises(ValueError):lmp.check_activation('eam/alloy',version)

    def test_mtp_reference_errors_preserve_sections_and_native_indices(self):
        from studio_worker.tools import magus_mtp_evaluation as e
        headings=['Energy (eV):','Energy per atom (eV/atom):','Forces (eV/Angstrom):','Stresses (in eV):','Stresses (in GPa):']
        text='\n'.join(f'{title}\nAverage absolute difference = {i}.25' for i,title in enumerate(headings))
        values,rows=e.parse_output(text);self.assertEqual(values[:4],['0.25','1.25','2.25','3.25']);self.assertEqual([m['heading'] for m in rows],headings[1:4]);self.assertEqual(rows[-1]['value'],3.25)
        # This fixture checks the pinned field order, not a claim about a tested MLIP build.
        self.assertEqual(e.parse_output(text.replace('Forces (','Errors in forces ('))[1][1]['quantity'],'forces')
        for invalid in (text.replace('Energy per atom (eV/atom):','Energy:'),text.replace('2.25','nan'),text.replace('3.25','-3')):
            with self.assertRaises(ValueError):e.parse_output(invalid)

    def test_bulk_similarity_order_and_fingerprint_counts(self):
        from studio_worker.tools.magus_search_similarity import declaration,verify
        d=declaration({'symprec':.02,'Comparator':{'connect':'and','comparator_list':['zurek','naive'],'naive':{'dE':0.}},'Fingerprint':{'name':'soap','periodic':True}})
        self.assertEqual([s['name'] for s in d['components']],['zurek','naive']);self.assertEqual(d['components'][0]['settings']['symprec'],.02)
        self.assertTrue(d['fingerprint']['settings']['periodic']);self.assertEqual(declaration({})['fingerprint']['name'],'nepdes')
        c={'gate_builds':1,'fingerprint_builds':1,'pairs':4,'matches':0,'component_calls':[4,0],'fingerprint_calls':0,'dimension':None};verify(d,c)
        with self.assertRaises(ValueError):verify(d,{**c,'component_calls':[2,4]})
        with self.assertRaises(ValueError):verify(d,{**c,'dimension':12})
        for cfg in ({'Comparator':{'comparator_list':[]}}, {'Fingerprint':{'name':'zernike'}},{'Comparator':{'pmg-sm':{}}},{'Fingerprint':{'name':'nepdes','r_basis_size':20}}):
            with self.assertRaises(ValueError):declaration(cfg)

    def test_mtp_append_preserves_original_and_binds_fit_to_merged_data(self):
        from studio_worker.tools import magus_mtp_shared as mtp
        snap={n:k*64 for n,k in [('structures.traj','a'),('shared-train.cfg','b'),('inputFold/Robust/pot.mtp','c'),('inputFold/Accurate/pot.mtp','d')]};checked={'inputs':snap,'dataset_frames':2,'frames':3}
        update={'levels':list(mtp.LEVELS),'previous_frames':2,'added_frames':3,'total_frames':5,'reference_calculations':0,'source_sha256':'a'*64,'previous_sha256':'b'*64,'merged_sha256':'e'*64,'added_sha256':'f'*64}
        outputs={mtp.MERGED:{'sha256':'e'*64},mtp.DELTA:{'sha256':'f'*64}};r={'calls':[],'shared_copies':[],'outputs':outputs,'dataset_update':update}
        mtp.check_trace('append',checked,r)
        with self.assertRaises(ValueError):mtp.check_trace('append',checked,{**r,'dataset_update':{**update,'total_frames':4}})
        for i,level in enumerate(mtp.LEVELS):
            name='fitted-'+level.lower()+'.mtp';outputs[name]={'sha256':str(i)*64};r['calls'].append({'stage':level,'operation':'train','input_model_sha256':snap[f'inputFold/{level}/pot.mtp'],'output_sha256':outputs[name]['sha256'],'data_sha256':'e'*64 if i==0 else '9'*64})
        r['shared_copies']=[{'from':'Robust','to':'Accurate','sha256':'e'*64}];mtp.check_trace('append-fit',checked,r)
        r['calls'][0]['data_sha256']=snap['shared-train.cfg']
        with self.assertRaises(ValueError):mtp.check_trace('append-fit',checked,r)

    def test_mtp_selection_binds_empty_and_reordered_candidates(self):
        from studio_worker.tools import magus_mtp_shared as mtp
        snap={'structures.traj':'a'*64,'shared-train.cfg':'b'*64,'inputFold/Robust/pot.mtp':'c'*64}
        checked={'inputs':snap,'frames':3};call={'stage':'Robust','operation':'select','input_model_sha256':'c'*64,'train_sha256':'b'*64,'data_sha256':'d'*64,'output_sha256':'e'*64}
        for indices in ([],[2,0]):
            rows=[{'source_frame':i,'atoms':1,'formula':'Al'} for i in indices]
            s={'stage':'Robust','candidate_count':3,'selected_count':len(rows),'source_sha256':'a'*64,'reference_labels':False,'archive_sha256':'f'*64,'frames':rows,'members':{'mlFold/Robust/new.cfg':'d'*64,'mlFold/Robust/diff.cfg':'e'*64,**({'selected.traj':'a'*64} if rows else {})}}
            report={'calls':[call],'outputs':{mtp.SELECTION_ARCHIVE:{'sha256':'f'*64}},'shared_copies':[],'selection':s}
            mtp.check_trace('select',checked,report)
            with self.assertRaises(ValueError):mtp.check_trace('select',checked,{**report,'selection':{**s,'frames':rows+[{'source_frame':3,'atoms':1,'formula':'Al'}],'selected_count':len(rows)+1}})
            with self.assertRaises(ValueError):mtp.check_trace('select',checked,{**report,'calls':[{**call,'train_sha256':'a'*64}]})

    def test_molecular_pool_disambiguates_equal_atomic_compositions(self):
        from types import SimpleNamespace
        from ase import Atoms
        from studio_worker.tools.magus_molecular_pool import PoolIndex,preflight
        refs=[Atoms('H2O'),Atoms('H2O')];idx=PoolIndex(SimpleNamespace(formula=[[1,0],[0,1]],symbols=['O','H']),refs,[[1,0],[0,1],[0,1]])
        candidates=idx.candidates(refs[0]);unknown=idx.match(candidates,{'verified':False,'counts':None});self.assertIsNone(unknown['expected_counts']);self.assertIsNone(unknown['unit_counts']);self.assertEqual(unknown['compatible_unit_vectors'],2)
        known=idx.match(candidates,{'verified':True,'counts':[0,1]});self.assertEqual(known['pool_rows_preview'],[2,3]);self.assertEqual(known['unit_counts'],[0,1]);self.assertEqual(known['compatible_unit_vectors'],1)
        with self.assertRaisesRegex(ValueError,'not in the reviewed pool'):idx.match(candidates,{'verified':True,'counts':[1,1]})
        with self.assertRaisesRegex(ValueError,'outside'):idx.candidates(Atoms('He'))
        cfg={'min_n_atoms':1,'max_n_atoms':256,'full_ele':False};sizes=[1,1,1];rows=[[1],[1],[1]]
        with self.assertRaisesRegex(ValueError,'explicit'):preflight(cfg,rows,sizes,False)
        preflight(cfg,rows,sizes,True)

    def test_molecular_block_identity_distinguishes_broken_and_ambiguous_units(self):
        import numpy as np
        from ase import Atoms
        from ase.build import molecule
        from studio_worker.tools.magus_molecular_generate import identify,reference_graph
        a=molecule('H2O');g=reference_graph(a.numbers,a.positions);x=a.copy();x.set_cell([8,8,8]);x.pbc=True;x.positions+=np.array([.1,.1,.1]);x.wrap();good=identify(x,[a],[g],[1]);self.assertTrue(good['verified']);self.assertIsNone(good['closest_distinct_block_A']);self.assertLess(good['max_pair_error_A'],1e-12)
        self.assertEqual(identify(x,[a,a],[g,g],[1,1])['reason'],'ambiguous-template');self.assertEqual(identify(x,[a],[g],[2])['reason'],'block-count-mismatch');x.positions[1]+=[2,0,0];self.assertEqual(identify(x,[a],[g],[1])['reason'],'unmatched-component')
        y=Atoms('C',positions=[[0,0,0]],cell=[1.3,10,10],pbc=True);self.assertEqual(identify(y,[a],[g],[1])['reason'],'periodic-bond-network')

    def test_chgnet_device_allocation_does_not_request_a_trainer(self):
        from studio_worker.tools.adapters import allocated_gpu,run_process_env
        run={'engine':'magus.calculate','environment_snapshot':{'repositories':{}},'gpu':2,'parameters':{'mode':'scf','chgnet_device':'cuda'}}
        self.assertEqual(allocated_gpu(run),2);env=run_process_env(run);self.assertEqual(env['CUDA_VISIBLE_DEVICES'],'2');self.assertNotIn('AIMATTERLAB_NEP_EXECUTABLE',env)
        run['parameters']['chgnet_device']='cpu';self.assertIsNone(allocated_gpu(run));self.assertEqual(run_process_env(run)['CUDA_VISIBLE_DEVICES'],'')

    def test_kim_search_requires_matching_bulk_model_and_cell(self):
        from studio_worker.tools.magus_kim_search import inputs
        from studio_worker.tools.magus_adapter import _input_ports
        name='SW_StillingerWeber_1985_Si__MO_405512056662_005';calc={'model':name,'calculator':'KIM','mode':'serial','relaxLattice':False};cfg={'symbols':['Si'],'MainCalculator':calc};params={'kim_model':name};self.assertEqual(inputs(cfg,params),(name,['Si']));self.assertEqual(_input_ports('search',{'config.yaml':'a'},params),{'config':'config.yaml'})
        for bad,p in [({**cfg,'formulaType':'var'},params),({**cfg,'structureType':'layer'},params),(cfg,{**params,'kim_variable_cell':True}),({**cfg,'MainCalculator':{**calc,'model':name+'x'}},params)]:
            with self.assertRaises(ValueError):inputs(bad,p)

    def test_kim_variable_cell_checks_pressure_gradient_and_threshold(self):
        from studio_worker.tools.magus_kim_cell import checked_history
        from ase import Atoms
        from ase.calculators.singlepoint import SinglePointCalculator
        from ase.units import GPa
        import numpy as np
        a=Atoms('Al',positions=[[0,0,0]],cell=[4]*3,pbc=True);b=a.copy();b.calc=SinglePointCalculator(b,energy=0.,forces=np.zeros((1,3)),stress=np.zeros(6));out=a.copy();out.info.update(energy=0.,forces=np.zeros((1,3)),stress=np.zeros(6));record={'filter':'FrechetCellFilter','steps':0,'converged':False,'eps':.03,'optimizer_fmax':64*3*GPa,'scalar_pressure_eV_A3':3*GPa}
        self.assertFalse(checked_history([b],record,a,out,3,.03,0)['converged'])
        for bad in ({**record,'optimizer_fmax':0.},{**record,'converged':True},{**record,'scalar_pressure_eV_A3':-3*GPa}):
            with self.assertRaises(ValueError):checked_history([b],bad,a,out,3,.03,0)

    def test_kim_selection_is_versioned_portable_and_template_free(self):
        from studio_worker.tools.magus_kim import model_id
        from studio_worker.tools.magus_adapter import _input_ports
        k='SW_StillingerWeber_1985_Si__MO_405512056662_005';self.assertEqual(model_id(k),k)
        for v in [k.replace('__MO_','__SM_'),'../'+k,k[:-3],'','/tmp/model.so',None]:
            with self.assertRaises(ValueError):model_id(v)
        files={'config.yaml':'config','structures.traj':'frames'};self.assertEqual(set(_input_ports('calculate',files,{'kim_model':k}).values()),set(files))
        with self.assertRaises(ValueError):_input_ports('calculate',files,{'mode':'scf'})

    def test_molecular_queue_binds_two_project_blocks_and_compute_runtime(self):
        from studio_worker.tools import magus_molecular_queue as q
        from studio_worker.compute.cluster import scheduler_headers
        files={k:{'path':'/tested/'+k,'sha256':'a'*64} for k in q.COMPONENTS};rt={**dict.fromkeys(q.VERSIONS,'1'),'files':files};seen=q.binding(rt);record={'resources':{'gpus':0},'bound_invocation':{'owner':{'kind':'configuration'},'version':{}}};q.check(record,seen);record['bound_invocation']['owner']['kind']='magus-job'
        with self.assertRaises(ValueError):q.check(record,seen)
        record['bound_invocation']['version']['magus_molecular']=seen;q.check(record,seen)
        with self.assertRaises(ValueError):q.check(record,q.binding({**rt,'networkx':'2'}))
        with self.assertRaises(ValueError):q.binding({**rt,'files':{k:v for k,v in files.items() if k!='pool'}})
        recipe=next(r for r in recipes(Path('/any')) if r['id']==q.RECIPE);self.assertEqual({s['filename'] for s in recipe['inputs'].values()},{'config.yaml','formula-pool.txt',*q.BLOCKS});self.assertEqual(recipe['dependencies'],['bwrap']);self.assertIn('geometry',recipe['test']['outputs']);entry=recipe['source']['executable']
        for scheduler in ['lsf','slurm']:
            headers=scheduler_headers({'cluster_snapshot':{'scheduler':scheduler},'resources':{'queue':'short','cpus':2,'seconds':71,'memory_mb':512,'gpus':0},'walltime_source':'site_default','job_name':'molecular','command':['python',entry,q.OP,'6','2','0'],'bound_invocation':{'owner':{'kind':'configuration'},'version':{'tool_executable':entry}}});self.assertFalse(any(l.startswith(('#BSUB -W ','#SBATCH --time=')) for l in headers))

    def test_layer_queue_requires_its_tested_runtime_and_cpu_allocation(self):
        from studio_worker.tools.magus_layer_queue import binding,check,COMPONENTS,RECIPE
        files={key:{'path':'/tested/'+key,'sha256':'a'*64} for key in COMPONENTS};rt={'ase':'3','gensym':'0.1','spglib':'2.7','files':files};seen=binding(rt);record={'resources':{'gpus':0},'bound_invocation':{'owner':{'kind':'configuration'},'version':{}}};check(record,seen);record['bound_invocation']['owner']['kind']='magus-job'
        with self.assertRaises(ValueError):check(record,seen)
        record['bound_invocation']['version']['magus_layer']=seen;check(record,seen)
        with self.assertRaises(ValueError):check(record,binding({**rt,'spglib':'2.8'}))
        record['resources']['gpus']=1
        with self.assertRaises(ValueError):check(record,seen)
        with self.assertRaises(ValueError):binding({**rt,'files':{k:v for k,v in files.items() if k!='gensym_extension'}})
        recipe=next(r for r in recipes(Path('/any')) if r['id']==RECIPE);self.assertEqual(recipe['dependencies'],['bwrap']);self.assertIn('formula-pool',recipe['inputs']);self.assertIn('layer',recipe['test']['outputs']);self.assertIn('magus_layer_generate.py',recipe['support_files'])

    def test_layer_height_is_normal_and_internal_gap_is_not_vacuum(self):
        import numpy as np
        from ase import Atoms
        from studio_worker.tools.magus_layer_generate import geometry
        a=Atoms('BN',cell=[[4,0,0],[1,3,0],[5,2,20]],scaled_positions=[[0,0,.97],[.4,.4,.02]],pbc=[True,True,False]);np.testing.assert_allclose(geometry(a),[12,20,19,1]);a.positions+=a.cell[2]*.4;np.testing.assert_allclose(geometry(a),[12,20,19,1])

    def test_layer_generation_does_not_enable_unbound_queue_or_search(self):
        import yaml
        from studio_worker.tools.magus_cpu_input import check
        with tempfile.TemporaryDirectory() as t:
            root=Path(t);cfg={'structureType':'layer','dimension':2,'spg_type':'plane','spacegroup':[1,18],'min_thickness':1,'max_thickness':2,'symbols':['B'],'formula':[1],'min_n_atoms':2,'max_n_atoms':2};(root/'config.yaml').write_text(yaml.safe_dump(cfg))
            with self.assertRaisesRegex(ValueError,'1 to 17'):check('generate',{},root,local_layers=True)
            for name in ['generate','search']:
                with self.assertRaises(ValueError):check(name,{},root)
            cfg.update(spacegroup=['1-2']);(root/'config.yaml').write_text(yaml.safe_dump(cfg));self.assertEqual(check('generate',{},root,local_layers=True)['layer']['group_numbers'],[1,2])

    def test_chgnet_fixed_model_dispatch_covers_both_devices_and_operations(self):
        from studio_worker.tools import magus_fixed_models as fixed
        for device in ('cpu','cuda'):
            for mode in ('scf','relax'):
                plan=('chgnet',device,mode);recipe='magus-calculate-chgnet-'+device+('-relax' if mode=='relax' else '')
                self.assertEqual(fixed.RECIPES[recipe],plan);self.assertEqual(set(fixed.files(plan)),{'config','structures'})
                driver,args=fixed.local_driver(plan);self.assertEqual(args,[device]);self.assertEqual(driver,'magus_chgnet_relax.py' if mode=='relax' else 'magus_chgnet.py')
                self.assertEqual('chgnet-histories.zip' in fixed.outputs(plan),mode=='relax');self.assertEqual('magus_model_relax.py' in fixed.helpers(plan),mode=='relax')
                self.assertNotIn('magus_mattersim.py',fixed.helpers(plan))

    def test_mattersim_small_atomic_forces_are_not_cell_convergence(self):
        import numpy as np
        from ase import Atoms
        from ase.calculators.singlepoint import SinglePointCalculator
        from ase.units import GPa
        from studio_worker.tools.magus_mattersim_relax import opt_norm
        a=Atoms('Si2',positions=[[0,0,0],[1,1,1]],cell=[4]*3,pbc=True);b=a.copy();b.calc=SinglePointCalculator(b,forces=np.zeros((2,3)),stress=np.zeros(6));self.assertEqual(opt_norm(a,b,False,3),0);self.assertAlmostEqual(opt_norm(a,b,True,3),64*3*GPa/2)
        b.calc=SinglePointCalculator(b,forces=np.zeros((2,3)),stress=np.array([-3,-3,-3,0,0,0])*GPa);self.assertAlmostEqual(opt_norm(a,b,True,3),0.)

    def test_mattersim_cell_settings_and_wrapped_endpoint(self):
        from ase import Atoms
        from studio_worker.tools.magus_mattersim_relax import settings,same_geometry
        for cfg in [{'eps':0},{'maxStep':False},{'maxMove':float('nan')},{'relaxLattice':'false'}]:
            with self.assertRaises(ValueError):settings(cfg)
        a=Atoms('Si',positions=[[1,1,1]],cell=[4]*3,pbc=True);b=a.copy();b.positions+=a.cell[1];self.assertTrue(same_geometry(a,b));b.cell[0,0]+=.01;self.assertFalse(same_geometry(a,b))

    def test_local_mattersim_does_not_take_nep_trainer_or_a_cpu_slot(self):
        from studio_worker.tools.adapters import allocated_gpu,run_process_env
        from studio_worker.tools.magus_adapter import mattersim_gpu
        run={'engine':'magus.calculate','gpu':1,'inputs':{'inputFold/MS/mattersim_setting.yaml':'file1','inputFold/MS/msim_pot.pth':'file2'},'environment_snapshot':{}}
        self.assertTrue(mattersim_gpu(run));self.assertEqual(allocated_gpu(run),1);env=run_process_env(run);self.assertEqual(env['CUDA_VISIBLE_DEVICES'],'1');self.assertNotIn('AIMATTERLAB_NEP_EXECUTABLE',env)
        run['inputs']['inputFold/elsewhere/msim_pot.pth']=run['inputs'].pop('inputFold/MS/msim_pot.pth');self.assertFalse(mattersim_gpu(run));self.assertIsNone(allocated_gpu(run))

    def test_dftb_settings_bind_physical_values_not_commands(self):
        from studio_worker.tools.magus_dftb import settings
        opts={'kpts':[3,3,3],'Hamiltonian_SCC':'Yes','Hamiltonian_MaxAngularMomentum_C':'p','Hamiltonian_SCCTolerance':1e-8,'Hamiltonian_MaxSCCIterations':120};self.assertEqual(settings(opts,['C'])['kpts'],[3,3,3])
        for bad in ({'command':'test'}, {'slako_dir':'../other'}, {'Hamiltonian_MaxAngularMomentum_C':'d'}, {'Hamiltonian_SCC':False}, {'kpts':[True,1,1]}, {'Hamiltonian_SCCTolerance':float('nan')}):
            with self.assertRaises(ValueError):settings({**opts,**bad},['C'])
        with self.assertRaises(ValueError):settings(opts,['Si'])

    def test_pressure_default_override_and_zero_are_distinct(self):
        from studio_worker.tools.magus_pressure import source_chain
        cfg={'pressure':2.75,'MainCalculator':{'calculator':'emt','pressure':1.125}}
        self.assertEqual([v['pressure_GPa'] for v in source_chain(cfg,{'pressure':0},{'pressure':-.625})],[0,2.75,0,1.125,-.625]);self.assertEqual(source_chain({'MainCalculator':{'calculator':'lj'}},{},{})[-1]['source'],'default')
        for invalid in (True,float('nan'),0.5):
            with self.assertRaises(ValueError):source_chain(cfg,{'pressure':invalid},{})
        with self.assertRaises(ValueError):source_chain({**cfg,'pressure':False},{},{})

    def test_ani_queue_binds_tested_cpu_environment_and_model(self):
        from studio_worker.tools.magus_ani_queue import binding,check
        rt={'model':'ANI-1ccx','file_count':291,'torchani':'2.2.4','torch':'2.13.0','ase':'3.29.0','resource_sha256':'a'*64,'implementation_sha256':'b'*64};identity=binding(rt);version={};owner={'kind':'configuration'};rec={'resources':{'gpus':0},'bound_invocation':{'owner':owner,'version':version}}
        check(rec,identity);owner['kind']='magus-job'
        with self.assertRaises(ValueError):check(rec,identity)
        version['magus_ani']=identity;check(rec,identity)
        for k,new in [('torch','2.1'),('resource_sha256','d'*64),('implementation_sha256','c'*64)]:
            with self.assertRaises(ValueError):check(rec,binding({**rt,k:new}))
        rec['resources']['gpus']=1
        with self.assertRaises(ValueError):check(rec,identity)
        with self.assertRaises(ValueError):binding({**rt,'file_count':290})

    def test_xtb_compute_library_may_not_use_tblite_activation(self):
        from studio_worker.tools.magus_tblite_queue import binding,check_allocation
        files={k:{'path':'/tested/'+k,'sha256':'c'*64} for k in ('plugin','ase_wrapper','native_extension','cffi_backend','libxtb')};runtime={'version':'22.1','api_version':'1.0','ase_version':'3','files':files};identity=binding(runtime,'xtb');self.assertEqual(identity['libxtb_sha256'],'c'*64)
        v={'magus_tblite':binding(runtime)};record={'bound_invocation':{'version':v,'owner':{'kind':'magus-job'}},'resources':{'gpus':0}}
        with self.assertRaisesRegex(ValueError,'tested configuration'):check_allocation(record,identity,'xtb')
        v['magus_xtb']=identity;check_allocation(record,identity,'xtb')
        files['libxtb']['sha256']='b'*64
        with self.assertRaisesRegex(ValueError,'differs'):check_allocation(record,binding(runtime,'xtb'),'xtb')
        del files['libxtb']
        with self.assertRaisesRegex(ValueError,'Incomplete'):binding(runtime,'xtb')

    def test_xtb_archive_requires_matching_snapshots_and_frame_order(self):
        from studio_worker.tools.magus_tblite_queue import molecular_archive
        q={'calculator':'xtb','stage':'XTB','mode':'relax','stress_status':'not_applicable_nonperiodic','config_sha256':'a'*64,'template_sha256':'b'*64,'input_sha256':'c'*64,'frames':[{'frame':3,'stress_eV_A3':None}]};snaps=[{'name':p,'sha256':q[k+'_sha256']} for p,k in [('config.yaml','config'),('inputFold/XTB/xtb.yaml','template'),('structures.traj','input')]]
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            with self.assertRaisesRegex(ValueError,'frozen inputs'):molecular_archive(root,q,snaps[1:])
            with self.assertRaisesRegex(ValueError,'frame record'):molecular_archive(root,q,snaps)
            self.assertEqual(list(root.iterdir()),[])

    def test_binary_search_allocation_checks_exact_compute_runtime(self):
        from studio_worker.tools.magus_binary_queue import binding,check,COMPONENTS
        files={k:{'path':'/tested/'+k,'sha256':'a'*64} for k in COMPONENTS};rt={'ase':'3','scipy':'1','numpy':'2','files':files};value=binding(rt);record={'bound_invocation':{'version':{},'owner':{'kind':'configuration'}},'resources':{'gpus':0}};check(record,value)
        record['bound_invocation']['owner']['kind']='magus-job'
        with self.assertRaisesRegex(ValueError,'tested allocation'):check(record,value)
        record['bound_invocation']['version']['magus_binary_hull']=value;check(record,value);files['qhull']['sha256']='b'*64
        with self.assertRaisesRegex(ValueError,'differs'):check(record,binding(rt))
        del files['observer']
        with self.assertRaisesRegex(ValueError,'Incomplete'):binding(rt)

    def test_binary_queue_archive_requires_pool_snapshot_and_exact_trajectory_set(self):
        from studio_worker.tools.magus_binary_queue import archive
        q={'mode':'binary-emt-hull','template':'inputFold/EMT/emt.yaml','config_sha256':'a'*64,'pool_sha256':'b'*64,'template_sha256':'c'*64,'generations':[{'generation':1}],'files':{'results/gen1.traj':'d'*64}};record={'snapshots':[{'name':k,'sha256':q[v+'_sha256']} for k,v in [('config.yaml','config'),(q['template'],'template')]]}
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaisesRegex(ValueError,'frozen composition pool'):archive(Path(temp),q,record)
            record['snapshots'].append({'name':'formula-pool.txt','sha256':q['pool_sha256']})
            with self.assertRaisesRegex(ValueError,'members'):archive(Path(temp),q,record)
            self.assertEqual(list(Path(temp).iterdir()),[])

    def test_binary_lower_envelope_rejects_extrapolation(self):
        from studio_worker.tools.magus_binary_hull import lower_envelope,reference
        chain=lower_envelope([(.2,1),(.4,0),(.6,.8),(.4,1),(.8,1)]);self.assertEqual(chain,[(.2,1),(.4,0),(.8,1)]);self.assertAlmostEqual(reference(.6,chain),.5)
        with self.assertRaisesRegex(ValueError,'outside'):reference(0.,chain)
        with self.assertRaisesRegex(ValueError,'Invalid'):lower_envelope([(.5,float('nan'))])

    def test_binary_hull_inputs_require_matching_basis_and_fitness(self):
        from studio_worker.tools.magus_binary_hull import inputs
        cfg={'symbols':['Al','Cu'],'formulaType':'var','formula':[[1,0],[0,1]],'MainCalculator':{'calculator':'emt','mode':'serial','relaxLattice':False}};self.assertEqual(inputs(cfg),['Al','Cu'])
        for variant in [{'Fitness':['Enthalpy']},{'ele_size':2},{'formula':[[1,1],[0,1]]},{'formulaType':'fix'}]:
            with self.assertRaises(ValueError):inputs({**cfg,**variant})

    def test_native_xtb_charge_spin_and_molecular_labels(self):
        from ase import Atoms
        from studio_worker.tools.magus_xtb import electronic_state,labels
        a=Atoms('OH2',positions=[[0,0,0],[.95,0,0],[-.25,.92,0]],cell=[10]*3,pbc=False)
        self.assertEqual(electronic_state(a),{'charge_e':0,'unpaired_electrons':0})
        a.set_initial_charges([1.,0.,0.]);
        with self.assertRaisesRegex(ValueError,'electron-compatible'):electronic_state(a)
        a.set_initial_magnetic_moments([1.,0.,0.]);self.assertEqual(electronic_state(a),{'charge_e':1,'unpaired_electrons':1})
        a.pbc=True
        with self.assertRaisesRegex(ValueError,'nonperiodic'):electronic_state(a)
        a.info.update(energy=0.,forces=[[0.,0.,0.]]*3,stress=[0.]*6)
        with self.assertRaisesRegex(ValueError,'molecular xTB labels'):labels(a)

    def test_ani_geometry_checks_model_species_charge_and_box(self):
        from ase.build import molecule
        from studio_worker.tools.magus_ani import geometry
        a=molecule('CH4');a.set_cell([16]*3);geometry(a)
        for case in ('F','charged','periodic','flat','magnetic'):
            b=a.copy()
            if case=='F':b[0].symbol='F'
            elif case=='charged':b.set_initial_charges([1,0,0,0,0])
            elif case=='periodic':b.pbc=True
            elif case=='flat':b.set_cell([12,12,0])
            else:b.set_initial_magnetic_moments([1,0,0,0,0])
            with self.assertRaises(ValueError):geometry(b)

    def test_gap_model_distinguishes_descriptor_species_from_e0_table(self):
        from studio_worker.tools.magus_gap import radial_model
        xml='<GAP_demo><Potential label="GAP_demo" init_args="IP GAP label=GAP_demo"/><GAP_params label="GAP_demo" gap_version="1"><GAP_data do_core="F"><e0 Z="18" value="0"/><e0 Z="14" value="0"/></GAP_data><gpSparse fitted="T" n_coordinate="1" label="GAP_demo"><gpCoordinates label="GAP_demo1" dimensions="1" signal_variance=".1" signal_mean="0" sparsified="T" n_permutations="1" covariance_type="1" n_sparseX="1"><theta>.45</theta><descriptor>distance_2b Z1=18 Z2=18 cutoff=8.5 cutoff_transition_width=1</descriptor><permutation i="1">1</permutation><sparseX i="1" alpha="-2.1" sparseCutoff="1">4.0</sparseX></gpCoordinates></gpSparse></GAP_params></GAP_demo>'
        q=radial_model(xml.encode());self.assertEqual((q['declared_elements'],q['sparse_count'],q['sparse_range_A']),(['Ar'],1,[4.,4.]))
        for a,b in [('n_sparseX="1"','n_sparseX="2"'),('alpha="-2.1"','alpha="nan"'),('Z2=18','Z2=14'),('sparseCutoff="1"','sparseCutoff="1" sparseX_filename="external"'),('fitted="T"','fitted="F"'),('distance_2b','soap'),('cutoff=8.5','file=another.xml cutoff=8.5')]:
            with self.assertRaises(ValueError):radial_model(xml.replace(a,b).encode())

    def test_quip_sw_checks_species_and_centered_triplets(self):
        from studio_worker.tools.magus_quip import sw_model
        pair='<per_pair_data atnum_i="14" atnum_j="14" AA="7" BB=".6" p="4" q="0" a="1.8" sigma="2.1" eps="2"/>';angle='<per_triplet_data atnum_c="14" atnum_j="14" atnum_k="14" lambda="21" gamma="1.2" eps="2"/>';xml='<SW_params n_types="1"><per_type_data type="1" atomic_num="14"/>'+pair+angle+'</SW_params>'
        q=sw_model(xml.encode(),{'Si'});self.assertEqual(q['active_elements'],['Si']);self.assertAlmostEqual(q['cutoff_A'],3.78)
        for data,active in [(xml,{'Ge'}),(xml.replace(angle,''),{'Si'}),(xml.replace(pair,pair+pair),{'Si'}),(xml.replace('sigma="2.1"','sigma="-1"'),{'Si'}),(xml.replace('n_types="1"','n_types="3"'),{'Si'}),('<!DOCTYPE x>'+xml,{'Si'})]:
            with self.assertRaises(ValueError):sw_model(data.encode(),active)

    def test_lammps_alloy_tables_and_type_ids_are_distinct_bindings(self):
        from studio_worker.tools.magus_lammps_eam import setfl,template,MODEL
        from runpy import run_path
        deck=run_path(str(Path(__file__).resolve().parents[3]/'scripts/magus-lammps-eam-smoke.py'))['DECK'];self.assertEqual(template(deck.format(types='Cu Al'),['Al','Cu']),['Cu','Al'])
        for target in ['Al Al','NULL Cu','Cu','Cu Al Ni','../potential.eam.alloy Al']:
            with self.assertRaises(ValueError):template(deck.format(types=target),['Al','Cu'])
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/MODEL;original='UNITS: metal\n#\n#\n2 Al Cu\n5 1 5 1 4\n13 27 4 FCC\n'+'0 '*10+'\n29 63.5 3.6 FCC\n'+'0 '*25;p.write_text(original);self.assertEqual(setfl(p,['Cu','Al'])['elements'],['Al','Cu'])
            for bad in [original.replace('UNITS: metal','UNITS: real'),original.replace('29 63.5','28 63.5'),original.replace('0 ','nan ',1),original[:-2],original+' 0']:
                p.write_text(bad)
                with self.assertRaises(ValueError):setfl(p,['Cu','Al'])

    def test_lammps_single_point_grammar_and_elf_binding(self):
        from studio_worker.tools.magus_lammps import template,runtime
        from runpy import run_path
        text=run_path(str(Path(__file__).resolve().parents[3]/'scripts/magus-lammps-smoke.py'))['TEMPLATE'].format(shift='yes');cfg=template(text);self.assertEqual((cfg['epsilon_eV'],cfg['sigma_A'],cfg['cutoff_A'],cfg['shift']),(.0103,3.4,8.5,True))
        for changed in (text.replace('units metal','units real'),text.replace('run 0','run 1'),text+'include more.in\n',text.replace('%.17g','%x17g'),text.replace('0.0103','inf'),text.replace('0.0103','1e999'),text.replace('0.0103','0.0')):
            with self.assertRaises(ValueError):template(changed)
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'wrapper';p.write_text('#!/bin/sh\nexit 0\n');p.chmod(0o700)
            with self.assertRaisesRegex(ValueError,'ELF'):runtime(p)

    def test_tblite_search_archive_rejects_wrong_inputs_and_unlisted_files(self):
        from studio_worker.tools.magus_tblite_queue import search_archive
        q={'stage':'TB','mode':'tblite-search','config_sha256':'a'*64,'template_sha256':'b'*64,'generations':[{'generation':1,'candidates':[{'index':0,'history':'calcFold/TB/gen1/frame-0000.traj'}]}],'files':{'unrelated.txt':'c'*64}}
        snapshots=[{'name':'config.yaml','sha256':q['config_sha256']},{'name':'inputFold/TB/tblite.yaml','sha256':q['template_sha256']}]
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            with self.assertRaisesRegex(ValueError,'configuration or template'):search_archive(root,q,snapshots[:1])
            with self.assertRaisesRegex(ValueError,'evidence list'):search_archive(root,q,snapshots)
            q['generations'][0]['candidates'][0]['history']='different.traj'
            with self.assertRaisesRegex(ValueError,'optimization history'):search_archive(root,q,snapshots)
            self.assertEqual(list(root.iterdir()),[])

    def test_tblite_search_rejects_unverified_modes_before_importing_plugin(self):
        import yaml
        from studio_worker.tools.magus_cpu_input import check
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);cfg={'symbols':['C'],'formula':[2],'numGen':2,'MainCalculator':{'calculator':'tblite','mode':'serial','jobPrefix':'TB','relaxLattice':False}}
            target=root/'config.yaml'
            for variant in ({**cfg,'formulaType':'var'},{**cfg,'MainCalculator':{**cfg['MainCalculator'],'relaxLattice':True}}):
                target.write_text(yaml.safe_dump(variant))
                with self.assertRaisesRegex(ValueError,'fixed-composition|relaxLattice'):check('search',{},root)

    def test_tblite_compute_node_runtime_must_match_configuration(self):
        from studio_worker.tools.magus_tblite_queue import binding,check_allocation
        components={k:{'path':'/reviewed/'+k,'sha256':'a'*64} for k in ('plugin','native_extension','ase_wrapper','cffi_backend')}
        identity={'version':'0.8','api_version':'0.8','ase_version':'3.29','files':components};expected=binding(identity)
        run={'bound_invocation':{'owner':{'kind':'configuration'},'version':{}},'resources':{'gpus':0}};check_allocation(run,expected)
        run['bound_invocation']['owner']['kind']='magus-job'
        with self.assertRaisesRegex(ValueError,'compute|Compute'):check_allocation(run,expected)
        run['bound_invocation']['version']['magus_tblite']=expected;check_allocation(run,expected)
        for part in components:
            other={**components,part:{**components[part],'sha256':'b'*64}}
            with self.assertRaisesRegex(ValueError,'differs'):check_allocation(run,binding({**identity,'files':other}))
        run['resources']['gpus']=1
        with self.assertRaises(ValueError):check_allocation(run,expected)
        with self.assertRaisesRegex(ValueError,'Incomplete'):binding({**identity,'files':{}})

    def test_tblite_partial_labels_and_geometry(self):
        import numpy as np
        from ase import Atoms
        from studio_worker.tools.magus_tblite import labels,displacement
        a=Atoms('H2',positions=[[0,0,0],[1,0,0]],cell=[5,5,5],pbc=True);b=a.copy();b.positions[0,0]+=5;self.assertAlmostEqual(displacement(a,b),0.)
        a.info.update(energy=-1.,forces=np.zeros((2,3)))
        with self.assertRaises(KeyError):labels(a)
        a.info['stress']=np.full(6,np.nan)
        with self.assertRaises(ValueError):labels(a)
        a.info['stress']=np.zeros(6);self.assertEqual(labels(a)[0],-1.)

    def test_qe_requires_job_local_scf_outputs_and_exact_registered_program(self):
        from studio_worker.tools.magus_qe import template,program,sha,inputs
        text="&CONTROL\ncalculation='scf', pseudo_dir='./',outdir='./tmp',\ntstress=.true.,tprnfor=.true.\n/\n&SYSTEM\nibrav=0,ecutwfc=30\n";self.assertEqual(template(text)['ecutwfc'],30)
        for bad in [text.replace("'./'","'/outside'"),text.replace('ecutwfc=30','ecutwfc=30,ibrav=0'),text+'K_POINTS gamma',text.replace('scf','relax'),text.replace('tprnfor=.true.','tprnfor=.false.')]:
            with self.assertRaises(ValueError):template(bad)
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);pw=Path('/bin/true').resolve();c={'symbols':['Si'],'MainCalculator':{'calculator':'espresso','jobPrefix':'QE','mode':'serial','ppLabel':['species.UPF']}};folder=root/'inputFold/QE';folder.mkdir(parents=True);(folder/'pw.scf').write_text(text);(folder/'species.UPF').write_text('<UPF><PP_HEADER element="Ge"/></UPF>')
            with patch.dict(os.environ,{'AIMATTERLAB_QE_EXECUTABLE':str(pw),'AIMATTERLAB_QE_SHA256':sha(pw)}):
                with self.assertRaisesRegex(ValueError,'element'):inputs(root,c,'scf')
                with self.assertRaisesRegex(ValueError,'SCF'):inputs(root,c,'relax')
            with patch.dict(os.environ,{'AIMATTERLAB_QE_EXECUTABLE':str(pw),'AIMATTERLAB_QE_SHA256':'0'*64}):
                with self.assertRaisesRegex(ValueError,'Register'):program()

    def test_qe_training_virial_uses_ase_tensile_stress_on_copy(self):
        import numpy as np
        from ase import Atoms
        from studio_worker.tools.magus_qe_training import training_copy
        from pynep.io import dump_nep
        from ase.stress import voigt_6_to_full_3x3_stress
        import re
        a=Atoms('Si',positions=[[0,0,0]],cell=[2,3,4],pbc=True);s=np.array([1,2,3,-4,5,6.])/100;a.info.update(stress=s.copy(),energy=-2.,forces=np.zeros((1,3)));b=training_copy(a)
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'train.xyz';dump_nep(str(p),[b]);v=np.fromstring(re.search(r'virial="([^"]+)"',p.read_text())[1],sep=' ').reshape(3,3);np.testing.assert_allclose(v,voigt_6_to_full_3x3_stress(s)*a.get_volume());np.testing.assert_array_equal(a.info['stress'],s)
        a.info['stress']=np.array([np.nan]*6)
        with self.assertRaisesRegex(ValueError,'PW stress'):training_copy(a)

    def test_ionic_reference_reader_is_scoped_and_preserves_single_point_reader(self):
        from studio_worker.tools.magus_qe_training_relax import terminal_reader
        from magus.calculators import espresso
        native=espresso.load_espresso
        with self.assertRaisesRegex(RuntimeError,'aborted ionic batch'):
            with terminal_reader():
                self.assertIsNot(espresso.load_espresso,native)
                raise RuntimeError('aborted ionic batch')
        self.assertIs(espresso.load_espresso,native)

    def test_relaxation_uses_separate_template_and_rejects_electronic_only_success(self):
        from studio_worker.tools.magus_qe import template
        from studio_worker.tools.magus_qe_relax import records
        from ase import Atoms
        text="&CONTROL\ncalculation='relax', pseudo_dir='./',outdir='./tmp',\nforc_conv_thr=2.0d-4, nstep=40, tstress=.true.,tprnfor=.true.\n/\n&SYSTEM\nibrav=0,ecutwfc=22\n"
        self.assertEqual(template(text,'relax')['forc_conv_thr'],.0002)
        for bad in [text.replace('relax','vc-relax'),text.replace('nstep=40','nstep=0'),text.replace('2.0d-4','-0.01')]:
            with self.assertRaises(ValueError):template(bad,'relax')
        with self.assertRaisesRegex(ValueError,'ionic BFGS'):records('convergence has been achieved in 8 iterations\nJOB DONE.\n',Atoms('Si'))

    def test_qe_search_checks_candidate_identity_labels_and_archive_bytes(self):
        from studio_worker.tools.magus_qe_search import match,same_candidate,archive
        from ase import Atoms
        import hashlib
        from zipfile import ZipFile
        a=Atoms('Si',positions=[(0,0,0)],cell=[2,3,4],pbc=True);a.info.update(energy=-2.,enthalpy=-2.,forces=[[.1,0,0]],stress=[0]*6)
        b=a.copy();b.positions[0,1]+=3.;self.assertTrue(same_candidate(a,b));b.positions[0,0]+=.1;self.assertFalse(match(a,b,1e-8));b=a.copy();b.info['energy']=-1.;self.assertFalse(same_candidate(a,b))
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);src=root/'pw.out';src.write_bytes(b'original');report={'files':{'pw.out':hashlib.sha256(b'original').hexdigest()}}
            with ZipFile(archive(root,report)) as z:self.assertEqual(z.read('pw.out'),b'original')
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);(root/'pw.out').write_bytes(b'changed');
            with self.assertRaisesRegex(ValueError,'changed during collection'):archive(root,report)

    def test_smfr_cannot_turn_unobserved_random_frames_into_fragment_builds(self):
        from studio_worker.tools.magus_smfr import collect,inspect as inspect_report,frame_id,REPORT
        from ase import Atoms
        from ase.io import write
        import json
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/'results').mkdir();cfg={'numGen':1,'spg_miner':{'mine_ratio':.5}};a=Atoms('Al',positions=[[0,0,0]],cell=[4,4,4],pbc=True);a.info.update(identity='init1-0',origin='random')
            for name in ('init1','gen1'):write(root/f'results/{name}.traj',a)
            for name,text in [('config.yaml','{}'),('formula-pool.txt','1'),('results/smfr-tracker1.yaml','{}'),('results/selection1.json','{}')]: (root/name).write_text(text)
            pool=[{'atoms':1,'formula':'Al','origin':'-1','geometry':'test'}];row={'generation':1,'input_pool':pool,'output_pool':pool,'mined_weights':{},'returned':[]}
            with self.assertRaisesRegex(ValueError,'lacks a successful'):collect(root,cfg,[dict(row)])
            report=collect(root,cfg,[{**row,'returned':[{'geometry':frame_id(a),'counts':[1],'spg':1}]}]);path=root/REPORT;path.write_text(json.dumps(report));self.assertEqual(inspect_report(root,cfg)['generations'][0]['fragment_frames'],0)
            report['generations'][0]['fragment_frames']=1;path.write_text(json.dumps(report))
            with self.assertRaisesRegex(ValueError,'use counts'):inspect_report(root,cfg)
            (root/'results/smfr-tracker1.yaml').write_text('changed')
            with self.assertRaisesRegex(ValueError,'artifacts changed'):inspect_report(root,cfg)

    def test_process_pool_never_requests_more_workers_than_the_allocation(self):
        from studio_worker.tools.magus_parallel_generate import options,check_chunks
        valid={'number':5,'workers':2,'chunk_size':2};self.assertEqual(options(valid,2)[-2:],['--chunk-size','2']);self.assertNotIn('--chunk-size',options({**valid,'chunk_size':0},2))
        for params,cpus in [(valid,1),({**valid,'number':True},2),({**valid,'workers':-1},2),({**valid,'chunk_size':-1},2)]:
            with self.assertRaises(ValueError):options(params,cpus)
        rows=[{'chunk_id':i,'worker_pid':123+i%2,'requested':k,'generated':k,'written':k,'errors':[]} for i,k in enumerate((2,2,1))]
        check_chunks(rows[::-1],5,2,2)
        for invalid in (rows[:-1],[rows[0],rows[0],rows[2]],[{**rows[0],'errors':['worker']},*rows[1:]],[{**rows[0],'written':1},*rows[1:]]):
            with self.assertRaises(ValueError):check_chunks(invalid,5,2,2)

    def test_pamagus_requires_two_reviewed_phase_counts_and_a_cpu_calculator(self):
        from studio_worker.tools.magus_pamagus import inputs,options
        p={'num_para_generator':2,'num_para_calc':1};cfg={**p,'MainCalculator':{'calculator':'emt','mode':'serial'}};self.assertEqual(options(p,2),p);inputs(cfg,p);inputs({**cfg,'generator':{'mode':'serial'}},p)
        for v,n in [(p,1),({**p,'num_para_calc':False},2),({**p,'num_para_generator':0},2)]:
            with self.assertRaises(ValueError):options(v,n)
        for v,params in [({**cfg,'generator':{'mode':'parallel'}},p),({**cfg,'num_para_calc':2},p),({**cfg,'kill_time':0},p),({**cfg,'randRatio':.5},p),({**cfg,'rand_ratio':2},p),(cfg,{**p,'use_ml':True}),({**cfg,'MainCalculator':{'calculator':'vasp','mode':'parallel'}},p)]:
            with self.assertRaises(ValueError):inputs(v,params)

    def test_pamagus_partial_or_changed_worker_returns_cannot_pass(self):
        from ase import Atoms
        from ase.io import write
        import numpy as np
        from studio_worker.tools.magus_pamagus import verify,geometry
        with tempfile.TemporaryDirectory() as directory:
            base=Path(directory);work=base/'results';work.mkdir();a=Atoms('Al',positions=[[0,0,0]],cell=[4,4,4],pbc=True);a.info.update(energy=1.,forces=np.zeros((1,3)));cfg={'initSize':2,'popSize':2,'numGen':1,'num_para_generator':2,'num_para_calc':1}
            for name,atoms in [('init1',[a,a]),('raw1',[a,a]),('gen1',[a])]:write(work/(name+'.traj'),atoms)
            rows=[{'generation':1,'slot':i,'phase':'generation','pid':2+i,'frames':[geometry(a)]} for i in (0,1)]+[{'generation':1,'slot':0,'phase':'relaxation','pid':4,'frames':[geometry(a,True)]*2}];self.assertEqual(verify(base,cfg,rows,1)[0]['selected'],1)
            for partial in (rows[:2],rows[1:],rows+[rows[0]],[*rows[:2],{**rows[2],'frames':[geometry(a,True)]}],[{**rows[0],'pid':1},*rows[1:]]):
                with self.assertRaises(ValueError):verify(base,cfg,partial,1)
            b=a.copy();b.info['energy']=9.;write(work/'gen1.traj',b)
            with self.assertRaisesRegex(ValueError,'Selected population'):verify(base,cfg,rows,1)

    def test_private_shared_memory_requires_the_reviewed_binary(self):
        from studio_worker.compute.workspace_confinement import bubblewrap
        with self.assertRaisesRegex(OSError,'Registered bubblewrap changed'):
            bubblewrap(['/tmp'],'/tmp',[],('/bin/true','0'*64))

    def test_restart_uses_native_latest_log_token_and_previous_complete_generation(self):
        from studio_worker.tools.magus_restart import generation,checkpoint
        import json
        log=b'=== Generation 2 ===\nchange volRatio from 1.5 to 1.8\n'
        self.assertEqual(generation(log),(2,1.8))
        for wrong in (log.replace(b'2',b'1'),log.replace(b'1.8',b'nan'),log+b'extra Generation unknown\n',log.splitlines()[0]):
            with self.assertRaises(ValueError):generation(wrong)
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp).resolve();d=p/'results';d.mkdir();(p/'log.txt').write_bytes(log)
            for n in ('good','best','good1','init1','raw1','gen1','keep1'):(d/(n+'.traj')).write_bytes(b'fixture')
            s=d/'selection1.json';s.write_text(json.dumps({'generation':1,'complete':True}));(d/'init2.traj').write_bytes(b'partial');(d/'selection2.json').write_text('{"generation":2,"complete":false}')
            state=checkpoint(p,{},{});self.assertEqual(state['generation'],2);self.assertNotIn('results/init2.traj',state['files']);self.assertNotIn('results/selection2.json',state['files']);self.assertIn('results/keep1.traj',state['files'])
            (d/'good.traj').write_bytes(b'changed');
            with self.assertRaisesRegex(ValueError,'last complete'):checkpoint(p,{},{})
            (d/'good.traj').write_bytes(b'fixture');(d/'selection2.json').write_text('{"generation":2,"complete":true}')
            with self.assertRaisesRegex(ValueError,'ambiguous'):checkpoint(p,{},{})
            (d/'selection2.json').write_text('{"generation":2,"complete":false}');(d/'good2.traj').touch()
            with self.assertRaisesRegex(ValueError,'already include'):checkpoint(p,{},{})

    def test_restart_completed_requires_fresh_native_outputs_not_an_old_marker(self):
        from studio_worker.tools.magus_restart import completed
        import hashlib
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp).resolve();work=p/'results';work.mkdir();f=p/'simulation';f.mkdir();old=b'log from previous attempt including Maximum number of generation reached\n';(f/'log.txt').write_bytes(old)
            run={'directory':str(p),'magus_restart':{'files':{'log.txt':hashlib.sha256(old).hexdigest()},'generation':2,'volume_ratio':1.5,'parent_run':'fixture'}}
            for suffix in (b'',b'RESTART HERE!\n=== Generation 2 ===\n',b'=== Generation 2 ===\nRESTART HERE!\nMaximum number of generation reached',b'RESTART HERE!\n=== Generation 1 ===\nMaximum number of generation reached'):
                (work/'log.txt').write_bytes(old+suffix)
                with self.assertRaises(ValueError):completed(run,work,{'path':'results/gen2.traj'})

    def test_restart_requires_termination_after_all_new_generations_and_unchanged_history(self):
        from studio_worker.tools.magus_restart_log import continued
        import hashlib
        old=b'= Generation 2 =\n';state={'generation':2,'volume_ratio':1.25,'parent_run':'p','files':{'log.txt':hashlib.sha256(old).hexdigest(),'results/gen1.traj':'frozen'}}
        prefix=old+b'RESTART HERE!\n= Generation 2 =\n';stop=b'Maximum number of generation reached\n';g3=b'= Generation 3 =\n';obs={'path':'results/gen3.traj'}
        with self.assertRaisesRegex(ValueError,'continuous'):continued(state,old,prefix+stop+g3,obs,lambda _: 'frozen')
        with self.assertRaisesRegex(ValueError,'changed completed'):continued(state,old,prefix+g3+stop,obs,lambda _: 'changed')
        self.assertEqual(continued(state,old,prefix+g3+stop,obs,lambda _: 'frozen')['last_generation'],3)

    def test_generation_pool_rounds_preserve_final_model_and_reject_tampered_prefix(self):
        import json,hashlib
        from studio_worker.tools import magus_training as train
        h=lambda b:hashlib.sha256(b).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve();stage=root/'mlFold/ML';stage.mkdir(parents=True);seed=root/'inputFold/ML';seed.mkdir(parents=True);(seed/'train.xyz').write_bytes(b'a')
            (stage/'nep.in').write_bytes(b'i');loss=b'1 1 1 1 1 1 1';(stage/'loss.out').write_bytes(loss)
            for n in ('train.xyz','test.xyz'):(stage/n).write_bytes(b'abc')
            for i in (1,2):
                round_dir=stage/f'training-{i:04d}';round_dir.mkdir();model=bytes([i]);(round_dir/'nep.txt').write_bytes(model);(stage/'nep.txt').write_bytes(model)
                digest=h(b'abc'[:i+1]);r={'iteration':i,'status':'passed','exit_code':0,'trainer_sha256':'program','cuda_visible_devices':'0','prior_model_sha256':None if i==1 else h(bytes([i-1])),'model_sha256':h(model),'loss_sha256':h(loss),'training_bytes':i+1,'labeled_frames':i+1,'inputs':{'train.xyz':digest,'test.xyz':digest,'nep.in':h(b'i')}};(round_dir/'receipt.json').write_text(json.dumps(r))
            config={'symbols':['C'],'generator':{'mode':'parallel'},'MLCalculator':{'jobPrefix':'ML','initTimes':1},'numGen':1,'DFTScf':True};identity=lambda path,_:{'sha256':h(path.read_bytes())}
            with patch.dict(os.environ,{'CUDA_VISIBLE_DEVICES':'0','AIMATTERLAB_NEP_SHA256':'program'}),patch.object(train,'labeled_frames',side_effect=lambda path,_:len(path.read_bytes())):
                check=lambda:train.observe_training(root,config,identity);obs=check();self.assertEqual(obs['model'],'mlFold/ML/nep.txt');self.assertEqual([r['added_frames'] for r in obs['timeline']],[1,1]);(stage/'training-0001/nep.txt').write_bytes(b'changed')
                with self.assertRaisesRegex(ValueError,'model or dataset'):check()
                (stage/'training-0001/nep.txt').write_bytes(bytes([1]));p=stage/'training-0001/receipt.json';r=json.loads(p.read_bytes());r['training_bytes']=1;p.write_text(json.dumps(r))
                with self.assertRaisesRegex(ValueError,'model or dataset'):check()

    def test_train_manager_rejects_injected_or_failed_jobs(self):
        import hashlib,json,subprocess
        from studio_worker.tools.magus_training import AllocationTrainer
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve();work=root/'mlFold'/'ML';work.mkdir(parents=True)
            for name in ('nep.in','train.xyz','test.xyz'):(work/name).write_text('fixture')
            program=Path(os.sys.executable).resolve();manager=AllocationTrainer(root,'ML',program,hashlib.sha256(program.read_bytes()).hexdigest())
            kw=dict(name='train',file='train.sh',out='train-out',err='train-err')
            with patch('subprocess.Popen') as start,patch.object(Path,'cwd',return_value=work):
                with self.assertRaises(ValueError):manager.sub('a different command',**kw)
                start.assert_not_called()
                start.return_value.pid=47;start.return_value.wait.return_value=3
                with self.assertRaisesRegex(RuntimeError,'exited 3'):manager.sub('nep < nep.in',**kw)
                self.assertEqual(start.call_args.args,([str(program)],));state=json.loads((work/'training-0001/receipt.json').read_bytes())
                self.assertEqual((state['status'],state['exit_code']),('failed',3));self.assertNotIn('model_sha256',state)

    def test_nep_stage_uses_exact_initial_label_bytes_without_metadata_changes(self):
        from studio_worker.tools.magus_training import stage_initial_labels
        with tempfile.TemporaryDirectory() as directory:
            base=Path(directory).resolve();stage=base/'inputFold'/'ML';stage.mkdir(parents=True)
            payload=b'Two initial labeled frames (fixture)';(stage/'train.xyz').write_bytes(payload)
            with patch('shutil.copymode',side_effect=PermissionError('Metadata is confined')):
                stage_initial_labels(base,'ML')
            for name in ('train.xyz','test.xyz'):self.assertEqual((base/'mlFold/ML'/name).read_bytes(),payload)
            with self.assertRaises(FileExistsError):stage_initial_labels(base,'ML')

    def test_ionic_queue_requires_both_templates_and_freezes_its_terminal_reader(self):
        from studio_worker.tools.magus_queue_recipes import QE_TRAIN,QE_RELAX_TRAIN,TRAIN_RECIPES,reviewed_pw,reviewed_trainer
        rows={r['id']:r for r in recipes(Path('/fixtures'))};ionic=rows[QE_RELAX_TRAIN];scf=rows[QE_TRAIN]
        self.assertIn(QE_RELAX_TRAIN,TRAIN_RECIPES);self.assertEqual(ionic['argv'],['search-qe-relax-train-nep'])
        self.assertEqual(set(ionic['inputs'])-set(scf['inputs']),{'pw-relax'});self.assertEqual(set(ionic['support_files'])-set(scf['support_files']),{'magus_qe_relax.py','magus_qe_training_relax.py'})
        self.assertEqual(ionic['inputs']['pw-relax']['filename'],'inputFold/QE/pw.relax');self.assertEqual(ionic['inputs']['pw-scf']['filename'],'inputFold/QE/pw.scf')
        for helper in (reviewed_pw,reviewed_trainer):
            with self.assertRaises(ValueError):helper(ionic,{'environment':{'executables':{}}},{'gpus':1})

    def test_joint_qe_training_requires_both_named_programs_and_one_gpu(self):
        from studio_worker.tools.magus_queue_recipes import reviewed_trainer,reviewed_pw,QE_TRAIN
        row=next(r for r in recipes(Path('/fixtures')) if r['id']==QE_TRAIN);program=str(Path(os.sys.executable).resolve());profile={'environment':{'executables':dict(pw=program,nep=program)}}
        for helper,key in ((reviewed_trainer,'nep'),(reviewed_pw,'pw')):
            self.assertEqual(helper(row,profile,{'gpus':1})['path'],program)
            for n in (0,2):
                with self.assertRaises(ValueError):helper(row,profile,{'gpus':n})
            missing={'environment':{'executables':{k:v for k,v in profile['environment']['executables'].items() if k!=key}}}
            with self.assertRaises(ValueError):helper(row,missing,{'gpus':1})
            with self.assertRaises(ValueError):helper({**row,'dependencies':['nep']},profile,{'gpus':1})

    def test_joint_namespace_cannot_become_the_generic_gpu_or_multiple_roots_mode(self):
        from studio_worker.compute import workspace_confinement as confined
        with tempfile.TemporaryDirectory() as d,patch.object(confined.os,'chdir'),patch.object(confined,'accelerator_devices',return_value=['/dev/dxg']),patch.object(confined,'bubblewrap') as wrap,patch.dict(os.environ,{'CUDA_VISIBLE_DEVICES':'0'}):
            d=str(Path(d).resolve());shm=('/explicit/bwrap','a'*64)
            for gpu,joint,extra in ((True,False,()),(False,True,()),(True,True,(d,))):
                with self.assertRaises(OSError):confined.launch(d,d,'',['/usr/bin/true'],extra,gpu,private_shm=shm,qe_training=joint)
            with patch.dict(os.environ,{'CUDA_VISIBLE_DEVICES':''}):
                with self.assertRaises(OSError):confined.launch(d,d,'',['/usr/bin/true'],(),True,private_shm=shm,qe_training=True)
            wrap.assert_not_called()

    def test_queue_trainer_requires_registered_program_and_one_allocated_gpu(self):
        from studio_worker.tools.magus_queue_recipes import reviewed_trainer,TRAIN_RECIPE
        row=next(r for r in recipes(Path('/fixtures')) if r['id']==TRAIN_RECIPE)
        profile={'environment':{'executables':{}}}
        with self.assertRaisesRegex(ValueError,'register'):reviewed_trainer(row,profile,{'gpus':1})
        executable=Path(os.sys.executable).resolve();profile['environment']['executables']['nep']=str(executable)
        with self.assertRaisesRegex(ValueError,'one-GPU'):reviewed_trainer(row,profile,{'gpus':0})
        with self.assertRaisesRegex(ValueError,'dependency'):reviewed_trainer({**row,'dependencies':[]},profile,{'gpus':1})
        self.assertEqual(reviewed_trainer(row,profile,{'gpus':1})['path'],str(executable))

    @unittest.skipUnless(os.name=='posix','Linux scheduler prologue')
    def test_training_batch_prologue_preserves_only_the_scheduler_assignment(self):
        import shlex,subprocess
        from studio_worker.compute.bound_cluster import bound_batch_body
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve();marker=root/'launched';probe=root/'training.sh'
            probe.write_text('printf "%s" "$CUDA_VISIBLE_DEVICES" > launched\n')
            run={'cluster_snapshot':{'activation':'export CUDA_VISIBLE_DEVICES=7'},'resources':{'gpus':1,'seconds':10},
                 'command':['/bin/bash',str(probe)],'bound_invocation':{'version':{'magus_trainer':{'path':'/registered/nep','sha256':'a'*64}}}}
            body=bound_batch_body(run,'python',str(root),[],'true')
            # Exercise the actual shell prologue; this check is not evidence of a GPU execution.
            command=next(line for line in body if 'console.log' in line)
            args=shlex.split(command);script=args[args.index('/bin/bash')+2]
            env=dict(os.environ);env.pop('CUDA_VISIBLE_DEVICES',None)
            missing=subprocess.run(['/bin/bash','-c',script,'aimatterlab',str(root)],cwd=root,env=env,capture_output=True)
            self.assertEqual(missing.returncode,76);self.assertFalse(marker.exists())
            subprocess.run(['/bin/bash','-c',script,'aimatterlab',str(root)],cwd=root,env={**env,'CUDA_VISIBLE_DEVICES':'GPU-actual'},check=True)
            self.assertEqual(marker.read_text(),'GPU-actual')

    def test_queue_preview_rejects_another_trajectory_or_invalid_frame(self):
        import json
        from studio_worker.tools.magus_frames import SCHEMA, read_frame, queue_outputs
        name='final-generation.traj';sha='a'*64
        header={'schema':SCHEMA,'trajectory':name,'sha256':sha,'frames':1}
        row={'frame':0,'n_atoms':1,'positions':[[0,0,0]],'cell':[[1,0,0],[0,1,0],[0,0,1]],'symbols':['C'],'pbc':[True]*3,'energy_eV':0.0}
        def payload(fields):return (json.dumps(header)+'\n'+json.dumps({**row,**fields})+'\n').encode()
        self.assertEqual(read_frame(payload({}),name,sha,0)['energy_eV'],0.0)
        for key in (True,-1,1,1.2):
            with self.subTest(key=key),self.assertRaises(ValueError):read_frame(payload({}),name,sha,key)
        for fields in ({'symbols':['C','C']},{'energy_eV':float('nan')},{'cell':[[1,2,3]]},{'positions':[[1,2,True]]}):
            with self.assertRaises(ValueError):read_frame(payload(fields),name,sha,0)
        with self.assertRaises(ValueError):read_frame(payload({}),'gen.traj',sha,0)
        with self.assertRaises(ValueError):read_frame(payload({}),name,'b'*64,0)
        self.assertEqual(queue_outputs({'engine':'private.magus-search-nep'}),())

    def test_matching_stage_inputs_and_shared_vasp_functional(self):
        try:import yaml
        except ImportError:self.skipTest('PyYAML needed for native input checks')
        from studio_worker.tools.magus_cpu_input import check
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve();folder=root/'inputFold'/'EMT';folder.mkdir(parents=True);(folder/'emt.yaml').write_text('{}')
            cfg={'symbols':['Al'],'MainCalculator':{'calculator':'emt','mode':'serial','jobPrefix':'EMT'}}
            (root/'config.yaml').write_text(yaml.safe_dump(cfg));extra=folder/'KPOINTS';extra.write_text('unused')
            with self.assertRaisesRegex(ValueError,'Supplied files do not match'):check('calculate',{},root)
            other=root/'inputFold'/'VASP';other.mkdir();(other/'INCAR').write_text('ENCUT = 500');extra.rename(other/'KPOINTS')
            cfg['MainCalculator'].update(jobPrefix=['EMT','VASP'],calculator=['emt','vasp'],xc='PBE',ppLabel=['_sv'])
            (root/'config.yaml').write_text(yaml.safe_dump(cfg))
            with patch('studio_worker.tools.magus_vasp_input.inspect',return_value={'stage':'VASP'}) as inspect_stage:
                self.assertEqual(check('calculate',{},root)['external_calculators'],[{'stage':'VASP'}]);inspect_stage.assert_called_once_with('VASP',root,['Al'],'PBE',['_sv'])

    def test_native_structure_parameters_and_paths(self):
        from studio_worker.tools.magus_structure_ops import argv,options
        inputs={'config.yaml':'/project/config','structures.traj':'/project/seed'}
        self.assertEqual(argv('mutate',{'operators':'rattle,slip','number':2},inputs),['mutate','-i','config.yaml','-s','structures.traj','-o','offspring.traj','-n','2','--rattle','--slip'])
        for ops,n in [('sym',2),('shell',2),('',1),('--rattle',1),(['rattle','rattle'],1),(['rattle'],True),(['rattle'],1001)]:
            with self.subTest(ops=ops,n=n),self.assertRaises(ValueError):options('mutate',{'operators':ops,'number':n})
        with self.assertRaises(ValueError):argv('mutate',{'operators':'rattle','number':1},{**inputs,'offspring.traj':'/external'})
        for cuts in ([0,1],[0,.5,.5],[0,float('nan'),1],[-1,0,1],[0,True,1],[0,.5,1.1],'0,bad,1'):
            with self.subTest(cuts=cuts),self.assertRaises(ValueError):options('tool',{'mode':'inputslab','slices':cuts})
        self.assertEqual(argv('tool',{'mode':'inputslab','slices':'0,.5,1'},{'Ref/inputslab.vasp':'/project/slab'}),['tool','--inputslab','--filename','Ref/inputslab.vasp','--sliceslab','0.0','0.5','1.0'])

    def test_getslab_uses_only_fixed_surface_inputs_and_native_output(self):
        from studio_worker.tools.magus_structure_ops import argv,SLAB_INPUTS
        files={name:'source' for name,_ in SLAB_INPUTS.values()};params={'mode':'getslab'}
        self.assertEqual(argv('tool',params,files),['tool','--getslab','--filename','Ref/layerslices.traj','--slabfile','slab.vasp'])
        for wrong in ({**files,'slab.vasp':'output'},{k:v for k,v in files.items() if k!='Ref/refslab.traj'}):
            with self.assertRaises(ValueError):argv('tool',params,wrong)
        with self.assertRaises(ValueError):argv('tool',{**params,'slabfile':'/elsewhere'},files)

    def test_update_requires_typed_flags_and_preserves_existing_destinations(self):
        from studio_worker.tools import magus_update as u
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        self.assertEqual(u.flags({'user':True,'force':True}),['--user','--force'])
        for value in ({'target':'/home/user'},{'force':1},{'user':'yes'},[]):
            with self.subTest(value=value),self.assertRaises(ValueError):u.flags(value)
        with TemporaryDirectory() as tmp,patch.object(u,'sandbox_tool',return_value=Path('/usr/bin/bwrap')):
            root=Path(tmp);target=root/'job';target.mkdir();source=root/'source';source.mkdir();old=target/'update-candidate';old.mkdir();(old/'preserve').write_text('old')
            with self.assertRaises(FileExistsError):u.run(target,source,{})
            self.assertEqual((old/'preserve').read_text(),'old')
            with self.assertRaises(ValueError):u.layout(source,source)
            with self.assertRaises((ValueError,OSError)):u.observe(target,{})

    def test_update_collection_rejects_mismatched_commit_flags_binary_or_log(self):
        import hashlib,json
        from studio_worker.tools import magus_update as u
        digest=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);target=root/'update-candidate';target.mkdir();log=root/u.LOG;log.write_bytes(b'fixture')
            proof={'commit':u.PIN,'submodules':u.SUBMODULES,'registered':False,'flags':['--force'],'network':'disabled','log_sha256':digest(log),'python':str(target/'python'),'version':'fixture'}
            for key in ('cli','module','extension'):
                p=target/key;p.write_bytes(key.encode());proof[key]=str(p);proof[key+'_sha256']=digest(p)
            report=root/u.REPORT;report.write_text(json.dumps(proof));self.assertEqual(u.observe(root,{'force':True})['status'],'passed')
            with self.assertRaises(ValueError):u.observe(root,{'user':True,'force':True})
            for key,value in [('commit','0'*40),('registered',True),('cli',str(log)),('log_sha256','f'*64),('module_sha256','0'*64)]:
                report.write_text(json.dumps({**proof,key:value}));
                with self.subTest(key=key),self.assertRaises(ValueError):u.observe(root,{'force':True})

    def test_native_selftest_report_counts_are_not_a_cli_exit_code(self):
        import json
        from studio_worker.tools.magus_selftest import parse,selector
        def check(rows,passed=0,failed=0,errors=0,skipped=0):
            record={'testName':'MagusTest','testAll':len(rows),'testPass':passed,'testFail':failed,'testError':errors,'testSkip':skipped,'testResult':[{'className':'Example','methodName':'test_unit','status':s} for s in rows]}
            return parse(('var resultData = '+json.dumps(record)+';').encode(),'*')
        self.assertEqual(check([])['verdict'],'empty');self.assertEqual(check(['跳过'],skipped=1)['verdict'],'skipped');self.assertEqual(check(['成功','跳过'],passed=1,skipped=1)['verdict'],'passed_with_skips')
        bad=check(['失败','错误'],failed=2);self.assertEqual((bad['verdict'],bad['failed'],bad['errors']),('failed',1,1));self.assertEqual(check(['失败'],passed=1)['verdict'],'inconsistent');self.assertEqual(check([''],passed=0)['verdict'],'inconsistent')
        for selection in ('--help','../../suite','suite.py','','test;env',None):
            with self.assertRaises(ValueError):selector({'totest':selection})
        with self.assertRaises(ValueError):utility.argv('test',{}, {'test_private.py':'source'})
        self.assertEqual(utility.argv('test',{},{}),['test']);self.assertEqual(utility.argv('test',{'totest':'foo*'},{}),['test','foo*'])

    def test_test_discovery_refuses_ignored_extensions_to_pinned_suite(self):
        from studio_worker.tools.magus_selftest import verify_suite_tree
        with tempfile.TemporaryDirectory() as tmp,patch('subprocess.check_output',return_value='__init__.py\ntest_formula_pool.py\n'):
            root=Path(tmp);folder=root/'magus/tests';folder.mkdir(parents=True);(folder/'__init__.py').touch();(folder/'test_formula_pool.py').touch();self.assertEqual(verify_suite_tree(root),['formula_pool'])
            (folder/'test_local.py').touch()
            with self.assertRaisesRegex(ValueError,'differs'):verify_suite_tree(root)

    def test_generation_analysis_binds_contiguous_inputs_and_exports(self):
        from studio_worker.tools import magus_analysis as a
        p={'mode':'analyze','generations':2,'plot':True,'labels':'random,rattle','excel':True};files={name:True for name,_ in a.ports(2).values()}
        self.assertEqual(a.argv(p,files),['tool','--analyze','--filename','results','--to-excel',a.BOOK,'--to_plt',a.PLOT,'--add_label','random','rattle'])
        for wrong in ({**files,'results/raw3.traj':True},{k:v for k,v in files.items() if 'raw1' not in k},{**files,a.PLOT:True}):
            with self.assertRaises(ValueError):a.argv(p,wrong)
        for wrong in ({'labels':'--other'},{'generations':128},{'plot':False},{'excel':'true'},{'labels':'a,a'}):
            with self.assertRaises(ValueError):a.options({**p,**wrong})

    def test_analysis_refuses_nonfinite_labels_unsafe_exports_and_mismatched_results(self):
        from ase import Atoms
        from ase.io import write
        from studio_worker.tools import magus_analysis as a
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve();folder=root/'results';folder.mkdir();p={'mode':'analyze','generations':1};atom=Atoms('Al',positions=[[0,0,0]],cell=[4,4,4],pbc=True)
            atom.info.update(energy=-2.,enthalpy=-1.,origin='random');write(folder/'good.traj',atom);raw=folder/'raw1.traj'
            atom.info['enthalpy']=float('nan');write(raw,atom)
            with self.assertRaisesRegex(ValueError,'nonfinite enthalpy'):a.inspect(root,p)
            atom.info.update(enthalpy=-1.,origin='=random');write(raw,atom)
            with self.assertRaisesRegex(ValueError,'spreadsheet'):a.inspect(root,{**p,'excel':True})
            atom.info['origin']='random';write(raw,atom);best=a.inspect(root,p)['best'];table='Energy statistics by generation (raw):\n Mean Min Max\n1 -1.0 -1.0 0.0\n';text=f"AllBest E = -2.000000, origin = random, symmetry = {best['space_group']}\n"
            (root/a.TEXT).write_text(table+text)
            with self.assertRaisesRegex(ValueError,'statistics differ'):a.observe(root,p)
            (root/a.TEXT).write_text(table+text+text)
            with self.assertRaisesRegex(ValueError,'best energy'):a.observe(root,p)

    def test_native_slab_formula_and_workflow_receipts(self):
        from studio_worker.tools.magus_getslab import check_formula_budget
        from studio_worker.workspace.roadmap_magus import consumption
        check_formula_budget({'formula':[1,1],'modification':{'adsorb':{'Sn':[-2],'O':['-8~-4']}}})
        for wrong in ({'rcs_formula':[['0~999999']]},{'rcs_formula':[['0~255'],['0~255']]},{'formula':[10000000]}):
            with self.assertRaises(ValueError):check_formula_budget(wrong)
        facts={'config':{'size':50,'sha256':'one'},'layers':{'size':90,'sha256':'two','frames':3}};run={'output_validation':{'consumed':facts}};assets={p:{**r,'resource':p} for p,r in facts.items()}
        rows=consumption(run,assets);self.assertNotIn('frames',rows[0]);self.assertEqual(rows[1]['frames'],3)
        assets['config']['sha256']='different'
        with self.assertRaises(ValueError):consumption(run,assets)

    def test_slab_preview_binds_native_selective_dynamics(self):
        from ase import Atoms
        from ase.constraints import FixScaled,FixAtoms
        from ase.io import write
        from studio_worker.tools.magus_frames import write_frames,read_frame
        import hashlib,json
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve();atoms=Atoms('Si3',scaled_positions=[[0,0,0],[.25,.25,.25],[.5,.5,.5]],cell=[4,4,8],pbc=True);atoms.set_constraint([FixScaled(1,mask=(True,False,True)),FixAtoms(indices=[2])]);p=root/'slab.vasp';write(p,atoms,direct=True);sha=hashlib.sha256(p.read_bytes()).hexdigest();data=write_frames(root,p.name,sha,1).read_bytes()
            geometry=read_frame(data,p.name,sha,0);self.assertEqual(geometry['fixed_scaled_axes'],[[False]*3,[True,False,True],[True]*3]);self.assertNotIn('energy_eV',geometry)
            header,row=data.splitlines();wrong=json.loads(row);wrong['fixed_scaled_axes'][0][0]=1
            with self.assertRaises(ValueError):read_frame(header+b'\n'+json.dumps(wrong).encode()+b'\n',p.name,sha,0)

    def test_substrate_group_fields_are_native_and_unambiguous(self):
        from studio_worker.tools.magus_substrate import parse_log
        from studio_worker.tools.magus_structure_ops import argv
        text='Spacegroup of substrate : 47 (Pmmm)\nProjection along [001] : 25 (Pmm2)\nSupergroup (space group) : 47 (Pmmm)\nCorresponding layer group : 27, 80\n'
        checked=parse_log(text);self.assertEqual(checked['space_group']['number'],47);self.assertEqual(checked['layer_groups'],[27,80]);self.assertEqual(checked['projection_001']['number'],25)
        for bad in (text*2,text.replace('27, 80','81'),text.replace('47 (','0 ('),text.replace('Projection along [001]','missing')):
            with self.assertRaises(ValueError):parse_log(bad)
        self.assertEqual(argv('tool',{'mode':'mine-substrate'},{'Ref/layerslices.traj':'source'}),['tool','--mine-substrate','--filename','Ref/layerslices.traj'])
        with self.assertRaises(ValueError):argv('tool',{'mode':'mine-substrate'},{'Ref/inputslab.vasp':'wrong'})

    def test_ternary_summary_keeps_element_order_and_native_switches(self):
        from studio_worker.tools.magus_ternary_summary import options
        p={'var':True,'boundary':['Au','Ag','Cu'],'ternary_hull':True,'reverse':True,'save':True};ins={'first.traj':'p','second.traj':'q'};args=utility.argv('summary',options(p,ins),ins)
        self.assertEqual(args,['summary','first.traj','second.traj','--var','--boundary','Au','Ag','Cu','--reverse','--save','--outdir','export']);self.assertTrue(p['ternary_hull'])
        for bad,files in [({**p,'var':False},ins),({**p,'boundary':['Cu','Cu','Au']},ins),({**p,'boundary':['Cu2','Ag','Au']},ins),({**p,'sorted_by':['volume']},ins),(p,{'native-report.txt':'x'}),(p,{})]:
            with self.assertRaises(ValueError):options(bad,files)

    def test_phase_summary_queue_and_local_use_identical_scientific_switches(self):
        import json
        from studio_worker.tools import magus_phase_plan as phase
        names={'cu.traj':'p','ag.traj':'q'};p={'var':True,'boundary':['Ag','Cu'],'reverse':True,'save':True}
        opts,args=phase.queue_options(json.dumps(p),names)
        self.assertEqual(opts,p);self.assertEqual(args,utility.argv('summary',phase.options({**p,'phase_hull':True},names),names));self.assertEqual(list(phase.ports(names)),list(names))
        for bad,files in [({**p,'boundary':['Cu']},names),({**p,'boundary':['Ag','Ag']},names),({**p,'reverse':'false'},names),(p,{'../x.traj':'p'}),({**p,'outdir':'project'},names)]:
            with self.assertRaises(ValueError):phase.queue_options(json.dumps(bad),files)
        with self.assertRaises(ValueError):phase.options({**p,'ternary_hull':True},names)
        for boundary in (['MgO','SiO2'],['Al2O3','MgO','SiO2','CaO']):
            opts,args=phase.queue_options(json.dumps({**p,'boundary':boundary}),names)
            i=args.index('--boundary')+1;self.assertEqual(args[i:i+len(boundary)],boundary)
            self.assertEqual(phase.report_field(len(boundary)),'phase_summary')
        for boundary in (['NaCl','ClNa'],['Mg0O','SiO2'],['Mg999O','SiO2'],['Li','Na','K','Rb','Cs']):
            with self.assertRaises(ValueError):phase.options({**p,'boundary':boundary},names)

    def test_phase_formula_units_and_native_plot_conventions(self):
        from ase import Atoms
        import numpy as np
        from studio_worker.tools.magus_phase_composition import Endmembers,plot_coordinates
        oxides=Endmembers(['MgO','SiO2']);u=oxides.units(Atoms('MgSiO3'))
        self.assertEqual(u,[1,1]);w=oxides.weights([u]);np.testing.assert_allclose(w,[[.4,.6]])
        keys,pos=plot_coordinates(w,np.array([-6.]),np.array([-4.,-6.]),oxides.sizes,False)
        self.assertEqual(keys,('x','e'));np.testing.assert_allclose(pos,[[.5,-.8]])
        with self.assertRaises(ValueError):oxides.units(Atoms('MgSiO2'))
        with self.assertRaises(ValueError):Endmembers(['Mg','MgO']).units(Atoms('O'))
        with self.assertRaises(ValueError):Endmembers(['MgO','Mg2O2'])
        for has_plotly in (False,True):
            keys,pos=plot_coordinates(np.eye(4),np.zeros(4),np.zeros(4),np.ones(4),has_plotly)
            self.assertEqual(keys,('x','y','z'));np.testing.assert_allclose(pos[3],[.5,np.sqrt(3)/6 if has_plotly else 0.,np.sqrt(2/3)])
            np.testing.assert_allclose(pos[1],[1.,0.,0.] if has_plotly else [.5,np.sqrt(3)/2,0.])

    def test_native_summary_uses_scoped_argv(self):
        self.assertEqual(utility.argv('summary',{'prec':.2,'save':True,'need_sorted':False},{'sample/Al.traj':'source'}),
                         ['summary','sample/Al.traj','--prec','0.2','--save','--sorted-by','None','--outdir','export'])
        for name in ('../a.traj','-f.traj','/root.traj','export/input.traj','native-report.txt','a//b.traj'):
            with self.subTest(name=name),self.assertRaises(ValueError):utility.argv('summary',{},{name:'source'})
        with self.assertRaises(ValueError):utility.argv('summary',{'sorted_by':['enthalpy'],'need_sorted':False},{'data.traj':'source'})

    def test_clean_never_takes_an_external_directory(self):
        self.assertEqual(utility.argv('clean',{},{}),['clean'])
        self.assertTrue(utility.force_cleanup(utility.argv('clean',{'dry_run':False,'force':True},{'calcFold/data':'source'})))
        self.assertFalse(utility.force_cleanup(utility.argv('clean',{'force':True},{})))
        with self.assertRaises(ValueError):utility.argv('clean',{'directory':'/shared/project'}, {})

    def test_remote_model_and_vasp_are_not_certified_by_emt(self):
        rows={r['id']:r for r in recipes(Path('/fixture/workfile'))}
        for fn in ('calculate','search'):
            for which,key,filename in [('nep','model-NEP-nep','inputFold/NEP/nep.txt'),('vasp','incar','inputFold/VASP/INCAR')]:
                r=rows['magus-'+fn+'-'+which]
                self.assertEqual(r['argv'][0],fn+'-'+which)
                self.assertEqual(r['inputs'][key]['filename'],filename)
                self.assertNotIn('template-EMT-emt',r['inputs'])
                self.assertIn('models' if which=='nep' else 'external_calculators',r['test']['outputs']['receipt']['json_keys'])

    def test_missing_vasp_and_paw_are_distinct_from_a_calculation(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError,'VASP executable unavailable'):inspect('VASP',Path(directory),['C'])
            with patch.dict(os.environ,{'ASE_VASP_COMMAND':os.sys.executable}):
                with self.assertRaisesRegex(ValueError,'VASP_PP_PATH'):inspect('VASP',Path(directory),['C'])
