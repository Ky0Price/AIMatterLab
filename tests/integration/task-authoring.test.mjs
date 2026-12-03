import test from 'node:test';import assert from 'node:assert/strict';import {ensureTaskAuthoring,explicitStructures,selectedInputs} from "../../backend/main/workspace/task-authoring.mjs";import {TaskRecords} from "../../agent/sessions/task-records.mjs";
import {scientificSpec} from '../../contracts/compute/deployment.mjs';
import {workflowReferenceKeys} from '../../contracts/workflows/task-input-fields.mjs';
function fixture(provider='codex'){const data=new Map(),catalog={get:(k,id)=>structuredClone(data.get(k+id)),put:(k,id,v)=>{data.set(k+id,structuredClone(v));return v;},list:k=>[...data.entries()].filter(([key])=>key.startsWith(k)).map(([,v])=>structuredClone(v))};const records=new TaskRecords(catalog,()=>{}),task=records.create({workflowVersion:2,provider,threadId:'thread',planningMode:true,request:'CV'});const calls=[],worker={connection:{health:{root:'/fixture/service'}},identity:{distribution:'Fixture Ubuntu',root:'/fixture/service'},connectionTarget:{port:8767},connectionEpoch:1,request:async(method,target,value)=>{calls.push({method,target,value});return {project:{id:value.project_id||'draft-'+task.id,authoring_only:true},input_root:'/fixture/inputs',environment_id:'authoring',imports:[]};}};return {records,task,worker,calls};}
test('authoring guidance points explicitly delegated execution to its authorized target',async()=>{
 const {records,task,worker}=fixture();
 const result=await ensureTaskAuthoring(records,worker,{provider:'codex',threadId:'thread',taskId:task.id,text:'Continue on the reviewed target'});
 assert.match(result.text,/user explicitly delegates execution, use the current authorized execution target/);
 assert.match(result.text,/Honor draft-only, no-build and no-run requests/);
});
for(const provider of ['codex','kimi','qwen','deepseek'])test(provider+' repairs an unbound workflow before inference and keeps one project on continuation',async()=>{const {records,task,worker,calls}=fixture(provider);const first=await ensureTaskAuthoring(records,worker,{provider,threadId:'thread',taskId:task.id,text:'Use /home/user/model.xyz'});const saved=records.read(task.id);assert.equal(saved.projectId,'draft-'+task.id);assert.equal(records.conversation(provider,'thread').projectId,saved.projectId);assert.match(first.text,/read-only shell sandbox/);assert.deepEqual(calls[0].value.structure_paths,['/home/user/model.xyz']);await ensureTaskAuthoring(records,worker,{provider,threadId:'thread',text:'continue'});assert.equal(calls[1].value.project_id,saved.projectId);assert.equal(records.tasks().length,1);assert.equal(saved.authoring.environmentId,'authoring');});
test('Plain chat creates no project, wrong thread and disconnected authoring fail before model RPC',async()=>{const {records,task,worker,calls}=fixture();assert.equal(await ensureTaskAuthoring(records,worker,{provider:'codex',threadId:'new-chat'}),null);assert.equal(calls.length,0);await assert.rejects(()=>ensureTaskAuthoring(records,worker,{provider:'kimi',threadId:'thread',taskId:task.id}),/Invalid authoring/);worker.connection=null;await assert.rejects(()=>ensureTaskAuthoring(records,worker,{provider:'codex',threadId:'thread'}),/作业服务/);assert.equal(calls.length,0);});
test('a pending workflow can receive a copy, and automatic named-workspace imports always use independent copies',async()=>{
 const {records,task,worker,calls}=fixture();
 records.save({...task,workspaceChoice:'pending'});
 const options={provider:'codex',threadId:'thread',text:'Use /home/inputs/model.xyz'};
 const draft=await ensureTaskAuthoring(records,worker,options);
 assert.match(draft.text,/copy_project_inputs/);assert.match(draft.text,/Choosing a named workspace is optional/);
 assert.equal(calls.length,1);assert.deepEqual(calls[0].value.selected_paths,[]);
 const named={id:'named',root:'/fixture/inputs',asset_mode:'link'};
 records.save({...records.read(task.id),workspaceChoice:'workspace',workspace:named});
 await ensureTaskAuthoring(records,worker,options);
 const imports=calls.filter(call=>call.target==='/api/studio-workspace/import');
 assert.equal(imports.length,1);assert.equal(imports[0].value.mode,'copy');assert.equal(imports[0].value.source,'/home/inputs/model.xyz');
});
test('Explicit user structure imports are bounded paths, never broad filesystem roots',()=>{assert.deepEqual(explicitStructures('use "D:\\data\\my file.xyz" and /home/user/a.extxyz'),['/mnt/d/data/my file.xyz','/home/user/a.extxyz']);assert.deepEqual(explicitStructures('use /home/user/POSCAR'),['/home/user/POSCAR']);assert.deepEqual(explicitStructures('credentials.json ~/.ssh/id_rsa http://example.test/a.xyz'),[]);});


test('Only exact human file receipts authorize selected imports; AI paths and type changes never inherit permission',()=>{
 const {records,task}=fixture();let current=records.read(task.id);current.parameters.files=['/private/agent.pt'];current.steps=[{id:'files',title:'Inputs',fields:[{key:'files',label:'Files',type:'files',required:true},{key:'cv.source',label:'Source',type:'text',required:false}]}];records.save(current);
 current=records.edit({id:task.id,changes:{files:['/private/agent.pt','/public/human.pt']}});assert.deepEqual(selectedInputs(current).map(item=>item.path),['/public/human.pt']);
 current.parameters.files=['/private/agent.pt','/private/replaced.pt'];records.save(current);assert.deepEqual(selectedInputs(current),[]);
 current=records.edit({id:task.id,changes:{'cv.source':'/private/cv.py'}});current.steps[0].fields[1].type='file';records.save(current);assert.deepEqual(selectedInputs(current),[]);
});
test('Partial human file-list entry preserves only prior approved elements and later path replacement is explicit',()=>{
 const {records,task}=fixture();records.edit({id:task.id,changes:{files:['/public/one.xyz']}});records.edit({id:task.id,changes:{files:['/public/one.xyz','']}});
 const current=records.edit({id:task.id,changes:{files:['/public/one.xyz','/public/two.pt']}});assert.deepEqual(selectedInputs(current).map(item=>item.path),['/public/one.xyz','/public/two.pt']);
});
test('Human-selected paths map to copied inputs before review without trusting adjacent Agent paths',async()=>{
 const {records,task,worker,calls}=fixture();let current=records.read(task.id);current.parameters.files=['/private/agent.pt'];records.save(current);records.edit({id:task.id,changes:{files:['/private/agent.pt','D:\\public\\model.xyz']}});
 const original=worker.request;worker.request=async(...args)=>{const result=await original(...args);result.imports=[{source:'/mnt/d/public/model.xyz',path:'/fixture/inputs/import/model.xyz',sha256:'a'.repeat(64),status:'passed'}];return result;};
 await ensureTaskAuthoring(records,worker,{provider:'codex',threadId:'thread'});assert.deepEqual(calls[0].value.selected_paths,['/mnt/d/public/model.xyz']);assert.deepEqual(records.read(task.id).parameters.files,['/private/agent.pt','/fixture/inputs/import/model.xyz']);assert.equal(records.read(task.id).authoring.imports[0].sha256,'a'.repeat(64));
});
test('A later manual path edit wins over delayed authoring import receipts',async()=>{
 const {records,task,worker}=fixture();records.edit({id:task.id,changes:{files:['/public/first.xyz']}});const original=worker.request;worker.request=async(...args)=>{const result=await original(...args);records.edit({id:task.id,changes:{files:['/public/latest.xyz']}});return {...result,imports:[{source:'/public/first.xyz',path:'/owned/first.xyz',sha256:'b'.repeat(64),status:'passed'}]};};
 await ensureTaskAuthoring(records,worker,{provider:'codex',threadId:'thread'});assert.deepEqual(records.read(task.id).parameters.files,['/public/latest.xyz']);
});

test('Reference files survive draft and edits without adding imports, snapshots or adapter controls',async()=>{
 const {records,task,worker,calls}=fixture();
 const config='/public/input.yaml',source='/private/original.xyz',review='/private/review.xyz';
 const file=(key,label,reference_only=false)=>({key,label,type:'file',required:false,...reference_only?{reference_only}:{}});
 const steps=[{id:'inputs',title:'Training inputs',fields:[
  file('training.config','Training config'),file('provenance.raw_file','Raw data',true),file('provenance.config_source','Config source',true),
 ]}];
 const parameters={engine:'hotpp.train',files:[config],training:{config},provenance:{raw_file:source,config_source:config,description:'retained note'}};
 records.prepareTurn('codex',{threadId:'thread'});
 records.presentDraft('codex','thread',{task_id:task.id,name:'Training draft',parameters,steps,missing_fields:[]});
 const edited=records.edit({id:task.id,changes:{'training.config':config,'provenance.raw_file':review}});
 assert.deepEqual(edited.parameters.files,[config]);
 assert.deepEqual(edited.parameters.provenance,{raw_file:review,config_source:config,description:'retained note'});
 assert.deepEqual(selectedInputs(edited),[{key:'training.config',source:config,path:config}]);
 const before=scientificSpec(edited);
 assert.deepEqual(before.inputs,{'input.yaml':config});
 assert.deepEqual(before.parameters.provenance,{description:'retained note'});
 const original=worker.request;
 worker.request=async(...args)=>({...await original(...args),imports:[
  {source:config,path:'/fixture/inputs/input.yaml',sha256:'a'.repeat(64),status:'passed'},
 ]});
 await ensureTaskAuthoring(records,worker,{provider:'codex',threadId:'thread',text:'Review reference /private/review.xyz and run config /public/input.yaml'});
 assert.deepEqual(calls.map(call=>call.target),['/api/authoring/context']);
 assert.deepEqual(calls[0].value.selected_paths,[config]);
 assert.deepEqual(calls[0].value.structure_paths,[]);
 const reopened=records.read(task.id);
 assert.deepEqual(reopened.parameters.files,['/fixture/inputs/input.yaml']);
 assert.equal(reopened.parameters.training.config,'/fixture/inputs/input.yaml');
 assert.equal(reopened.parameters.provenance.config_source,config);
 assert.equal(reopened.parameters.provenance.raw_file,review);
 assert.deepEqual(scientificSpec(reopened).inputs,{'input.yaml':'/fixture/inputs/input.yaml'});
});

test('Reference markers cannot suppress the manifest or overlapping registered adapter controls',()=>{
 const fields=['engine','files','files.1','validation.raw','neb','neb.structure_files','neb.structure_files.1','provenance.raw_source']
  .map(key=>({key,type:'file',reference_only:true}));
 assert.deepEqual([...workflowReferenceKeys([{fields}],'gpumd.neb')],['provenance.raw_source']);
 const keys=['model_file','model','model.file','inputs','inputs.model_file','dataset.file','provenance.dataset_source']
  .map(key=>({key,type:'file',reference_only:true}));
 assert.deepEqual([...workflowReferenceKeys([{fields:keys}],'hotpp.eval')],['provenance.dataset_source']);
});

test('A numeric edit cannot add an unbound legacy input, and an explicit file change can',()=>{
 const {records,task}=fixture();
 const prior='/public/input.yaml',unbound='/previous/reference.xyz',newFile='/authorized/new.xyz';
 const values={engine:'hotpp.train',files:[prior],training:{epochs:10,config:prior,data:unbound}};
 const steps=[{id:'mixed',title:'Old mixed draft',fields:[{key:'training.config',label:'Config',type:'file',required:true},
  {key:'training.data',label:'Data',type:'file',required:false},{key:'training.epochs',label:'Epochs',type:'number',required:true}]}];
 records.save({...task,steps,parameters:values});
 let saved=records.edit({id:task.id,changes:{'training.epochs':11}});
 assert.deepEqual(saved.parameters.files,[prior]);
 assert.equal(saved.parameters.training.data,unbound);
 saved=records.edit({id:task.id,changes:{files:[prior,'/chosen/other.txt']}});
 assert.deepEqual(saved.parameters.files,[prior,'/chosen/other.txt']);
 assert.equal(saved.parameters.training.data,unbound);
 saved=records.edit({id:task.id,changes:{'training.data':newFile}});
 assert.deepEqual(saved.parameters.files,[prior,'/chosen/other.txt',newFile]);
 assert.equal(saved.parameters.training.data,newFile);
});

test('An Agent review cannot resurrect a path omitted from the protected human execution list',()=>{
 const {records,task}=fixture();
 const kept='/authorized/input.yaml',removed='/old/structure.xyz',newInput='/owned/inputs/new.xyz';
 const steps=[{id:'role',title:'Training',fields:[{key:'training.dataset',label:'Dataset',type:'file',required:false}]}];
 records.save({...task,steps,parameters:{engine:'hotpp.train',files:[kept,removed],training:{dataset:removed}},
  authoring:{inputRoot:'/owned/inputs'}});
 records.edit({id:task.id,changes:{files:[kept]}});
 records.prepareTurn('codex',{threadId:'thread',reviewMode:true});
 const draft=records.presentDraft('codex','thread',{task_id:task.id,name:'Old agent draft',steps,missing_fields:[],
  parameters:{engine:'hotpp.train',files:[kept,removed,newInput],training:{dataset:removed}}});
 assert.deepEqual(draft.parameters.files,[kept,newInput]);
});

test('Windows and WSL aliases for the same input compile as one selection without merging equal basenames on Linux',()=>{
 const {records,task}=fixture();
 const windows=String.raw`C:\job\input.yaml`,mount='/mnt/c/job/input.yaml',changed='/mnt/c/job/new.yaml';
 const role={key:'training.config',label:'Config',type:'file',required:true};
 const steps=[{id:'role',title:'Training',fields:[role]}];
 const parameters={engine:'hotpp.train',files:[windows,mount],training:{config:mount}};
 assert.deepEqual(scientificSpec({parameters,steps}).inputs,{'input.yaml':mount});
 assert.throws(()=>scientificSpec({parameters:{...parameters,files:[mount,'/mnt/c/JOB/input.yaml']},steps}),/输入文件名重复或无效/);
 records.save({...task,parameters,steps});
 const edited=records.edit({id:task.id,changes:{'training.config':changed}});
 assert.deepEqual(edited.parameters.files,[changed]);
});

test('Review preserves selected files while permitting only generated owned-input additions',()=>{
 const {records,task}=fixture();let current=records.read(task.id);current.authoring={inputRoot:'/owned/inputs'};records.save(current);records.edit({id:task.id,changes:{files:['/public/human.xyz']}});records.prepareTurn('codex',{threadId:'thread',reviewMode:true});
 records.event({provider:'codex',method:'item/completed',params:{threadId:'thread',item:{tool:'present_task',result:{kind:'task-parameters',id:task.id,name:'Owned additions',steps:[],missing_fields:[],parameters:{engine:'pygas.build',files:['/owned/inputs/build_bias.py','/owned/inputs/../secret.py','/private/agent.pt']}}}}});
 current=records.read(task.id);assert.deepEqual(current.parameters.files,['/public/human.xyz','/owned/inputs/build_bias.py']);assert.deepEqual(current.manualInputs.files.approvedValues,['/public/human.xyz']);assert.deepEqual(selectedInputs(current),[]);
});

test('Windows POSCAR imports support bare and quoted spaces without treating URLs or UNC as Linux inputs',()=>{
 assert.deepEqual(explicitStructures(String.raw`D:\data\new\POSCAR`),['/mnt/d/data/new/POSCAR']);
 assert.deepEqual(explicitStructures(String.raw`"D:\data\my sample\POSCAR"`),['/mnt/d/data/my sample/POSCAR']);
 for(const text of [String.raw`\\server\share\POSCAR`,'https://home/user/POSCAR','"//server/share/POSCAR"'])assert.deepEqual(explicitStructures(text),[],text);
});


test('Delayed status cannot reorder artifacts or update execution after its prepared anchor changed',()=>{
 const {records,task}=fixture();let value=records.read(task.id);value.projectId='project';value.parameterRevision=3;value.artifacts=[{id:'old',kind:'run',preparedRevision:2}];value.deployment={revision:1,config:{projectId:'project'},prepared:{artifactId:'old',parameterRevision:2,deploymentRevision:1}};records.save(value);
 const expected=structuredClone(value.deployment.prepared),old={id:'old',project_id:'project',status:'succeeded',engine:'pydyn.md'};
 // The current anchor can describe a historical parameter revision; this is a read, not authorization to execute.
 assert.equal(records.linkRun(task.id,old,expected).artifacts.at(-1).id,'old');
 value=records.read(task.id);value.deployment={...value.deployment,revision:2,prepared:{artifactId:'new',parameterRevision:3,deploymentRevision:2}};value.artifacts.push({id:'new',kind:'run',preparedRevision:3});value.execution={phase:'unknown',artifactId:'new'};records.save(value);const before=records.read(task.id);
 assert.throws(()=>records.linkRun(task.id,old,expected),/Prepared run changed/);assert.deepEqual(records.read(task.id),before);
 for(const invalid of [null,{},[],{...expected,extra:true},{...expected,parameterRevision:-1},{...expected,deploymentRevision:1.5}])assert.throws(()=>records.linkRun(task.id,old,invalid),/Invalid prepared reference/);
 assert.deepEqual(records.read(task.id),before);
 assert.throws(()=>records.linkRun(task.id,old,value.deployment.prepared),/Prepared run changed/);
});
