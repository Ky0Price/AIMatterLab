import __node_test, {describe as __describe} from 'node:test';
import assert from "node:assert/strict";
import fs from "node:fs";
import {discoverSources, toolInventory} from "../../backend/main/tools/source-projects.mjs";
import {sourceContext} from "../../agent/context/source-context.mjs";
import os from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {TaskRecords} from "../../agent/sessions/task-records.mjs";
import {registerCalculationReview} from "../../backend/main/workspace/task-consumer-ipc.mjs";
import {saveDeployment} from "../../backend/main/workspace/task-deployment.mjs";
import {reviewFingerprint} from "../../backend/main/workspace/review-authority.mjs";
import {frontendSource} from "../helpers/frontend-source-paths.mjs";
import {consumerReviewDialog} from "../../desktop/platform/dialogs/consumer-review-dialog.mjs";
import {consumerTargetScope} from "../../backend/main/workspace/consumer-target-identity.mjs";
import {fixture as _imp_0_fixture} from "../helpers/consumer-target-fixture.mjs";
import {assertWorkerRoute, assertRendererWorkerRoute} from "../../contracts/transport-policy.mjs";
import {sourceAuthority, synchronizeGraphMirrors, protectGraphMirrors, reviewGraph, graphAuthorityContext} from "../../agent/context/composition-authority.mjs";
import {bindComposition, compositionToolGuard, saveTaskPygas} from "../../backend/main/workspace/task-pygas.mjs";
import {inputControlParameters} from "../../contracts/compute/deployment.mjs";
import {customCvNumericDialog, referenceImportDialog} from "../../desktop/platform/dialogs/custom-cv-dialog.mjs";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import {CodexBridge, PROTOCOL_VERSION} from "../../agent/providers/codex.mjs";
import {Catalog} from "../../backend/main/workspace/catalog.mjs";
import {AgentHub} from "../../agent/providers/agent-hub.mjs";
import ts from "typescript";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {createRequire} from "node:module";
import {NATIVE_CEILING, projectModelCatalog, prepareModelCeiling, assertModelCeiling, verifiedModel} from "../../desktop/platform/codex-model-ceiling.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';

await __describe("source-domain-boundary", async () => {
const test = __node_test;
test('source facts and pure Agent presentation operate directly without a legacy facade',()=>{
 assert.equal(fs.existsSync(new URL("../../desktop/source-projects.mjs",import.meta.url)),false);
 const sources=[{id:'pygas',root:'/fixture/source',commit:'a'.repeat(40),dirty:false,files:[{name:'base/colvar.py',sha256:'b'.repeat(64)}]}];
 const before=structuredClone(sources),inventory=toolInventory(sources),text=sourceContext(sources);
 assert.equal(inventory.find(item=>item.id==='pygas').source_status,'passed');
 assert(inventory.every(item=>item.runtime_status==='not_run'));
 assert.equal(inventory.find(item=>item.id==='torchnep').adapter_status,'planned');
 assert(text.includes(JSON.stringify(sources)));
 assert(text.includes('Sources are independent of compute-environment registrations.'));
 assert.deepEqual(sources,before);
 assert.deepEqual(discoverSources({roots:[],ids:[]}),[]);
});
});

await __describe("source-projects", async () => {
const test = __node_test;
test('source discovery checks real entry points, de-duplicates, records hashes without imports',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-source-'));
 try{const root=path.join(tmp,'pygas');fs.mkdirSync(path.join(root,'base'),{recursive:true});fs.mkdirSync(path.join(root,'tools'));fs.writeFileSync(path.join(root,'pyproject.toml'),'name="pygas"');fs.writeFileSync(path.join(root,'base/colvar.py'),'# real source');fs.writeFileSync(path.join(root,'tools/graph_workflow.py'),'# renderer');
 const list=discoverSources({cwd:path.join(tmp,'studio'),roots:[root,root]});assert.equal(list.length,1);assert.deepEqual(discoverSources({cwd:path.join(tmp,'studio'),roots:[root],ids:[]}),[]);assert.equal(discoverSources({roots:[root],ids:['pygas']}).length,1);assert.equal(list[0].files.length,3);assert.equal(list[0].files[0].sha256.length,64);assert.match(sourceContext(list),/inspect_source_project/);assert.match(sourceContext(list),/render_pygas_workflow/);fs.unlinkSync(path.join(root,'base/colvar.py'));assert.equal(discoverSources({roots:[root]}).length,0);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('source discovery binds packaged pyGAS implementations without compatibility shims',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-source-'));
 try{
  const root=path.join(tmp,'pygas');
  const paths=['pyproject.toml','pygas/__init__.py','pygas/base/colvar.py','pygas/tools/graph_workflow.py','pygas/tools/catalog.py'];
  for(const relative of paths){
   const target=path.join(root,relative);
   fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,'fixture');
  }
  const [source]=discoverSources({roots:[root],ids:['pygas']});
  assert.deepEqual(source.files.map(file=>file.name),paths.filter(relative=>relative!=='pygas/__init__.py'));
  fs.unlinkSync(path.join(root,'pygas/tools/catalog.py'));
  assert.deepEqual(discoverSources({roots:[root],ids:['pygas']}),[]);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('the composer binds compiler ports to either reviewed source path',async()=>{
 const source=fs.readFileSync(new URL('../../frontend/features/pygas/pygas-composer-state.ts',import.meta.url),'utf8');
 const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}});
 const {catalogGraphContract}=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));
 const catalog=JSON.parse(fs.readFileSync(new URL('../fixtures/pygas-renderer-catalog.json',import.meta.url),'utf8'));
 const legacy='tools/graph_workflow.py',packaged='pygas/tools/graph_workflow.py';
 assert.equal(catalogGraphContract(catalog,'metad').source.name,legacy);
 catalog.ports.source_path=packaged;
 catalog.source.files[packaged]=catalog.source.files[legacy];
 delete catalog.source.files[legacy];
 assert.equal(catalogGraphContract(catalog,'metad').source.name,packaged);
 catalog.source.files[packaged]='0'.repeat(64);
 assert.equal(catalogGraphContract(catalog,'metad'),undefined);
});

test('391a0bf8: pyGAS compiler ports bind the declared receipt path despite a conflicting compatibility file',async()=>{
 const source=fs.readFileSync(new URL('../../frontend/features/pygas/pygas-composer-state.ts',import.meta.url),'utf8');
 const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}});
 const {catalogGraphContract,compilerGraphModes}=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));
 const fixture=JSON.parse(fs.readFileSync(new URL('../fixtures/pygas-renderer-catalog.json',import.meta.url),'utf8'));
 return checkGenerated(({pick,string,index})=>{
  const hex='0123456789abcdef',legacy='tools/graph_workflow.py',packaged='pygas/tools/graph_workflow.py';
  const mode=pick(Object.keys(fixture.ports.templates)),expected=string(hex,64,64),compatibility=string(hex,64,64);
  const catalog=structuredClone(fixture);
  Object.assign(catalog.ports,{source_path:packaged,source_sha256:expected});
  Object.assign(catalog.source.files,{[legacy]:compatibility,[packaged]:expected});
  const before=structuredClone(catalog);
  assert.deepEqual(catalogGraphContract(catalog,mode)?.source,{name:packaged,line:1,sha256:expected});
  assert(compilerGraphModes(catalog,{files:catalog.source.files}).includes(mode));
  assert.deepEqual(catalog,before);
  catalog.ports.source_sha256=compatibility;
  assert.equal(catalogGraphContract(catalog,mode),undefined,'The compatibility digest cannot satisfy the declared packaged source');
  catalog.ports.source_path=legacy;
  assert.equal(catalogGraphContract(catalog,mode)?.source.sha256,compatibility,`Existing legacy registration ${index} remains usable`);
 });
});
});

await __describe("compute-domain-boundary", async () => {
const test = __node_test;
for(const name of ['compute-profiles','compute-connection','worker-restore','worker-status','explicit-worker-binding','task-authoring-binding']){
 test('compute domain exports operate directly after removing the disposable facade: '+name,async()=>{
  assert.equal(fs.existsSync(new URL("../../desktop/"+name+'.mjs',import.meta.url)),false);
  const current=await import('../../backend/main/compute/'+name+'.mjs');
  assert(Object.keys(current).length>0);
 });
}
});

await __describe("consumer-sqlite-authority", async () => {
const test = __node_test;
// Real in-memory node:sqlite reproduces main's typed receiptStore.get binding. No worker/model/native dialog or scientific execution.
function fixture(engine='gpumd.sampling'){
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE records(kind TEXT,id TEXT,data TEXT,PRIMARY KEY(kind,id))');let writes=0,workerRequests=0;const reads=[];
 const catalog={get:(kind,id)=>{const row=db.prepare('SELECT data FROM records WHERE kind=? AND id=?').get(kind,id);return row?JSON.parse(row.data):null;},put:(kind,id,data)=>{writes++;db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?)').run(kind,id,JSON.stringify(data));return data;},list:kind=>db.prepare('SELECT id,data FROM records WHERE kind=?').all(kind).map(r=>({id:r.id,...JSON.parse(r.data)}))};
 const records=new TaskRecords(catalog,()=>{}),created=records.create({workflowVersion:2,planningMode:true,provider:'codex',threadId:'consumer-thread',request:'bounded existing consumer',projectId:'project'}),task=records.read(created.id);
 task.parameterRevision=6;task.parameters={engine,files:['/owned/run.in','/owned/model.xyz','/owned/nep.txt','/owned/bias.pt','/owned/GAScfg.yaml'],dynamics:{steps:12}};task.steps=[];task.review={status:'ready',parameterRevision:6};task.artifacts=[{kind:'run',id:'successful-producer',engine:'pygas.build',preparedRevision:3}];task.execution={artifactId:'successful-producer',phase:'confirmed',status:'succeeded'};task.deployment={revision:1,config:{target:'local',targetId:'env',projectId:'project',inputSource:'local',directoryName:'old-producer',maxSeconds:180,gpu:0,resources:{cpus:1,gpus:1,memory_mb:4096,queue:'',account:''}},prepared:{artifactId:'successful-producer',parameterRevision:3,deploymentRevision:1,inputIdentity:'old-producer-inputs'}};records.save(task);
 const store=kind=>({get:id=>{reads.push({kind,id});return catalog.get(kind,id);},put:(id,v)=>catalog.put(kind,id,v)});
 const review=registerCalculationReview({handle:()=>{},records,worker:{connection:{kind:'only-test'},request:async()=>{workerRequests++;throw Error('No worker operation in authority-save test');}},current:()=>null,assertHuman:()=>true,confirm:()=>{throw Error('No confirmation in authority-save test');},confirmTarget:()=>{throw Error('No target confirmation');},receiptStore:store('local-input-review'),consumerReceiptStore:store('local-consumer-input-review'),targetReceiptStore:store('local-consumer-target-review')});
 const config={...task.deployment.config,directoryName:'new-consumer'};
 return {db,catalog,records,review,task,config,reads,get writes(){return writes;},get workerRequests(){return workerRequests;}};
}
for(const engine of ['gpumd.sampling','bias.validate'])test('Real SQLite facade saves AI-reviewed '+engine+' without a local human receipt',()=>{const f=fixture(engine);try{
 const before=f.records.read(f.task.id);assert.equal(before.localInputReview,undefined);assert.deepEqual(f.review.authority(before,'local'),{kind:'ai',parameterRevision:6});const after=saveDeployment(f.records,{taskId:before.id,value:f.config},f.review);
 assert.equal(after.parameterRevision,6);assert.deepEqual(after.parameters,before.parameters);assert.deepEqual(after.review,before.review);assert.deepEqual(after.artifacts,before.artifacts);assert.deepEqual(after.execution,before.execution);assert.equal(after.deployment.revision,2);assert.equal(after.deployment.config.directoryName,'new-consumer');assert.equal(after.deployment.prepared,undefined);assert.equal(after.localInputReview,undefined);assert.equal(f.reads.length,0,'Missing receipt never reaches SQLite undefined binding');assert.equal(f.workerRequests,0);
 const same=saveDeployment(f.records,{taskId:before.id,value:f.config},f.review);assert.equal(same.deployment.revision,2);assert.deepEqual(same.artifacts,before.artifacts);
 }finally{f.db.close();}});
test('No review and stale AI review save deployment without inventing evidence or reading undefined receipts',()=>{for(const review of [{status:'not_run'},{status:'ready',parameterRevision:5}]){const f=fixture();try{const t=f.records.read(f.task.id);t.review=review;f.records.save(t);const before=f.records.read(t.id);assert.equal(f.review.authority(before,'local'),null);const saved=saveDeployment(f.records,{taskId:t.id,value:f.config},f.review);assert.deepEqual(saved.review,before.review);assert.equal(saved.deployment.config.directoryName,'new-consumer');assert.equal(f.reads.length,0);assert.equal(f.workerRequests,0);}finally{f.db.close();}}});
test('Current human receipt retains its local evidence scope without granting a compute target',()=>{const f=fixture();try{const t=f.records.read(f.task.id);t.review={status:'not_run'};t.localInputReview={status:'confirmed',receiptId:'receipt',parameterRevision:6};const receipt={kind:'local-human-input-review-v1',id:'receipt',taskId:t.id,engine:t.parameters.engine,fingerprint:reviewFingerprint(t)};f.catalog.put('local-consumer-input-review','receipt',receipt);f.records.save(t);assert.equal(f.review.authority(t,'local').kind,'local-human');assert.equal(f.review.authority(t,'cluster'),null);saveDeployment(f.records,{taskId:t.id,value:{...f.config,target:'cluster',resources:{...f.config.resources,queue:'fixture-short'}}},f.review);const saved=saveDeployment(f.records,{taskId:t.id,value:f.config},f.review);assert.equal(saved.localInputReview.receiptId,'receipt');assert.equal(saved.review.status,'not_run');assert.equal(f.workerRequests,0);}finally{f.db.close();}});
test('Forged or stale receipts remain invalid evidence while authorized draft settings stay editable',()=>{for(const mode of ['missing','stale']){const f=fixture();try{const t=f.records.read(f.task.id);t.review={status:'not_run'};t.localInputReview={status:'confirmed',receiptId:'receipt',parameterRevision:6};if(mode==='stale')f.catalog.put('local-consumer-input-review','receipt',{kind:'local-human-input-review-v1',id:'receipt',taskId:t.id,engine:t.parameters.engine,fingerprint:'stale'});f.records.save(t);assert.equal(f.review.authority(t,'local'),null);const saved=saveDeployment(f.records,{taskId:t.id,value:f.config},f.review);assert.equal(f.review.authority(saved,'local'),null);assert.equal(saved.review.status,'not_run');assert(f.reads.every(r=>r.id==='receipt'));assert.equal(f.workerRequests,0);}finally{f.db.close();}}});
});

await __describe("consumer-wiring", async () => {
const test = __node_test;
const fixture = _imp_0_fixture;
for(const lang of ['zh-CN','en'])test('Native target '+lang+' keeps exact scope visible and cancel default; no input bodies',()=>{const f=fixture(),scope=consumerTargetScope(f.args),value=consumerReviewDialog({kind:'consumer-target-native-scope-v1',taskId:'task',scope,files:f.args.science.entries},lang);assert.equal(value.defaultId,0);assert.equal(value.cancelId,0);assert.equal(value.buttons.length,2);for(const v of ['task',scope.config.projectId,scope.config.targetId,scope.configuredPython,scope.observedPython,scope.configurationSha,scope.runtimeReceiptSha,scope.scienceClosureSha,scope.scopeSha])assert.equal(value.detail.includes(v),true);assert.equal(value.detail.includes('\n'),true);assert.equal(value.detail.includes('synthetic input'),false);});
for(const lang of ['zh-CN','en'])test('Native consumer science '+lang+' explicitly distinguishes binary SHA/provenance and unselected target',()=>{const value=consumerReviewDialog({kind:'consumer-science-native-scope-v1',taskId:'task',projectId:'authoring',environmentId:'authoring-CPU',parameterRevision:5,parametersSha:'a'.repeat(64),composition:{graph_sha256:'b'.repeat(64),source_sha256:'c'.repeat(64),expected:{journal_sha256:'d'.repeat(64)}},entries:[{role:'serialized-bias',name:'bias.pt',path:'/own/bias.pt',sha256:'e'.repeat(64),size:30,binary:true,text:'MUST-NOT-BE-DISPLAYED'}],privateBindings:[{id:'private',spec_sha256:'a'.repeat(64),code_sha256:'b'.repeat(64),parameters_sha256:'c'.repeat(64)}],validationPlan:{fdStep:1e-5,fdAtol:1e-4,fullCvAtomSelection:[0,1,3],coverage:{rule:'all distinct declared CV atoms'},sourceFiles:{'backend/worker/studio_worker/derivatives.py':'a'.repeat(64)}}},lang);assert.equal(value.defaultId,0);assert.equal(value.cancelId,0);assert.equal(value.detail.includes('MUST-NOT-BE-DISPLAYED'),false);assert.match(value.detail,/fd_step 0.00001/);assert.match(value.detail,/fd_atol 0.0001/);assert.match(value.detail,/0,1,3/);assert.equal(value.detail.includes('Target selection')||value.detail.includes('计算目标尚需'),true);});
test('Atomic materialization is internal main-only; no generic renderer/MCP entry',()=>{assert.doesNotThrow(()=>assertWorkerRoute('POST','/api/workspace/materialize'));assert.throws(()=>assertRendererWorkerRoute('POST','/api/workspace/materialize'),/main-owned/);assert.throws(()=>assertRendererWorkerRoute('POST','/api/run/environment-identity'),/main-owned/);const source=fs.readFileSync(new URL("../../backend/worker/studio_worker/server.py",import.meta.url),'utf8').split('def dispatch')[0];assert.doesNotMatch(source,/"materialize_input"\s*:/);});
test('Copied main wiring preserves separate stores and native confirmation; renderer/preload expose typed channels only',()=>{const main=fs.readFileSync(new URL("../../desktop/main.mjs",import.meta.url),'utf8'),preload=fs.readFileSync(new URL("../../desktop/preload.cjs",import.meta.url),'utf8');for(const name of ['local-input-review','local-consumer-input-review','local-consumer-target-review'])assert.equal(main.includes("catalog.put('"+name+"'"),true);assert.match(main,/dialog\.showMessageBox\(window,consumerReviewDialog/);for(const name of ['task.consumerStage.inspect','task.consumerStage.propose','task.consumerStage.save','task.consumerTarget.inspect','task.consumerTarget.confirm','task.consumerTarget.status'])assert.equal(preload.includes("'"+name+"'"),true);for(const source of ['ConsumerStageEditor.tsx','ConsumerTargetReview.tsx'])assert.doesNotMatch(fs.readFileSync(frontendSource(source),'utf8'),/node:|require\(|readFile|writeFile|child_process/);});
});

await __describe("composition-authority", async () => {
const test = __node_test;
const h='a'.repeat(64),source={name:'base/colvar.py',sha256:h};
function fixture(){const graph={version:2,parameter_format:'structured-v1',mode:'metad',nodes:[{id:'a',kind:'cv',class_name:'PeriodicTorsion',params:{atom_idx:[0,1,2,3]}},{id:'b',kind:'cv',class_name:'PeriodicTorsion',params:{atom_idx:[4,5,6,7]}},{id:'ra',kind:'reduce',params:{operation:'identity'}},{id:'rb',kind:'reduce',params:{operation:'identity'}},{id:'c',kind:'collect'},{id:'wt',kind:'bias',class_name:'FFWTPDMetaDGaussianBias',params:{temp:310,sigma:[.2,.12],scale:[.5,1]}}],edges:[{source:{node:'a',port:'value'},target:{node:'ra',port:'value'}},{source:{node:'b',port:'value'},target:{node:'rb',port:'value'}},{source:{node:'rb',port:'value'},target:{node:'c',port:'value'}},{source:{node:'ra',port:'value'},target:{node:'c',port:'value'}}],settings:{cutoff:3}};
const catalog={source:{files:{'base/colvar.py':h}},catalog:{cv:[{name:'PeriodicTorsion',source,params:[{name:'atom_idx'}]}],bias:[{name:'FFWTPDMetaDGaussianBias',source,params:[{name:'temp'},{name:'sigma'},{name:'scale'}]}]}};
const task={id:'t',parameterRevision:5,authoring:{projectId:'p',environmentId:'e',inputRoot:'/owned'},parameters:{engine:'pygas.build',files:['/owned/cv-t/workflow.json','/owned/cv-t/build_bias.py'],bias:{class_name:'FFWTPDMetaDGaussianBias',temp:300,sigma:[.12,.2],scale:[1,.5],unknownScience:7},cv:{atom0:[0,1,2,3],atom1:[4,5,6,7]},atom_selection:[[0,1,2,3],[4,5,6,7]],other:{steps:10}},manualEdits:{'bias.temp':2,'other.steps':4}};
const result={kind:'pygas-composition',project_id:'p',workspace_id:'t',graph,catalog,composition:{graphPath:'/owned/cv-t/workflow.json',sourcePath:'/owned/cv-t/build_bias.py',status:'rendered',render_blocked:false,graph_sha256:'b'.repeat(64),source_sha256:'c'.repeat(64),expected:{files:{'workflow.json':'b'.repeat(64),'build_bias.py':'c'.repeat(64)},journal_sha256:h}}};return {task,result};}
function owned(){const f=fixture(),data=new Map(),catalog={get:(k,id)=>structuredClone(data.get(k+id)),put:(k,id,v)=>data.set(k+id,structuredClone(v)),list:k=>[...data.entries()].filter(([key])=>key.startsWith(k)).map(([,v])=>structuredClone(v))};const records=new TaskRecords(catalog,()=>{}),t=records.create({provider:'codex',threadId:'th',request:'dual',planningMode:true,workflowVersion:2});Object.assign(t,f.task,{id:t.id,provider:'codex',threadId:'th'});records.save(t);f.result.workspace_id=t.id;return {...f,task:t,records};}
test('New human source order synchronizes only source-declared aliases and supersedes old graph manual mirrors',()=>{const {task,result}=fixture();task.composition=result.composition;task.authoring.compositionAuthority=sourceAuthority(task,result,'human');synchronizeGraphMirrors(task);assert.deepEqual(task.parameters.cv.atom0,[4,5,6,7]);assert.deepEqual(task.parameters.atom_selection,[[4,5,6,7],[0,1,2,3]]);assert.deepEqual(task.parameters.bias.sigma,[.2,.12]);assert.equal(task.parameters.bias.temp,310);assert.equal(task.parameters.bias.unknownScience,7);assert.equal(task.manualEdits['bias.temp'],undefined);assert.equal(task.manualEdits['other.steps'],4);assert.equal(task.authoring.compositionAuthority.origin,'human');});
test('Read never upgrades provenance; unknown/multiple bias and flat sampling atom groups are not guessed',()=>{const {task,result}=fixture();result.graph.nodes.push({...result.graph.nodes.at(-1),id:'second'});task.parameters.engine='gpumd.sampling';task.parameters.atom_selection=[0,1,2,3,4,5,6,7];const a=sourceAuthority(task,result,'read');assert.equal(a.origin,'read');assert.equal(a.lastHumanRevision,0);assert.equal(a.fields.some(f=>f.key.startsWith('bias.')),false);assert.equal(a.fields.some(f=>f.key==='atom_selection'),false);result.catalog.source.files['base/colvar.py']='d'.repeat(64);assert.equal(sourceAuthority(task,result,'read').fields.some(f=>f.key.startsWith('cv.atom')),false);});
test('Later explicit parameter-form temperature edit wins and maps only to its real constructor field',()=>{const {task,result}=fixture();task.authoring.compositionAuthority=sourceAuthority(task,result,'human');synchronizeGraphMirrors(task);task.parameters.bias.temp=325;task.manualEdits['bias.temp']=6;task.parameterRevision=6;const expected=reviewGraph(task);assert.equal(expected.nodes.at(-1).params.temp,325);assert.deepEqual(expected.edges,result.graph.edges);const proposed=protectGraphMirrors(task,{bias:{temp:999},cv:{atom0:[0,1,2,3]}});assert.equal(proposed.bias.temp,999);assert.deepEqual(proposed.cv.atom0,[4,5,6,7]);assert.match(graphAuthorityContext(task),/historical snapshots/);});
test('A whole-object late human edit is preserved and ambiguous aliases reject, never silently reverse',()=>{const {task,result}=fixture();task.authoring.compositionAuthority=sourceAuthority(task,result,'human');synchronizeGraphMirrors(task);task.manualEdits.bias=6;task.parameters.bias.temp=326;assert.equal(reviewGraph(task).nodes.at(-1).params.temp,326);task.manualEdits.atom_selection=7;task.manualEdits['cv.atom0']=7;task.parameters.atom_selection=[[0,1,2,3],[4,5,6,7]];assert.throws(()=>reviewGraph(task),/Conflicting explicit/);});
test('Review guard rejects reverting the graph or plain canonical-source write, but permits exact later human temperature',()=>{const {records,task,result}=owned();bindComposition(records,task.id,result);records.prepareTurn('codex',{threadId:'th',reviewMode:true,input:[]});const guard=compositionToolGuard(records,new Map([['codex',task.id]])),old=structuredClone(result.graph);old.edges.reverse();assert.throws(()=>guard.before('render_pygas_workflow',{project_id:'p',path:result.composition.graphPath,expected:result.composition.expected,graph:old},'codex'),/cannot reverse/);assert.throws(()=>guard.before('write_project_input',{project_id:'p',name:result.composition.sourcePath},'codex'),/must preserve/);const edited=records.read(task.id);edited.manualEdits['bias.temp']=edited.parameterRevision+1;edited.parameterRevision++;edited.parameters.bias.temp=325;records.save(edited);records.prepareTurn('codex',{threadId:'th',reviewMode:true,input:[]});const token=guard.before('render_pygas_workflow',{project_id:'p',path:result.composition.graphPath,expected:result.composition.expected,graph:reviewGraph(records.read(task.id))},'codex');assert.equal(token.owner.origin,'provider');guard.cancel(token);});
test('A newer human saved graph rejects late provider mutations and stale review completion',async()=>{const {records,task,result}=owned();bindComposition(records,task.id,result);records.prepareTurn('codex',{threadId:'th',reviewMode:true,input:[]});const changed=structuredClone(result);changed.composition.graph_sha256='e'.repeat(64);changed.graph.nodes.at(-1).params.temp=320;await saveTaskPygas(records,{request:async()=>changed},{taskId:task.id,path:result.composition.graphPath,expected:result.composition.expected,catalog_files:result.catalog.source.files,graph:changed.graph});const guard=compositionToolGuard(records,new Map([['codex',task.id]]));assert.throws(()=>guard.before('render_pygas_workflow',{project_id:'p'},'codex'),/newer human graph/);records.event({provider:'codex',method:'turn/completed',params:{threadId:'th',turn:{status:'completed'}}});assert.equal(records.read(task.id).review.status,'stale');assert.equal(records.read(task.id).parameters.bias.temp,320);});
test('Only composition pair transaction journal is excluded from scientific controls',()=>{const p={bias:{sigma:[.1,.2]},composition:{expected:{journal_sha256:h,files:{'workflow.json':h}},graph_sha256:h,unknownScience:7}};const q=structuredClone(p);q.composition.expected.journal_sha256='b'.repeat(64);assert.deepEqual(inputControlParameters(p),inputControlParameters(q));q.composition.unknownScience=8;assert.notDeepEqual(inputControlParameters(p),inputControlParameters(q));q.composition.unknownScience=7;q.composition.graph_sha256='c'.repeat(64);assert.notDeepEqual(inputControlParameters(p),inputControlParameters(q));});

test('Human partial save withdraws old rendered authority, preserves null intent and blocks a late review',async()=>{const {records,task,result}=owned();bindComposition(records,task.id,result);records.prepareTurn('codex',{threadId:'th',reviewMode:true,input:[]});const draft=structuredClone(result);draft.graph.nodes.at(-1).params.temp=null;draft.composition={...draft.composition,status:'draft',render_blocked:true,source_sha256:null,graph_sha256:'f'.repeat(64)};await saveTaskPygas(records,{request:async()=>draft},{taskId:task.id,path:result.composition.graphPath,expected:result.composition.expected,catalog_files:result.catalog.source.files,graph:draft.graph});const current=records.read(task.id);assert.equal(current.authoring.compositionAuthority,undefined);assert.equal(current.authoring.compositionIntent.graph.nodes.at(-1).params.temp,null);assert.match(graphAuthorityContext(current),/latest actual saved draft/);assert.doesNotMatch(graphAuthorityContext(current),/Current saved pyGAS authority/);const guard=compositionToolGuard(records,new Map([['codex',task.id]]));assert.throws(()=>guard.before('render_pygas_workflow',{project_id:'p'},'codex'),/newer human graph/);records.event({provider:'codex',method:'turn/completed',params:{threadId:'th',turn:{status:'completed'}}});assert.equal(records.read(task.id).review.status,'stale');records.prepareTurn('codex',{threadId:'th',reviewMode:true,input:[]});const token=guard.before('render_pygas_workflow',{project_id:'p',path:result.composition.graphPath,expected:draft.composition.expected,graph:result.graph},'codex');assert.equal(token.bind,true);guard.cancel(token);});
});

await __describe("custom-cv-dialog", async () => {
const test = __node_test;
const h=n=>n.repeat(64),input={task:{name:'Synthetic workflow',id:'owned-task'},structure:{name:'selected.xyz'},scope:{sha256:h('0'),project_id:'owned-project',environment_id:'selected-runtime',interpreter:'/selected/python',fd_atom_indices:[0,1,3],bindings:{structure_sha256:h('1'),spec_sha256:h('2'),code_sha256:h('3'),parameters_sha256:h('4'),runtime_receipt_sha256:h('5')},reference_kind:'external-declared',reference:{cv:[2.531442247],provenance:{kind:'declared_independent_method',method:'Independent NumPy MIC reference',sha256:h('6')}}}};
test('Both locales preserve every exact task/runtime/science/reference field visibly',()=>{for(const language of ['zh-CN','en']){const options=customCvNumericDialog({...input,language});for(const value of [input.task.name,input.task.id,input.scope.sha256,input.scope.project_id,input.scope.environment_id,input.scope.interpreter,'0, 1, 3',input.structure.name,...Object.values(input.scope.bindings),input.scope.reference_kind,JSON.stringify(input.scope.reference.cv),JSON.stringify(input.scope.reference.provenance)])assert(options.detail.includes(value),language+' omitted '+value);assert(!options.detail.includes('<details'));assert(options.detail.includes('60'));assert(options.detail.includes('8'));}});
test('English native labels do not fall back to Chinese and explicit cancellation remains default',()=>{const options=customCvNumericDialog({...input,language:'en'});assert.equal(options.type,'question');assert.equal(options.defaultId,0);assert.equal(options.cancelId,0);assert.equal(options.noLink,true);assert.deepEqual(options.buttons,['Cancel','Run this one check']);assert(!/[\u4e00-\u9fff]/.test([options.title,options.message,options.detail,...options.buttons].join(' ')));assert(options.detail.includes('not been automatically audited'));});
test('Formatting never changes scope, approvals, values or native response',()=>{const before=structuredClone(input);customCvNumericDialog({...input,language:'zh-CN'});customCvNumericDialog({...input,language:'en'});assert.deepEqual(input,before);assert.equal(Object.hasOwn(input,'response'),false);});
test('Input picker keeps one explicit file and identical existing extension boundary across locales',()=>{const zh=referenceImportDialog('zh-CN'),en=referenceImportDialog('en');assert.deepEqual(en.properties,['openFile']);assert.deepEqual(zh.properties,en.properties);assert.deepEqual(zh.filters[0].extensions,en.filters[0].extensions);assert(!en.properties.includes('multiSelections'));assert.equal(en.filters[0].extensions.includes('exe'),false);assert.notEqual(zh.title,en.title);assert.equal(en.title,'Choose one computational input file for this workflow');});


test('Native details use actual line breaks so exact scope is readable in both locales',()=>{for(const language of ['zh-CN','en']){const options=customCvNumericDialog({...input,language});assert(options.detail.split('\n').length>=18,'Each exact scope field needs its own actual native line');assert(options.detail.includes('\n'+(language==='en'?'Workflow ID':'流程 ID')+': '+input.task.id));}});
});

await __describe("custom-cv-tool-schema", async () => {
const test = __node_test;
const schema=JSON.parse(fs.readFileSync(new URL("../../agent/tools/custom-cv-tool-schema.json",import.meta.url),'utf8'));
test('proposal schema exposes only formula data and exact worker parameter vocabulary',()=>{
 assert.deepEqual(Object.keys(schema.properties).sort(),['library_review','spec','values']);assert.equal(schema.additionalProperties,false);const spec=schema.properties.spec;assert.equal(spec.additionalProperties,false);assert.equal(spec.properties.symbols.type,'array');assert.equal(spec.properties.symbols.items.additionalProperties,false);assert.deepEqual(spec.properties.pbc.enum,['none','row_mic']);assert.deepEqual(spec.properties.parameters.items.properties.type.enum,['number','integer','number_vector','integer_vector','number_matrix']);assert.equal(spec.properties.parameters.items.additionalProperties,false);assert.equal(spec.properties.parameters.items.properties.exclusive_minimum,undefined);assert.equal(spec.properties.parameters.items.properties.min.type,'number');
 for(const forbidden of ['id','expected','provider','approved','code','execute','share'])assert.equal(schema.properties[forbidden],undefined);
});
test('scoped execution tools use the same permission path, while custom approval and sharing remain human',async()=>{
  let argumentsSeen, approvalMode='manual';
  const connection={url:'http://127.0.0.1:1/providers/codex',tokens:{mcp:'synthetic-token'}};
  const bridge=new CodexBridge({approvalMode:()=>approvalMode,launchDependencies:{execute:async()=>({stdout:'codex-cli '+PROTOCOL_VERSION}),spawnProcess:(_executable,args)=>{
  argumentsSeen=args;const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
  child.stdin={destroyed:false,write:raw=>{const message=JSON.parse(raw);if(message.id!==undefined)queueMicrotask(()=>child.stdout.write(JSON.stringify({id:message.id,result:{}})+'\n'));}};return child;
 }}});
 try{
   const approvals=()=>argumentsSeen.filter(value=>/^mcp_servers\.gpusampling\.tools\.[a-z_]+\.approval_mode="approve"$/.test(value)).map(value=>value.split('.')[3]);
   await bridge.start('synthetic-cli',connection);
   const approved=approvals();
  assert(!approved.includes('review_conversation_title'));assert(approved.includes('propose_custom_cv'));for(const name of ['validate_run','submit_run','cancel_run','validate_cluster_run','submit_cluster_run','cancel_cluster_run'])assert(approved.includes(name));
   assert(!approved.includes('run_compute_command'));
   for(const mode of ['auto','full']){
     approvalMode=mode;
     await bridge.start('synthetic-cli',connection);
     for(const name of ['review_conversation_title','acquire_compute_resource','run_compute_command','submit_compute_run','cancel_compute_run'])assert(approvals().includes(name));
   }
   for(const forbidden of ['approve_formula','approve_code','customCv.validate','customCv.sharing','attach_task_schedule'])assert(!approvals().includes(forbidden));
   approvalMode='manual';
   await bridge.start('synthetic-cli',connection);
   assert.deepEqual(approvals(),approved);
 }finally{bridge.close();}
 const main=fs.readFileSync(new URL("../../desktop/main.mjs",import.meta.url),'utf8');assert(main.includes('custom-cv-tool-schema.json'));assert(main.includes('annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}'));
});
});

await __describe("conversation-delete", async () => {
const test = __node_test;
function fixture(fn){const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-delete-'));const catalog=new Catalog(root);try{return fn(catalog,root);}finally{catalog.db.close();fs.rmSync(root,{recursive:true,force:true});}}
for(const provider of ['codex','kimi','qwen','deepseek'])test('Deleting '+provider+' removes only owned conversations/workflows and survives restart',()=>fixture((c,root)=>{
 const events=[],store=new TaskRecords(c,e=>events.push(e)),first=store.create({planningMode:true,provider,threadId:'owned',request:'first'}),second=store.create({planningMode:true,provider,threadId:'owned',request:'second',newWorkflow:true}),other=store.create({planningMode:true,provider,threadId:'keep',request:'keep'});
 c.put('thread','owned',{id:'owned'});c.put('agent-thread',provider+':owned',{id:'owned',provider});c.put('deepseek-history','owned',{id:'owned',messages:['private history']});for(const kind of ['ssh','environment','project','run'])c.put(kind,'protected',{id:'protected',status:'running'});
 store.prepareTurn(provider,{threadId:'owned',planningMode:true});const before=c.list('run');const deleted=store.remove(provider+':owned');assert.deepEqual(new Set(deleted.taskIds),new Set([first.id,second.id]));assert.equal(store.conversations().length,1);assert.equal(c.get('agent-task',first.id),null);assert(c.get('agent-task',other.id));assert.deepEqual(c.list('run'),before);for(const kind of ['ssh','environment','project'])assert(c.get(kind,'protected'));
 assert.equal(c.get('agent-thread',provider+':owned'),null);if(provider==='codex')assert.equal(c.get('thread','owned'),null);if(provider==='deepseek')assert.equal(c.get('deepseek-history','owned'),null);
 assert.equal(store.remember({provider,threadId:'owned',name:'late event'}),null);store.save(first,true);store.event({provider,method:'turn/completed',params:{threadId:'owned',turn:{status:'completed'}}});assert.equal(c.get('agent-task',first.id),null);assert.equal(new TaskRecords(c,()=>{}).conversations().length,1);assert.throws(()=>store.prepareTurn(provider,{threadId:'owned'}),/deleted/);assert.deepEqual(store.remove(provider+':owned'),deleted);assert(events.some(e=>e.method==='studio/conversationDeleted'));
}));
test('Deletion transaction rolls back all local records on write error',()=>fixture(c=>{const store=new TaskRecords(c,()=>{}),task=store.create({planningMode:true,provider:'codex',threadId:'owned',request:'first'});const remove=c.remove.bind(c);c.remove=(kind,id)=>{if(kind==='agent-task')throw Error('disk fixture');return remove(kind,id);};assert.throws(()=>store.remove('codex:owned'),/disk fixture/);assert(c.get('conversation','codex:owned'));assert(c.get('agent-task',task.id));assert.equal(c.get('deleted-conversation','codex:owned'),null);}));
test('Deleted provider threads are filtered and cannot be resumed or repopulated',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-delete-hub-')),c=new Catalog(root);try{c.put('deleted-conversation','codex:deleted',{id:'codex:deleted'});const codex=new EventEmitter();codex.process={};codex.request=async()=>({data:[{id:'deleted'},{id:'keep'}]});const hub=new AgentHub({codex,catalog:c,settings:()=>({}),vault:{},worker:()=>null});assert.deepEqual((await hub.rpc('codex','thread/list')).data,[{id:'keep'}]);await assert.rejects(()=>hub.rpc('codex','thread/resume',{threadId:'deleted'}),/deleted/);hub.remember('codex',{id:'deleted'});assert.equal(c.get('agent-thread','codex:deleted'),null);hub.blankThreads.set('deleted',{});hub.forget('codex','deleted');assert(!hub.blankThreads.has('deleted'));}finally{c.db.close();fs.rmSync(root,{recursive:true,force:true});}
});
});

await __describe("dev25-entry-repairs", async () => {
const test = __node_test;
const read=name=>fs.readFileSync(frontendSource(name),'utf8');
function nodes(source){const ast=ts.createSourceFile('view.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),all=[];function walk(n){all.push(n);ts.forEachChild(n,walk);}walk(ast);return{ast,all};}
test('actual saved stage entry hides unsupported MD and unsaved ownership, preserves closed stage engines',()=>{const{ast,all}=nodes(read('AgentTaskPage.tsx'));const stage=all.find(n=>ts.isJsxSelfClosingElement(n)&&n.tagName.getText(ast)==='TaskStageEditor');let expression=stage;while(expression&&!ts.isJsxExpression(expression))expression=expression.parent;const eligibility=all.find(n=>ts.isVariableDeclaration(n)&&n.name.getText(ast)==='buildStageEditable').initializer.getText(ast);const code=ts.transpileModule('const buildStageEditable='+eligibility+';return '+expression.expression.getText(ast),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS}}).outputText;const render=(task,mode='metad',owner=true,loading=false,locked=false)=>renderToStaticMarkup(new Function('React','task','composition','compositionOwner','t','TaskStageEditor','compositionUnsaved','busy','saving','saveError','state','worker','taskStageApi','onRefresh','stageDrafts','Disclosure',code)(React,task,{owner:owner?'owner':'old',loading,savedGraphMode:mode},'owner',x=>x,props=>React.createElement('button',{disabled:props.disabled},'Inspect'),false,false,false,false,{locked},true,{},()=>{},[],({children})=>children));const base={id:'owned',workflowVersion:2,threadId:'thread',authoring:{projectId:'project',environmentId:'env',inputRoot:'/owned'},composition:{status:'rendered',graphPath:'/owned/workflow.json',sourcePath:'/owned/build_bias.py',graph_sha256:'a'.repeat(64),source_sha256:'b'.repeat(64)}};assert.equal(render({...base,parameters:{engine:'gpumd.md'}}),'');for(const engine of['','pygas.build','bias.validate','gpumd.sampling'])assert.match(render({...base,parameters:{engine}}),/Inspect/);for(const mode of['opes',undefined])assert.equal(render({...base,parameters:{engine:'pygas.build'}},mode===undefined?'unknown':mode),'');for(const mode of['metad','cvonly'])assert.match(render({...base,parameters:{engine:'pygas.build'}},mode),/Inspect/);assert.equal(render(base,'metad',false),'');assert.equal(render(base,'metad',true,true),'');for(const key of['status','sourcePath','graph_sha256','source_sha256'])assert.equal(render({...base,composition:{...base.composition,[key]:key==='status'?'draft':''}}),'');assert.match(render(base,'metad',true,false,true),/disabled=/);for(const change of[{composition:null},{authoring:{}},{threadId:null}])assert.equal(render({...base,...change,parameters:{engine:'pygas.build'}}),'');});
test('actual palette connection callback opens same chooser without local guide, service or source action',()=>{const{ast,all}=nodes(read('App.tsx'));const call=all.find(n=>ts.isCallExpression(n)&&n.expression.getText(ast)==='computeConnectionCommandMatches');const button=call.parent.right;const attr=button.openingElement.attributes.properties.find(n=>n.name?.getText(ast)==='onClick');const code=ts.transpileModule('return ('+attr.initializer.expression.getText(ast)+')',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;const calls=[];const action=new Function('setCommand','setPaletteSearch','setComputeChooser','requestAnimationFrame','connectWorker',code)(v=>calls.push(['command',v]),v=>calls.push(['search',v]),v=>calls.push(['chooser',v]),fn=>fn(),()=>calls.push(['FORBIDDEN-local-connect']));action();assert.deepEqual(calls,[['command',false],['search',''],['chooser','general']]);});

test('actual RunReview keeps inherited metadata outside editable parameters and shows compact contextual tooltip',()=>{const source=read('RunReview.tsx'),{ast,all}=nodes(source),header=all.find(n=>ts.isJsxElement(n)&&n.openingElement.tagName.getText(ast)==='h4');const code=ts.transpileModule('return ('+header.getText(ast)+')',{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;const render=run=>renderToStaticMarkup(new Function('React','run','t','Tooltip',code)(React,run,x=>x,({content,children})=>React.createElement('span',{'aria-description':content},children)));assert.doesNotMatch(render({}),/继承值|checkpoint/);const html=render({continuation_metadata:{parameter_scope:'inherited_unverified'}});assert.match(html,/继承值/);assert.match(html,/checkpoint 速度尚未检查/);assert.match(html,/参数仍可编辑/);const fields=all.find(n=>ts.isJsxSelfClosingElement(n)&&n.tagName.getText(ast)==='ParameterFields');const args=Object.fromEntries(fields.attributes.properties.filter(ts.isJsxAttribute).map(a=>[a.name.text,a.initializer?.expression?.getText(ast)]));assert.equal(args.parameters,'JSON.parse(parameters)');const disabled=new Function('working','draft','return ('+args.disabled+')');assert.equal(disabled(false,{conflict:false}),false);for(const [working,conflict] of [[true,false],[false,true],[true,true]])assert.equal(disabled(working,{conflict}),true);assert(!args.fields.includes('continuation_metadata'));});

test('actual RunDetail completed input view retains inherited-value scope without editable or new action claims',()=>{const{ast,all}=nodes(read('RunDetail.tsx'));const header=all.find(n=>ts.isJsxElement(n)&&n.openingElement.tagName.getText(ast)==='h4'&&n.getText(ast).includes('tr("科学参数")'));assert(header);const code=ts.transpileModule('return ('+header.getText(ast)+')',{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;const render=run=>renderToStaticMarkup(new Function('React','run','tr','Tooltip',code)(React,run,x=>x,({content,children})=>React.createElement('span',{'aria-description':content},children)));assert.doesNotMatch(render({status:'succeeded'}),/继承值/);const html=render({status:'succeeded',continuation_metadata:{parameter_scope:'inherited_unverified'}});assert.match(html,/继承值/);assert.match(html,/当前实际输入复核/);assert.match(html,/checkpoint 速度尚未检查/);assert.doesNotMatch(html,/<button|参数仍可编辑/);});
});

await __describe("dsh-package-resources", async () => {
const test = __node_test;
const require=createRequire(import.meta.url),builder=createRequire(require.resolve('electron-builder'));
const {FileMatcher,copyFiles}=builder('app-builder-lib/out/fileMatcher.js');
test('configured DSH extra resources survive actual builder copying with nested conflicting dependencies',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-dsh-package-copy-')),source=path.join(root,'source'),destination=path.join(root,'resources');t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dsh='.studio/agent-runtimes/dsh',fixtures={
  'runtime.json':'{"schemaVersion":2,"entry":"bundles/cli.mjs","fixture":"owned offline package copy"}\n',
  'bundles/cli.mjs':'export const officialLauncher=true;\n',
  'bundles/core.mjs':'export const sharedCore=true;\n',
  'node_modules/@deepseek-ai/dsh/package.json':'{"name":"@deepseek-ai/dsh","version":"0.2.2-rc.1"}',
  'node_modules/@deepseek-ai/dsh/lib/bin.js':'export const fixture=true;\n',
  'node_modules/@deepseek-ai/dsh/node_modules/shared/package.json':'{"name":"shared","version":"2.0.0"}',
  'node_modules/shared/package.json':'{"name":"shared","version":"1.0.0"}',
  'node_modules/shared/.metadata/private-entry':'packaged dependency asset\n',
  'node_modules/shared/assets/minimal.wasm':Buffer.from([0,97,115,109,1,0,0,0])
 };
 for(const [name,content]of Object.entries(fixtures)){const file=path.join(source,dsh,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);}
 const manifest=JSON.parse(fs.readFileSync(new URL('../../package.json',import.meta.url),'utf8')),resources=manifest.build.extraResources.filter(value=>value.to==='agent-runtimes/dsh'||value.to.startsWith('agent-runtimes/dsh/'));
 assert(resources.length>0);const matchers=resources.map(value=>new FileMatcher(path.join(source,value.from),path.join(destination,value.to),value=>value,value.filter));await copyFiles(matchers,null,false);
 for(const [name,content]of Object.entries(fixtures)){const actual=fs.readFileSync(path.join(destination,'agent-runtimes/dsh',name));assert.deepEqual(actual,Buffer.from(content),name);}
});
});

await __describe("codex-model-ceiling", async () => {
const test = __node_test;
const model=()=>({slug:'synthetic-model',display_name:'Actual public fixture model',description:'Public fixture metadata',supported_reasoning_levels:[{effort:'low',description:'Low'}],default_reasoning_level:'low',context_window:32768,max_context_window:65536,available_access_programs:{fictional:null},visibility:'list',shell_type:'unified_exec',apply_patch_tool_type:'freeform',experimental_supported_tools:['read_file'],input_modalities:['text','image'],tool_mode:'code_mode_only',model_messages:{instructions_template:'UNGRANTED_AUTOMATIC_INSTRUCTION',persistent_instructions:'UNGRANTED_HISTORY'}});
test('public projection keeps model capability facts and explicitly restricts tool surface',()=>{const m=model(),v=projectModelCatalog({identity:'UNGRANTED_ACCOUNT_IDENTITY',models:[m]},'Public AIMatterLab instructions');for(const key of ['slug','display_name','supported_reasoning_levels','default_reasoning_level','context_window','max_context_window','available_access_programs','input_modalities','visibility'])assert.deepEqual(v.models[0][key],m[key]);for(const [key,value]of Object.entries(NATIVE_CEILING))assert.deepEqual(v.models[0][key],value);assert.equal(JSON.stringify(v).includes('UNGRANTED_'),false);assert.deepEqual(v.models[0].model_messages,{instructions_template:'Public AIMatterLab instructions',persistent_instructions:null});});
for(const change of [v=>v.models.push(model()),v=>v.models[0].unknown_native_reader=true,v=>v.models[0].slug='../bad id',v=>v.models[0].supported_reasoning_levels=null,v=>v.models=[]])test('unknown or ambiguous capability catalog fails closed '+String(change),()=>{const value={models:[model()]};change(value);assert.throws(()=>projectModelCatalog(value,'Public AIMatterLab instructions'));});
test('owned capability snapshot excludes cache identity/body and has a hash guard',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-model-ceiling-'));try{const cachePath=path.join(root,'public-cache.json'),out=path.join(root,'owned');fs.mkdirSync(out);fs.writeFileSync(cachePath,JSON.stringify({identity:'UNGRANTED_ACCOUNT',models:[model()]}));const receipt=prepareModelCeiling(out,'Public AIMatterLab instructions',{cachePath});assertModelCeiling(receipt);assert.equal(fs.readFileSync(receipt.path,'utf8').includes('UNGRANTED_'),false);assert.deepEqual(receipt.models,['synthetic-model']);fs.appendFileSync(receipt.path,' ');assert.throws(()=>assertModelCeiling(receipt),/snapshot changed/);}finally{fs.rmSync(root,{recursive:true,force:true});}});
test('missing catalog does not fall back to native defaults',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-model-ceiling-'));try{assert.throws(()=>prepareModelCeiling(root,'Public',{cachePath:path.join(root,'missing.json')}),/Refresh public Codex model metadata/);}finally{fs.rmSync(root,{recursive:true,force:true});}});
test('unadvertised model cannot reach fallback native tool metadata',()=>{const isolation={catalog:{models:['actual-model']},defaultModel:'actual-model'};assert.equal(verifiedModel(undefined,isolation),'actual-model');assert.equal(verifiedModel('actual-model',isolation),'actual-model');assert.throws(()=>verifiedModel('unadvertised-model',isolation),/verified AIMatterLab capability/);isolation.defaultModel=null;assert.throws(()=>verifiedModel(undefined,isolation),/verified AIMatterLab capability/);});
});
