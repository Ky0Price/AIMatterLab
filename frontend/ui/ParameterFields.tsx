import Field from './Field';
import Disclosure from './Disclosure';
import Button from './Button';
import {parameterDisplayLabel,parameterEditNotes} from "./parameter-label.mjs";

import {useState} from 'react';
import {FolderOpen,FileText,Plus,X} from 'lucide-react';
import {moduleFields,partitionFields} from "./task-fields.mjs";
import {inferField,parameterValue,fieldMissing,type TaskField} from "../../contracts/workflows/task-fields.mjs";
import {workflowInputPathKey,workflowInputRoles,workflowReferenceKeys} from "../../contracts/workflows/task-input-fields.mjs";

import {invoke} from '../api/studio';
import {wslPath} from './presentation/paths';
import {t} from './i18n';

type FileRole={key:string;label:string;section:string};
type WorkflowFileView={listed:Set<string>;roles:Map<string,FileRole[]>;boundValues:Map<string,Map<string,string>>;references:Set<string>;managedManifest:boolean};
type WorkflowStepFields={title:string;fields:TaskField[]};

export function workflowFileView(steps:WorkflowStepFields[],parameters:Record<string,any>,savedSteps?:WorkflowStepFields[]):WorkflowFileView{
 const paths=Array.isArray(parameters.files)?parameters.files.filter((file:unknown)=>typeof file==='string') as string[]:[];
 const listed=new Set(paths.map(path=>savedSteps?workflowInputPathKey(path):path));
 const labels=new Map<string,FileRole>();
 for(const step of steps)for(const field of step.fields){
  if(isFileField(field,parameterValue(parameters,field.key)))labels.set(field.key,{key:field.key,label:parameterDisplayLabel(field),section:step.title});
 }
 const roles=new Map<string,FileRole[]>(),boundValues=new Map<string,Map<string,string>>();
 if(savedSteps)for(const [path,bindings] of workflowInputRoles(savedSteps,parameters)){
  const entries=new Map<string,FileRole>();
  for(const {key,value} of bindings){
   const role=labels.get(key);
   if(!role)continue;
   entries.set(key,role);
   const values=boundValues.get(key)||new Map<string,string>();
   values.set(value,path);
   boundValues.set(key,values);
  }
  if(entries.size)roles.set(path,[...entries.values()]);
 }
 return {listed,roles,boundValues,references:workflowReferenceKeys(savedSteps,parameters.engine),managedManifest:!!savedSteps};
}

function isFileField(field:TaskField,value:unknown){
 return field.type==='file'||field.type==='files'||isFileList(field,value);
}

function isFileList(field:TaskField,value:unknown){
 return Array.isArray(value)&&(field.key==='files'||value.length>0&&value.every(item=>typeof item==='string'&&/^(?:[A-Za-z]:)?[\\/]/.test(item)));
}

export function ParameterFields({fields,parameters,onChange,onError,onPreview,onChooseFile,disabled=false,manualEdits,fileView,compact=false}:{fields:TaskField[];parameters:Record<string,any>;manualEdits?:Readonly<Record<string,number>>;onChange:(key:string,value:any)=>void;onError:(error:unknown)=>void;onPreview?:(path:string)=>void;onChooseFile?:()=>Promise<string|null>;disabled?:boolean;fileView?:WorkflowFileView;compact?:boolean}){
 return <div className="parameter-fields">{fields.map(field=><ParameterInput key={field.key} field={field} value={parameterValue(parameters,field.key)} missing={fieldMissing(field,parameters)} onChange={value=>onChange(field.key,value)} onError={onError} onPreview={onPreview} onChooseFile={onChooseFile} disabled={disabled} manualEdits={manualEdits} fileView={fileView} compact={compact}/>)}</div>;
}
export function GroupedParameterFields(props:Parameters<typeof ParameterFields>[0]&{compact?:boolean}){
 const {primary,advanced}=props.compact?moduleFields(props.fields):partitionFields(props.fields);
 const missing=advanced.filter(field=>fieldMissing(field,props.parameters)).length;
 return <>
  {primary.length>0&&<ParameterFields {...props} fields={primary}/>}
  {advanced.length>0&&<Disclosure variant="section" className="advanced-field-group" forceOpen={!props.compact&&missing>0}
   summary={<>{t(props.compact?'二级参数':'高级参数')} <span className="tag">{advanced.length}</span>{props.compact&&missing>0&&<small>{t('待补充')} · {missing}</small>}</>}
  ><ParameterFields {...props} fields={advanced}/></Disclosure>}
 </>;
}
function ParameterInput({field,value,missing,onChange,onError,onPreview,onChooseFile,disabled,manualEdits,fileView,compact}:{field:TaskField;value:any;missing:boolean;onChange:(value:any)=>void;onError:(error:unknown)=>void;onPreview?:(path:string)=>void;onChooseFile?:()=>Promise<string|null>;disabled:boolean;manualEdits?:Readonly<Record<string,number>>;fileView?:WorkflowFileView;compact:boolean}){
 const [advanced,setAdvanced]=useState(''),[emptyMatrix,setEmptyMatrix]=useState(false),[manualPath,setManualPath]=useState('');
 if(isFileList(field,value))field={...field,type:'files'};

 const fileField=isFileField(field,value),manifest=field.key==='files'&&fileField;
 const notes=parameterEditNotes(field,manualEdits);
 const reference=!!fileView?.references.has(field.key);
 const implicit=(value===undefined||value===null||value==='')&&!field.required&&Object.hasOwn(field,'default');if(implicit)value=field.default;
 async function pickFile(){if(onChooseFile&&!reference)return onChooseFile();const selected=await invoke<string>('file.choose');return selected?wslPath(selected):null;}
 async function choose(){try{const file=await pickFile();if(file)onChange(file);}catch(e){onError(e);}}
 async function appendFile(){try{const file=await pickFile();if(!file)return;const items=Array.isArray(value)?value:[];if(!items.includes(file))onChange([...items,file]);}catch(e){onError(e);}}
 const grouped=field.type==='files'||field.type==='list'||field.type==='object'&&!compact;
 const control=(attrs:Parameters<React.ComponentProps<typeof Field>['children']>[0])=>{
 let widget;
 if(field.type==='files')widget=<div><Button aria-label={t('添加文件')} disabled={disabled} onClick={()=>void appendFile()}><FolderOpen size={14}/>{t('添加文件')}</Button><Disclosure className="manual-file-import" summary={t('手输文件路径')}><input aria-label={t('新文件路径')} disabled={disabled} value={manualPath} onChange={e=>setManualPath(e.target.value)}/><Button aria-label={t('添加路径')} disabled={disabled||!manualPath.trim()} onClick={()=>{const path=wslPath(manualPath.trim()),items=Array.isArray(value)?value:[];if(!items.includes(path))onChange([...items,path]);setManualPath('');}}>{t('添加路径')}</Button></Disclosure></div>;
 else if(field.type==='file')widget=<Button id={attrs.id} aria-describedby={attrs['aria-describedby']} disabled={disabled} onClick={()=>void choose()}><FolderOpen size={14}/>{t(value?'更换文件':'选择文件')}</Button>;
 else if(field.type==='boolean')widget=<span className="check-label"><input {...attrs} type="checkbox" disabled={disabled} checked={!!value} onChange={e=>onChange(e.target.checked)}/>{t(value?'是':'否')}</span>;
 else if(field.type==='select')widget=<select {...attrs} disabled={disabled} value={value??''} onChange={e=>onChange(e.target.value)}><option value="">{t('请选择')}</option>{field.options?.map(option=><option key={option} value={option}>{t(option)}</option>)}</select>;
 else if(['files','list'].includes(field.type)){
  const items=Array.isArray(value)?value:[];
  const pbc=field.type==='list'&&/(^|[._])pbc$/i.test(field.key)&&items.length===3&&items.every(item=>typeof item==='boolean');
  const matrix=field.type==='list'&&(items.length===0&&emptyMatrix||items.length>0&&items.length<=512&&items.every(row=>Array.isArray(row)&&row.length===3&&row.every(item=>item===null||typeof item==='number'&&Number.isFinite(item))));
  widget=pbc?<div className="pbc-axes">{items.map((item,index)=><span className="pbc-axis" key={index}><input disabled={disabled} aria-label={field.label+' '+['x','y','z'][index]} type="checkbox" checked={item} onChange={e=>onChange(items.map((value,i)=>i===index?e.target.checked:value))}/><span>{['x','y','z'][index]}</span><small>{t(item?'是':'否')}</small></span>)}</div>:matrix?<div className="parameter-matrix-wrapper"><small>{field.unit||''} · {t('行号从 0 开始')}</small><div className="parameter-matrix-scroll"><table className="parameter-matrix"><thead><tr><th>#</th>{['x','y','z'].map(axis=><th key={axis}>{axis}</th>)}<th/></tr></thead><tbody>{items.map((row,index)=><tr key={index}><th scope="row">{index}</th>{row.map((item:number|null,column:number)=><td key={column}><input disabled={disabled} aria-label={field.label+' '+index+' '+['x','y','z'][column]} type="number" step="any" value={item??''} onChange={e=>onChange(items.map((v,i)=>i===index?v.map((n:number|null,j:number)=>j===column?(e.target.value===''?null:Number(e.target.value)):n):v))}/></td>)}<td><Button variant="icon" size="sm" disabled={disabled} aria-label={t('删除行')+' '+index} onClick={()=>{if(items.length===1)setEmptyMatrix(true);onChange(items.filter((_,i)=>i!==index));}}><X size={13}/></Button></td></tr>)}</tbody></table></div><Button aria-label={t('添加行')} disabled={disabled||items.length>=512} onClick={()=>onChange([...items,[0,0,0]])}><Plus size={13}/>{t('添加行')}</Button></div>:<div className="parameter-list">{items.map((item,index)=><div className="parameter-list-row" key={index}>{item&&typeof item==='object'?<ParameterFields fields={Object.entries(item).map(([key,v])=>inferField(key,v))} parameters={item} disabled={disabled} onError={onError} onChange={(key,next)=>onChange(items.map((v,i)=>i!==index?v:Array.isArray(v)?v.map((item,j)=>String(j)===key?next:item):{...v,[key]:next}))}/>:typeof item==='boolean'?<input disabled={disabled} aria-label={field.label+' '+(index+1)} type="checkbox" checked={item} onChange={e=>onChange(items.map((v,i)=>i===index?e.target.checked:v))}/>:<input disabled={disabled} aria-label={field.label+' '+(index+1)} type={typeof item==='number'?'number':'text'} value={item??''} onChange={e=>onChange(items.map((v,i)=>i===index?(typeof item==='number'?(e.target.value===''?null:Number(e.target.value)):e.target.value):v))}/>}<Button variant="icon" size="sm" disabled={disabled} aria-label={t('删除条目')} onClick={()=>onChange(items.filter((_,i)=>i!==index))}><X size={13}/></Button></div>)}<div className="parameter-list-actions">{field.type==='files'&&<Button disabled={disabled} aria-label={t('选择文件')} onClick={()=>void appendFile()}><FolderOpen size={13}/>{t('选择文件')}</Button>}<Button disabled={disabled} onClick={()=>onChange([...items,typeof items[0]==='number'?0:typeof items[0]==='boolean'?false:''])}><Plus size={13}/>{t('添加条目')}</Button></div></div>;
 }else if(field.type==='object'){
  const editor=<textarea {...(compact?attrs:{})} disabled={disabled} value={advanced||JSON.stringify(value??{},null,2)} onChange={e=>setAdvanced(e.target.value)} onBlur={()=>{try{if(advanced){onChange(JSON.parse(advanced));setAdvanced('');}}catch(e){onError(e);}}}/>;
  widget=compact?editor:<Disclosure className="advanced-parameters" summary={t('高级对象编辑')}>{editor}</Disclosure>;
 }else if(field.type==='multiline')widget=<textarea {...attrs} disabled={disabled} rows={3} value={value??''} onChange={e=>onChange(e.target.value)}/>;
 else widget=<input {...attrs} disabled={disabled} type={['number','integer'].includes(field.type)?'number':'text'} step={field.type==='integer'?1:'any'} value={value??''} placeholder={missing?t('待补充'):t('未设置')} onChange={e=>onChange(['number','integer'].includes(field.type)?e.target.value===''?null:Number(e.target.value):e.target.value)}/>;
 return widget;
 };
 const hasDefault=Object.hasOwn(field,'default');
 const defaultValue=hasDefault&&<span>{t(implicit?'使用引擎默认值':'引擎默认值')} · {JSON.stringify(field.default)}</span>;
 const defaultSource=field.default_source&&<div>{t('默认值来源')} · {field.default_source}</div>;
 const showNotes=!!notes||compact&&!!(field.description||field.default_source||field.display?.reason);
 const files:unknown[]=fileField?(field.type==='files'?Array.isArray(value)?value:[]:[value]):[];
 const manifestKeys=new Set<string>(),managedManifest=manifest&&fileView?.managedManifest;
 return <div className={['parameter-field',fileField&&'parameter-field-files',missing&&'missing-field'].filter(Boolean).join(' ')} data-field={field.key}><Field
  label={t(parameterDisplayLabel(field))} required={field.required}
  unit={compact||['number','integer','text'].includes(field.type)?field.unit:undefined}
  description={notes||compact?undefined:field.description} defaultSource={hasDefault||!compact&&field.default_source?<>{defaultValue}{!compact&&defaultSource}</>:undefined} group={grouped} error={missing?t('待补充'):undefined}>
  {control}
 </Field>
 {hasDefault&&missing&&<Button size="sm" disabled={disabled} onClick={()=>onChange(field.default)}>{t('使用默认值')}</Button>}
 {showNotes&&<Disclosure className="parameter-notes" summary={t(notes?'已手动修改':'来源与说明')}><p>{t('字段标识')} · <code>{field.key}</code></p>
  {field.description&&<p>{notes&&t('原始字段说明')+' · '}{field.description}</p>}
  {compact&&defaultSource}{compact&&field.display?.reason&&<p>{field.display.reason}</p>}
 </Disclosure>}
 {manifest&&fileView&&<p className="parameter-file-caption muted">{t('执行输入清单')}{fileView.roles.size>0&&' · '+t('有用途的文件在对应字段修改。')}</p>}
 {files.map((path,index)=>{
  if(typeof path!=='string'||!path)return null;
  const pathKey=fileView?.managedManifest?workflowInputPathKey(path):path;
  if(managedManifest&&manifestKeys.has(pathKey))return null;
  manifestKeys.add(pathKey);
  const roles=manifest?fileView?.roles.get(path):undefined;
  const boundPath=fileView?.boundValues.get(field.key)?.get(path);
  const listed=fileView&&!manifest&&(fileView.listed.has(pathKey)||!!boundPath);
  const sameEntry=(file:unknown,i:number)=>i===index||managedManifest&&workflowInputPathKey(file)===pathKey;
  return <ParameterFileRow key={index} path={path} roles={roles}
   membership={fileView&&!manifest?(listed?'在执行清单中':reference?'仅供参考':'未列入执行清单'):undefined}
   disabled={disabled} onPreview={onPreview?()=>onPreview(boundPath??path):undefined}
   onReplace={next=>onChange(field.type==='files'?files.flatMap((file,i)=>i===index?[next]:sameEntry(file,i)?[]:[file]):next)}
   onRemove={()=>onChange(field.type==='files'?files.filter((file,i)=>!sameEntry(file,i)):'')}/>;
 })}
 </div>;
}

function ParameterFileRow({path,roles,membership,disabled,onPreview,onReplace,onRemove}:{
 path:string;roles?:FileRole[];membership?:string;disabled:boolean;onPreview?:()=>void;onReplace:(path:string)=>void;onRemove:()=>void;
}){
 const name=path.split(/[\\/]/).at(-1)||path;
 const [edit,setEdit]=useState<{original:string;value:string}|null>(null);
 const currentEdit=edit?.original===path?edit:null;
 function savePath(){
  setEdit(null);
  if(!disabled&&currentEdit&&currentEdit.value.trim()&&currentEdit.value!==path)onReplace(currentEdit.value);
 }
 return <div className="parameter-file parameter-input-file">
  <div className="parameter-file-name"><FileText size={13} aria-hidden="true"/><strong title={path}>{name}</strong></div>
  {roles?<ul className="parameter-file-roles">{roles.map(role=><li key={role.key}>{t(role.section)} · {t(role.label)}</li>)}</ul>:
   <div className="parameter-file-actions">
    {membership&&<small className="parameter-file-membership">{t(membership)}</small>}
    {onPreview&&<Button disabled={disabled} aria-label={t('预览实际文件')+' '+name} onClick={onPreview}>{t('预览实际文件')}</Button>}
    <Button variant="icon" size="sm" aria-label={t('移除文件')+' · '+name} disabled={disabled} onClick={onRemove}><X size={13}/></Button>
   </div>}
  <Disclosure summary={t('完整路径')}>
   {roles?<code>{path}</code>:<input aria-label={t('文件路径')+' · '+name} value={currentEdit?.value??path} disabled={disabled}
    onChange={event=>setEdit({original:path,value:event.currentTarget.value})} onBlur={savePath}
    onKeyDown={event=>{
     if(event.key==='Enter'){event.preventDefault();savePath();}
     if(event.key==='Escape'&&currentEdit){event.preventDefault();event.stopPropagation();setEdit(null);}
    }}/>}
  </Disclosure>
 </div>;
}
