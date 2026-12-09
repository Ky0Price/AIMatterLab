import {useEffect,useRef,useState} from 'react';
import type {Run} from '../../../contracts/dto/runs';
import type {TaskNativeParameterSource} from '../../../contracts/dto/workspace';
import {flattenParameters} from '../../../contracts/workflows/task-fields.mjs';
import type {ScientificAdapterContext} from '../../../contracts/workflows/scientific-parameter-view.mjs';
import {ScientificParameterEditor,nativeParameterStatus,scientificBlockedFields} from '../../ui/ScientificParameterEditor';
import {getLanguage,languageText} from '../../ui/i18n';
import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import {editRunScience,projectRunScience,runInputAsset,updateLocalGpumdStepMirrors,verifyRunInputText,type RunInputReceipt} from './run-scientific-snapshot.mjs';

const text=(zh:string,en:string)=>languageText(getLanguage()==='en',zh,en);
type Props={run:Run&{snapshots?:unknown};invocation:{name:string;context?:ScientificAdapterContext};owner:string;connected:boolean;sourceVerified:boolean;active:boolean;disabled:boolean;
 parameters:Record<string,unknown>;inputs:Record<string,string>;edits:Record<string,string>;snapshotBoundEdits:boolean;
 readSnapshot:(name:string)=>Promise<RunInputReceipt>;onField:(key:string,value:unknown)=>void;
 stageText:(name:string,expected:string|undefined,next:string,update:(parameters:Record<string,unknown>)=>Record<string,unknown>)=>boolean;onError:(error:unknown)=>void};
type Read={key:string;status:string;source?:TaskNativeParameterSource&{text:string}};

export default function IndependentScientificReview({run,invocation,owner,connected,sourceVerified,active,disabled,parameters,inputs,edits,snapshotBoundEdits,readSnapshot,onField,stageText,onError}:Props){
 const {name,context}=invocation,path=inputs[name],asset=runInputAsset(run,name);
 const originalPath=run.directory+'/simulation/'+name;
 const eligibility=!connected?'offline':!sourceVerified?'unverified_service':!Object.hasOwn(run.inputs,name)||!path?'unbound':
  path!==originalPath?'redirected':!asset?'unavailable':!active?'unavailable':undefined;
 const key=JSON.stringify([owner,run.id,run.engine,run.action_revision,context?.sourceRevision,context?.toolFunction,name,path,asset?.sha256,asset?.size,eligibility]);
 const [read,setRead]=useState<Read|null>(null),[attempt,retry]=useState(0),[buffer,setBuffer]=useState<Record<string,string>>({}),[message,setMessage]=useState<{id:string;status:string}>();
 useEffect(()=>setBuffer({}),[key,edits[name]]);
 useEffect(()=>setMessage(undefined),[key]);
 const access=useRef({key,readSnapshot,disabled});access.current={key,readSnapshot,disabled};
 const runRead=read?.key===key?read:undefined;
 useEffect(()=>{
  if(eligibility||!asset){setRead(null);return;}
  let live=true;setRead({key,status:'loading'});
  void (async()=>{
   try{
    const receipt=await access.current.readSnapshot(name);
    if(!live||access.current.key!==key)return;
    const checked=await verifyRunInputText(asset,receipt);
    if(!live||access.current.key!==key)return;
    setRead(checked.status==='ready'?{key,status:'ready',source:{...asset,path,id:key,etag:asset.sha256,text:checked.text}}:{key,status:checked.status});
   }catch(error){if(live&&access.current.key===key)setRead({key,status:error instanceof Error&&/immutable snapshot changed/i.test(error.message)?'conflict':'unavailable'});}
  })();
  return()=>{live=false;};
 },[key,attempt]);
 const draftText=Object.hasOwn(edits,name)?edits[name]:undefined;
 const unboundEdit=draftText!==undefined&&!snapshotBoundEdits;
 const invalidEdit=draftText!==undefined&&(draftText.includes('\0')||new TextEncoder().encode(draftText).length>2*1024*1024);
 const original=!eligibility&&!unboundEdit&&!invalidEdit?runRead?.source:undefined;
 const source=original&&{...original,text:draftText??original.text};
 const mounts=Object.keys(run.inputs).flatMap(name=>{
  const path=inputs[name];
  return Object.hasOwn(inputs,name)&&path&&(path!==run.directory+'/simulation/'+name||runInputAsset(run,name))?[{name,path}]:[];
 });
 const fields=flattenParameters(parameters);
 // `inferField` supplies cosmetic units for general forms; do not use them as
 // evidence of PyDyn driver units. The contract resolves known keys/units.
 const viewFields=run.engine.startsWith('pydyn.')?fields.map(({unit:_inferred,...field})=>field):fields;
 const {projection,bindings,fields:tiered}=projectRunScience({engine:run.engine,context,parameters,fields:viewFields,inputs:mounts,source,readOnly:disabled||!active,localGpumdMirrors:true});
 const currentDraft=useRef({source,draftText,bindings,stageText});currentDraft.current={source,draftText,bindings,stageText};
 const status=eligibility??(unboundEdit?'conflict':invalidEdit?'incomplete':runRead?.status??'loading');
 const localMessage=message?.id===key?message.status:undefined;
 const editableStatus=status==='ready'&&draftText!==undefined?text('显示本次未提交草稿；所列 SHA256 与字节数来自原快照。','Showing this unsubmitted draft; the SHA256 and byte count refer to the original snapshot.'):null;
 const scalarMirrors=tiered.some(field=>field.reference_only)&&status==='ready'?text('原 run.in 已有的步数、固定步长和恒温声明只随已核对的原生值同步；无法唯一对应的声明仅供核对。','Existing step totals, fixed intervals and constant thermostat declarations follow verified run.in controls. Declarations without a unique match are shown for review only.'):null;
 return <div data-testid="independent-scientific-review"><ScientificParameterEditor key={key} fields={tiered} parameters={parameters} projection={projection}
  disabled={disabled||!active} onChange={(field,value)=>{if(!disabled&&active&&access.current.key===key&&!access.current.disabled&&tiered.some(item=>item.key===field&&!item.reference_only)&&!scientificBlockedFields(projection,parameters).has(field))onField(field,value);}} onError={onError}
  nativeStatus={<>
   {status!=='ready'&&<Notice compact severity={status==='loading'?'info':'warning'}>
    <div className="scientific-provenance">
     <span><code>{name}</code> · {nativeParameterStatus(status)}</span>{' '}
     {!eligibility&&!unboundEdit&&!invalidEdit&&status!=='loading'&&<Button type="button" size="sm" onClick={()=>retry(n=>n+1)}>{text('重新读取输入快照','Read the input snapshot again')}</Button>}
    </div>
   </Notice>}
   {editableStatus&&<p className="muted">{editableStatus}</p>}
   {scalarMirrors&&<p className="muted">{scalarMirrors}</p>}
   {localMessage&&<Notice compact severity={localMessage==='draft-saved'||localMessage==='unchanged'?'info':'warning'}>{localMessage==='draft-saved'?text('已修改本地草稿，尚未提交。','Local draft updated; not submitted.'):nativeParameterStatus(localMessage)}</Notice>}
  </>}
  native={source&&{source,disabled,input:binding=>buffer[binding],onInput:(binding,value)=>{
   if(access.current.key!==key||access.current.disabled||!currentDraft.current.bindings.has(binding))return;
   setBuffer(current=>{const next={...current};if(value===undefined)delete next[binding];else next[binding]=value;return next;});
  },onSave:(binding,value)=>{
   const current=currentDraft.current;
   if(access.current.key!==key||access.current.disabled||!current.source||current.source.text!==source.text||current.draftText!==draftText)return;
   try{
    const next=editRunScience(source.text,current.bindings,binding,value);
    if(next!==source.text&&!current.stageText(name,draftText,next,parameters=>updateLocalGpumdStepMirrors(run.engine,parameters,next,current.bindings.get(binding),projection))){setMessage({id:key,status:'stale'});return;}
    setBuffer(old=>{const copy={...old};delete copy[binding];return copy;});
    setMessage({id:key,status:next===source.text?'unchanged':'draft-saved'});
   }catch(error){setMessage({id:key,status:(error as {code?:string}).code==='scientific_edit_invalid_value'?'invalid_value':'conflict'});}
  }}}/>
 </div>;
}
