/** Keep only identity and evidence digests for the exact adapter dispatch. */
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash,randomUUID} from 'node:crypto';

const dispatchScope=new AsyncLocalStorage();
const kind='scientific-turn-input',turnKind='scientific-turn-input-by-turn';
const key=(...parts)=>JSON.stringify(parts);
const pendingKind=(provider,threadId)=>kind+'-unlinked:'+digest(key(provider,threadId));
const ownerKind=(provider,threadId)=>kind+'-owner:'+digest(key(provider,threadId));
const nativeId=value=>typeof value==='string'&&value.length>0&&value.length<=240&&!/[\x00-\x1f]/.test(value)?value:null;
const digest=value=>createHash('sha256').update(value).digest('hex');
const reference=value=>typeof value==='string'&&value.length<=200&&/^[\w.:@+-]+$/.test(value)?value:null;
export const manifestRequestId=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)?value:randomUUID();
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:null;
const n=value=>Number.isSafeInteger(value)&&value>=0?value:null;
const storedId=(provider,threadId,attemptId)=>key(provider,threadId,attemptId);

export function readTurnInputManifest(catalog,{provider,threadId,turnId}){
 const entry=catalog.get(turnKind,key(provider,threadId,turnId));
 if(!entry||entry.turnId!==turnId||entry.threadId!==threadId||entry.provider!==provider)return null;
 const row=catalog.get(kind,storedId(provider,threadId,entry.attemptId));
 return row?.turnId===turnId&&row.provider===provider&&row.threadId===threadId?row:null;
}
export function turnInputHistory(catalog,owner,request){
 const {provider,threadId}=owner;
 if(Object.hasOwn(request,'attemptId')){
  if(!reference(request.attemptId)||Object.keys(request).length!==2)throw Error('Invalid input-manifest request');
  const row=catalog.get(kind,storedId(provider,threadId,request.attemptId));
  return row?.provider===provider&&row.threadId===threadId&&row.attemptId===request.attemptId?row:null;
 }
 if(Object.keys(request).some(field=>!['conversationId','turnIds','unlinked'].includes(field))||!Array.isArray(request.turnIds)||request.turnIds.length>64||request.turnIds.some(id=>!nativeId(id))||typeof request.unlinked!=='boolean')throw Error('Invalid input-manifest index');
 const entries=request.turnIds.map(id=>catalog.get(turnKind,key(provider,threadId,id))).filter(entry=>entry?.provider===provider&&entry.threadId===threadId);
 const unlinked=request.unlinked?unlinkedTurnInputs(catalog,provider,threadId).map(({attemptId,delivery,createdAt})=>({attemptId,delivery,createdAt})):[];
 return {conversationId:owner.id,entries,unlinked};
}
export function unlinkedTurnInputs(catalog,provider,threadId){
 return (catalog.list?.(pendingKind(provider,threadId))||[]).filter(row=>row.provider===provider&&row.threadId===threadId&&!row.turnId)
  .sort((a,b)=>b.createdAt-a.createdAt);
}

export function summarizeResources(capture){
 const rows=(capture?.bindings||[]).map(row=>({id:reference(row.id),sourceId:reference(row.service),targetSha256:sha(row.target)})).filter(row=>row.id);
 if(!rows.length&&capture?.selection){
  const selected=capture.selection,id=reference(selected.selectionId)||reference(selected.profileId);
  if(id)rows.push({id,sourceId:null,targetSha256:null});
 }
 return rows;
}
export function inventoryDigest(names){
 if(!Array.isArray(names)||names.some(name=>typeof name!=='string'))return null;
 const sorted=[...names].sort(),inventory={count:sorted.length,sha256:digest(JSON.stringify(sorted))};
 // Studio's scoped tools use protocol identifiers. Unknown or unusually large inventories keep only a digest.
 if(sorted.length<=512&&sorted.every(name=>/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(name)))inventory.names=sorted;
 return inventory;
}
export function skillDigests(context,selected){
 const skills=(context?.loaded||[]).map(item=>({id:reference(item.id),sha256:sha(item.digest),delivery:context.attach?'included':'retained'}));
 if(!skills.length&&context?.status==='already_loaded'&&sha(context.digest))skills.push({id:null,routes:(context.routes||[]).filter(reference),sha256:context.digest,delivery:'retained'});
 for(const item of selected||[])skills.push({id:reference(item.id),sha256:sha(item.sha256),delivery:'included'});
 return skills.filter(item=>item.sha256);
}
function blocks(input){
 return (input||[]).map(item=>{
  if(item?.type==='text'&&typeof item.text==='string')return {kind:'text',bytes:Buffer.byteLength(item.text),sha256:digest(item.text)};
  if(item?.type==='image'){
   const data=typeof item.data==='string'?item.data:typeof item.url==='string'&&item.url.startsWith('data:')?item.url.split(',',2)[1]:null;
   if(data){const content=Buffer.from(data,'base64');return {kind:'image',bytes:content.length,sha256:digest(content)};}
  }
  return {kind:'unobserved',bytes:null,sha256:null};
 });
}
export function prepareManifestWorkflow(workflow,{revision=true,block,receipt}={}){
 if(!workflow?.id)return null;
 return {taskId:workflow.id,parameterRevision:revision?n(workflow.parameterRevision):null,block,receipt:receipt?structuredClone(receipt):null};
}

export async function withTurnInputManifest({catalog,provider,threadId,requestId,workflow,sourceInput=[],skills,resources,files,publish},request){
 if(!catalog?.put||!catalog?.get)return request();
 const attemptId=randomUUID();
 const workflowBlocks=new WeakSet();
 if(workflow?.block&&sourceInput.includes(workflow.block))workflowBlocks.add(workflow.block);
 const context={catalog,provider,threadId,workflow,workflowBlocks,publish,resources,skills,files,knownThreads:new Set([threadId]),row:{
  provider,threadId,requestId:manifestRequestId(requestId),attemptId,createdAt:Date.now(),turnId:null,delivery:'not_sent',adapter:null,
  workflow:null,executionObservation:null,resources:[],skills:[],inputs:[],tools:null,files:[]
 }};
 try{
  const result=await dispatchScope.run(context,request);
  if(!context.started){context.row.delivery='unconfirmed';context.row.turnId=nativeId(result?.turn?.id);save(context);}
  return result;
 }
 catch(error){
  if(!context.started)save(context);
  throw error;
 }finally{
  context.workflow=null;context.files=[];
 }
}
function save(context){
 const {catalog,provider,threadId,row}=context;
 const write=()=>{
  if(catalog.get('deleted-conversation',provider+':'+threadId)||catalog.get('retired-conversation-context',provider+':'+threadId))return;
  const existing=row.turnId&&catalog.get(turnKind,key(provider,threadId,row.turnId));
  if(existing&&existing.attemptId!==row.attemptId)row.turnId=null;
  catalog.put(kind,storedId(provider,threadId,row.attemptId),row);
  catalog.put(ownerKind(provider,threadId),row.attemptId,{attemptId:row.attemptId,turnId:row.turnId});
  if(row.turnId){
   catalog.put(turnKind,key(provider,threadId,row.turnId),{provider,threadId,turnId:row.turnId,attemptId:row.attemptId});
   catalog.remove?.(pendingKind(provider,threadId),row.attemptId);
  }else catalog.put(pendingKind(provider,threadId),row.attemptId,{provider,threadId,attemptId:row.attemptId,delivery:row.delivery,createdAt:row.createdAt});
 };
 try{
  if(catalog.transaction)catalog.transaction(write);else write();
  context.publish?.({method:'studio/turnInputUpdated',provider,params:{threadId}});
 }catch{
  // A history write cannot turn a confirmed provider action into a retryable failure.
  if(!context.writeWarning)console.warn('Could not update this turn’s input history.');
  context.writeWarning=true;
 }
}
export function forgetTurnInputManifests(catalog,provider,threadId){
 const owner=ownerKind(provider,threadId);
 const clear=()=>{
  for(const {attemptId,turnId} of catalog.list(owner)){
   catalog.remove(kind,storedId(provider,threadId,attemptId));
   if(turnId)catalog.remove(turnKind,key(provider,threadId,turnId));
   catalog.remove(pendingKind(provider,threadId),attemptId);
   catalog.remove(owner,attemptId);
  }
 };
 if(catalog.transaction)catalog.transaction(clear);else clear();
}
export function associateAdapterThread(publicId,nativeId){
 const context=dispatchScope.getStore();
 if(context?.threadId===publicId&&typeof nativeId==='string')context.knownThreads.add(nativeId);
}
export function observeMcpInventory(threadId,names){
 const context=dispatchScope.getStore();
 const inventory=inventoryDigest(names);
 if(context?.knownThreads.has(threadId)&&inventory)context.tools={scope:'codex-scientific-mcp-names',...inventory};
}
// The adapter calls this only for a positional, one-to-one normalization, before adding history.
export function trackNormalizedTurnInputs(source,normalized){
 const context=dispatchScope.getStore();
 if(!context?.workflow?.block||!Array.isArray(source)||source.length!==normalized?.length)return;
 for(let i=0;i<source.length;i++){
  if(context.workflowBlocks.has(source[i])&&normalized[i]?.type==='text'&&normalized[i].text===context.workflow.block.text)
   context.workflowBlocks.add(normalized[i]);
 }
}
export function observeAdapterInput({threadId,turnId,adapter,input,tools}){
 const context=dispatchScope.getStore();
 if(!context||context.started||!context.knownThreads.has(threadId))return;
 const {row,workflow}=context;
 context.started=true;
 row.adapter=adapter;row.delivery='unconfirmed';row.turnId=nativeId(turnId);row.inputs=blocks(input);
 row.tools=tools||context.tools||null;
 row.resources=context.resources;row.skills=context.skills;
 row.files=context.files.map(file=>({id:reference(file.id),size:n(file.size),kind:file.kind==='image'?'image':'text'})).filter(file=>file.id);
 if(workflow){
  // Only a block traced from the generated workflow context can establish a receipt.
  const delivered=input.some(block=>context.workflowBlocks.has(block)&&block.text===workflow.block.text);
  row.workflow={taskId:workflow.taskId,parameterRevision:delivered?workflow.parameterRevision:null};
  const receipt=workflow.receipt;
  if(delivered&&receipt&&reference(receipt.execution_id)&&sha(receipt.snapshot_sha256))
   row.executionObservation={executionId:receipt.execution_id,snapshotSha256:receipt.snapshot_sha256,observedAt:n(receipt.observed_at)};
 }
 save(context);
 return (delivery,id)=>{
  if(row.delivery==='acknowledged'||row.delivery==='rejected')return;
  const confirmed=nativeId(id)||row.turnId;
  if(row.turnId&&confirmed!==row.turnId)return;
  row.turnId=confirmed;row.delivery=delivery==='acknowledged'&&!confirmed?'unconfirmed':delivery;save(context);
 };
}
export function observeAdapterPromise(promise,observation,turnId){
 if(observation)promise.then(result=>observation('acknowledged',turnId||result?.turn?.id),error=>observation(error?.rpcResponse===true||error?.providerReplyRejected===true?'rejected':'unconfirmed',turnId));
 return promise;
}
