import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {flattenParameters} from '../../contracts/workflows/task-fields.mjs';
import {RunReviewDraft} from '../../frontend/features/runs/run-review-draft.mjs';
import {editRunScience,projectRunScience,runInputAsset,runScientificSource,updateLocalGpumdStepMirrors,verifyRunInputText} from '../../frontend/features/runs/run-scientific-snapshot.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
const asset=(name,text)=>({name,sha256:sha(text),size:Buffer.byteLength(text)});
const source=(name,text)=>({...asset(name,text),id:'this-read',etag:sha(text),path:'/fixture/simulation/'+name,text});
const allRows=rows=>rows.flatMap(row=>[row,...allRows(row.slots??[])]);
const rows=view=>allRows(view.projection.sections.flatMap(section=>section.rows));
const nep='type 2 1 8 # two elements\r\ncutoff 5 4\r\nbasis_size 4 4\r\nneuron 20\r\nlambda_e 0 # explicit zero\r\nlambda_f 2\r\n';
const project=(engine,name,text,parameters={},readOnly=false)=>projectRunScience({engine,parameters,fields:flattenParameters(parameters),
 inputs:[{name,path:'/fixture/simulation/'+name}],source:text===undefined?undefined:source(name,text),readOnly});

test('complete native receipt must match name, size, SHA and bytes, even for normalized newlines',async()=>{
 const expected=asset('nep.in',nep),receipt={...expected,text:nep.replaceAll('\r\n','\n'),editable:true};
 assert.deepEqual(await verifyRunInputText(expected,receipt),{status:'ready',text:nep});
 const bom='\uFEFF'+nep;
 assert.deepEqual(await verifyRunInputText(asset('nep.in',bom),{...asset('nep.in',bom),text:bom.replaceAll('\r\n','\n'),editable:true}),{status:'ready',text:bom});
 for(const change of [{name:'other.in'},{size:expected.size+1},{sha256:'a'.repeat(64)},{text:receipt.text.replace('2 1 8','2 1 6')}]){
  assert.equal((await verifyRunInputText(expected,{...receipt,...change})).status,'conflict');
 }
 assert.equal((await verifyRunInputText(expected,{...receipt,truncated:true})).status,'incomplete');
 assert.equal((await verifyRunInputText(expected,{...receipt,editable:false,reason:'Binary input; review SHA256 and source'})).status,'binary');
 assert.equal((await verifyRunInputText(expected,{...receipt,text:'x\0'})).status,'incomplete');
 const mixed='type 1 8\r\nlambda_e 0\n';
 assert.equal((await verifyRunInputText(asset('nep.in',mixed),{...asset('nep.in',mixed),text:mixed.replaceAll('\r\n','\n'),editable:true})).status,'conflict');
});

test('independent run exact registered filename and asset are required, never a neighboring mount or named adapter',()=>{
 const entry=asset('nep.in',nep),run={inputs:{'nep.in':'/fixture/original/nep.in'},snapshots:[entry]};
 assert.deepEqual(runInputAsset(run,'nep.in'),entry);
 assert.equal(runInputAsset({...run,inputs:{'elsewhere/nep.in':'/fixture/original/nep.in'}},'nep.in'),undefined);
 assert.equal(runInputAsset({...run,snapshots:[entry,entry]},'nep.in'),undefined);
 assert.equal(runScientificSource('nep.train'),'nep.in');
 assert.equal(runScientificSource('nep.train',{sourceRevision:'other'}),undefined);
 assert.equal(runScientificSource('nep.train',{toolFunction:{package_id:'renamed',package_version:'a'.repeat(64),function_id:'nep.train'}}),undefined);
 assert.equal(runScientificSource('hotpp.train'),undefined);
});

test('NEP has symbols in order, raw values, unknown vs omitted vs zero, and exact one-operand edits',()=>{
 const view=project('nep.train','nep.in',nep),at=id=>rows(view).find(row=>row.id===id);
 assert.deepEqual(at('elements').value,['H','O']);assert.equal(at('elements').advanced,false);
 assert.equal(at('cutoff').raw,'cutoff 5 4');assert.equal(at('basis').raw,'basis_size 4 4');
 assert.equal(at('energy').status,'known');assert.equal(at('energy').value,0);
 assert.equal(at('virial').status,'omitted');assert.equal(at('virial').value,0);
 assert.equal(rows(project('nep.train','nep.in',undefined)).find(row=>row.id==='virial').status,'unknown');
 assert.equal(editRunScience(nep,view.bindings,at('elements').slots[1].edit.key,'C'),nep.replace('2 1 8','2 1 6'));
 const explicit=editRunScience(nep,view.bindings,at('energy').edit.key,'0.5');
 assert.equal(explicit,nep.replace('lambda_e 0','lambda_e 0.5'));
 assert.throws(()=>editRunScience(explicit,view.bindings,at('force').edit.key,'1'),/conflict/);
 assert.equal(editRunScience(nep,view.bindings,at('virial').edit.key,'0.6'),nep+'lambda_v 0.6\r\n');
 assert.equal(project('nep.train','nep.in',nep,{},true).bindings.size,0);
});

test('GPUMD preserves stage, distinct products and units; an advanced operand edits the same bound text',()=>{
 const input='potential nep.txt\nvelocity 240\ntime_step 1\nensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 50 pperiod 200 # retain\ndump_exyz 100\nrun 1000\nensemble nvt_nhc 300 310 100\ndump_exyz 20\nrun 500\n';
 const view=project('gpumd.md','run.in',input),all=rows(view),find=(id,stage)=>all.find(row=>row.id===id&&row.stage===stage);
 assert.deepEqual(view.projection.stages.map(row=>row.status),['run','run']);
 assert.equal(find('temperature',1).unit,'K');assert.deepEqual(find('temperature',1).slots.map(row=>row.value),[260,290]);
 assert.equal(find('run-steps',1).value,1000);assert.equal(find('run-steps',2).value,500);
 assert.equal(find('trajectory',1).value,100);assert.equal(find('trajectory',2).value,20);
 assert.equal(find('pressure',2).status,'not-applicable');
 assert.equal(find('module',1).status,'not-configured');
 assert.equal(rows(project('gpumd.md','run.in',undefined)).find(row=>row.id==='module').status,'unknown');
 const temp=find('temperature',1).slots[1];
 assert.equal(editRunScience(input,view.bindings,temp.edit.key,'295'),input.replace('260 290','260 295'));
 const period=all.find(row=>row.id==='pperiod'&&row.stage===1&&row.edit);
 assert(period?.advanced);assert.equal(editRunScience(input,view.bindings,period.edit.key,'210'),input.replace('pperiod 200','pperiod 210'));
});

test('local GPUMD keeps preexisting steps declarations consistent without collapsing stages or inventing scalars',()=>{
 const engine='gpumd.md',name='run.in',input='time_step 1\r\nensemble nvt_nhc 270 290 100\r\nrun 10 # first\r\nrun 6\r\n';
 const edit=(text,parameters)=>projectRunScience({engine,parameters,fields:flattenParameters(parameters),inputs:[{name,path:'/fixture/simulation/run.in'}],
  source:source(name,text),readOnly:false,localGpumdMirrors:true});
 for(const [text,parameters,want] of [[input,{steps:16,md:{n_steps:'16'},seed:3},{steps:20,md:{n_steps:'20'},seed:3}],
  [input.replace('run 6\r\n',''),{steps:10},{steps:14}],[input,{seed:3},{seed:3}]]){
  const view=edit(text,parameters),row=rows(view).find(row=>row.id==='run-steps');
  const next=editRunScience(text,view.bindings,row.edit.key,'14');
  assert.equal(next,text.replace('run 10','run 14'));
  assert.deepEqual(updateLocalGpumdStepMirrors(engine,parameters,next,view.bindings.get(row.edit.key),view.projection),want);
 }
 const conflict=edit(input,{steps:10,md:{n_steps:16}});
 assert(rows(conflict).filter(row=>row.id==='run-steps').every(row=>row.status==='unknown'&&!row.edit));
 const endpoints=edit(input,{temperature:270});
 assert(rows(endpoints).filter(row=>row.id==='start'||row.id==='end').every(row=>!row.edit));
 assert.equal(endpoints.fields.find(field=>field.key==='temperature').reference_only,true);
});

test('local storage review values use this input only, isolated by source and immutable run baseline',()=>{
 const values=new Map(),storage={get length(){return values.size;},key:i=>[...values.keys()][i],getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const run={id:'md-1',project_id:'p',environment_id:'e',engine:'nep.train',directory:'/fixture',created_at:1,name:'run',gpu:0,max_seconds:30,
  parameters:{seed:1},inputs:{'nep.in':sha(nep),'train.xyz':'separate-snapshot'}};
 const view=project('nep.train','nep.in',nep),binding=rows(view).find(row=>row.id==='force').edit;
 const change=editRunScience(nep,view.bindings,binding.key,'3');
 const draft=new RunReviewDraft('source-a',run,storage);
 draft.stage({parameters:'{"seed":2}',edits:{'nep.in':change}});
 const reopened=new RunReviewDraft('source-a',run,storage);
 assert.deepEqual(reopened.values.edits,{'nep.in':change});assert.equal(JSON.parse(reopened.values.parameters).seed,2);
 assert.equal(reopened.values.inputs['train.xyz'],'/fixture/simulation/train.xyz');
 assert.deepEqual(new RunReviewDraft('source-a',{...run,id:'md-2'},storage).values.edits,{});
 assert.deepEqual(new RunReviewDraft('source-b',run,storage).values.edits,{});
 assert.equal(new RunReviewDraft('source-a',{...run,inputs:{...run.inputs,'nep.in':'changed'}},storage).conflict,true);
});
