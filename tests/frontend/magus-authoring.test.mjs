import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectYaml,patchYaml,fieldValue,composition,applyMethod,starter,emptyDraft,forJob,warnings,parseGroups,groupText,calculatorRows,stageChanges,recipePlan,recipeMismatch,methods,methodsForRole,usesCalculatorQueue,removeRole} from '../../frontend/features/tools/magus-authoring.mjs';
import {messageMarkup} from '../../frontend/features/conversations/message-markup.mjs';

test('generation and search form round trips preserve comments and unmanaged nodes',()=>{
 for(const operation of ['generate','search']){
  const original=starter(operation)+'\n# existing comment\nThirdParty: {preserve: [yes, 9]}\n';
  const {text}=patchYaml(original,[['symbols',['Si','O']],['formulaType','var'],['formula',[[1,0],[0,2]]],['min_n_atoms',6],['max_n_atoms',12]]);
  const {doc}=inspectYaml(text);
  assert.deepEqual(composition(doc).matrix,[[1,0],[0,2]]);
  assert.equal(fieldValue(doc,'min_n_atoms'),6);
  assert.equal(fieldValue(doc,'max_n_atoms'),12);
  assert.match(text,/# existing comment/);
  assert.deepEqual(doc.get('ThirdParty').toJSON(),{preserve:['yes',9]});
  assert.deepEqual(warnings(operation,doc,emptyDraft()),operation==='search'?['calculator']:[]);
 }
});

test('calculation method selection preserves unrelated YAML and uses the saved revision',()=>{
 const {text}=applyMethod('# calculation settings\nPlugin: true\n','tblite');
 const {doc}=inspectYaml(text);
 assert.equal(fieldValue(doc,['MainCalculator','calculator']),'tblite');
 assert.equal(fieldValue(doc,['MainCalculator','relaxLattice']),false);
 assert.equal(fieldValue(doc,'Plugin'),true);
 assert.match(text,/# calculation settings/);
 const result=forJob({...emptyDraft(),text,editing:'x: 1',mode:'relax',paths:{'structures.traj':'/project/frames.traj'}},'calculate');
 assert.equal(result.text,text);
 assert.equal(result.mode,'relax');
 assert.equal(result.paths['structures.traj'],'/project/frames.traj');
});

test('malformed YAML, duplicates, aliases and custom tags cannot be clobbered by form controls',()=>{
 assert.equal(inspectYaml('formula: [').error,'syntax');
 assert.equal(inspectYaml('a: 1\na: 2').error,'syntax');
 assert.equal(inspectYaml('- one').error,'mapping');
 const ready='options: &o {calculator: emt}\nMainCalculator: *o\nsymbols: !private [Al]\n';
 assert.equal(patchYaml(ready,[[['MainCalculator','calculator'],'qe']]).error,'complex');
 assert.equal(patchYaml(ready,[['symbols',['B']]]).error,'complex');
 assert.match(patchYaml(ready,[['max_n_atoms',4]]).text,/MainCalculator: \*o/);
});

test('form writes preserve byte-for-byte untouched fields, comments and CRLF',()=>{
 const before='# existing config\r\nPlugin: {radix: 012, enabled: off}\r\nMainCalculator:\r\n  legacy: !!str 001 # exact text\r\n';
 const {text}=applyMethod(before,'emt');
 assert.equal(text.slice(0,before.length),before);
 assert.match(text,/  calculator: emt\r\n/);
 assert.equal(patchYaml('formula:\n  - 1 # retain this\n',[['formula',[2]]]).error,'complex');
 assert.equal(patchYaml('value: 2 # retained\n',[['value',3]]).text,'value: 3 # retained\n');
});

test('only the explicitly marked closed YAML fence can offer Agent draft adoption',()=>{
 const id='01234567-89ab-4def-8123-0123456789ab';
 const lines='```yaml magus-draft:'+id+'\nformula: [1]\n';
 assert.equal(messageMarkup(lines)[0].closed,false);
 assert.deepEqual(messageMarkup(lines+'```')[0],{type:'code',text:'formula: [1]\n',closed:true,magusDraft:id});
 assert.equal(messageMarkup('```yaml\na: 1\n```')[0].magusDraft,undefined);
});

test('symmetry text round-trips native ranges, mixed lists and scalar values',()=>{
 assert.deepEqual(parseGroups('1-230'),{value:'1-230'});
 assert.deepEqual(parseGroups('1，19, 75 – 80'),{value:[1,19,'75-80']});
 assert.deepEqual(parseGroups('  '),{value:undefined});
 assert.equal(parseGroups('17-1',17).error,'range');
 assert.equal(parseGroups('1-18',17).error,'range');
 assert.equal(parseGroups('1-235').error,'range');
 assert.equal(parseGroups('2,,9').error,'syntax');
 for(const value of ['1-230',3,[1,19,'75-80']]){
  assert.deepEqual(parseGroups(groupText(value)).value,value);
  const {doc}=inspectYaml(patchYaml('structureType: bulk\n',[['spacegroup',value]]).text);
  assert.deepEqual(fieldValue(doc,'spacegroup'),value);
 }
});

test('registered model choices and independent calculator roles determine native job routing',()=>{
 for(const name of ['mace','mace-cluster','mace-noselect','mattersim','mattersim-noselect','chgnet','m3gnet','dftb','abacus','kim','lammps','quip','dp-noselect'])assert(Object.hasOwn(methods,name));
 const main=applyMethod('Plugin: 123\n','qe').text;
 const {text}=applyMethod(main,'mattersim','MLCalculator');
 assert.equal(removeRole(text,'MLCalculator').text,main);
 const draft=forJob({...emptyDraft(),text,mode:'scf'},'calculate');
 assert.deepEqual(JSON.parse(recipePlan('magus-native-calculate-cuda',draft).parameters.options),{native_plugin:'mattersim',native_ml:true,model_device:'cuda',mode:'scf'});
 assert.equal(recipeMismatch('magus-calculate-qe',draft),'ml');
 assert.equal(recipeMismatch('magus-search-ml-nep',draft),'ml');
 const search=forJob({...emptyDraft(),text},'search');
 assert.equal(JSON.parse(recipePlan('magus-native-search-cpu',search).parameters.options).native_ml,true);
 const other=forJob({...emptyDraft(),text:applyMethod('','mattersim-noselect').text,mode:'scf'},'calculate');
 assert.equal(recipeMismatch('magus-calculate-mattersim-scf',other),undefined);
 assert.equal(recipeMismatch('magus-calculate-mattersim-relax',other),'mode');
});

test('active methods are offered only for MLCalculator without rewriting imported configurations',()=>{
 const ml=methodsForRole('MLCalculator',true),main=methodsForRole('MainCalculator',true);
 assert.deepEqual(ml,['dp-otf','mace','mattersim','nep','mtp','mtp2','mtp-lammps']);
 for(const name of ['vasp','qe','mace-noselect','mattersim-noselect','nep-noselect'])assert(main.includes(name)&&!ml.includes(name));
 const smoke='MainCalculator: {calculator: emt, jobPrefix: EMT}\nMLCalculator: {calculator: emt, jobPrefix: ML}\n';
 assert.equal(forJob({...emptyDraft(),text:smoke},'search').text,smoke);
 assert.equal(calculatorRows(inspectYaml('MLCalculator: {jobPrefix: MTP}\n').doc,'MLCalculator').rows[0].token,'mtp');
});

test('stage queue settings move together and stay out of allocation-local routes',()=>{
 const text='MainCalculator:\n  calculator: [emt, vasp]\n  jobPrefix: [EMT, VASP]\n  mode: [serial, parallel]\n  queueName: [null, normal]\n  numCore: [1, 32]\n  preProcessing: ["", "module load vasp\\nexport OMP_NUM_THREADS=1"]\n  numParallel: 2\n';
 const {doc}=inspectYaml(text),{rows}=calculatorRows(doc,'MainCalculator');
 const moved=patchYaml(text,stageChanges(doc,'MainCalculator',[rows[1],rows[0]],[1,0])).text;
 const result=inspectYaml(moved).doc;
 assert.deepEqual(fieldValue(result,['MainCalculator','mode']),['parallel','serial']);
 assert.equal(fieldValue(result,['MainCalculator','preProcessing'])[0],'module load vasp\nexport OMP_NUM_THREADS=1');
 assert.equal(fieldValue(result,['MainCalculator','numCore'])[0],32);
 assert.equal(fieldValue(result,['MainCalculator','numParallel']),2);
 assert(usesCalculatorQueue(result));
 for(const recipe of ['magus-native-calculate-cpu','magus-calculate-stages'])assert.equal(recipeMismatch(recipe,{text:moved,paths:{},pool:false}),'queue');
});

test('stage moves keep their settings and stage job bindings follow saved YAML order',()=>{
 const text='MainCalculator:\n  calculator: [emt, lj]\n  jobPrefix: [First, Second]\n  eps: [0.1, 0.02]\n  optimizer: [fire, lbfgs]\n  mode: serial\n';
 const {doc}=inspectYaml(text),{rows}=calculatorRows(doc,'MainCalculator');
 const reordered=patchYaml(text,stageChanges(doc,'MainCalculator',[rows[1],rows[0]],[1,0])).text;
 const result=inspectYaml(reordered).doc;
 assert.deepEqual(fieldValue(result,['MainCalculator','eps']),[0.02,0.1]);
 assert.deepEqual(fieldValue(result,['MainCalculator','optimizer']),['lbfgs','fire']);
 const input=forJob({...emptyDraft(),text:reordered,mode:'relax'},'calculate');
 assert.deepEqual(recipePlan('magus-calculate-stages',input).parameters,{stage_chain:'Second:lj,First:emt',mode:'relax'});
 assert.equal(JSON.parse(recipePlan('magus-native-calculate-cpu',input).parameters.options).native_plugin,'naive');
 assert.equal(recipeMismatch('magus-calculate',input),'stages');
 const collapsed=inspectYaml(patchYaml(text,stageChanges(doc,'MainCalculator',[rows[1]],[1],{single:true})).text).doc;
 assert.equal(fieldValue(collapsed,['MainCalculator','optimizer']),'lbfgs');
});
