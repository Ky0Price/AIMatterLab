// Production typed controller, IPC registration and SQLite index over a controlled existing worker record.
// There is no running cluster, package installation, submitted job or scientific result in this fixture.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {wslSourceId} from '../../backend/main/compute/worker-service-version.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createToolWorkflowController,registerToolWorkflowRoutes} from '../../backend/main/workspace/tool-workflows.mjs';
import {recordedStep,workflowRead} from '../helpers/tool-workflows-components.mjs';

const indexKind='tool-workflow-index',intentKind='tool-workflow-creation';

test('existing engineering history can be located, read and observed through its exact retained source without a new attempt',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'studio-history-integration-'));
 t.after(()=>{
  const relative=path.relative(os.tmpdir(),directory);
  assert(relative.startsWith('studio-history-integration-')&&!relative.includes(path.sep)&&!path.isAbsolute(relative));
  fs.rmSync(directory,{recursive:true,force:true});
 });
 const bundle=recordedStep(workflowRead()),{execution,workflow}=bundle,step=execution.steps[0];
 const binding={distribution:'Fixture',root:'/fixture',port:8767};
 const task={id:'task-A',provider:'codex',threadId:'original-thread',workflowVersion:2,workspaceChoice:'workspace',workspace:{id:execution.workspace_id,root:'/fixture/workspace',workerBinding:binding}};
 const reference={schema_version:1,task_id:task.id,execution_id:execution.id,workflow_id:workflow.id,workspace_id:execution.workspace_id,
  name:workflow.name,group_id:execution.group.id,group_version:execution.group.version,target:execution.target,worker_binding:binding,
  snapshot_sha256:execution.snapshot_sha256,creation_request_id:'retained-request',request_sha256:'9'.repeat(64),
  step_bindings:execution.steps.map(({id,tool_id,package_version,function_id,configuration_id,execution_skill_id})=>({id,tool_id,package_version,function_id,configuration_id,execution_skill_id})),
  created_at:1,last_revision:execution.revision};
 let catalog=new Catalog(directory);
 try{
  catalog.put(indexKind,execution.id,reference);
  catalog.put(intentKind,'retained-intent',{task_id:task.id,status:'created',execution_id:execution.id,request_id:'retained-request'});
 }finally{catalog.db.close();}
 catalog=new Catalog(directory);
 try{
  const originalReferences=catalog.list(indexKind),originalIntents=catalog.list(intentKind),calls=[];
  const health={name:'gpu-sampling-studio',root:binding.root,tool_workflow_schema:1},sourceId=wslSourceId(binding);
  const runBinding={schema_version:1,workflow_id:workflow.id,execution_id:execution.id,step_id:step.id,snapshot_sha256:execution.snapshot_sha256,
   group_id:execution.group.id,group_version:execution.group.version,configuration_id:step.configuration_id,execution_skill_id:step.execution_skill_id,execution_skill_sha256:step.review.execution_skill_sha256};
  const worker={identity:{distribution:binding.distribution,root:binding.root},connectionTarget:{port:binding.port},connectionEpoch:1,connection:{health},
   async request(method,route,value){
    calls.push({method,route,value});
    if(method==='GET'&&route==='/api/health')return health;
    assert.equal(method,'POST');
    if(route==='/api/run/status'){
     assert.deepEqual(value,{run_id:step.run_id});
     return {id:step.run_id,status:step.run_status,studio_workflow_binding:{schema_version:1,workflow_id:workflow.id,execution_id:execution.id,step_id:step.id,
      snapshot_sha256:execution.snapshot_sha256,group_id:execution.group.id,group_version:execution.group.version,configuration_id:step.configuration_id,execution_skill_id:step.execution_skill_id,execution_skill_sha256:step.review.execution_skill_sha256}};
    }
    assert(['/api/workflow/read','/api/workflow/status'].includes(route),route);
    assert.deepEqual(value,{execution_id:execution.id});
    return structuredClone(bundle);
   }};
  let owner={provider:'codex',threadId:'another-thread',taskId:'another-task'};
  const controller=createToolWorkflowController({catalog,worker,getSettings:()=>({distribution:binding.distribution,workerRoot:binding.root,workerPort:binding.port}),
   current:()=>owner,getTask:id=>id===task.id?task:null,assertIdle:()=>assert.fail('No execution gate should be reached'),confirm:()=>assert.fail('No confirmation should be reached')});
  const routes=new Map();registerToolWorkflowRoutes({handle:(name,action)=>routes.set(name,action),controller});
  const located=await routes.get('tools.workflows.locateRun')({run_id:step.run_id,kind:'local',origin:{sourceId},binding:runBinding});
  assert.deepEqual(located,{task_id:task.id,provider:task.provider,thread_id:task.threadId,conversation_id:'codex:original-thread',workspace_id:task.workspace.id,
   workflow_id:workflow.id,execution_id:execution.id,step_id:step.id,run_id:step.run_id,source_id:sourceId,snapshot_sha256:execution.snapshot_sha256});
  const request={task_id:located.task_id,execution_id:located.execution_id};
  await assert.rejects(routes.get('tools.workflows.read')(request),/original conversation/);
  owner={provider:task.provider,threadId:task.threadId,taskId:task.id};
  assert.deepEqual(await routes.get('tools.workflows.read')(request),bundle);
  assert.deepEqual(await routes.get('tools.workflows.status')(request),bundle);
  assert.deepEqual(calls.filter(call=>call.route!=='/api/health').map(call=>call.route),['/api/run/status','/api/workflow/read','/api/workflow/read','/api/workflow/status']);
  assert.deepEqual(catalog.list(indexKind),originalReferences);
  assert.deepEqual(catalog.list(intentKind),originalIntents);
 }finally{catalog.db.close();}
});
