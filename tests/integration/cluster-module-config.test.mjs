import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import * as clusterReview from '../../frontend/features/cluster/cluster-run-review.ts';
import * as taskFields from '../../contracts/workflows/task-fields.mjs';
import * as runReceipts from '../../contracts/compute/run-operation-receipt.mjs';
import * as runScience from '../../frontend/features/runs/run-scientific-snapshot.mjs';
import * as diagnostics from '../../frontend/features/diagnostics/ui-diagnostics.mjs';
import {requestClusterActionFromSource,requestClusterDetailFromSource,workerObservationEvidence} from '../../backend/main/compute/worker-service-version.mjs';
import {ObservedRead} from '../../frontend/api/observed-read.mjs';
import {clusterLogSetting,clusterModuleReference,verifyClusterInput} from '../../frontend/features/cluster/cluster-run-review.ts';
import {fixtureControlModule,fixtureDisclosure,fixtureStateHooks,fixtureTreeNodes,fixtureTreeText,frontendComponentLoader,loadOperationDiagnostics} from '../helpers/frontend-component-loader.mjs';

const pin='bd719b98f1608e25477c63238c1f42d9a63d3bd1',script='/fixture/bin/gpu-sampling';
const sourceText='potential nep.txt\r\nOPES bias.pt GAScfg.yaml # actual binding\r\nrun 100\r\n';
const configText='# keep 10：字节\r\ncv_size: 1\n cv_log_interval \t: +0010\t # 10\r\ncv_storage_interval: 10';
const next=configText.replace('+0010','25');
const hash=value=>createHash('sha256').update(value).digest('hex');
const asset=(name,text,source='/fixture/shared/'+name)=>({name,source,sha256:hash(text),size:Buffer.byteLength(text),source_kind:'local'});
const main=asset('run.in',sourceText), config=asset('GAScfg.yaml',configText), bias=asset('bias.pt','fixture');
const advice={schema:1,source_pin:pin,run_in:{line:2,sha256:main.sha256},line:3,old:'+0010'};
const patch={kind:'opes_cv_log_interval',name:config.name,sha256:config.sha256,run_in:advice.run_in,line:3,old:'+0010',value:'25'};
const expectedInputs=Object.fromEntries([main,config,bias].map(item=>[item.name,item.source]));
const original={id:'parent',kind:'cluster-run',project_id:'fixture-project',cluster_id:'fixture-cluster',name:'Fixture OPES',
 engine:'gpumd.sampling',command:[script],status:'draft',job_id:null,directory:'/fixture/parent',action_revision:2,script:'# parent',
 cluster:{scheduler:'slurm',version:1,environment:{executables:{'gpu-sampling':script},native_input_parsers:{'gpu-sampling':{
  package:'gpu-sampling',executable:script,revision:pin}}}},resources:{gpus:1,queue:'fixture'},max_seconds:30,
 snapshots:[main,bias,config],inputs:expectedInputs,local_inputs:expectedInputs,parameters:{mode:'opes',steps:100},
 scientific_validation:{status:'not_run'}};
const childConfig={...asset(config.name,next,'/fixture/child/simulation/GAScfg.yaml'),native_revision:{parent_run_id:original.id,
 parent_sha256:config.sha256,origin:{source:config.source,size:config.size,sha256:config.sha256}}};
const child={...original,id:'child',directory:'/fixture/child',revision_of:original.id,action_revision:0,script:'# child',snapshots:[main,bias,childConfig]};
const receipt=(row,file,text,module_config_revision)=>({run_id:row.id,action_revision:row.action_revision,name:file.name,sha256:file.sha256,
 size:file.size,preview_available:true,editable:false,text,module_config_revision});
const readData={run_id:original.id,name:config.name};

function workerFixture(handler,health={}){
 const calls=[];
 const worker={identity:{distribution:'fixture',root:'/fixture'},connectionTarget:{port:8790},connectionEpoch:1,
  connection:{health:{root:'/fixture',...health}},request:async(method,route,data)=>{
   calls.push({method,route,data});return handler(method,route,data);
  }};
 const {sourceId}=workerObservationEvidence(worker);
 return {worker,sourceId,calls};
}

test('OPES attachment advice is independent of schema 2; old workers still return the immutable preview',async()=>{
 const read=receipt(original,config,configText,advice);
 const {worker,sourceId,calls}=workerFixture((_method,route)=>route==='/api/cluster/input'?read:child,{cluster_input_revision_schema:2});
 const preview=(data=readData,id=sourceId)=>requestClusterDetailFromSource(worker,'POST','/api/cluster/input',data,id);
 const revise=(changes,id=sourceId)=>requestClusterActionFromSource(worker,'POST','/api/cluster/revise',{run_id:original.id,expected_revision:2,changes},id);
 for(const capability of [undefined,0,2,true]){
  worker.connection.health.cluster_module_config_revision_schema=capability;
  const view=await preview();
  assert.equal(view.module_config_revision,undefined);
  assert.deepEqual(await verifyClusterInput(original,config,view),{status:'ready',text:configText});
  await assert.rejects(revise({input_patch:patch,idempotency_key:'once'}),/cluster_native_revision_unsupported/);
 }
 await revise({name:'regular revision unaffected'});
 worker.connection.health.cluster_module_config_revision_schema=1;
 delete worker.connection.health.cluster_input_revision_schema;
 assert.deepEqual((await preview()).module_config_revision,advice);
 await assert.rejects(revise({input_patch:patch,idempotency_key:'once',inputs:{}}),/cluster_native_revision_unsupported/);
 assert.equal((await preview({...readData,name:'run.in'})).module_config_revision,undefined);
 await assert.rejects(preview({...readData,path:'/other/path'}),/Invalid scoped/);
 await assert.rejects(revise({input_patch:patch,idempotency_key:'once'},'b'.repeat(64)),/cluster_source_changed/);
 await revise({input_patch:patch,idempotency_key:'once'});
 assert.equal(calls.filter(call=>call.route==='/api/cluster/revise').length,2);
});

test('only the pinned unique OPES reference and unique positive integer can be located',()=>{
 assert.deepEqual(clusterModuleReference(original,sourceText),{name:config.name,line:2});
 assert.equal(clusterModuleReference({...original,cluster:{environment:{}}},sourceText),undefined);
 assert.equal(clusterModuleReference({...original,command:[script,'--other']},sourceText),undefined);
 assert.equal(clusterModuleReference(original,'# '+sourceText.replaceAll('\r\n','\r\n# ')),undefined);
 assert.equal(clusterModuleReference(original,sourceText+'OPES bias.pt GAScfg.yaml\nrun 3').reason,'ambiguous');
 assert.equal(clusterModuleReference(original,sourceText.replace('GAScfg.yaml','../GAScfg.yaml')).reason,'unrecognized');
 assert.equal(clusterModuleReference(original,sourceText.replace('GAScfg.yaml','other.yaml')).reason,'unsupported');
 const {line,old,start,end}=clusterLogSetting(configText);
 assert.equal(line,3);assert.equal(old,'+0010');assert.equal(configText.slice(start,end),old);
 assert.equal(configText.slice(0,start)+'25'+configText.slice(end),next);
 assert.deepEqual(clusterLogSetting(configText+'\n cv_log_interval: 1'),{reason:'ambiguous'});
 assert.deepEqual(clusterLogSetting('cv_log_interval: 1.5 # not an integer'),{reason:'unrecognized'});
 assert.deepEqual(clusterLogSetting('# cv_log_interval: 1'),{reason:'unbound'});
});

// Exercise the real ClusterRunPage callbacks and original-source main adapter.
// Stub scheduling and host UI controls in-process; no server/executable is used.
function pageFixture({moduleCapability=1,parent=original,readChildText=next}={}){
 const hooks=[],effects=[],errors=[],props={id:parent.id,onError:error=>errors.push(error),onAgent:()=>{}};
 let tree,cursor=0,dirty=true;
 const {worker,sourceId,calls}=workerFixture((_method,route,data)=>{
  const row=data.run_id===child.id?child:parent;
  if(route==='/api/cluster/observation')return structuredClone(row);
  if(route==='/api/cluster/revise'){
   assert.equal(data.run_id,parent.id);assert.equal(data.expected_revision,parent.action_revision);
   assert.deepEqual(Object.keys(data.changes).sort(),['idempotency_key','input_patch']);
   assert.deepEqual(data.changes.input_patch,patch);
   return structuredClone(child);
  }
  if(route==='/api/cluster/input'){
   const file=row.snapshots.find(item=>item.name===data.name);
   assert(file);
   if(data.name==='run.in')return receipt(row,file,sourceText);
   assert.equal(data.name,config.name);
   return row.id===child.id?receipt(row,file,readChildText,{...advice,old:'25'}):receipt(row,file,configText,advice);
  }
  assert.fail('Unexpected fixture route '+route);
 },{cluster_input_revision_schema:2,cluster_module_config_revision_schema:moduleCapability});
 props.sourceId=sourceId;
 const api=(m,r,data,_scope,expected)=>requestClusterDetailFromSource(worker,m,r,data,expected);
 const send=(m,r,data,scope,expected)=>r==='/api/cluster/revise'?requestClusterActionFromSource(worker,m,r,data,expected):api(m,r,data,scope,expected);
 const emit=()=>{dirty=true;};
 class OneObservation extends ObservedRead{
  constructor(read,publish,opts){super(read,publish,{...opts,schedule:()=>0,unschedule:()=>{}});}
 }
 const load=frontendComponentLoader({
  react:{...fixtureStateHooks(hooks,()=>cursor++,emit),useEffect:(fn,deps)=>{
   const i=cursor++,prior=hooks[i];
   if(!prior||deps.some((dep,k)=>dep!==prior.deps[k])){
    const entry={deps,cleanup:prior?.cleanup};hooks[i]=entry;
    effects.push(()=>{prior?.cleanup?.();entry.cleanup=fn();});
   }
  }},
  'react/jsx-runtime':{Fragment:'fragment',jsx:(type,props)=>type===fixtureDisclosure?type(props):{type,props},jsxs:(type,props)=>type===fixtureDisclosure?type(props):{type,props}},
  '../../api/worker':{api:send},'../../api/observed-read.mjs':{ObservedRead:OneObservation},
  '../../api/operation-diagnostics':loadOperationDiagnostics(),
  '../../../contracts/compute/run-operation-receipt.mjs':runReceipts,
  '../../../contracts/workflows/task-fields.mjs':taskFields,
  '../runs/run-scientific-snapshot.mjs':runScience,'./cluster-run-review':clusterReview,
  '../diagnostics/ui-diagnostics.mjs':diagnostics,
  '../../ui/ConfirmDialog':{useConfirm:()=>()=>assert.fail('Never confirm submission in this fixture')},
  '../../ui/i18n':{t:value=>value,getLanguage:()=> 'en',languageText:(en,zh,value)=>en?value:zh},
  ...Object.fromEntries(['Button','ActionBar','StatusBadge','Notice','States'].map(name=>['../../ui/'+name,fixtureControlModule('/'+name)])),
  '../../ui/Disclosure':{default:fixtureDisclosure},
  '../../ui/ScientificParameterEditor':{ScientificParameterEditor:'ScientificParameterEditor',nativeParameterStatus:value=>value,scientificBlockedFields:()=>new Set()},
  '../conversations/EvidenceSelection':{EvidenceSelection:'EvidenceSelection'},
  './ClusterResults':{default:'ClusterResults'},'../runs/RunOrigin':{default:'RunOrigin'},'../runs/RunTrackingNotice':{default:'RunTrackingNotice'},
 });
 const Page=load(fileURLToPath(new URL('../../frontend/features/cluster/ClusterRunPage.tsx',import.meta.url))).default;
 const nodes=()=>{
  const whole=fixtureTreeNodes(tree);
  return [...whole,...fixtureTreeNodes(whole.find(node=>node.type==='ScientificParameterEditor')?.props.nativeStatus)];
 };
 const byId=id=>nodes().find(node=>node.props?.['data-testid']===id);
 return {calls,errors,byId,input:()=>nodes().find(node=>node.type==='input'&&node.props['aria-label']==='New value · cv_log_interval'),
  button:label=>nodes().find(node=>node.type==='button'&&fixtureTreeText(node)===label),
  async flush(until){
   const limit=until?60:30;
   for(let i=0;i<limit;i++){
    if(dirty){dirty=false;cursor=0;tree=Page(props);while(effects.length)effects.shift()();}
    if(until&&until())return;
    await new Promise(resolve=>!until||i<20?setImmediate(resolve):setTimeout(resolve,5));
   }
  },
  dispose(){for(const entry of hooks)entry?.cleanup?.();},
 };
}

test('cluster review opens the actual OPES config, stages one slot and verifies child bytes without submitting',async t=>{
 const page=pageFixture();t.after(()=>page.dispose());
 await page.flush(()=>page.byId('cluster-module-config-source'));
 assert.match(fixtureTreeText(page.byId('cluster-module-config')),/run\.in:2.*shared\/GAScfg\.yaml/);
 assert.equal(page.input(),undefined);
 page.byId('cluster-module-config-source').props.onClick();await page.flush(()=>page.input());
 assert.match(fixtureTreeText(page.byId('cluster-module-config')),/OPES evaluation steps.*GAScfg\.yaml:3/);
 assert.equal(page.input().props.placeholder,'+0010');
 page.input().props.onChange({currentTarget:{value:'0'}});await page.flush(()=>page.input()?.props.value==='0');
 assert.equal(page.byId('cluster-module-config-stage').props.disabled,true);
 page.input().props.onChange({currentTarget:{value:'25'}});await page.flush(()=>page.input()?.props.value==='25');
 assert.equal(page.button('审阅完成，提交到集群').props.disabled,true);
 page.byId('cluster-module-config-stage').props.onClick();await page.flush(()=>page.byId('cluster-native-staged'));
 assert(page.byId('cluster-native-staged'));
 assert(!page.calls.some(call=>call.route==='/api/cluster/revise'));
 page.button('保存修订并预览脚本').props.onClick();await page.flush(()=>page.byId('cluster-native-readback'));
 assert.match(fixtureTreeText(page.byId('cluster-native-readback')),new RegExp(childConfig.sha256));
 assert.match(fixtureTreeText(page.byId('cluster-module-config')),/25.*OPES evaluation steps/);
 assert.deepEqual(page.calls.filter(call=>call.route==='/api/cluster/input').map(call=>[call.data.run_id,call.data.name]),
  [['parent','run.in'],['parent','GAScfg.yaml'],['child','run.in'],['child','GAScfg.yaml']]);
 assert.equal(page.calls.filter(call=>call.route==='/api/cluster/revise').length,1);
 assert(!page.calls.some(call=>call.route==='/api/cluster/submit'));
 assert.deepEqual(page.errors,[]);
});

test('schema 2 alone only displays the log cadence and an unconfirmed readback cannot report saved',async t=>{
 const old=pageFixture({moduleCapability:0}),corrupt=pageFixture({readChildText:next.replace('\r\n','\n')});
 t.after(()=>{old.dispose();corrupt.dispose();});
 await old.flush(()=>old.byId('cluster-module-config-source'));old.byId('cluster-module-config-source').props.onClick();await old.flush(()=>/OPES evaluation steps.*unsupported/s.test(fixtureTreeText(old.byId('cluster-module-config'))));
 assert.match(fixtureTreeText(old.byId('cluster-module-config')),/OPES evaluation steps.*unsupported/s);
 assert.equal(old.input(),undefined);
 await corrupt.flush(()=>corrupt.byId('cluster-module-config-source'));corrupt.byId('cluster-module-config-source').props.onClick();await corrupt.flush(()=>corrupt.input());
 corrupt.input().props.onChange({currentTarget:{value:'25'}});await corrupt.flush(()=>corrupt.input()?.props.value==='25');
 corrupt.byId('cluster-module-config-stage').props.onClick();await corrupt.flush(()=>corrupt.byId('cluster-native-staged'));
 corrupt.button('保存修订并预览脚本').props.onClick();await corrupt.flush(()=>corrupt.errors.length>=1);
 assert.equal(corrupt.byId('cluster-native-readback'),undefined);
 assert.equal(corrupt.calls.filter(call=>call.route==='/api/cluster/revise').length,1);
 assert.equal(corrupt.errors.length,1);
 assert(!corrupt.calls.some(call=>call.route==='/api/cluster/submit'));
});
