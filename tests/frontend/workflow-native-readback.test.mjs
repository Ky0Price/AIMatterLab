import test from 'node:test';
import assert from 'node:assert/strict';
import {frontendComponentLoader,deferred} from '../helpers/frontend-component-loader.mjs';

const taskId='owned-task',stepId='scan',bindingKey='operand-2',original='/original/scan/run.in',copy='/authorized/copy/run.in';
const source=(path,etag)=>({path,id:path+etag,etag,sha256:etag,name:'run.in',text:'run 10\n',size:7});
const receipt=(parameterRevision,path=original,etag='digest-1',status='ready')=>({taskId,stepId,parameterRevision,status,source:status==='ready'?source(path,etag):null,
 projection:{supported:true,sections:[{id:'simul',rows:[{id:'run-steps',status:'known',edit:{key:bindingKey,syntax:'positive-integer'}}]}],nativeDetails:[],details:[],stages:[]},readOnlyReason:null});
const ack={...receipt(2,copy,'digest-2'),status:'saved',scientificValidation:'not_run'};
function harness(){
 let owner='owner-A',revision=1,serviceReceipt=receipt(1),apiSave=async()=>ack,locks=0;
 let cursor=0,value,changed=true,queued=[];
 const slots=[],writes=[],reads=[],notifications=[];
 const equal=(a,b)=>a?.length===b?.length&&a?.every((item,i)=>Object.is(item,b[i]));
 const React={
  useState(initial){const index=cursor++;const slot=slots[index]??={value:typeof initial==='function'?initial():initial};return [slot.value,next=>{const update=typeof next==='function'?next(slot.value):next;if(!Object.is(slot.value,update)){slot.value=update;changed=true;}}];},
  useRef(initial){return slots[cursor++]??={current:initial};},
  useCallback(fn,deps){const index=cursor++;if(!equal(slots[index]?.deps,deps))slots[index]={fn,deps};return slots[index].fn;},
  useEffect(fn,deps){const index=cursor++;if(equal(slots[index]?.deps,deps))return;const previous=slots[index],slot={deps};slots[index]=slot;queued.push(()=>{previous?.cleanup?.();slot.cleanup=fn();});},
 };
 const nativeParameters={read:async request=>{reads.push([owner,request]);return structuredClone(serviceReceipt);},save:async request=>{writes.push([owner,request]);return apiSave();}};
 const load=frontendComponentLoader({react:React,'../../api/task-client':{taskApi:{nativeParameters}}});
 const {useWorkflowNativeParameters}=load('frontend/features/workflows/useWorkflowNativeParameters.ts');
 const render=()=>{cursor=0;changed=false;value=useWorkflowNativeParameters({taskId,owner,scope:owner+':'+revision,revision,steps:[stepId],active:true,canSave:true,
  readDraft:async()=>({id:taskId,parameterRevision:serviceReceipt.parameterRevision}),
  onReadback:task=>{notifications.push([owner,task.parameterRevision]);revision=task.parameterRevision;changed=true;},
  lock:()=>{if(locks)return false;locks++;return true;},unlock:()=>{locks--;} });};
 async function settle(){
  for(let i=0;i<30;i++){
   if(changed)render();const effects=queued;queued=[];for(const effect of effects)effect();
   await new Promise(resolve=>setImmediate(resolve));if(!changed&&!queued.length)return;
  }
  assert.fail('Hook did not settle');
 }
 return {settle,reads,writes,notifications,locks:()=>locks,value:()=>value,
  source(next){serviceReceipt=next;},onSave(fn){apiSave=fn;},switch(next,rev){owner=next;revision=rev;changed=true;},
  async enter(){value.onInput(stepId,bindingKey,'14');await settle();assert.equal(value.input(stepId,bindingKey),'14');},
  save:()=>value.onSave(stepId,bindingKey,'14'),recheck:()=>value.recheck(),
 };
}

for(const [name,after,expected,pending] of [
 ['exact acknowledged source',receipt(2,copy,'digest-2'),'saved',false],
 ['later revision still contains the acknowledged source',receipt(3,copy,'digest-2'),'saved',false],
 ['later revision now binds a different source',receipt(3,'/newer/other/run.in','new-digest'),'superseded',false],
 ['same revision returns the wrong source',receipt(2,'/bad/wrong/run.in','wrong-digest'),'readback_mismatch',true],
 ['later revision with an unreadable source',receipt(3,copy,'digest-2','offline'),'acknowledged_unread',true],
 ])test('native readback: '+name,async()=>{
  const h=harness();await h.settle();await h.enter();h.onSave(async()=>{h.source(after);return ack;});
  await h.save();await h.settle();assert.equal(h.value().outcome(stepId),expected);assert.equal(h.value().unconfirmed,pending);
  assert.equal(h.writes.length,1);assert.equal(h.locks(),0);
  assert.deepEqual(h.writes[0][1],{taskId,stepId,parameterRevision:1,sourceId:original+'digest-1',etag:'digest-1',bindingKey,value:'14'});
  if(pending){
   assert.deepEqual(h.notifications,[]);h.source(receipt(after.parameterRevision,copy,'digest-2'));
   await h.recheck();await h.settle();assert.equal(h.value().outcome(stepId),'saved');assert.equal(h.value().unconfirmed,false);
  }
  assert.equal(h.writes.length,1);assert.deepEqual(h.notifications,[['owner-A',after.parameterRevision]]);
 });

test('lost ack never reports saved, and unreadable readback cannot unlock it',async()=>{
 const h=harness();await h.settle();await h.enter();h.onSave(async()=>{h.source(receipt(1,original,'digest-1','offline'));throw Error('ack was lost');});
 await h.save();await h.settle();assert.equal(h.value().unconfirmed,true);assert.equal(h.value().outcome(stepId),'uncertain');assert.equal(h.writes.length,1);
 h.source(receipt(1));await h.recheck();await h.settle();assert.equal(h.value().unconfirmed,false);assert.equal(h.value().outcome(stepId),'checked');
 assert.equal(h.writes.length,1);assert.deepEqual(h.notifications,[['owner-A',1]]);
});

test('source and pending state cannot leak to another owner; returning rechecks the original saved source',async()=>{
 const h=harness(),delay=deferred();await h.settle();await h.enter();h.onSave(()=>delay.promise);
 const save=h.save();await h.settle();assert.equal(h.value().busy,true);
 h.switch('owner-B',1);h.source(receipt(1,'/other-owner/scan/run.in'));await h.settle();
 assert.equal(h.value().input(stepId,bindingKey),undefined);assert.equal(h.value().outcome(stepId),undefined);
 assert.equal(h.value().unconfirmed,false);assert.equal(h.value().observe(stepId)?.receipt?.source?.path,'/other-owner/scan/run.in');
 delay.resolve(ack);await save;await h.settle();
 assert.equal(h.value().outcome(stepId),undefined);assert.deepEqual(h.notifications,[]);assert.equal(h.locks(),0);
 h.switch('owner-A',1);await h.settle();assert.equal(h.value().unconfirmed,true);assert.equal(h.value().observe(stepId),undefined);
 h.source(receipt(2,copy,'digest-2'));await h.recheck();await h.settle();
 assert.deepEqual(h.notifications,[['owner-A',2]]);assert.equal(h.value().outcome(stepId),'saved');assert.equal(h.writes.length,1);
});
