import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {copyProjectInputs} from '../../backend/main/workspace/copy-project-inputs.mjs';
import {createWorkflowInputSources} from '../../backend/main/workspace/workflow-input-sources.mjs';
import {importTaskAsset} from '../../backend/main/workspace/task-asset-import.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {registerWorkspaceTaskRoutes} from '../../backend/main/workspace/routes.mjs';
import {workspaceController} from '../../backend/main/workspace/workspaces.mjs';
import {explicitScientificInputs} from '../../backend/main/workspace/task-authoring.mjs';
import {readTaskInput} from '../../backend/main/workspace/task-input-preview.mjs';
import {prepareDeployment, saveDeployment} from '../../backend/main/workspace/task-deployment.mjs';
import {createPrivateCvAccess} from '../../agent/tools/private-cv-access.mjs';
import {assertRendererWorkerRoute, linuxPath} from '../../contracts/transport-policy.mjs';
import {scientificSpec} from '../../contracts/compute/deployment.mjs';
import {probeWslAccess} from '../../desktop/platform/wsl-access.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const windows=process.platform==='win32';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const uploadRoute='/api/studio-workspace/upload-input';
const runInput='potential nep.txt\ntime_step 1\nensemble nvt_mttk temp 310 310 tperiod 100\nrun 200\n';
const modelBytes=Buffer.from('1\nFixture structure\nH 0 0 0\n');

test('ff7353ff: extracting explicit scientific inputs can preserve desktop paths before worker routing',()=>checkGenerated(({integer,index,pick})=>{
 const drive=pick(['C','D','Q']);
 const names=Array.from({length:integer(2,7)},(_,i)=>{
  const root=i%3===0?`${drive}:\\Input files\\project-${index}\\`:`/data/project-${index}/`;
  return `${root}material ${i}.${pick(['cif','pt','yaml','in'])}`;
 });
 const included=names.filter((_,i)=>i%2===0),excluded=names.filter((_,i)=>i%2===1);
 const rules=[...included.map(name=>`Use "${name}".`),...excluded.map(name=>`Do not read "${name}".`)];
 const text=[...rules,`Use "${included[0]}" again.`,`General work directory: /tmp/fixture-${index}`].join('\n');
 assert.deepEqual(explicitScientificInputs(text,value=>value),included);
 assert.deepEqual(explicitScientificInputs(text),included.map(linuxPath));
}));

async function startWorker(t){
 const script=fileURLToPath(new URL('../fixtures/workflow-input-worker.py',import.meta.url));
 const distribution=process.env.STUDIO_WSL_DISTRO?['-d',process.env.STUDIO_WSL_DISTRO]:[];
 const child=spawn(windows?'wsl.exe':'python3',windows?[...distribution,'--','python3','-B',linuxPath(script)]:['-B',script],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 t.after(()=>{child.stdin.end();});
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
 const read=async()=>{const row=await lines.next();if(row.done)throw Error('Fixture worker stopped');return JSON.parse(row.value);};
 const facts=await read();
 return {...facts,async request(method,route,data,admin){child.stdin.write(JSON.stringify({method,route,data,admin})+'\n');const reply=await read();if(reply.error)throw Error(reply.error);return reply.result;}};
}

function workflow(service, request, ssh=false){
 const identity=ssh?{kind:'ssh',version:2,profileId:'fixture',profileVersion:1,hostIdentity:{hostname:'fixture',uid:1000,machineId:'fixture'},root:service.root,runtime:'/fixture/runtime',runtimeId:'a'.repeat(20)}:{distribution:'fixture',root:service.root};
 const worker={connection:{health:{root:service.root,...ssh?{ssh_service:true,hostIdentity:identity.hostIdentity,runtime:identity.runtime}:{}}},identity,connectionTarget:{port:8767},connectionEpoch:1,request:service.request};
 const rows=new Map(),catalog={list:kind=>[...rows].filter(([key])=>key.startsWith(kind+':')).map(([,row])=>structuredClone(row)),get:(kind,id)=>structuredClone(rows.get(kind+':'+id)),put:(kind,id,row)=>rows.set(kind+':'+id,structuredClone(row))};
 const activeTasks=new Map(), records=new TaskRecords(catalog,()=>{});
 const task=records.create({provider:'codex',threadId:'fixture-chat',planningMode:true,workflowVersion:2,request}), projectId=service.project.id;
 task.authoring={projectId,environmentId:service.environment,inputRoot:service.inputRoot,workerBinding:ssh?identity:{...identity,port:8767}};
 task.projectId=projectId;
 records.save(task);
 records.prepareTurnState('codex',{threadId:task.threadId,input:[{type:'text',text:request}],planningMode:true});
 activeTasks.set('codex',task.id);
 const scope={taskId:task.id,provider:task.provider,threadId:task.threadId,projectId,inputRoot:service.inputRoot,checkCurrent:()=>true};
 const current=()=>records.read(task.id),access=createPrivateCvAccess({records,worker,activeTasks});
 const call=async(name,args,handler)=>{
  const token=await access.before(name,args,scope.provider,scope),result=await handler(name,args,scope);
  await access.after(token,result);
  return result;
 };
 return {records,task,worker,scope,projectId,current,call};
}

test('ce841deb: selecting a workspace retains only previously authorized inputs without removing external draft paths',()=>checkGenerated(async ({integer,index})=>{
 const oldProject=`old-${index}`,workspaceId=`workspace-new-${index}`,inputRoot=`/owned-${index}/inputs`;
 const workspace={id:workspaceId,root:`/workspaces/${workspaceId}`,assets:[]};
 const authorized=Array.from({length:integer(1,5)},(_,i)=>`${inputRoot}/owned-${i}.xyz`);
 const external=Array.from({length:integer(1,4)},(_,i)=>`${inputRoot}-other/outside-${i}.xyz`);
 const inputs=[...external,...authorized],retains=[];
 const service={root:'/fixture-worker',project:{id:oldProject},environment:'registered',inputRoot,
  async request(_method,route,payload){
   if(route==='/api/studio-workspace/read')return workspace;
   if(route==='/api/projects')return [{id:oldProject,policy:{input_roots:[inputRoot]}}];
   if(route==='/api/studio-workspace/retain'){
    retains.push(payload);if(payload.sources.some(file=>external.includes(file)))throw Error('Path is outside the authorized roots');return workspace;
   }
   if(route==='/api/authoring/context')return {project:{id:workspaceId},input_root:workspace.root,environment_id:'registered',imports:[]};
   assert.fail(`Unexpected ${route}`);
  },
 };
 const f=workflow(service,'An owned workflow draft');f.records.save({...f.task,parameters:{engine:'gpumd.md',files:inputs}});
 const controller=workspaceController({records:f.records,worker:f.worker,assertIdle(){},refreshContext:async()=>{}});
 const saved=await controller.select({taskId:f.task.id,workspaceId});
 assert.deepEqual(retains.map(row=>row.sources),[inputs,authorized]);
 assert(retains.every(row=>row.previous_project_id===oldProject&&row.project_id===workspaceId));
 assert.deepEqual(saved.parameters.files,inputs);assert.equal(saved.projectId,workspaceId);
 assert.match(saved.review.summary,/原项目授权目录外/);
}));

test('creating or selecting a workspace retains authorized inputs and leaves external draft paths ungranted',async t=>{
 if(windows&&probeWslAccess().status!=='allowed'){t.skip('Run from a Windows account with WSL access');return;}
 const service=await startWorker(t),owned=service.inputRoot+'/train.yaml';
 await service.request('POST','/api/workspace/write',{project_id:service.project.id,name:'train.yaml',content:'cutoff: 8'});
 const otherProject=await service.request('POST','/api/studio-workspace/create',{id:'workspace-other',name:'Other',asset_mode:'copy'});
 const controller=f=>workspaceController({records:f.records,worker:f.worker,assertIdle(){},refreshContext:async()=>{}});
 for(const [operation,files] of [['create',[service.remote]],['select',[owned,service.remote]]]){
  const f=workflow(service,'HotPP workspace',true);
  f.records.save({...f.task,parameters:{engine:'hotpp.train',files}});
  const saved=operation==='create'
   ?await controller(f).create({taskId:f.task.id,name:'Named',directory:'named',mode:'copy'})
   :await controller(f).select({taskId:f.task.id,workspaceId:otherProject.id});
  assert.equal(saved.workspace.id,operation==='create'?'workspace-named':otherProject.id);
  assert.deepEqual(saved.parameters.files,files);
  assert.match(saved.review.summary,/原项目授权目录外/);
  const project=(await service.request('GET','/api/projects')).find(row=>row.id===saved.projectId);
  assert.deepEqual(project.policy.input_roots,files.includes(owned)?[saved.workspace.root,owned]:[saved.workspace.root]);
  assert.deepEqual(saved.workspace.assets,[]);
 }
 const missing=workflow(service,'Unavailable owned input',true);
 missing.records.save({...missing.task,parameters:{files:[service.remote,service.inputRoot+'/missing.yaml']}});
 await assert.rejects(controller(missing).select({taskId:missing.task.id,workspaceId:otherProject.id}),/Current workflow input is unavailable/);
 assert.equal(missing.current().projectId,service.project.id);
});

test('a real worker attachment retains a manually replaced workflow input while its reply is in flight',async t=>{
 if(windows&&probeWslAccess().status!=='allowed'){t.skip('Run from a Windows account with WSL access');return;}
 const service=await startWorker(t);
 const workspace=await service.request('POST','/api/studio-workspace/create',{id:'workspace-attach-live',name:'Attachment fixture',asset_mode:'copy'});
 const asset=await service.request('POST','/api/studio-workspace/import',{project_id:workspace.id,source:service.remote,mode:'copy',role:'input'});
 const old=await service.request('POST','/api/workspace/write',{project_id:workspace.id,name:'old.in',content:'old input'});
 const current=await service.request('POST','/api/workspace/write',{project_id:workspace.id,name:'current.in',content:'reviewed replacement'});
 const f=workflow(service,'Attach the registered asset without losing the current manual input');
 const task=f.current(),binding={...f.worker.identity,port:f.worker.connectionTarget.port};
 f.records.save({...task,projectId:workspace.id,workspaceChoice:'workspace',workspace:{...workspace,workerBinding:binding},
  authoring:{...task.authoring,projectId:workspace.id,inputRoot:workspace.root}});
 f.records.edit({id:task.id,changes:{files:[old.path]}});
 const reached=Promise.withResolvers(),release=Promise.withResolvers();
 const request=f.worker.request;
 f.worker.request=async(...args)=>{
  const answer=await request(...args);
  if(args[1]==='/api/studio-workspace/read'){
   assert.equal(answer.assets[0].sha256,asset.sha256);
   reached.resolve();await release.promise;
  }
  return answer;
 };
 const controller=workspaceController({records:f.records,worker:f.worker,assertIdle(){},refreshContext:async()=>{}});
 const pending=controller.attach({taskId:task.id,assetId:asset.id});
 await reached.promise;
 try{
  f.records.edit({id:task.id,changes:{files:[current.path]}});
 }finally{
  release.resolve();
 }
 assert.deepEqual((await pending).parameters.files,[current.path,asset.path]);
 assert.equal((await readTaskInput(f.records,f.worker,{taskId:task.id,path:asset.path})).sha256,asset.sha256);
 assert.equal((await readTaskInput(f.records,f.worker,{taskId:task.id,path:current.path})).text,'reviewed replacement');
});

test('a named workspace from the real WSL service is inherited by the next draft after desktop restart',async t=>{
 if(windows&&probeWslAccess().status!=='allowed'){t.skip('Run from a Windows account with WSL access');return;}
 const service=await startWorker(t),directory=await fs.mkdtemp(path.join(os.tmpdir(),'studio-workspace-reopen-'));
 const worker={connection:{health:{root:service.root}},connectionEpoch:1,
  identity:{distribution:'Fixture WSL',root:service.root},connectionTarget:{port:8767},request:service.request};
 let catalog=new Catalog(directory),owner;
 t.after(async()=>{catalog.db.close();await fs.rm(directory,{recursive:true,force:true});});
 function main(){
  const routes=new Map(),records=new TaskRecords(catalog,()=>{});
  const workflowContext={current:()=>owner,begin:()=>owner,synchronize:async(_,select)=>select('codex',{})};
  registerWorkspaceTaskRoutes({handle:(name,action)=>routes.set(name,action),catalog,records,worker,workflowContext,
   agents:{selectContext:async()=>{}},assertIdle(){}});
  return routes;
 }
 let mainRoutes=main();
 const draft={provider:'codex',threadId:'reopen-workspace',planningMode:true,workflowVersion:2,request:'Preserve the original WSL workspace'};
 const first=await mainRoutes.get('task.create')(draft);
 owner={serial:1,taskId:first.id,provider:first.provider,threadId:first.threadId};
 const original=await mainRoutes.get('workspace.create')({taskId:first.id,name:'Original WSL workspace',directory:'real-workspace-reopen',mode:'copy'});
 catalog.db.close();catalog=new Catalog(directory);mainRoutes=main();
 const next=await mainRoutes.get('task.create')({...draft,newWorkflow:true});
 assert.equal(next.workspaceChoice,'workspace');
 assert.deepEqual(next.workspace,original.workspace);
 assert.notEqual(next.id,first.id);
 const registered=await service.request('POST','/api/studio-workspace/read',{project_id:next.workspace.id});
 assert.equal(registered.root,next.workspace.root);
 assert.equal(registered.name,next.workspace.name);
});

test('default outside read lists files without also authorizing their transfer to a worker',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'workflow-outside-read-'));
 const file=path.join(directory,'model.xyz');await fs.writeFile(file,modelBytes);
 t.after(async()=>{await fs.unlink(file);await fs.rmdir(directory);});
 const approvals=[],worker={connection:{},connectionEpoch:1,request:()=>assert.fail('Transfer was declined')};
 const current=()=>({id:'task',request:'Find my input',authoring:{projectId:'project',inputRoot:'/worker/input'}});
 const tools=createWorkflowInputSources({worker,current,userRequest:()=>current().request,
  permissions:{inDesktopWorkspace:()=>false,desktop:action=>action==='read',allowsDesktopRead:()=>false},
  requestApproval:async(_scope,operation)=>{approvals.push(operation);return false;}});
 const listing=await tools('find_local_input_files',{project_id:'project',directory},{});
 assert.equal(listing.entries[0].name,'model.xyz');assert.deepEqual(approvals,[]);
 await assert.rejects(tools('import_workflow_input',{project_id:'project',local_file:file},{}),/declined/);
 assert.deepEqual(approvals,['import']);
});

test('a desktop listing approval does not grant reading the listed file or survive a worker change',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'workflow-approval-'));
 const file=path.join(directory,'model.xyz');await fs.writeFile(file,modelBytes);
 t.after(async()=>{await fs.unlink(file);await fs.rmdir(directory);});
 const approvals=[],connection={health:{root:'/fixture/worker'}};
 const task={id:'task',request:'Find the input',authoring:{projectId:'project',inputRoot:'/fixture/inputs'}};
 const worker={connection,connectionEpoch:1,request(){assert.fail('No transfer can start until the source is approved');}};
 let allow=true,changeWorker=false;
 const tools=createWorkflowInputSources({worker,current:()=>task,userRequest:()=>task.request,requestApproval(_scope,operation,details){
  approvals.push({operation,details});if(changeWorker)worker.connectionEpoch++;return allow;
 }});
 const list=()=>tools('find_local_input_files',{project_id:'project',directory},{});
 assert.deepEqual((await list()).entries,[{name:'model.xyz',relative_file:'model.xyz'}]);
 allow=false;
 await assert.rejects(tools('import_workflow_input',{project_id:'project',local_file:file},{}),/operation_declined_by_user/);
 assert.deepEqual(approvals,[{operation:'list',details:{directory}},{operation:'import',details:{source:file,destination:'/fixture/inputs',name:'model.xyz'}}]);
 allow=true;changeWorker=true;
 await assert.rejects(list(),/Restore the original workflow authoring service/);
 task.request=`不要读取 "${file}"。`;
 await assert.rejects(tools('import_workflow_input',{project_id:'project',local_file:file},{}),/desktop_input_excluded_by_user/);
 assert.equal(approvals.length,3);
});

test('desktop and public files, selected SSH files and supplied scientific values reach prepared inputs', {timeout:45000}, async t=>{
 if(windows&&probeWslAccess().status!=='allowed'){t.skip('Run from a Windows account with WSL access');return;}
 const service=await startWorker(t);
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'workflow sources '));
 const local=path.join(directory,'initial.xyz'), binary=path.join(directory,'reference.pt');
 await fs.writeFile(local,modelBytes);await fs.writeFile(binary,Buffer.alloc(1024*1024+23,0xe7));
 t.after(async()=>{await fs.unlink(local);await fs.unlink(binary);await fs.rmdir(directory);});
 const f=workflow(service,`从 "${directory}" 查找结构，另有精确文件 "${binary}"。`,true);
 const sourceTools=createWorkflowInputSources({worker:f.worker,current:f.current,userRequest:scope=>f.records.currentInputRequest(scope),open:async url=>{
  assert.equal(url.href,'https://example.org/case/run.in');
  const response=Readable.from([Buffer.from(runInput.slice(0,30)),Buffer.from(runInput.slice(30))]);
  response.headers={'content-type':'application/octet-stream'};
  return {url:url.href,response};
 }});
 const tool=(name,args)=>f.call(name,{project_id:f.projectId,...args},sourceTools);
 assert.throws(()=>assertRendererWorkerRoute('POST',uploadRoute),/typed/);
 await assert.rejects(service.request('POST',uploadRoute,{action:'status'},false),/Only the desktop/);
 await assert.rejects(tool('find_local_input_files',{directory:path.dirname(directory)}),/explicitly named/);
 const found=await tool('find_local_input_files',{directory,name_contains:'.xyz'});
 assert.deepEqual(found.entries,[{name:'initial.xyz',relative_file:'initial.xyz'}]);
 const [model]=(await tool('import_workflow_input',{local_file:local,name:'model.xyz'})).files;
 assert.equal(model.sha256,sha(modelBytes));
 const selected=await importTaskAsset({records:f.records,worker:f.worker,getProvider:()=>f.task.provider,chooseFile:async()=>binary},{taskId:f.task.id});
 assert.equal(selected.asset.sha256,sha(await fs.readFile(binary)));
 assert.equal((await service.request('POST','/api/workspace/read',{project_id:f.projectId,name:selected.asset.path})).binary,true);
 const [potential]=(await f.call('copy_project_inputs',{project_id:f.projectId,sources:[service.remote],names:['nep.txt']},(_name,args,scope)=>copyProjectInputs({worker:f.worker,current:f.current},args,scope))).files;
 const [config]=(await tool('import_workflow_input',{url:'https://example.org/case/run.in',sha256:sha(runInput)})).files;
 assert.equal(config.sha256,sha(runInput));
 assert.equal(f.current().authoring.imports.length,4);

 const fields=[{key:'structure_file',label:'Structure',type:'file',required:true},{key:'potential_file',label:'Potential',type:'file',required:true},
  {key:'control_file',label:'Control',type:'file',required:true},{key:'time_step_fs',label:'Time step',type:'number',required:true,unit:'fs'},
  {key:'temperature',label:'Temperature',type:'number',required:true,unit:'K'},{key:'steps',label:'Steps',type:'integer',required:true}];
 const proposal={task_id:f.task.id,name:'File and parameter sources',steps:[{id:'md',title:'MD Inputs',fields,description:'Time step from fixture manual. Temperature from fixture literature.'}],
  parameters:{engine:'gpumd.md',structure_file:model.path,potential_file:potential.path,control_file:config.path,time_step_fs:1,temperature:310,steps:null},missing_fields:['steps']};
 f.records.presentDraft(f.task.provider,f.task.threadId,proposal);
 const planned=f.current();
 assert.deepEqual(planned.parameters.files,[model.path,potential.path,config.path]);
 assert.equal(planned.parameters.structure_file,model.path);
 assert.equal(planned.parameters.potential_file,potential.path);
 assert.equal(planned.parameters.time_step_fs,1);
 assert.equal(planned.parameters.temperature,310);
 assert.deepEqual(planned.missingFields,['steps']);
 assert.equal((await readTaskInput(f.records,f.worker,{taskId:f.task.id,path:model.path})).text,modelBytes.toString());
 f.records.edit({id:f.task.id,changes:{steps:500}});
 assert.deepEqual(f.current().missingFields,[]);
 const active=f.current().parameters;
 const deploy={target:'local',targetId:service.environment,directoryName:'source-test',maxSeconds:60,gpu:0,resources:{cpus:1,gpus:1,memory_mb:1024}};
 saveDeployment(f.records,{taskId:f.task.id,value:deploy},null,f.worker);
 await assert.rejects(prepareDeployment(f.records,f.worker,{taskId:f.task.id}),/Declared scientific parameter differs from run.in: steps/);
 const actual=runInput.replace('run 200','run '+active.steps);
 await f.worker.request('POST','/api/workspace/write',{project_id:f.projectId,name:config.path.slice(service.inputRoot.length+1),content:actual,expected_sha256:config.sha256});
 const prepared=await prepareDeployment(f.records,f.worker,{taskId:f.task.id});
 assert.equal(prepared.status,'draft');
 assert.match(prepared.project_id,/^workflow-scope-/);
 assert.equal(f.current().deployment.prepared.projectId,prepared.project_id);
 assert(!(await f.worker.request('GET','/api/projects')).some(project=>project.id===prepared.project_id));
 assert.deepEqual(prepared.snapshots.map(row=>[row.name,row.sha256]),[['model.xyz',model.sha256],['nep.txt',potential.sha256],['run.in',sha(actual)]]);
 assert.deepEqual(prepared.input_contract,{status:'passed',checked_fields:['steps','time_step_fs','temperature'],scope:'declared simple GPUMD input controls only'});
 await assert.rejects(tool('import_workflow_input',{url:'https://example.org/case/run.in',sha256:sha(runInput)}),/SHA-256 differs/);
 assert.equal((await readTaskInput(f.records,f.worker,{taskId:f.task.id,path:config.path})).text,actual);
 assert.equal(f.current().parameters.steps,500);
 assert.equal(f.current().execution,undefined);

 await t.test('a control file generated from the workflow parameters reaches a new prepared snapshot',async()=>{
  const generated=workflow(service,'Generate GPUMD control input for the selected model at 325 K, 0.5 fs and 750 steps.');
  const taskId=generated.task.id;
  const draft={...proposal,task_id:taskId,name:'Generate run.in',missing_fields:['control_file'],parameters:{
   engine:'gpumd.md',structure_file:model.path,potential_file:potential.path,control_file:null,time_step_fs:0.5,temperature:325,steps:750}};
  const present=value=>generated.records.presentDraft(generated.task.provider,generated.task.threadId,value);
  present(draft);
  assert.deepEqual(generated.current().missingFields,['control_file']);
  const described=await generated.worker.request('POST','/api/engine/describe',{engine:'gpumd.md'});
  assert(described.required_inputs.includes('run.in'));
  const {time_step_fs,temperature,steps,potential_file}=generated.current().parameters;
  const body=`potential ${path.posix.basename(potential_file)}\ntime_step ${time_step_fs}\nensemble nvt_mttk temp ${temperature} ${temperature} tperiod 100\nrun ${steps}\n`;
  const saved=await generated.call('write_project_input',{project_id:generated.projectId,name:'generated-control/run.in',content:body},
   (_name,args)=>generated.worker.request('POST','/api/workspace/write',args,false));
  assert.equal(saved.previous_sha256,null);
  const checked=await generated.call('read_project_input',{project_id:generated.projectId,name:saved.path},
   (_name,args)=>generated.worker.request('POST','/api/workspace/read',args,false));
  assert.equal(checked.text,body);
  assert.equal(checked.sha256,sha(body));
  present({...draft,parameters:{...draft.parameters,control_file:checked.path},missing_fields:[]});
  assert.deepEqual(generated.current().missingFields,[]);
  assert.equal(generated.current().parameters.control_file,checked.path);
  assert(generated.current().parameters.files.includes(checked.path));
  saveDeployment(generated.records,{taskId,value:deploy},null,generated.worker);
  const run=await prepareDeployment(generated.records,generated.worker,{taskId});
  assert.equal(run.input_contract.status,'passed');
  assert.equal(run.snapshots.find(input=>input.name==='run.in').sha256,checked.sha256);
 });
});

test('a manually replaced file or scalar updates equal adapter aliases and keeps the input list usable',()=>{
 const root='/fixture/projects/source-fixture/inputs';
 const f=workflow({root:'/fixture',inputRoot:root,environment:'fixture-env',project:{id:'source-fixture'}},'Edit only the chosen scientific inputs');
 const original=root+'/old/bias.pt', replacement=root+'/selected/bias.pt', structure=root+'/model.xyz';
 f.records.presentDraft(f.task.provider,f.task.threadId,{task_id:f.task.id,name:'Alias fixture',steps:[{id:'inputs',title:'Inputs',fields:[
  {key:'bias.file',label:'Bias model',type:'file',required:true},{key:'cv.size',label:'CV count',type:'integer',required:true}]}],
  parameters:{engine:'bias.validate',files:[original,structure],bias_file:original,structure_file:structure,cv_size:1,cutoff:5,mode:'bias',bias:{file:original},cv:{size:1}},missing_fields:[]});
 const edited=f.records.edit({id:f.task.id,changes:{'bias.file':replacement,'cv.size':2}}), spec=scientificSpec(edited);
 assert.equal(edited.parameters.bias.file,replacement);
 assert.equal(edited.parameters.bias_file,replacement);
 assert.deepEqual(edited.parameters.files,[structure,replacement]);
 assert.equal(edited.parameters.cv_size,2);
 assert.equal(spec.inputs['bias.pt'],replacement);
 assert.equal(spec.parameters.cv_size,2);
});
