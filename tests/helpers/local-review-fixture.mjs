import {fixtureWorkerIdentity} from './deployment-worker-fixture.mjs';
import assert from 'node:assert/strict';
import {createTaskLocalReview} from "../../backend/main/workspace/task-local-review.mjs";
import {digest,reviewAuthority} from "../../backend/main/workspace/review-authority.mjs";
export const clone=value=>structuredClone(value),h='a'.repeat(64),directory='/worker/projects/authoring/inputs/cv-task';
export function fixture(){
 let serial=1,human=true,accepted=true,removed=false;const receipts=new Map(),files=new Map(),calls=[],hooks={};
 const graph={version:2,parameter_format:'structured-v1',mode:'metad',settings:{atoms_path:'model.xyz',pt_path:'bias.pt',artifact_formats:['torchscript'],workflow_path:'workflow.json'},nodes:[],edges:[]};
 const graphText=JSON.stringify(graph,null,2)+'\n',structure='2\nLattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T T"\nH 0 0 0\nH 1 0 0\n',body='from base import *\n# synthetic canonical fixture; never executed\n',sourceFiles={'base/colvar.py':h,'base/bias.py':h};
 const header={root:'/registered/pygas',files:sourceFiles,catalog_files:sourceFiles,io:{portable:true,workflow:'workflow.json',inputs:['model.xyz'],outputs:['bias.pt'],manifests:['bias.manifest.json']},composition:{schema:'studio.composition/1',graph_sha256:digest(graphText),body_sha256:digest(body),inputs:{'model.xyz':digest(structure)}}};
 const sourceText='# studio-pygas-source: '+JSON.stringify(header)+'\n'+body;
 for(const [name,text]of Object.entries({'workflow.json':graphText,'build_bias.py':sourceText,'model.xyz':structure}))files.set(directory+'/'+name,text);
 const composition={graphPath:directory+'/workflow.json',sourcePath:directory+'/build_bias.py',graph_sha256:digest(graphText),source_sha256:digest(sourceText),expected:{journal_sha256:h,files:{'workflow.json':digest(graphText),'build_bias.py':digest(sourceText)}},status:'rendered',render_blocked:false,missing_fields:[],reasons:[]};
 let task={id:'task',provider:'codex',threadId:'thread',workflowVersion:2,projectId:'authoring',parameterRevision:4,parameters:{engine:'pygas.build',files:[...files.keys()],family:'WTMetaD',cv_definition:'source-bound fixture',cv_units:['angstrom'],atom_selection:[[0,1]],pbc_convention:'row_mic',cutoff:3,output_file:'bias.pt'},steps:[],missingFields:[],review:{status:'not_run'},artifacts:[],authoring:{projectId:'authoring',environmentId:'env',inputRoot:'/worker/projects/authoring/inputs'},composition};
 const pair={kind:'pygas-composition',workspace_id:'task',project_id:'authoring',composition:clone(composition),graph:clone(graph),render_blocked:false,missing_fields:[],reasons:[],catalog:{source:{files:sourceFiles},ports:{status:'passed'},settings_schema:{status:'passed'}}};
 const environment={id:'env',name:'Synthetic registered environment',provider:'wsl',executables:{python:'/registered/python'},repositories:{pygas:'/registered/pygas'},variables:{PYTHONDONTWRITEBYTECODE:'1'}};
 const runtime={status:'observed',receipt:h,facts:{environment_id:'env',engine:'pygas.build',configuration_sha256:digest(environment),executables:clone(environment.executables),python:{executable:'/registered/python',registration_match:true}}};
 const selection=()=>({provider:'codex',threadId:'thread',taskId:'task',projectId:'authoring',environmentId:'env',inputRoot:'/worker/projects/authoring/inputs',serial});
 const records={conversation:(provider,threadId)=>provider===task.provider&&threadId===task.threadId?{provider,threadId,taskId:task.id,projectId:task.projectId}:null,read:id=>{assert.equal(id,'task');return clone(task);},bound:()=>clone(task),deleted:()=>removed,save:value=>{task=clone(value);return clone(task);},linkRun:(_id,run)=>{task.artifacts=[...(task.artifacts||[]).filter(a=>a.id!==run.id),{id:run.id,kind:'run',engine:run.engine}];return clone(task);}};
 const runProjects=new Map(),adopted=new Map();
 const worker={identity:fixtureWorkerIdentity,connectionTarget:{port:19001},connection:{url:'http://127.0.0.1:19001',tokens:{admin:'fixture-only'}},async request(method,target,args){assert.equal(method,'POST');calls.push({target,args:clone(args)});await hooks[target]?.(args);if(target==='/api/authoring/adopt'){
  assert.equal(args.source_project_id,'authoring');const paths={};
  for(const source of args.paths){const text=files.get(source);assert.ok(typeof text==='string');
   const name=source.split('/').at(-1),dest='/worker/projects/'+args.target_project_id+'/inputs/adopt-'+digest(text).slice(0,24)+'/'+name;
   paths[source]=dest;adopted.set(dest,{text,projectId:args.target_project_id});
  }return {paths};
 }if(target==='/api/pygas/composition/read')return clone(pair);if(target==='/api/runtime-guide')return clone(runtime);if(target==='/api/run/environment-identity')return {kind:'immutable-run-environment-identity-v1',run_id:args.run_id,project_id:runProjects.get(args.run_id)??'authoring',environment_id:'env',engine:'pygas.build',configuration_sha256:runtime.facts.configuration_sha256,interpreter:environment.executables.python};if(target==='/api/run/input'){const text=files.get(directory+'/'+args.name);return {name:args.name,size:Buffer.byteLength(text),sha256:digest(text),editable:true,text};}if(target==='/api/workspace/read'){const copy=adopted.get(args.name);assert.equal(args.project_id,copy?.projectId??'authoring');const text=copy?.text??files.get(args.name);if(text===undefined)throw Error('Missing owned file');return {path:args.name,sha256:digest(text),size:Buffer.byteLength(text),binary:false,text,offset:Buffer.byteLength(text),truncated:false};}throw Error('Forbidden candidate route '+target);}};
 const service=createTaskLocalReview({records,worker,current:selection,assertHuman:()=>human,confirm:async(scope)=>{assert.equal(scope.scope.includes('human execution'),true);await hooks.confirm?.(scope);return accepted;},receiptStore:{get:id=>clone(receipts.get(id)),put:(id,value)=>receipts.set(id,clone(value))}});
 return {service,records,worker,runProjects,adopted,pair,runtime,environment,files,calls,hooks,receipts,task:()=>task,mutate:fn=>fn(task),setHuman:v=>human=v,setAccepted:v=>accepted=v,switch:()=>serial++,remove:()=>removed=true};
}
export async function viewed(f){const v=await f.service.inspect({taskId:'task'},{});for(const item of v.entries)await f.service.read({taskId:'task',snapshotId:v.snapshotId,entryId:item.id},{});return v;}

