import {fixtureTreeNodes as flatten} from '../helpers/frontend-component-loader.mjs';
import {agentTaskPage,agentTaskPageProps,workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';
import {workflowTask} from '../fixtures/frontend-workflow-experience.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as eligibilityModuleOwner0 from "../../frontend/features/workflows/local-build-review-eligibility.mjs";
import * as eligibilityModuleOwner1 from "../../contracts/workflows/local-review-eligibility.mjs";
const eligibilityModule={...eligibilityModuleOwner0,...eligibilityModuleOwner1};

const {localBuildReviewEligibility:eligibility,localReviewUnsupportedCode,localReviewErrorMessage}=eligibilityModule;
const engines=['bias.validate','gpumd.sampling'];

test('explicit OPES blocks each local-review engine before missing graph; selections stay intact',()=>{
 for(const engine of engines)for(const graph of [undefined,'metad','opes']){
  const parameters={engine,mode:'opes',bias_file:'original.pt',manifest_file:'original.json',kernel_capacity:128},before=structuredClone(parameters);
  const result=eligibility(engine,graph,parameters);assert.equal(result.allowed,false);assert.match(result.reason,/OPES.*人工核对/);assert.equal(localReviewUnsupportedCode(engine,parameters),'LOCAL_REVIEW_UNSUPPORTED_OPES');assert.deepEqual(parameters,before);
 }
});
test('build metad/cvonly remain candidates; unread or stale owner mode stays closed',()=>{
 for(const mode of ['metad','cvonly'])assert.deepEqual(eligibility('pygas.build',mode,{mode:'opes'}),{allowed:true,reason:null});assert.match(eligibility('pygas.build','opes').reason,/OPES.*人工核对/);
 for(const mode of [undefined,null,'','OPES','future'])assert.equal(eligibility('pygas.build',mode).allowed,false);
});
test('consumer mode and saved graph differ: Metad/WT/static use metad graph, cvonly and unknown remain closed',()=>{
 for(const engine of engines)for(const mode of ['metad','wtmetad','static']){
  assert.deepEqual(eligibility(engine,'metad',{mode}),{allowed:true,reason:null});
  for(const saved of [undefined,null,'cvonly','future'])assert.equal(eligibility(engine,saved,{mode}).allowed,false);
 }
 for(const engine of engines)for(const mode of [undefined,'','future','cvonly'])assert.equal(eligibility(engine,'metad',{mode}).allowed,false);
});
test('selected manifest/kernel consumer contracts stay closed, without reinterpreting build options',()=>{
 for(const engine of engines)for(const selection of [{manifest_file:'explicit.json'},{kernel_capacity:32}])assert.match(eligibility(engine,'metad',{mode:'wtmetad',...selection}).reason,/manifest.*kernel/);
 assert.equal(eligibility('pygas.build','metad',{manifest_file:'build-output.json'}).allowed,true);
});
test('only exact known messages/envelopes map; unrelated errors keep existing diagnostics',()=>{
 for(const key of ['LOCAL_REVIEW_UNSUPPORTED_OPES','LOCAL_REVIEW_UNSUPPORTED_CONSUMER_CONTRACT','Save and complete the actual current canonical pair']){
  const plain=localReviewErrorMessage(Error(key));assert.notEqual(plain,key);
  for(const channel of ['inspect','read','confirm'])assert.equal(localReviewErrorMessage(Error(`Error invoking remote method 'studio:task.localReview.${channel}': Error: ${key}`)),plain);
 }
 for(const raw of ['owner changed','prefix LOCAL_REVIEW_UNSUPPORTED_OPES',"Error invoking remote method 'other': Error: LOCAL_REVIEW_UNSUPPORTED_OPES",'LOCAL_REVIEW_UNSUPPORTED_OPES\nextra'])assert.equal(localReviewErrorMessage(Error(raw)),raw);
});

// The page reads status for each connected scope; distinguish that expected
// passive read from the explicit Agent action and any unexpected IPC.
function harness(file,{task,language='zh-CN',api}={}){
 const calls=[],reviews=[],statusReads=[];let current=task;
 const env=workflowExperienceEnvironment(async(method,data)=>{
  if(method==='task.localReview.status'&&current&&data?.taskId===current.id){
   const {id:taskId,provider,threadId,parameterRevision}=current;
   statusReads.push({taskId,provider,threadId,parameterRevision});
   return {taskId,provider,threadId,parameterRevision,status:'not_run',authority:null,scope:'local',fileCheck:'not_run'};
  }
  calls.push({method,data});
  if(method==='task.read'&&current&&data?.id===current.id)return structuredClone(current);
  throw Error('Unexpected component IPC '+method);
 });
 env.messages.setLanguage(language);
 const h=file==='AgentTaskPage.tsx'
  ?env.mount(agentTaskPage,agentTaskPageProps(task,{onReview:value=>reviews.push(value)}))
  :env.mount('frontend/features/workflows/LocalInputReview.tsx',{taskId:'same',workerReady:true,api,onConfirmed:async()=>{},onClose(){},onShowGraph(){}},'LocalInputReview');
 return {...h,calls,reviews,statusReads,all:h.nodes,changeTask(value){current=value;h.props({task:value});}};
}
function task(engine='gpumd.sampling',mode='opes',withGraph=false){
 const {customCv,composition,...owned}=workflowTask('original-task');
 return {...owned,threadId:'original-thread',name:'Original OPES',parameterRevision:7,
  parameters:{engine,mode,files:['original.pt','model.xyz']},review:{status:'not_run'},
  ...(withGraph?{composition:{...composition,graphPath:owned.authoring.inputRoot+'/workflow.json'}}:{})};
}
const byId=id=>node=>node.props?.['data-testid']===id;
const isComposer=node=>node.type?.name==='PygasTaskComposer',isLocalReview=node=>node.type?.name==='LocalInputReview';
function graph(h,mode='metad'){h.find(isComposer).props.onStateChange({loading:false,dirty:false,saving:false,error:false,renderBlocked:false,savedGraphMode:mode});}
for(const engine of engines)test('actual '+engine+' OPES page omits unsupported local action and explicitly offers Agent review',{timeout:3000},async()=>{
 const original=task(engine),before=structuredClone(original),h=harness('AgentTaskPage.tsx',{task:original});await h.flush();
 assert(!h.all().some(byId('open-local-review')));assert.match(h.text(h.find(byId('local-review-ineligible'))),/OPES.*人工核对/);
 assert(!h.all().some(isLocalReview));assert.deepEqual(h.calls,[]);assert.deepEqual(h.statusReads,[{taskId:original.id,provider:original.provider,threadId:original.threadId,parameterRevision:7}]);assert.deepEqual(original,before);
 const review=h.find(byId('review-workflow'));assert.equal(h.text(review),'让 Agent 复核');assert.equal(review.props.disabled,false);assert.equal(h.reviews.length,0);
 review.props.onClick();review.props.onClick();await h.flush();assert.deepEqual(h.calls.map(call=>call.method),['task.read']);assert.equal(h.reviews[0].id,original.id);h.unmount();
});
test('actual page supported mode opens; mode/owner change cannot keep prior Inspect mounted',{timeout:3000},async()=>{
 const original=task('gpumd.sampling','wtmetad',true),h=harness('AgentTaskPage.tsx',{task:original});await h.flush();assert(!h.all().some(byId('open-local-review')));
 graph(h);await h.flush();const local=h.find(byId('open-local-review'));assert.equal(local.props.disabled,false);assert.equal(h.text(local),'人工核对输入（不发给模型）');
 const area=h.find(byId('workflow-review-entry'));assert.equal(Boolean(area.props.open),false);assert(flatten(area).some(byId('review-workflow')));assert(flatten(area).some(byId('open-local-review')));
 local.props.onClick();await h.flush();assert(h.all().some(isLocalReview));assert.deepEqual(h.reviews,[]);
 h.changeTask({...original,parameterRevision:8,parameters:{...original.parameters,mode:'opes'}});assert(!h.all().some(isLocalReview));assert(!h.all().some(byId('open-local-review')));await h.flush();
 h.changeTask({...original,id:'different-owner',threadId:'different-thread'});assert(!h.all().some(isLocalReview));assert(!h.all().some(byId('open-local-review')));await h.flush();
 assert.deepEqual(h.statusReads.map(({taskId,threadId,parameterRevision})=>[taskId,threadId,parameterRevision]),[[original.id,original.threadId,7],[original.id,original.threadId,8],['different-owner','different-thread',7]]);
 assert.deepEqual(h.calls,[]);h.unmount();
});
for(const language of ['zh-CN','en'])test('actual LocalInputReview maps wrapped unsupported and canonical-pair failure in '+language,{timeout:3000},async()=>{
 for(const reason of ['LOCAL_REVIEW_UNSUPPORTED_OPES','Save and complete the actual current canonical pair']){
  let calls=0;const h=harness('LocalInputReview.tsx',{language,api:{inspect:async()=>{calls++;throw Error(`Error invoking remote method 'studio:task.localReview.inspect': Error: ${reason}`);}}});await h.flush();assert.equal(calls,0);await h.find(byId('local-review-inspect')).props.onClick();await h.flush();const message=h.find(node=>node.props?.retained).props.title;assert.doesNotMatch(message,/invoking remote method|LOCAL_REVIEW_/);assert.match(message,language==='en'?reason.includes('OPES')?/Local review.*OPES/:/Metad graph.*build artifact/:reason.includes('OPES')?/OPES.*人工核对/:/Metad.*构建产物/);assert.equal(calls,1);assert(!h.all().some(byId('local-review-confirm')));h.unmount();
 }
});

const aliasParameters=(path,value,base={})=>{const result=structuredClone(base),parts=path.split('.');let node=result;for(const part of parts.slice(0,-1))node=node[part]??(node[part]={});node[parts.at(-1)]=value;return result;};
for(const engine of engines)test(engine+' uses actual mode aliases, keeps absent-value semantics and fails conflicts closed',()=>{
 for(const path of ['bias.mode','sampling.mode']){
  for(const mode of ['metad','wtmetad','static']){
   const p=aliasParameters(path,mode,{mode:'',bias_file:'original.pt'}),before=structuredClone(p);assert.equal(eligibility(engine,'metad',p).allowed,true);assert.deepEqual(p,before);
  }
  const p=aliasParameters(path,'opes'),before=structuredClone(p);assert.match(eligibility(engine,undefined,p).reason,/OPES.*人工核对/);assert.equal(localReviewUnsupportedCode(engine,p),'LOCAL_REVIEW_UNSUPPORTED_OPES');assert.deepEqual(p,before);
 }
 for(const p of [{mode:'wtmetad',bias:{mode:'opes'}},{bias:{mode:'metad'},sampling:{mode:'wtmetad'}},{mode:'static',sampling:{mode:'wtmetad'}},{mode:'wtmetad',kernel_capacity:0,bias:{kernel_capacity:16}}]){
  const before=structuredClone(p);assert.equal(localReviewUnsupportedCode(engine,p),'LOCAL_REVIEW_PARAMETER_CONFLICT');assert.match(eligibility(engine,undefined,p).reason,/冲突/);assert.deepEqual(p,before);
 }
 assert.equal(eligibility(engine,'metad',{mode:'wtmetad',bias:{mode:'wtmetad'},sampling:{mode:'wtmetad'}}).allowed,true);
 for(const mode of [undefined,null,'',0,false,[],{},'future','OPES','bias','cvonly'])for(const path of ['mode','bias.mode','sampling.mode']){
  const p=aliasParameters(path,mode);assert.equal(eligibility(engine,'metad',p).allowed,false);assert.equal(localReviewUnsupportedCode(engine,p),'LOCAL_REVIEW_UNSUPPORTED_CONSUMER_MODE');
 }
});
for(const engine of engines)test(engine+' nested explicit manifest/kernel including zero/invalid values never opens review',()=>{
 for(const path of ['bias.manifest_file','bias.kernel_capacity'])for(const value of ['explicit.json',0,false,[],{},16]){
  const p=aliasParameters(path,value,{mode:'wtmetad'}),before=structuredClone(p);assert.equal(localReviewUnsupportedCode(engine,p),'LOCAL_REVIEW_UNSUPPORTED_CONSUMER_CONTRACT');assert.equal(eligibility(engine,'metad',p).allowed,false);assert.deepEqual(p,before);
 }
 for(const value of [undefined,null,''])assert.equal(eligibility(engine,'metad',{mode:'wtmetad',bias:{manifest_file:value,kernel_capacity:value}}).allowed,true);
});
for(const engine of engines)test('actual '+engine+' page handles alias OPES/conflicts/empty modes without IPC, even with old graph callback',{timeout:3000},async()=>{
 const original=task(engine,'wtmetad',true),h=harness('AgentTaskPage.tsx',{task:original});await h.flush();graph(h);await h.flush();const oldCallback=h.find(isComposer).props.onStateChange;h.find(byId('open-local-review')).props.onClick();await h.flush();assert(h.all().some(isLocalReview));
 for(const [patch,reason]of [[{bias:{mode:'opes'}},/OPES/],[{sampling:{mode:'opes'}},/OPES/],[{mode:'wtmetad',bias:{mode:'opes'}},/冲突/],[{mode:'wtmetad',bias:{manifest_file:'original.json'}},/manifest/],[{mode:'wtmetad',bias:{kernel_capacity:0}},/kernel/],[{bias:{mode:''}},/消费模式/],[{sampling:{mode:'future'}},/消费模式/]]){
  const current={...original,parameterRevision:8,parameters:{engine,files:original.parameters.files,...patch}},before=structuredClone(current);h.changeTask(current);assert(!h.all().some(byId('open-local-review')));assert(!h.all().some(isLocalReview));oldCallback({loading:false,dirty:false,saving:false,error:false,renderBlocked:false,savedGraphMode:'metad'});await h.flush();assert(!h.all().some(byId('open-local-review')));assert.match(h.text(h.find(byId('local-review-ineligible'))),reason);assert(!h.all().some(isLocalReview));assert.deepEqual(current,before);
 }
 h.changeTask({...original,id:'new-owner',threadId:'new-thread',parameters:{engine,bias:{mode:'opes'},files:original.parameters.files}});oldCallback({loading:false,dirty:false,saving:false,error:false,renderBlocked:false,savedGraphMode:'metad'});await h.flush();assert(!h.all().some(byId('open-local-review')));assert(!h.all().some(isLocalReview));
 assert.deepEqual(h.statusReads.map(({taskId,parameterRevision})=>[taskId,parameterRevision]),[[original.id,7],[original.id,8],['new-owner',7]]);
 assert.deepEqual(h.calls,[]);h.unmount();
});
for(const language of ['zh-CN','en'])test('actual alias-conflict error is localized in '+language,{timeout:3000},async()=>{
 const h=harness('LocalInputReview.tsx',{language,api:{inspect:async()=>{throw Error("Error invoking remote method 'studio:task.localReview.inspect': Error: LOCAL_REVIEW_PARAMETER_CONFLICT");}}});await h.flush();await h.find(byId('local-review-inspect')).props.onClick();await h.flush();const message=h.find(node=>node.props?.retained).props.title;assert.match(message,language==='en'?/conflicting alias values/:/冲突.*别名/);assert.doesNotMatch(message,/invoking remote method|LOCAL_REVIEW_/);h.unmount();
});
