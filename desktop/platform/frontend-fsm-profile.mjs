import {createHash} from 'node:crypto';
import {frontendFsmBuiltinButtonId,frontendFsmCustomId,frontendFsmDraftTarget,frontendFsmLimits as limits} from '../../contracts/frontend/custom-fsm-catalog.mjs';

const recordKind = 'frontend-fsm-overlay';
const recordId = 'profile';
const schemaVersion = 1;
const entries = ['nodes','edges','buttons'];
const identifier = /^[a-z0-9][a-z0-9._-]*$/;
const controls = /[\u0000-\u001f\u007f]/u;
const multilineControls = /[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f]/u;

function fields(value, required, optional=[]) {
 if(!value||typeof value!=='object'||Array.isArray(value)||required.some(key=>!Object.hasOwn(value,key))||
  Object.keys(value).some(key=>!required.includes(key)&&!optional.includes(key)))throw Error('Invalid frontend customization fields');
}

function text(value, maximum, pattern, allowMultiline=false) {
 if(typeof value!=='string'||value.length>maximum||!value.trim()||(allowMultiline?multilineControls:controls).test(value)||
  pattern&&!pattern.test(value))throw Error('Invalid frontend customization text or identifier');
 return allowMultiline?value:value.trim();
}

function id(value, pattern=identifier) {return text(value,limits.id,pattern);}

function revision(value) {
 if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid frontend customization revision');
 return value;
}

function coordinate(value) {
 if(!Number.isFinite(value)||Math.abs(value)>limits.coordinate)throw Error('Invalid frontend node position');
 return value;
}

function enabled(value) {
 if(!Object.hasOwn(value,'enabled'))return {};
 if(typeof value.enabled!=='boolean')throw Error('Invalid frontend customization enabled value');
 return {enabled:value.enabled};
}

function node(value) {
 fields(value,['id','label'],['description','position']);
 const result={id:id(value.id,frontendFsmCustomId),label:text(value.label,limits.label)};
 if(Object.hasOwn(value,'description'))result.description=text(value.description,limits.description,undefined,true);
 if(Object.hasOwn(value,'position')){
  fields(value.position,['x','y']);
  result.position={x:coordinate(value.position.x),y:coordinate(value.position.y)};
 }
 return result;
}

function edge(value) {
 fields(value,['id','from','to','label'],['enabled','draft']);
 const to=id(value.to);
 if(Object.hasOwn(value,'draft')&&to!==frontendFsmDraftTarget)throw Error('A frontend customization draft edge must target the conversation draft');
 const draft=Object.hasOwn(value,'draft')?{draft:text(value.draft,limits.prompt,undefined,true)}:{};
 return {id:id(value.id,frontendFsmCustomId),from:id(value.from),to,label:text(value.label,limits.label),...enabled(value),...draft};
}

function buttonId(value) {
 return id(value,typeof value==='string'&&value.startsWith('builtin.')?frontendFsmBuiltinButtonId:frontendFsmCustomId);
}

function button(value) {
 fields(value,['id','label','placement','action'],['enabled','order']);
 if(Object.hasOwn(value,'order')&&!Number.isSafeInteger(value.order))throw Error('Invalid frontend button display order');
 const {action}=value;
 if(action?.kind==='navigate')fields(action,['kind','target']);
 else if(action?.kind==='action')fields(action,['kind','id']);
 else if(action?.kind==='draft')fields(action,['kind','prompt']);
 else throw Error('Invalid frontend button action kind');
 const target=action.kind==='navigate'?{kind:'navigate',target:id(action.target)}:
  action.kind==='draft'?{kind:'draft',prompt:text(action.prompt,limits.prompt,undefined,true)}:{kind:'action',id:id(action.id)};
 return {id:buttonId(value.id),label:text(value.label,limits.label),placement:id(value.placement),action:target,...Object.hasOwn(value,'order')?{order:value.order}:{},...enabled(value)};
}

const normalize={nodes:node,edges:edge,buttons:button};

function array(value, maximum) {
 if(!Array.isArray(value)||value.length>maximum)throw Error('Invalid frontend customization list or size');
 return value;
}

function record(value, baseRevision) {
 if(value===null)return {schemaVersion,revision:0,baseRevision,nodes:[],edges:[],buttons:[]};
 if(value?.schemaVersion!==schemaVersion)throw Error('Saved frontend customization uses an unsupported schema version; the stored record is preserved');
 fields(value,['schemaVersion','revision','baseRevision',...entries]);
 const normalized={schemaVersion,revision:revision(value.revision),baseRevision:text(value.baseRevision,limits.baseRevision)};
 for(const key of entries){
  normalized[key]=array(value[key],limits[key]).map(normalize[key]);
  if(new Set(normalized[key].map(item=>item.id)).size!==normalized[key].length)throw Error('Duplicate IDs in saved frontend customization');
 }
 return normalized;
}

function parseEdit(input) {
 fields(input,['expectedRevision','changes']);
 const changes=array(input.changes,limits.changes).map(value=>{
  switch(value?.kind){
   case 'put-node': fields(value,['kind','node']);return {...value,node:node(value.node)};
   case 'put-edge': fields(value,['kind','edge']);return {...value,edge:edge(value.edge)};
   case 'put-button': fields(value,['kind','button']);return {...value,button:button(value.button)};
   case 'remove-node':
   case 'remove-edge': fields(value,['kind','id']);return {...value,id:id(value.id,frontendFsmCustomId)};
   case 'remove-button': fields(value,['kind','id']);return {...value,id:buttonId(value.id)};
   case 'review-base': fields(value,['kind','baseRevision']);return {...value,baseRevision:text(value.baseRevision,limits.baseRevision)};
   default: throw Error('Invalid frontend customization change');
  }
 });
 if(!changes.length)throw Error('A frontend customization edit requires a change');
 return {expectedRevision:revision(input.expectedRevision),changes};
}

function compatibility(overlay, {nodes:baseNodes,buttonIds,actionIds,placementIds,draftAvailable}) {
 const nodes=new Set([...baseNodes,...overlay.nodes.map(value=>value.id)]);
 const issues=[];
 for(const {id,from,to,draft} of overlay.edges){
  if(!nodes.has(from))issues.push({kind:'edge',id,reason:'missing-source',reference:from});
  if(!(draft?draftAvailable:nodes.has(to)))issues.push({kind:'edge',id,reason:'missing-target',reference:to});
 }
 for(const {id,placement,action} of overlay.buttons){
  if(frontendFsmBuiltinButtonId.test(id)&&!buttonIds.has(id))issues.push({kind:'button',id,reason:'missing-builtin-button',reference:id});
  if(!placementIds.has(placement))issues.push({kind:'button',id,reason:'missing-placement',reference:placement});
  if(action.kind==='navigate'&&!nodes.has(action.target))issues.push({kind:'button',id,reason:'missing-target',reference:action.target});
  if(action.kind==='action'&&!actionIds.has(action.id))issues.push({kind:'button',id,reason:'missing-action',reference:action.id});
  if(action.kind==='draft'&&!draftAvailable)issues.push({kind:'button',id,reason:'missing-target',reference:frontendFsmDraftTarget});
 }
 return issues;
}

const issueKey=({kind,id,reason,reference})=>JSON.stringify([kind,id,reason,reference]);
const targetKind=kind=>kind.split('-')[1];

export function createFrontendFsmProfile({catalog,base,notify=()=>{}}) {
 const choices=structuredClone(base.catalog);
 const digest=createHash('sha256').update(JSON.stringify(choices)).digest('hex').slice(0,16);
 const baseRevision=`${base.revision}/${digest}`;
 const index={nodes:new Set(choices.nodes.map(item=>item.id)),buttonIds:new Set(choices.buttons.map(item=>item.id)),
  actionIds:new Set(choices.actions.map(item=>item.id)),placementIds:new Set(choices.placements.map(item=>item.id)),draftAvailable:!!choices.draft};
 const current=()=>record(catalog.get(recordKind,recordId),baseRevision);
 const hasContent=overlay=>entries.some(key=>overlay[key].length);
 const snapshot=overlay=>({revision:overlay.revision,baseRevision,previousBaseRevision:overlay.baseRevision===baseRevision||!hasContent(overlay)?null:overlay.baseRevision,
  catalog:structuredClone(choices),nodes:overlay.nodes,edges:overlay.edges,buttons:overlay.buttons,issues:compatibility(overlay,index)});

 function read(input={}) {
  fields(input,[]);
  return snapshot(current());
 }

 function edit(input) {
  const request=parseEdit(input);
  const result=catalog.transaction(()=>{
   const old=current();
   if(request.expectedRevision!==old.revision)return {status:'conflict',snapshot:snapshot(old)};
   const updated={...old,...!hasContent(old)?{baseRevision}:{}};
   const tables=Object.fromEntries(entries.map(key=>[key,new Map(old[key].map(row=>[row.id,row]))]));
   const replaced=new Set();
   for(const change of request.changes){
    if(change.kind==='review-base'){
     if(change.baseRevision!==baseRevision)return {status:'conflict',snapshot:snapshot(old)};
     updated.baseRevision=baseRevision;
     continue;
    }
    const kind=targetKind(change.kind),table=tables[kind+'s'];
    if(change.kind.startsWith('put-')){
     const item=change[kind];
     table.set(item.id,item);
     if(kind!=='node')replaced.add(`${kind}:${item.id}`);
    }else table.delete(change.id);
   }
   for(const key of entries)updated[key]=array([...tables[key].values()],limits[key]);
   const knownIssues=new Set(compatibility(old,index).map(issueKey));
   for(const issue of compatibility(updated,index)){
    if(replaced.has(`${issue.kind}:${issue.id}`)&&!knownIssues.has(issueKey(issue)))
     throw Error(`Invalid frontend customization reference (${issue.reason}): ${issue.reference}`);
   }
   if(JSON.stringify(updated)===JSON.stringify(old))return {status:'saved',snapshot:snapshot(old)};
   updated.revision=revision(old.revision+1);
   catalog.put(recordKind,recordId,updated);
   return {status:'saved',snapshot:snapshot(updated),changed:true};
  });
  if(result.changed)notify({revision:result.snapshot.revision});
  return {status:result.status,snapshot:result.snapshot};
 }

 function activate(input) {
  fields(input,['expectedRevision','kind','id'],['from']);
  if(input.kind!=='edge'&&input.kind!=='button')throw Error('Invalid frontend customization activation kind');
  const expectedRevision=revision(input.expectedRevision);
  const entryId=input.kind==='edge'?id(input.id,frontendFsmCustomId):buttonId(input.id);
  const source=Object.hasOwn(input,'from')?id(input.from):null;
  const state=read();
  if(expectedRevision!==state.revision)return {status:'conflict',snapshot:state};
  const unavailable=reason=>({status:'unavailable',snapshot:state,reason});
  const item=state[input.kind==='edge'?'edges':'buttons'].find(row=>row.id===entryId);
  if(!item)return unavailable('missing');
  if(item.enabled===false)return unavailable('disabled');
  if(state.issues.some(issue=>issue.kind===input.kind&&issue.id===entryId))return unavailable('incompatible');
  if(input.kind==='edge'&&item.from!==source)return unavailable('source-changed');
  const target=input.kind==='button'?item.action:item.draft?{kind:'draft',prompt:item.draft}:{kind:'navigate',target:item.to};
  return {status:'ready',target};
 }

 return {read,edit,activate};
}
