import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowRight,GitBranch,MousePointer2,Plus} from 'lucide-react';
import type {FrontendFsmButton,FrontendFsmChange,FrontendFsmEdge,FrontendFsmIssue,FrontendFsmNode,FrontendFsmSnapshot} from '../../../contracts/dto/frontend-fsm';
import {operationErrorMessage} from '../../api/operation-diagnostics';
import Button from '../../ui/Button';
import {useConfirm} from '../../ui/ConfirmDialog';
import Disclosure from '../../ui/Disclosure';
import {getLanguage,t} from '../../ui/i18n';
import Notice from '../../ui/Notice';
import {LoadingState} from '../../ui/States';
import type {FrontendFsmClient} from './useFrontendFsm';
import './custom-fsm.css';

type Entry={kind:'button';value:FrontendFsmButton}|{kind:'node';value:FrontendFsmNode}|{kind:'edge';value:FrontendFsmEdge};
type Draft={entry:Entry;original:Entry|null;revision:number;builtin?:boolean};
type Choice={id:string;label:string;labelEn?:string};
const labels={button:'按钮',node:'节点',edge:'连线'} as const;
const reasons:Record<FrontendFsmIssue['reason'],string>={
 'missing-source':'起始节点不可用',
 'missing-target':'目标节点不可用',
 'missing-action':'绑定的功能不可用',
 'missing-placement':'原显示位置不可用',
 'missing-builtin-button':'此版本未提供原内置按钮',
};
const labelFor=(choice:Choice)=>getLanguage()==='en'?choice.labelEn??choice.label:choice.label;
const choiceLabel=(choices:Choice[],id:string)=>{const found=choices.find(choice=>choice.id===id);return found?labelFor(found):id;};
const nodeChoices=(snapshot:FrontendFsmSnapshot)=>[...snapshot.catalog.nodes,...snapshot.nodes];
const newId=(kind:Entry['kind'])=>`user.${kind}-${crypto.randomUUID()}`;

function ChoiceField({label,value,choices,onChange,testId}:{label:string;value:string;choices:Choice[];onChange:(id:string)=>void;testId:string}){
 return <label className="settings-field">{t(label)}<select data-testid={testId} value={value} onChange={event=>onChange(event.target.value)}>
  {!choices.some(choice=>choice.id===value)&&<option value={value}>{value||t('请选择')}</option>}
  {choices.map(choice=><option key={choice.id} value={choice.id}>{labelFor(choice)}</option>)}
 </select></label>;
}

function editChange(entry:Entry):FrontendFsmChange{
 const label=entry.value.label.trim();
 switch(entry.kind){
  case 'button':{
   const action=entry.value.action;
   return {kind:'put-button',button:{...entry.value,label,action:action.kind==='draft'?{...action,prompt:action.prompt.trim()}:action}};
  }
  case 'node':{
   const {description,...node}=entry.value;
   return {kind:'put-node',node:{...node,label,...description?.trim()?{description:description.trim()}: {}}};
  }
  case 'edge':{
   const {draft,...edge}=entry.value;
   return {kind:'put-edge',edge:{...edge,label,...draft?.trim()?{draft:draft.trim()}: {}}};
  }
 }
}

function validEntry(entry:Entry){
 if(!entry.value.label.trim())return false;
 if(entry.kind==='button'&&entry.value.action.kind==='draft')return !!entry.value.action.prompt.trim();
 if(entry.kind==='edge'&&entry.value.draft!==undefined)return !!entry.value.draft.trim();
 return true;
}

export default function CustomFsmSettings({client,disabled,onAskRepair}:{client:FrontendFsmClient;disabled?:boolean;onAskRepair?:()=>void}){
 const {snapshot,readError,reading,read,edit}=client;
 const [draft,setDraft]=useState<Draft|null>(null);
 const [feedback,setFeedback]=useState<{severity:'warning'|'error'|'success';message:string}|null>(null);
 const [saving,setSaving]=useState(false);
 const pending=useRef(false),mounted=useRef(false);
 const labelInput=useRef<HTMLInputElement>(null);
 const confirm=useConfirm();
 const draftId=draft?.entry.value.id;
 const active=disabled||saving;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{labelInput.current?.focus();},[draftId]);

 if(!snapshot)return <div className="custom-fsm-settings" data-testid="ui-customization-settings">
  {readError?<Notice severity="error" action={<Button size="sm" onClick={()=>void read(true)} loading={reading}>{t('重试读取')}</Button>}>{readError}</Notice>:<LoadingState label={t('正在读取自定义界面设置…')}/>}
 </div>;

 const current=snapshot;
 const nodes=nodeChoices(current);
 const {catalog}=current;
 const pendingReview=Boolean(current.previousBaseRevision&&current.previousBaseRevision!==current.baseRevision);
 const overrides=new Map(current.buttons.map(button=>[button.id,button]));
 const changed=draft&&draft.revision!==current.revision;
 const issues=new Map<string,FrontendFsmIssue[]>();
 for(const issue of current.issues){
  const key=`${issue.kind}:${issue.id}`;
  issues.set(key,[...(issues.get(key)??[]),issue]);
 }

 function begin(entry:Entry,existing=true,builtin=false){
  setFeedback(null);
  setDraft({entry,original:existing?entry:null,revision:current.revision,builtin});
 }

 function add(kind:Entry['kind']){
  const id=newId(kind),label='';
  switch(kind){
   case 'button':begin({kind,value:{id,label,placement:'workspace-header',action:{kind:'action',id:'home'},enabled:true}},false);break;
   case 'node':begin({kind,value:{id,label}},false);break;
   case 'edge':begin({kind,value:{id,label,from:nodes[0]?.id??'',to:nodes[1]?.id??nodes[0]?.id??'',enabled:true}},false);break;
  }
 }

 function update(entry:Entry){setDraft(previous=>previous?{...previous,entry}:previous);}

 async function persist(changes:FrontendFsmChange[],revision:number){
  if(pending.current||disabled)return;
  pending.current=true;setSaving(true);setFeedback(null);
  try{
   const result=await edit({expectedRevision:revision,changes});
   if(!mounted.current)return;
   if(result.status==='conflict'){
    setFeedback({severity:'warning',message:t('设置已在别处更新。请核对最新配置后再保存。')});
    return;
   }
   setDraft(null);setFeedback({severity:'success',message:t('自定义界面设置已保存。')});
  }catch(error){
   if(mounted.current)setFeedback({severity:'error',message:operationErrorMessage('ui-customization.save',error,t('自定义界面设置暂时无法保存。'))});
  }finally{
   pending.current=false;
   if(mounted.current)setSaving(false);
  }
 }

 const builtins=new Set(catalog.buttons.map(button=>button.id));
 function retiredOverride(selected:Draft){
  const {entry,original}=selected;
  return entry.kind==='button'&&original?.kind==='button'&&entry.value.id.startsWith('builtin.')&&!builtins.has(entry.value.id)?entry.value:null;
 }
 function save(event:FormEvent){
  event.preventDefault();
  if(!draft||changed||!validEntry(draft.entry))return;
  const replacement=retiredOverride(draft);
  if(replacement){
   // Commit the replacement and removal together; an invalid target keeps the old record.
   const value={...replacement,id:newId('button')};
   void persist([{kind:'remove-button',id:replacement.id},editChange({kind:'button',value})],draft.revision);
   return;
  }
  void persist([editChange(draft.entry)],draft.revision);
 }

 async function remove(selected:Draft){
  const {entry,builtin,revision}=selected;
  const accepted=await confirm({title:t(builtin?'恢复内置按钮':'移除自定义配置'),target:entry.value.label,
   consequence:t(builtin?'将恢复软件提供的名称、位置与功能。':entry.kind==='node'?'引用此节点的配置将保留，等待你修复。':'此配置将从当前界面移除。'),
   confirmLabel:t(builtin?'恢复内置按钮':'确认移除'),tone:builtin?'default':'danger',testId:'custom-fsm-confirm-remove'});
  if(accepted&&mounted.current)await persist([{kind:`remove-${entry.kind}`,id:entry.value.id}],revision);
 }

 function row(entry:Entry,{builtin=false,hasOverride=true}:{builtin?:boolean;hasOverride?:boolean}={}){
  const {kind,value}=entry;
  const flagged=issues.get(`${kind}:${value.id}`)??[];
  const state=flagged.length?'待修复':builtin&&!hasOverride?'内置':kind!=='node'&&entry.value.enabled===false?(builtin?'使用内置设置':'已停用'):'';
  const actionLabel=(button:FrontendFsmButton)=>button.action.kind==='draft'?t('填入 Agent 草稿'):button.action.kind==='action'?choiceLabel(catalog.actions,button.action.id):choiceLabel(nodes,button.action.target);
  const details=entry.kind==='button'?`${choiceLabel(catalog.placements,entry.value.placement)} · ${actionLabel(entry.value)}`:
   entry.kind==='edge'?`${choiceLabel(nodes,entry.value.from)} → ${entry.value.draft?t('填入 Agent 草稿'):choiceLabel(nodes,entry.value.to)}`:entry.value.description;
  const published=builtin&&hasOverride&&pendingReview?catalog.buttons.find(button=>button.id===value.id):undefined;
  return <li key={value.id} className="custom-fsm-entry" data-testid={`custom-fsm-config-${value.id}`}>
   <div className="custom-fsm-entry-main"><strong>{value.label}</strong>{details&&<span className="muted">{details}</span>}
    {published&&<small className="muted">{t('当前内置设置')} · {labelFor(published)} · {choiceLabel(catalog.placements,published.placement)} · {actionLabel(published)}</small>}
    {state&&<span className={flagged.length?'custom-fsm-issue':'muted'}>{t(state)}</span>}
    {flagged.map(issue=><small key={`${issue.reason}:${issue.reference}`} className="custom-fsm-issue">{t(reasons[issue.reason])} · <code>{issue.reference}</code></small>)}
   </div>
   <Button size="sm" disabled={active} aria-label={`${t('编辑')} ${value.label}`} data-testid={`custom-fsm-edit-${value.id}`} onClick={()=>begin(entry,hasOverride,builtin)}>{t('编辑')}</Button>
  </li>;
 }

 function promptField(value:string,onChange:(prompt:string)=>void){
  return <label className="settings-field">{t('Agent 草稿内容')}<textarea rows={4} maxLength={catalog.draft?.maxLength??2000} required data-testid="custom-fsm-draft-prompt" value={value} onChange={event=>onChange(event.target.value)}/></label>;
 }

 function fields(entry:Entry){
  switch(entry.kind){
   case 'button':{
    const {value}=entry;
    const target=value.action;
    return <>
     <ChoiceField label="显示位置" testId="custom-fsm-placement" choices={catalog.placements} value={value.placement} onChange={id=>update({kind:'button',value:{...value,placement:id as FrontendFsmButton['placement']}})}/>
     <label className="settings-field">{t('区域内顺序（数字小的在前）')}<input type="number" step={1} placeholder="0" data-testid="custom-fsm-order" value={value.order??''} onChange={event=>{
      const {order:previous,...button}=value;
      const order=event.currentTarget.valueAsNumber;
      update({kind:'button',value:Number.isFinite(order)?{...button,order}:button});
     }}/></label>
     <ChoiceField label="按钮用途" testId="custom-fsm-target-kind" choices={[{id:'action',label:t('打开内置功能')},{id:'navigate',label:t('前往节点')},...catalog.draft?[{id:'draft',label:t('填入 Agent 草稿')}]:[]]} value={target.kind} onChange={kind=>update({kind:'button',value:{...value,action:kind==='action'?{kind:'action',id:'home'}:kind==='draft'?{kind:'draft',prompt:''}:{kind:'navigate',target:nodes[0]?.id??''}}})}/>
     {target.kind==='action'?<ChoiceField label="绑定功能" testId="custom-fsm-action" value={target.id} choices={catalog.actions} onChange={id=>update({kind:'button',value:{...value,action:{kind:'action',id:id as typeof target.id}}})}/>:target.kind==='navigate'?<ChoiceField label="目标节点" testId="custom-fsm-target" value={target.target} choices={nodes} onChange={id=>update({kind:'button',value:{...value,action:{kind:'navigate',target:id}}})}/>:promptField(target.prompt,prompt=>update({kind:'button',value:{...value,action:{kind:'draft',prompt}}}))}
     <label className="check-label"><input type="checkbox" data-testid="custom-fsm-enabled" checked={value.enabled!==false} onChange={event=>update({kind:'button',value:{...value,enabled:event.target.checked}})}/>{t(draft?.builtin?'启用此按钮自定义':'启用按钮')}</label>
    </>;
   }
   case 'edge':{
    const {value}=entry;
    const draftTarget=catalog.draft?.target;
    return <>
     <ChoiceField label="起始节点" testId="custom-fsm-from" choices={nodes} value={value.from} onChange={from=>update({kind:'edge',value:{...value,from}})}/>
     {(draftTarget||value.draft!==undefined)&&<ChoiceField label="连线用途" testId="custom-fsm-target-kind" choices={[{id:'navigate',label:t('前往节点')},...draftTarget?[{id:'draft',label:t('填入 Agent 草稿')}]:[]]} value={value.draft===undefined?'navigate':'draft'} onChange={kind=>update({kind:'edge',value:kind==='draft'&&draftTarget?{...value,to:draftTarget,draft:''}:{...value,to:nodes[0]?.id??'',draft:undefined}})}/>}
     {value.draft===undefined?<ChoiceField label="目标节点" testId="custom-fsm-target" choices={nodes} value={value.to} onChange={to=>update({kind:'edge',value:{...value,to}})}/>:promptField(value.draft,draft=>update({kind:'edge',value:{...value,draft}}))}
     <label className="check-label"><input type="checkbox" data-testid="custom-fsm-enabled" checked={value.enabled!==false} onChange={event=>update({kind:'edge',value:{...value,enabled:event.target.checked}})}/>{t('启用连线')}</label>
    </>;
   }
   case 'node':return <label className="settings-field">{t('节点说明')}<textarea rows={3} maxLength={500} data-testid="custom-fsm-description" value={entry.value.description??''} onChange={event=>update({kind:'node',value:{...entry.value,description:event.target.value}})}/></label>;
  }
 }

 return <div className="custom-fsm-settings" data-testid="ui-customization-settings">
  {readError&&<Notice severity="warning" action={<Button size="sm" onClick={()=>void read(true)} loading={reading}>{t('重试读取')}</Button>}>{readError}</Notice>}
  {(pendingReview||current.issues.length>0)&&<Notice severity="warning" data-testid="custom-fsm-compatibility" action={<>
   {onAskRepair&&<Button size="sm" disabled={active||!!draft} data-testid="custom-fsm-ask-agent" onClick={onAskRepair}>{t('请 Agent 协助修复')}</Button>}
   {pendingReview&&<Button size="sm" disabled={active||!!draft} data-testid="custom-fsm-review" onClick={()=>void persist([{kind:'review-base',baseRevision:current.baseRevision}],current.revision)}>{t('确认已核对版本')}</Button>}
  </>}>{t(current.issues.length?'部分自定义配置在当前版本无法使用。可编辑下方待修复项。':'界面版本已更新。请核对保存的自定义配置。')}
   {pendingReview&&<div className="custom-fsm-compatibility-revision"><code>{current.previousBaseRevision} → {current.baseRevision}</code></div>}
  </Notice>}
  {feedback&&<Notice severity={feedback.severity} data-testid="custom-fsm-feedback">{feedback.message}</Notice>}
  {draft&&<form className="custom-fsm-editor" onSubmit={save} data-testid="custom-fsm-editor">
   <h3>{t(draft.original||draft.builtin?'编辑自定义配置':'添加自定义配置')} · {t(labels[draft.entry.kind])}</h3>
   {retiredOverride(draft)&&<p className="muted">{t('原内置按钮已移除。选择可用功能并保存后，此配置将成为自定义按钮。')}</p>}
   {changed&&<Notice severity="warning" action={<Button size="sm" disabled={active} data-testid="custom-fsm-keep-draft" onClick={()=>{setDraft({...draft,revision:current.revision});setFeedback(null);}}>{t('保留草稿并使用最新版本')}</Button>}>{t('保存版本已变化。核对下方最新记录后，可以继续使用此草稿。')}</Notice>}
   <fieldset disabled={active} className="custom-fsm-fields">
    <label className="settings-field">{t('显示名称')}<input ref={labelInput} required maxLength={80} data-testid="custom-fsm-label" value={draft.entry.value.label} onChange={event=>{
     const label=event.target.value,entry=draft.entry;
     switch(entry.kind){
      case 'button':update({kind:'button',value:{...entry.value,label}});break;
      case 'edge':update({kind:'edge',value:{...entry.value,label}});break;
      case 'node':update({kind:'node',value:{...entry.value,label}});break;
     }
    }}/></label>
    {fields(draft.entry)}
   </fieldset>
   <div className="custom-fsm-actions">
    <Button size="sm" disabled={active} onClick={()=>{setDraft(null);setFeedback(null);}}>{t('取消编辑')}</Button>
    {draft.original&&<Button size="sm" disabled={active||!!changed} variant={draft.builtin?'secondary':'danger'} data-testid="custom-fsm-remove" onClick={()=>void remove(draft)}>{t(draft.builtin?'恢复内置按钮':'移除')}</Button>}
    <Button size="sm" variant="primary" type="submit" disabled={active||!!changed||!validEntry(draft.entry)} loading={saving} data-testid="custom-fsm-save">{t('保存自定义配置')}</Button>
   </div>
  </form>}
  <section aria-label={t('自定义按钮')} className="custom-fsm-group">
   <div className="custom-fsm-group-heading"><h3><MousePointer2 size={16} aria-hidden="true"/>{t('自定义按钮')}</h3><Button size="sm" disabled={active} data-testid="custom-fsm-add-button" onClick={()=>add('button')}><Plus size={14} aria-hidden="true"/>{t('添加按钮')}</Button></div>
   {!!current.buttons.filter(button=>!builtins.has(button.id)).length&&<ul>{current.buttons.filter(button=>!builtins.has(button.id)).map(value=>row({kind:'button',value}))}</ul>}
   <Disclosure variant="section" forceOpen={pendingReview&&current.buttons.some(button=>builtins.has(button.id))||current.issues.some(issue=>builtins.has(issue.id))} summary={t('可自定义的内置按钮')}>
    <ul>{catalog.buttons.map(original=>{const {id,placement,action}=original;const override=overrides.get(id);return row({kind:'button',value:override??{id,placement,action,label:labelFor(original)}},{builtin:true,hasOverride:!!override});})}</ul>
   </Disclosure>
  </section>
  <section aria-label={t('自定义节点')} className="custom-fsm-group">
   <div className="custom-fsm-group-heading"><h3><GitBranch size={16} aria-hidden="true"/>{t('自定义节点')}</h3><Button size="sm" disabled={active} data-testid="custom-fsm-add-node" onClick={()=>add('node')}><Plus size={14} aria-hidden="true"/>{t('添加节点')}</Button></div>
   {!!current.nodes.length&&<ul>{current.nodes.map(value=>row({kind:'node',value}))}</ul>}
  </section>
  <section aria-label={t('自定义连线')} className="custom-fsm-group">
   <div className="custom-fsm-group-heading"><h3><ArrowRight size={16} aria-hidden="true"/>{t('自定义连线')}</h3><Button size="sm" disabled={active} data-testid="custom-fsm-add-edge" onClick={()=>add('edge')}><Plus size={14} aria-hidden="true"/>{t('添加连线')}</Button></div>
   {!!current.edges.length&&<ul>{current.edges.map(value=>row({kind:'edge',value}))}</ul>}
  </section>
 </div>;
}
