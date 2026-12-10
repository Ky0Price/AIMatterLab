import test from 'node:test';
import assert from 'node:assert/strict';
import {flattenParameters} from '../../contracts/workflows/task-fields.mjs';
import {projectRunScience,editRunScience,updateLocalGpumdStepMirrors} from '../../frontend/features/runs/run-scientific-snapshot.mjs';
import {RunReviewDraft} from '../../frontend/features/runs/run-review-draft.mjs';

const engine='gpumd.md',name='run.in',path='/fixture/simulation/run.in';
const input='time_step 1 # fs\r\nvelocity 233\r\nensemble nvt_ber 270 270 100 # K\r\nrun 10\r\nrun 6\r\n';
const project=(text,parameters,id='original')=>projectRunScience({engine,parameters,fields:flattenParameters(parameters),inputs:[{name,path}],
 source:text==null?undefined:{id,name,path,text},readOnly:false,localGpumdMirrors:true});
const rows=view=>view.projection.sections.flatMap(section=>section.rows);
const edit=(view,text,id,value)=>{
 const row=rows(view).find(row=>row.id===id&&row.edit);
 assert(row?.edit,id);
 return [editRunScience(text,view.bindings,row.edit.key,value),view.bindings.get(row.edit.key),row.edit];
};

test('constant temperature pair and positive fixed dt edit the exact directive and all agreeing mirrors',()=>{
 const before={temperature:270,md:{temperature:'270',time_step_fs:1},temperature_K:233};
 const view=project(input,before);
 const [after,binding,control]=edit(view,input,'temperature','285');
 assert.deepEqual(control.affectedStages,[1,2]);
 assert.equal(after,input.replace('270 270','285 285'));
 const parameters=updateLocalGpumdStepMirrors(engine,before,after,binding,view.projection);
 assert.deepEqual(parameters,{temperature:285,md:{temperature:'285',time_step_fs:1},temperature_K:233});
 const view2=project(after,parameters),[fixed,fixedBinding,dtControl]=edit(view2,after,'time-step','1.25');
 assert.deepEqual(dtControl.affectedStages,[1,2]);
 assert.equal(fixed,after.replace('time_step 1','time_step 1.25'));
 assert.deepEqual(updateLocalGpumdStepMirrors(engine,parameters,fixed,fixedBinding,view2.projection),
  {temperature:285,md:{temperature:'285',time_step_fs:1.25},temperature_K:233});
 assert(view.fields.filter(field=>['temperature','md.temperature','md.time_step_fs'].includes(field.key)).every(field=>field.reference_only));
});

test('a ramp, split directives, or missing source cannot be collapsed into declarations',()=>{
 const parameters={temperature:270,time_step_fs:1};
 for(const [text,id] of [[input.replace('270 270','270 300'),'temperature'],[input.replace('run 6','ensemble nvt_ber 270 270 100\r\nrun 6'),'temperature'],
  [input.replace('run 6','time_step 1\r\nrun 6'),'time-step'],
  [undefined,'temperature'],[undefined,'time-step']]){
  const view=project(text,parameters),affected=rows(view).filter(row=>row.id===id);
  assert(affected.length&&affected.every(row=>!row.edit&&!row.slots?.some(slot=>slot.edit)));
  if(text)assert(affected.some(row=>row.status==='unknown'&&row.reason==='conflict'));
  assert(view.fields.filter(field=>['temperature','time_step_fs'].includes(field.key)).every(field=>field.reference_only));
 }
});

test('variable-step displacement is independent of the conflicting fixed scalar',()=>{
 const text=input.replace('time_step 1','time_step 1 0.01'),parameters={time_step_fs:1};
 const view=project(text,parameters),dt=rows(view).find(row=>row.id==='time-step');
 assert.deepEqual([dt.status,dt.reason,dt.edit],['unknown','conflict',undefined]);
 const slot=dt.slots.find(row=>row.id==='maximum-displacement');
 assert.deepEqual([slot.unit,slot.advanced,slot.value,slot.edit.affectedStages],['Å',true,0.01,[1,2]]);
 for(const invalid of ['0','-0.01','0.02 extra'])assert.throws(()=>editRunScience(text,view.bindings,slot.edit.key,invalid),{code:'scientific_edit_invalid_value'});
 const next=editRunScience(text,view.bindings,slot.edit.key,'0.02');
 assert.equal(next,text.replace('1 0.01','1 0.02'));
 const staged=updateLocalGpumdStepMirrors(engine,parameters,next,view.bindings.get(slot.edit.key),view.projection);
 assert.deepEqual(staged,{time_step_fs:1});
 assert.equal(rows(project(next,staged)).find(row=>row.id==='time-step').reason,'conflict');
});

test('independent repeated directive is ambiguous, but unrelated trajectory is still editable',()=>{
 const text='time_step 1 0.01\ntime_step 1 0.01\nensemble nvt_mttk temp 260 290 temp 270 290\ndump_exyz 100 1\nrun 10';
 const view=project(text,{}),get=id=>rows(view).find(row=>row.id===id);
 assert(!get('time-step').slots.some(slot=>slot.edit));
 assert.equal(get('temperature').status,'unknown');
 assert(!get('temperature').edit&&!get('temperature').slots?.some(slot=>slot.edit));
 assert.equal(editRunScience(text,view.bindings,get('trajectory').edit.key,'90'),text.replace('dump_exyz 100','dump_exyz 90'));
});

test('atomic standalone staging persists coordinated values for one independent draft only',()=>{
 const map=new Map(),storage={get length(){return map.size;},key:i=>[...map.keys()][i],getItem:key=>map.get(key)??null,
  setItem:(key,value)=>map.set(key,value),removeItem:key=>map.delete(key)};
 const run={engine,id:'original',project_id:'p',environment_id:'e',directory:'/fixture',created_at:1,name:'GPUMD',gpu:0,max_seconds:20,
  parameters:{steps:16,temperature:270},inputs:{'run.in':'original-hash'}};
 const view=project(input,run.parameters),[next,binding]=edit(view,input,'run-steps','14');
 const parameters=updateLocalGpumdStepMirrors(engine,run.parameters,next,binding,view.projection);
 const draft=new RunReviewDraft('same-worker',run,storage);
 draft.stage({edits:{[name]:next},parameters:JSON.stringify(parameters)});
 assert.deepEqual(JSON.parse(new RunReviewDraft('same-worker',run,storage).values.parameters),{steps:20,temperature:270});
 assert.deepEqual(new RunReviewDraft('same-worker',{...run,id:'sibling'},storage).values.edits,{});
 assert.equal(run.parameters.steps,16);
});
