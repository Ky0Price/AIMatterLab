import type {ComponentProps,ReactNode} from 'react';
import {roadmapComponents,type RoadmapDisplayGroupExtendedView,type RoadmapResource,type WorkflowRoadmap,resolveRoadmapInput} from '../../../contracts/workflows/roadmap.mjs';
import {parameterValue,type TaskField,type TaskStep} from '../../../contracts/workflows/task-fields.mjs';
import {projectScientificParameters,type ScientificSource} from '../../../contracts/workflows/scientific-parameter-view.mjs';
import declarations from '../../../contracts/tools/scientific-parameter-views.json';
import type {TaskNativeParameterProjection,TaskNativeParametersReadResult} from '../../../contracts/dto/workspace';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import {ParameterFields} from '../../ui/ParameterFields';
import {ScientificParameterEditor,nativeParameterStatus,scientificSourceLabel,scientificBlockedFields,ScientificNativePrimaryRow,type ScientificNativeControls} from '../../ui/ScientificParameterEditor';
import {getLanguage,languageText,t} from '../../ui/i18n';
import type {NativeStepScope,WorkflowNativeParameters} from './useWorkflowNativeParameters';

const text=(zh:string,en:string)=>languageText(getLanguage()==='en',zh,en);
const unknown=()=>text('无法确认','Could not confirm');
export type WorkflowInvocation={id:string;title:string;step?:TaskStep;node?:WorkflowRoadmap['steps'][number];engine?:string;nativeScope?:NativeStepScope};
type Form=Omit<ComponentProps<typeof ParameterFields>,'fields'>;
export type WorkflowInvocationForm=Form&{native:WorkflowNativeParameters;plan?:WorkflowRoadmap;editable:boolean};

export function invocationForStep(step:TaskStep,plan:WorkflowRoadmap|undefined,independentId:string|undefined,engine:unknown):WorkflowInvocation{
 const node=plan?.steps.find(item=>item.id===step.id);
 const builtin=plan?.tool_group===undefined&&step.tool_function===undefined&&(!node?.tool||!step.tool||node.tool===step.tool);
 const candidate=builtin?(node?.tool??(independentId===step.id&&typeof engine==='string'&&(!step.tool||step.tool===engine)?engine:undefined)):undefined;
 const invocationEngine=candidate&&Object.hasOwn(declarations.engines,candidate)?candidate:undefined;
 return {id:step.id,title:step.title,step,node,engine:invocationEngine,...invocationEngine&&{nativeScope:node?.id??null}};
}

function resourceOrigin(plan:WorkflowRoadmap,resource:RoadmapResource,parameters:Record<string,unknown>){
 const producers=plan.steps.flatMap(step=>step.outputs.filter(port=>port.resource===resource.id).map(port=>step.label+' ('+step.id+').'+port.port));
 if(producers.length)return producers.join(' · ');
 if(!plan.inputs.includes(resource.id))return unknown();
 const {value,ambiguous}=resolveRoadmapInput(parameters,resource);
 if(ambiguous)return unknown()+' · '+text('有同名文件；未选择其一','Several files have the same name; none selected');
 if(value==null||value==='')return unknown();
 return Array.isArray(value)?value.filter(item=>typeof item==='string').join(' · ')||unknown():typeof value==='string'?value:typeof value==='object'?unknown():String(value);
}

function ResourceOrigin({plan,resourceId,parameters}:{plan:WorkflowRoadmap;resourceId:string;parameters:Record<string,unknown>}){
 const resource=plan.resources.find(item=>item.id===resourceId);
 return resource?<><span>{resource.label} · <code>{resource.id}</code></span><span className="muted">{resourceOrigin(plan,resource,parameters)}{resource.field&&<> · <code>{resource.field}</code></>}{resource.file_name&&' · '+resource.file_name}</span></>:<span>{unknown()} · <code>{resourceId}</code></span>;
}

function InvocationPorts({node,plan,parameters}:{node:NonNullable<WorkflowInvocation['node']>;plan:WorkflowRoadmap;parameters:Record<string,unknown>}){
 return <div className="invocation-ports">{(['inputs','outputs'] as const).map(side=><section key={side}>
  <strong>{t(side==='inputs'?'输入端口':'输出端口')}</strong>
  {node[side].length?<ul>{node[side].map(({port,resource})=><li key={port}><code>{port}</code><ResourceOrigin plan={plan} resourceId={resource} parameters={parameters}/></li>)}</ul>:<p className="muted">{text('未登记','None declared')}</p>}
 </section>)}</div>;
}

/** Projection fallback does not parse an unread file or invent component activation. */
export function invocationProjection(invocation:WorkflowInvocation,plan:WorkflowRoadmap|undefined,fields:TaskField[],parameters:Record<string,unknown>,fromReceipt?:TaskNativeParameterProjection){
 if(!invocation.engine)return undefined;
 const adapter=declarations.engines[invocation.engine as keyof typeof declarations.engines];
 if(!Object.hasOwn(declarations.engines,invocation.engine)||!adapter)return undefined;
 const node=invocation.node;
 const expectedPort=node?.tool==='gpumd.md'?'control':undefined;
 const nativeName=adapter.source;
 const exactPaths=!node&&Array.isArray(parameters.files)?parameters.files.filter((value):value is string=>typeof value==='string'&&value.split(/[\\/]/).at(-1)===nativeName):[];
 const controls=node&&expectedPort?node.inputs.filter(input=>input.port===expectedPort):[];
 const inputs=node&&plan?controls.map(({port,resource})=>{
  const original=plan.resources.find(item=>item.id===resource);
  const resolved=original&&plan.inputs.includes(resource)?resolveRoadmapInput(parameters,original):undefined;
  const path=controls.length===1&&typeof resolved?.value==='string'?resolved.value:undefined;
  return {name:nativeName,path,source:{kind:'input' as const,resourceId:resource,port}};
 }):[];
 if(fromReceipt?.supported&&(fromReceipt.sourceRead||!node))return fromReceipt;
 // These are actual invocation-attached declarations, not names discovered from files.
 const components=node?roadmapComponents(node).filter(component=>['enhanced-sampling','bias','plumed','opes','wtmetad','metadynamics','blue-moon'].includes(component.role.toLowerCase()))
  .map(component=>({enabled:true,name:component.label??component.id,source:{kind:'component' as const,name:component.id,key:node.id,port:component.role}})):[];
 const fallback=projectScientificParameters({engine:invocation.engine,node,fields,parameters,inputs,components,readOnly:true,
   ...(exactPaths.length>0?{sourceName:nativeName,sourcePath:exactPaths.length===1?exactPaths[0]:undefined}:{})});
 return fallback;
}

function invocationNativeControls(native:WorkflowNativeParameters,scope:NativeStepScope,receipt:TaskNativeParametersReadResult|undefined,disabled=false):ScientificNativeControls|undefined{
 if(receipt?.status!=='ready')return;
 return {source:receipt.source,busy:native.busy,disabled:disabled||!!receipt.readOnlyReason||!native.canSave||native.staleBuffer(scope),
  input:(key:string)=>native.input(scope,key),onInput:(key:string,value:string|undefined)=>native.onInput(scope,key,value),onSave:(key:string,value:string)=>native.onSave(scope,key,value)};
}

function invocationNativeStatus(invocation:WorkflowInvocation,form:WorkflowInvocationForm,scope=invocation.nativeScope){
 const {native,plan,parameters}=form;
 if(scope===undefined||!native)return null;
 const observation=native.observe(scope),receipt=observation?.receipt;
 const projection=receipt?.status==='ready'?receipt.projection:invocationProjection(invocation,plan,invocation.step?.fields??[],parameters,receipt?.projection);
 const status=observation?.status;
 const pendingForInvocation=native.pendingStep===scope;
 const outcome=native.outcome(scope);
 const fallbackOrigin=projection?.source??receipt?.projection.source;
 const nativeSourceStatus=status&&status!=='ready'?nativeParameterStatus(status):undefined;
 const draftStale=native.staleBuffer(scope);
 const readsNative=scope!==invocation.nativeScope||!!projection?.supported||!!receipt;
 return (readsNative||pendingForInvocation||!!outcome)&&(!!nativeSourceStatus||!!receipt?.readOnlyReason||!!outcome||draftStale||pendingForInvocation)&&<div className="invocation-native-status muted" data-testid="invocation-native-status" role="status">
  {nativeSourceStatus&&<span>{status!=='loading'&&unknown()+' · '}{nativeSourceStatus}{fallbackOrigin&&' · '+scientificSourceLabel(fallbackOrigin)}</span>}
  {receipt?.readOnlyReason&&<span>{nativeParameterStatus(receipt.readOnlyReason)}</span>}
  {outcome&&<span>{nativeParameterStatus(outcome)}</span>}
  {pendingForInvocation&&<Button type="button" size="sm" data-testid="recheck-invocation-native" disabled={native.busy} onClick={()=>void native.recheck()}>{text('回读当前草稿与来源','Read back the current draft and source')}</Button>}
  {!pendingForInvocation&&((status&&status!=='ready'&&status!=='loading')||receipt?.readOnlyReason==='busy'||receipt?.readOnlyReason==='execution_lock_unverified')&&<Button type="button" size="sm" disabled={native.busy} onClick={()=>native.retry(scope)}>{t('重试读取')}</Button>}
  {draftStale&&<><span>{text('保留了旧来源的未保存值，不能将它写到新来源。','An unsaved value is retained for the previous source and cannot be written to the new source.')}</span><Button type="button" size="sm" onClick={()=>native.discard(scope)}>{text('丢弃旧来源的未保存值','Discard old source draft')}</Button></>}
 </div>;
}

export function WorkflowInvocationEditor({invocation,form,forceDetails=false,showNativeStatus=true,planningNotes}:{invocation:WorkflowInvocation;form:WorkflowInvocationForm;forceDetails?:boolean;showNativeStatus?:boolean;planningNotes?:(step:TaskStep)=>ReactNode}){
 const {native,plan,editable,...props}=form,scope=invocation.nativeScope;
 const receipt=scope!==undefined?native.observe(scope)?.receipt:undefined,fields=invocation.step?.fields??[];
 const projection=receipt?.status==='ready'?receipt.projection:invocationProjection(invocation,plan,fields,props.parameters,receipt?.projection);
 return <>
  <ScientificParameterEditor {...props} disabled={props.disabled||!editable} fields={fields} projection={projection}
   nativeStatus={showNativeStatus&&invocationNativeStatus(invocation,form)} forceDetails={forceDetails}
   native={scope!==undefined?invocationNativeControls(native,scope,receipt):undefined}
   details={invocation.node&&plan?<InvocationPorts plan={plan} node={invocation.node} parameters={props.parameters}/>:undefined}/>
  {invocation.step&&planningNotes?.(invocation.step)}
  {!fields.length&&!projection?.supported&&!invocation.step?.description&&!invocation.step?.optional&&<p className="muted">{t('此步骤暂无参数；可在对话中补充。')}</p>}
 </>;
}

type BatchField={id:string;stepId:string;key:string;type:'number'|'integer'|'boolean';label:string;member:string;unit?:string};
export type InvocationBatchDraft={chosen:string[];raw:string;anchor?:string;result?:string};
export const emptyInvocationBatch:InvocationBatchDraft={chosen:[],raw:''};
export function invocationBatchFields(group:RoadmapDisplayGroupExtendedView,invocations:Map<string,WorkflowInvocation>,blocked?:Map<string,Set<string>>):BatchField[]{
 const candidates=new Map<string,BatchField>();
 for(const entry of group.primary){
  if(entry.kind!=='field'||!entry.editable||blocked?.get(entry.step_id)?.has(entry.field))continue;
   const type=entry.field_type;
   if(type!=='number'&&type!=='integer'&&type!=='boolean')continue;
  const step=invocations.get(entry.step_id),field=step?.step?.fields.find(field=>field.key===entry.field);
  const id=JSON.stringify([entry.step_id,entry.field]);
  if(step&&field&&!field.reference_only&&field.type===type&&!candidates.has(id))candidates.set(id,{id,stepId:entry.step_id,key:entry.field,type,label:entry.label,member:step.title,unit:field.unit});
 }
 return [...candidates.values()];
}
export function planInvocationBatch(fields:BatchField[],draft:InvocationBatchDraft,parameters:Record<string,unknown>,revision:number){
 const selected=fields.filter(field=>draft.chosen.includes(field.id));
 if(selected.length!==draft.chosen.length||selected.length<2||new Set(selected.map(item=>item.stepId)).size!==selected.length||
    new Set(selected.map(item=>item.key)).size!==selected.length||new Set(selected.map(item=>item.type==='boolean'?'boolean':'number:'+String(item.unit??''))).size!==1)return;
 const raw=draft.raw.trim(),numeric=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)?Number(raw):NaN;
 const value=selected[0].type==='boolean'?raw==='true'?true:raw==='false'?false:undefined:numeric;
 if(value===undefined||typeof value==='number'&&(!Number.isFinite(value)||selected.some(item=>item.type==='integer')&&!Number.isSafeInteger(value)))return;
 const changed=selected.filter(item=>!Object.is(parameterValue(parameters,item.key),value));
 if(!changed.length)return;
 return {value,selected,changed,anchor:JSON.stringify([revision,raw,selected.map(item=>[item.id,item.type,item.unit,parameterValue(parameters,item.key)])])};
}
export type InvocationBatchPlan=NonNullable<ReturnType<typeof planInvocationBatch>>;

export function invocationGroupBlockedFields(group:RoadmapDisplayGroupExtendedView,invocations:Map<string,WorkflowInvocation>,form:WorkflowInvocationForm,revision?:number){
 const blocked=new Map<string,Set<string>>();
 for(const id of group.members){
  const invocation=invocations.get(id);if(!invocation)continue;
  const scope=invocation.nativeScope!==undefined?invocation.nativeScope:invocation.node?.id;
   const observed=scope!==undefined?form.native?.observe(scope)?.receipt:undefined;
  const receipt=revision===undefined||observed?.parameterRevision===revision?observed:undefined;
  const projection=receipt?.status==='ready'?receipt.projection:invocationProjection(invocation,form.plan,invocation.step?.fields??[],form.parameters,receipt?.projection);
  blocked.set(id,scientificBlockedFields(projection,form.parameters));
 }
 return blocked;
}

export function WorkflowInvocationGroup({group,invocations,form,revision,batch,setBatch,onBatch,onToggleMembers,membersOpen,planningNotes}:{
 group:RoadmapDisplayGroupExtendedView;invocations:Map<string,WorkflowInvocation>;form:WorkflowInvocationForm;revision:number;
 batch:InvocationBatchDraft;setBatch:(value:InvocationBatchDraft)=>void;onBatch:(planned:InvocationBatchPlan)=>void;onToggleMembers:(open:boolean)=>void;membersOpen:boolean;planningNotes?:(step:TaskStep)=>ReactNode;
}){
 const {native,plan,editable,...props}=form;
 const blocked=invocationGroupBlockedFields(group,invocations,form,revision);
 const candidates=invocationBatchFields(group,invocations,blocked),draft=planInvocationBatch(candidates,batch,props.parameters,revision);
 const unverifiedTargets=group.primary.some(entry=>entry.kind==='field'&&(!entry.editable||blocked.get(entry.step_id)?.has(entry.field)));
 const confirm=!!draft&&batch.anchor===draft.anchor;
 const type=candidates.find(item=>batch.chosen.includes(item.id))?.type;
 const byName=(id:string)=>invocations.get(id)?.title??id;
 return <>
  <ul className="invocation-group-primary">
   {group.primary.map((entry,index)=>{
    if(entry.kind==='note')return <li key={index}><strong>{entry.label}</strong><p>{entry.text}</p></li>;
    if(entry.kind==='resource')return <li key={index}><strong>{entry.label}</strong><small>{byName(entry.step_id)} · {entry.step_id}</small>{plan&&<ResourceOrigin plan={plan} resourceId={entry.resource_id} parameters={props.parameters}/>}</li>;
    if(entry.kind==='native'){
      const {step_id:stepId,port,row_id:rowId,stage}=entry.source,invocation=invocations.get(stepId);
      const current=native?.observe(stepId)?.receipt;
      const receipt=current&&current.stepId===stepId&&current.parameterRevision===revision?current:undefined;
      const resource=plan?.steps.find(node=>node.id===stepId)?.inputs.filter(input=>input.port===port);
      return <li key={index} data-group-native-step={stepId} data-group-native-port={port} data-group-native-row={rowId} data-group-native-stage={stage}>
       <strong>{entry.label}</strong><small>{byName(stepId)} · <code>{stepId}.{port}</code> · {text('阶段','Stage')} {stage} · <code>{rowId}</code></small>
       {plan&&resource?.length===1&&<ResourceOrigin plan={plan} resourceId={resource[0].resource} parameters={props.parameters}/>}
       {invocation&&group.primary.findIndex(item=>item.kind==='native'&&item.source.step_id===stepId)===index&&invocationNativeStatus(invocation,form,stepId)}
       {entry.row&&receipt?.status==='ready'?<ScientificNativePrimaryRow row={entry.row} label={entry.label} source={receipt.source}
        native={native&&entry.editable&&editable&&!receipt.readOnlyReason?invocationNativeControls(native,stepId,receipt,!!props.disabled):undefined}/>
        :<p className="muted">{unknown()} · {text('请核对该成员的实际原生来源。','Check this member’s actual native source.')}</p>}
      </li>;
     }
     const {step_id:stepId,field:key}=entry.editable?entry:entry.source;
    const field=entry.editable?invocations.get(stepId)?.step?.fields.find(field=>field.key===key&&field.type===entry.field_type&&!field.reference_only):undefined;
    const declared=invocations.get(stepId)?.step?.fields.find(field=>field.key===key);
    const known=declared?parameterValue(props.parameters,key):undefined;
    return <li key={index}><strong>{entry.label}</strong><small>{byName(stepId)} · {stepId} · <code>{key}</code></small>{field?
     <><ParameterFields {...props} fields={[field]} disabled={!editable||props.disabled||blocked.get(stepId)?.has(key)}/>{blocked.get(stepId)?.has(key)&&<span className="muted">{unknown()} · {text('来源未核对或存在冲突','Unverified or conflicting source')}</span>}</>:<span className="muted">{typeof known==='number'&&Number.isFinite(known)||typeof known==='boolean'||typeof known==='string'&&!!known?String(known)+(declared?.unit?' '+declared.unit:'')+' · ':''}{text('无法确认是独立可写字段；请核对成员来源。','An independent writable field could not be verified. Check the member’s source.')}</span>}</li>;
   })}
  </ul>
  {!group.primary.length&&<p className="muted">{text('此组没有声明一级条目。','This group declares no primary items.')}</p>}
  <Disclosure variant="section" className="invocation-group-members" open={membersOpen} onToggle={event=>onToggleMembers(event.currentTarget.open)} summary={<>{t('二级参数')} · {text('独立调用及端口','Individual invocations and ports')} · {group.members.length}</>}>
   {membersOpen&&group.members.map(id=>{
    const invocation=invocations.get(id);if(!invocation)return null;
    return <section className="invocation-group-member" key={id} data-group-member={id}>
     <strong>{invocation.title}</strong>
     <small><code>{id}</code></small>
     <WorkflowInvocationEditor invocation={invocation} form={form} forceDetails planningNotes={planningNotes} showNativeStatus={!group.primary.some(entry=>entry.kind==='native'&&entry.source.step_id===id)}/>
    </section>;
   })}
  </Disclosure>
  {candidates.length>1?<Disclosure summary={text('选择具体成员后批量修改独立字段','Batch edit independent fields after choosing members')}>
   <p>{text('每个成员只能选一个字段。保存只修改草稿，不复核、不执行；原生文件只能按明确成员和操作数单独保存。','Choose at most one field per member. Save edits the draft only; it does not review or run. Native inputs can only be saved one identified member and operand at a time.')}</p>
   <fieldset className="invocation-batch-fields" disabled={!editable||props.disabled}>
    {candidates.map(item=><label key={item.id}><input type="checkbox" checked={batch.chosen.includes(item.id)} onChange={event=>setBatch({raw:batch.raw,chosen:event.currentTarget.checked?[...batch.chosen,item.id]:batch.chosen.filter(id=>id!==item.id)})}/><span>{item.member} · {item.stepId} · {item.label} · <code>{item.key}</code></span></label>)}
    <label>{text('共同新值','New value for selected fields')} {type==='boolean'?<select value={batch.raw} onChange={event=>setBatch({chosen:batch.chosen,raw:event.currentTarget.value})}><option value="">{t('请选择')}</option><option value="true">{t('是')}</option><option value="false">{t('否')}</option></select>:<input value={batch.raw} inputMode="decimal" onChange={event=>setBatch({chosen:batch.chosen,raw:event.currentTarget.value})}/>}</label>
    <Button type="button" disabled={!draft||confirm} onClick={()=>draft&&setBatch({...batch,anchor:draft.anchor,result:undefined})}>{text('预览批量修改','Preview batch edit')}</Button>
    {confirm&&draft&&<div data-testid="invocation-batch-preview"><strong>{text('将修改','Will change')} {draft.changed.length} / {draft.selected.length}</strong><ul>{draft.changed.map(item=><li key={item.id}>{item.stepId} · <code>{item.key}</code> → {String(draft.value)}{item.unit?' '+item.unit:''}</li>)}</ul>
     <Button type="button" data-testid="invocation-batch-save" onClick={()=>onBatch(draft)}>{text('确认并保存所列字段','Confirm and save these fields')}</Button></div>}
    {!draft&&batch.chosen.length>0&&<p className="muted">{text('请选择至少两个不同成员、兼容的独立字段及有效新值。','Choose at least two distinct members, compatible independent fields and a valid new value.')}</p>}
   </fieldset>
   {batch.result&&<output>{batch.result}</output>}
  </Disclosure>:null}
  {unverifiedTargets&&<p className="muted">{text('共用字段或未确认来源不做批量修改。','Shared fields and unverified sources are not batch edited.')}</p>}
 </>;
}
