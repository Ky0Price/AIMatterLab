import {useId,useMemo,useState,type ComponentProps,type ReactNode} from 'react';
import type {TaskField} from '../../contracts/workflows/task-fields.mjs';
import type {ScientificSource} from '../../contracts/workflows/scientific-parameter-view.mjs';
import type {TaskNativeParameterProjection,TaskNativeParameterRow,TaskNativeParametersReadResult} from '../../contracts/dto/workspace';
import Button from './Button';
import Disclosure from './Disclosure';
import {ParameterFields} from './ParameterFields';
import {moduleFields} from './task-fields.mjs';
import {fieldMissing,isFieldKey,parameterValue} from '../../contracts/workflows/task-fields.mjs';
import {parameterDisplayLabel} from './parameter-label.mjs';
import {getLanguage,languageText,t} from './i18n';
import './ScientificParameterEditor.css';

const text=(zh:string,en:string)=>languageText(getLanguage()==='en',zh,en);
const labels:Record<string,[string,string]>={
 model:['模型','Model'],train:['训练','Training'],eval:['评估','Evaluation'],stat:['统计系综','Ensemble'],simul:['模拟设置','Simulation'],module:['增强采样等模块','Enhanced sampling and other modules'],
 elements:['包含元素','Elements'],cutoff:['截断半径','Cutoff'],basis:['基函数','Basis'],neuron:['神经元','Neurons'],batch:['批大小','Batch'],generation:['训练代数','Generations'],
 'training-index':['训练集索引','Training index'],'monitoring-index':['监测集索引','Monitoring index'],'evaluation-index':['评估集索引','Evaluation index'],
 'loss-weights':['损失权重','Loss weights'],energy:['能量','Energy'],force:['力','Force'],virial:['位力','Virial'],ensemble:['系综原名','Ensemble name'],
 temperature:['控温目标','Thermostat target'],pressure:['压力','Pressure'],'velocity-initialization':['速度初始化温度','Velocity initialization temperature'],
 potential:['实际模型或势','Model or potential'],'time-step':['时间步长','Time step'],'run-steps':['积分步数','Integration steps'],trajectory:['轨迹写出步间隔','Trajectory write interval'],
 start:['起始','Start'],end:['结束','End'],tperiod:['控温耦合周期','Thermostat period'],pperiod:['控压耦合周期','Barostat period'],couple:['耦合方式','Coupling'],
 'maximum-displacement':['最大位移','Maximum displacement'],config:['配置','Configuration'],state:['状态','State'],
};
export function scientificRowLabel(id:string):string{
 const label=Object.hasOwn(labels,id)?labels[id]:undefined;if(label)return text(...label);
 const endpoint=/^(iso|aniso|tri|x|y|z|xy|xz|yz)-(start|end)$/.exec(id);
 return endpoint?endpoint[1]+' · '+scientificRowLabel(endpoint[2]):id;
}
export function scientificSourceLabel(source:ScientificSource):string{
 const location=[source.path??source.name,source.resourceId,source.port,source.key].filter(Boolean).join(' · ');
 return [location,source.line!=null?text('行','Line')+' '+source.line:null,source.operand!=null?text('操作数','Operand')+' '+source.operand:null].filter(Boolean).join(' · ');
}
export function nativeParameterStatus(status:string):string{
 const messages:Record<string,[string,string]>={
  loading:['正在读取原生来源…','Reading the native source…'],unbound:['未确定原生输入绑定','No confirmed native input binding'],
  ambiguous:['原生输入绑定不唯一','The native input binding is ambiguous'],unsupported:['此调用没有已验证的原生编辑适配','No verified native editing adapter for this invocation'],
  offline:['原服务未连接','The original service is offline'],unverified_service:['无法核对原服务','The original service could not be verified'],
  denied:['原生来源当前不可读取或修改','The native source cannot be read or changed here'],unavailable:['原生来源暂不可用','The native source is unavailable'],
  redirected:['原生来源与已绑定路径不一致','The native source does not match the bound path'],
  materialize_unavailable:['原服务不支持安全建立本次草稿副本','The original service cannot safely create a copy for this draft'],binary:['原生来源不是可编辑文本','The native source is not editable text'],
  incomplete:['未能完整读取原生来源','A complete native source was not verified'],conflict:['原生来源已变化；请核对回读后再编辑','The native source changed. Check the fresh read before editing'],
  execution_locked:['执行输入已锁定；仅查看','Execution input is locked; read only'],execution_lock_unverified:['无法核对执行锁；仅查看','The execution lock is unverified; read only'],
  separate_input_contract:['此输入由专用编辑器管理；此处仅查看','This input uses a dedicated editor; read only here'],
  adapter_unverified:['无法核对当前适配器；仅查看','The current adapter is unverified; read only'],shared_binding:['无法安全拆分共用来源；仅查看','The shared source cannot be safely separated; read only'],
  no_native_edits:['未找到可独立编辑的原生操作数','No independently editable native operands were verified'],
  stale:['草稿已变化；请核对回读后再编辑','The draft changed. Check the fresh read before editing'],
  busy:['草稿正在由其他操作使用','The draft is busy'],read_only:['该原生值不可写','This native value is read only'],
  invalid_value:['值不符合该操作数的语法','The value does not match this operand’s syntax'],unchanged:['原值未改变','The original value was unchanged'],
  saved:['已保存并回读实际来源（未运行科学验证）','Saved and read back from the actual source (scientific validation not run)'],
  checked:['已回读当前草稿与来源；原保存结果未确认，也未自动重试','Read back the current draft and source; the original save was not confirmed or retried'],
  acknowledged_unread:['已收到保存回执，但尚未回读其实际来源','Save acknowledged, but its actual source has not been read back'],
  superseded:['已收到旧保存回执；当前来源或其内容版本已变化，显示当前实际版本','The earlier save was acknowledged, but the source or its contents have changed; showing the actual current version'],
  readback_mismatch:['实际回读与本次保存的来源不一致；仍待核对','The actual source differs from the saved receipt; still unconfirmed'],
  readback_unavailable:['当前原生来源尚未回读；仍待核对','The current native source could not be read back; still unconfirmed'],
  unrecognized:['不能确认此行的原生语法','The native syntax on this line could not be confirmed'],
  'conflicting-ensemble':['与实际系综不一致','Conflicts with the actual ensemble'],
  'conflicting-input-role':['无法确认该来源的输入用途','The role of this input source could not be confirmed'],
  uncertain:['保存结果待核对；未自动重试','The save outcome is unconfirmed; no automatic retry'],
 };
 return Object.hasOwn(messages,status)?text(...messages[status]):status;
}

/** Join the read-only rendering and the host's write protocol at an exact operand key.
 * The host owns authorization, readback, revisions and buffer lifetime across views. */
export interface ScientificNativeControls {
 source?:Extract<TaskNativeParametersReadResult,{status:'ready'}>['source'];
 busy?:boolean;
 disabled?:boolean;
 input:(key:string)=>string|undefined;
 onInput:(key:string,value:string|undefined)=>void;
 onSave:(key:string,value:string)=>void|Promise<void>;
}
export interface ScientificParameterEditorProps extends Omit<ComponentProps<typeof ParameterFields>,'fields'> {
 /** Only exact controls for the host invocation, with authority/tier already resolved. */
 fields:TaskField[];
 projection?:TaskNativeParameterProjection;
 native?:ScientificNativeControls;
 nativeStatus?:ReactNode;
 /** Optional host context (e.g. invocation ports) follows all details. */
 details?:ReactNode;
 forceDetails?:boolean;
 groupClassName?:string;
}

const known=(value:unknown):string=>Array.isArray(value)?value.map(known).join('、'):value==null?'':typeof value==='object'?JSON.stringify(value):typeof value==='boolean'?t(value?'是':'否'):String(value);
function rowStatus(row:TaskNativeParameterRow){
 switch(row.status){
  case 'unknown':return text('无法确认','Could not confirm');
  case 'omitted':return text('0（未填，运行按原配置）','0 (omitted; execution uses the original input)');
  case 'not-applicable':return text('不适用','Not applicable');
  case 'not-configured':return text('未配置','Not configured');
  case 'configured':return text('已配置','Configured')+(row.value!=null?' · '+known(row.value):'');
  default:return known(row.value);
 }
}
export function ScientificNativeOperand({row,label,native}:{row:TaskNativeParameterRow;label:string;native:ScientificNativeControls}){
 const id=useId(),edit=row.edit;
 if(!edit||!native.source||(row.status!=='known'&&row.status!=='omitted'))return null;
 const value=native.input(edit.key)??'';
 const syntax=edit.syntax;
 // Syntactic affordance only. The host and source CAS remain authoritative.
 const valid=value.trim().length>0&&(syntax.startsWith('element-')?/^(?:[A-Z][a-z]?|\+?\d+)$/.test(value.trim()):
  syntax.includes('integer')?/^[+-]?\d+$/.test(value.trim())&&Number.isSafeInteger(Number(value))&&(syntax!=='positive-integer'||Number(value)>0)&&(syntax!=='nonnegative-integer'||Number(value)>=0):
   ['number','positive-number','mttk-pperiod'].includes(syntax)?/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())&&
     Number.isFinite(Number(value))&&(syntax!=='positive-number'||Number(value)>0)&&(syntax!=='mttk-pperiod'||Number(value)>=200):
    syntax==='token'?/^[^\s\u0000-\u001f\u007f#'"`]+$/.test(value.trim()):true);
 return <div className="scientific-operand" data-native-binding={edit.key}>
  <label htmlFor={id}>{text('新值','New value')} · {label}{row.unit?' ('+row.unit+')':''}</label>
  <div className="scientific-operand-controls">
   <input id={id} aria-label={text('新值','New value')+' · '+label} autoComplete="off" inputMode={edit.syntax.startsWith('element-')||edit.syntax==='token'?'text':edit.syntax.includes('integer')?'numeric':'decimal'} maxLength={128}
    disabled={native.disabled||native.busy} value={value} aria-invalid={!!value.trim()&&!valid||undefined} placeholder={row.status==='omitted'?undefined:row.raw??(row.slots?.length?undefined:known(row.value))}
    onChange={event=>native.onInput(edit.key,event.currentTarget.value)}
    onKeyDown={event=>{if(event.nativeEvent.isComposing)return;if(event.key==='Enter'){event.preventDefault();if(!native.disabled&&!native.busy&&valid)void native.onSave(edit.key,value.trim());}
     else if(event.key==='Escape'&&value){event.stopPropagation();native.onInput(edit.key,undefined);}}}/>
   <Button type="button" size="sm" data-testid="native-operand-save" disabled={native.disabled||native.busy||!valid} onClick={()=>void native.onSave(edit.key,value.trim())}>{text('保存此操作数','Save this operand')}</Button>
  </div>
  {!!value.trim()&&!valid&&<small>{nativeParameterStatus('invalid_value')}</small>}
  {edit.affectedStages&&edit.affectedStages.length>1&&<small>{text('同一操作数影响本次调用阶段','This operand affects stages in this invocation')} · {edit.affectedStages.join(', ')}</small>}
 </div>;
}

/** A group primary row is already resolved by the receipt-backed roadmap view.
 * Use exactly its projected slots, not a second lookup by keyword or filename. */
export function ScientificNativePrimaryRow({row,label,source,native}:{row:TaskNativeParameterRow;label:string;source:NonNullable<ScientificNativeControls['source']>;native?:ScientificNativeControls}){
 const origins=[row.source,...(row.sources??[])].filter((origin):origin is ScientificSource=>!!origin);
 const lines=useMemo(()=>source.text.split(/\r\n|\r|\n/),[source.text]);
 return <div className="scientific-row" data-scientific-row={row.id} data-stage={row.stage}>
  <div>{rowStatus(row)}{row.unit&&<> · <small>{row.unit}</small></>}</div>
  {row.source?.kind==='native'&&row.source.path===source.path&&row.source.line!=null&&row.stage!=null&&
   <pre className="scientific-raw" tabIndex={0}>{lines[row.source.line-1]??row.raw}</pre>}
  {origins.map((origin,index)=><Source key={index} source={origin}/>)}
  {native&&<ScientificNativeOperand row={row} label={label} native={native}/>}
  {row.slots?.map((slot,index)=><ScientificNativePrimaryRow key={slot.id+':'+index} row={slot} label={label+' · '+scientificRowLabel(slot.id)} source={source} native={native}/>)}
  {row.stage!=null&&row.source?.kind==='native'&&row.source.path===source.path&&<small>SHA256 · {source.sha256} · {source.size} bytes</small>}
 </div>;
}

function Source({source,onPreview}:{source:ScientificSource;onPreview?:ScientificParameterEditorProps['onPreview']}){
 const label=scientificSourceLabel(source);
 if(!label)return null;
 return <div className="scientific-provenance"><code>{label}</code>{source.path&&onPreview&&<Button type="button" size="sm" onClick={()=>onPreview(source.path!)}>{t('预览实际文件')}</Button>}</div>;
}

export function isScientificSourceConflict(row:TaskNativeParameterRow):boolean{
 return row.status==='unknown'&&!!row.reason&&['ambiguous','conflicting-ensemble','conflicting-input-role','conflict','redirected'].includes(row.reason);
}

export function scientificBlockedFields(projection:TaskNativeParameterProjection|undefined,parameters:Record<string,unknown>):Set<string>{
 const keys=new Set<string>();
 const visit=(row:TaskNativeParameterRow)=>{
  const conflict=isScientificSourceConflict(row);
  const origins=[row.source,...(row.sources??[])];
  if(conflict||row.status==='unknown'&&(row.field||origins.some(source=>source?.kind==='field'))){
   const fields=new Set(origins.flatMap(source=>source?.kind==='field'&&source.key?[source.key]:[]));
   if(row.field)fields.add(row.field.key);
   for(const key of fields){
    if(!isFieldKey(key))continue;
    const value=parameterValue(parameters,key);
    // Only an exact declared draft field that is simply empty remains fillable.
    // An ambiguous/mirrored native source is not authorization to edit the form.
    if(conflict||row.field?.key!==key||row.reason||origins.some(source=>source&&source.kind!=='field')||value!=null&&value!=='')keys.add(key);
   }
  }
  row.slots?.forEach(visit);
 };
 projection?.sections.forEach(section=>section.rows.forEach(visit));
 return keys;
}

function renderable(row:TaskNativeParameterRow,tier:boolean,parentTier=false):boolean{
 const advanced=row.advanced??parentTier;
 return advanced===tier||!!row.slots?.some(slot=>renderable(slot,tier,advanced));
}

export function ScientificParameterEditor({fields,projection,native,nativeStatus,details,forceDetails,groupClassName,...form}:ScientificParameterEditorProps){
 const [preview,setPreview]=useState<{id:string;line?:number}>(),previewId=useId();
 const sections=projection?.supported?projection.sections:[];
 const fieldByKey=new Map(fields.map(field=>[field.key,field]));
 const represented=new Set<string>(),blockedFields=scientificBlockedFields(projection,form.parameters);
 const identify=(row:TaskNativeParameterRow)=>{
  if(row.field&&fieldByKey.has(row.field.key))represented.add(row.field.key);
  row.slots?.forEach(identify);
 };
 sections.forEach(section=>section.rows.forEach(identify));
 const {primary,advanced}=moduleFields(fields.filter(field=>!represented.has(field.key)));
 const drawFields=(items:TaskField[])=>items.some(field=>field.reference_only||blockedFields.has(field.key))?items.map(field=><ParameterFields key={field.key} {...form} fields={[field]} disabled={form.disabled||field.reference_only||blockedFields.has(field.key)}/>):<ParameterFields {...form} fields={items}/>;
 const missing=advanced.filter(field=>fieldMissing(field,form.parameters)).length;
 const source=native?.source;
 const previewOpen=!!source&&preview?.id===source.id;
 const sourceLines=useMemo(()=>source?.text.split(/\r\n|\r|\n/),[source?.text]);
 function drawRows(rows:TaskNativeParameterRow[],tier:boolean,parentTier=false,parentLabel=''){
  return rows.map((row,index)=>{
   if(!renderable(row,tier,parentTier))return null;
   const isAdvanced=row.advanced??parentTier,ownTier=isAdvanced===tier,field=ownTier&&row.field?fieldByKey.get(row.field.key):undefined;
   const title=field?t(parameterDisplayLabel(field)):scientificRowLabel(row.id);
   const unsafeFieldMapping=isScientificSourceConflict(row)||!!field&&blockedFields.has(field.key);
   const label=[parentLabel,title,row.stage!=null?text('阶段','Stage')+' '+row.stage:null].filter(Boolean).join(' · ');
   const origins=[row.source,...(row.sources??[])].filter((item):item is ScientificSource=>!!item);
   const origin=row.source;
   const line=origin?.kind==='native'&&origin.path===source?.path&&origin.line!=null?sourceLines?.[origin.line-1]:undefined;
   const raw=ownTier&&!parentLabel&&row.status!=='not-applicable'?(line??row.raw):undefined;
   const reason=row.reason==='unsupported-directive'?text('此指令没有已验证的解析规则','No verified display rule for this directive'):row.reason&&nativeParameterStatus(row.reason);
   const context=[row.product,row.mode,row.condition==='only-if-no-input-velocities'?text('仅当输入无速度','Only if the input has no velocities'):row.condition==='maximum-displacement'?scientificRowLabel(row.condition):undefined,
    row.appliesBias===false?text('仅观测，不施加偏置','Observation only; no bias applied'):null].filter(Boolean);
   return <li key={row.id+':'+index} data-scientific-row={row.id} data-stage={row.stage} className="scientific-row">
    <div className="scientific-row-title"><strong>{title}</strong>{row.stage!=null&&<span className="tag">{text('阶段','Stage')} {row.stage}</span>}{row.unit&&<small>{row.unit}</small>}</div>
    {ownTier&&<>
     {(!field||row.status!=='known')&&(!row.slots?.length||row.status!=='known'||row.id==='elements'||row.edit)&&<div>{rowStatus(row)}</div>}
     {field&&<ParameterFields {...form} fields={[{...field,unit:field.unit??row.unit}]} disabled={form.disabled||field.reference_only||unsafeFieldMapping}/>}
     {context.length>0&&<div className="muted">{context.join(' · ')}</div>}
     {row.status==='unknown'&&reason&&<small>{reason}</small>}
     {raw!==undefined&&<pre tabIndex={0} className="scientific-raw">{raw}</pre>}
     {origins.map((origin,i)=><Source key={i} source={origin} onPreview={source&&origin.path===source.path?()=>setPreview({id:source.id,line:origin.line}):undefined}/>)}
     {native&&row.edit&&source&&!unsafeFieldMapping&&<ScientificNativeOperand row={row} label={label} native={{...native,disabled:form.disabled||native.disabled}}/>}
    </>}
    {row.slots?.length?<ul className="scientific-slots">{drawRows(row.slots,tier,isAdvanced,label)}</ul>:null}
   </li>;
  });
 }
 function drawSections(tier:boolean){return sections.map(section=>section.rows.some(row=>renderable(row,tier))&&<section key={section.id} className="scientific-section" data-scientific-section={section.id} data-tier={tier?2:1}>
  <h4>{scientificRowLabel(section.id)}</h4><ul>{drawRows(section.rows,tier)}</ul>
 </section>);}
 const hasDetails=advanced.length||sections.some(section=>section.rows.some(row=>renderable(row,true)))||projection?.nativeDetails?.length||source||details;
 return <>
  {nativeStatus}
  {drawSections(false)}
  {!!primary.length&&drawFields(primary)}
  {!!hasDetails&&<Disclosure variant="section" className={groupClassName??'advanced-field-group'} forceOpen={forceDetails}
   summary={<>{t('二级参数')}{advanced.length>0&&<span className="tag">{advanced.length}</span>}{missing>0&&<small>{t('待补充')} · {missing}</small>}</>}>
   {drawSections(true)}
   {!!advanced.length&&drawFields(advanced)}
   {!!projection?.nativeDetails?.length&&<Disclosure summary={text('其余原生行','Other native lines')}>
    <ul className="scientific-native-details">{projection.nativeDetails.map(row=><li key={row.source.line}><pre tabIndex={0} className="scientific-raw">{row.raw}</pre><Source source={row.source} onPreview={source?()=>setPreview({id:source.id,line:row.source.line}):undefined}/></li>)}</ul>
   </Disclosure>}
   {source&&<Disclosure summary={text('已核对的原生来源','Verified native source')}><code>{source.path}</code><p>SHA256 · {source.sha256} · {source.size} bytes</p>
    <Button type="button" aria-controls={previewOpen?previewId:undefined} aria-expanded={previewOpen} onClick={()=>setPreview(previewOpen?undefined:{id:source.id})}>{previewOpen?t('关闭预览'):t('预览实际文件')}</Button></Disclosure>}
   {details}
  </Disclosure>}
  {source&&previewOpen&&preview&&<section id={previewId} className="scientific-source-preview" aria-label={t('实际文件预览')}><code>{source.path}{preview.line!=null?' · '+text('行','Line')+' '+preview.line:''}</code>
   <Button type="button" size="sm" onClick={()=>setPreview(undefined)}>{t('关闭预览')}</Button>
   {preview.line!=null&&sourceLines?.[preview.line-1]!==undefined&&<pre className="scientific-raw" tabIndex={0}>{sourceLines[preview.line-1]}</pre>}
   <Disclosure summary={text('完整原文','Full source text')} forceOpen={preview.line==null}><pre tabIndex={0}>{source.text}</pre></Disclosure>
  </section>}
 </>;
}
