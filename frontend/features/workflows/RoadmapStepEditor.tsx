import {useState} from 'react';
import {roadmapComponents,validateRoadmap,type RoadmapStep,type WorkflowRoadmap} from '../../../contracts/workflows/roadmap.mjs';
import type {TypedInvoke} from '../../../contracts/dto/ipc';
import {invoke} from '../../api/studio';
import Button from '../../ui/Button';
import Notice from '../../ui/Notice';
import {t} from '../../ui/i18n';

const request:TypedInvoke=invoke;

export default function RoadmapStepEditor({taskId,plan,step,close,onSaved,disabled}:{
 taskId:string;plan:WorkflowRoadmap;step:RoadmapStep;close:()=>void;onSaved:()=>void|Promise<void>;disabled:boolean;
}){
 const [base]=useState(plan),[dependencies,setDependencies]=useState(step.depends_on||[]);
 const [components,setComponents]=useState(()=>roadmapComponents(step));
 const [componentsChanged,setComponentsChanged]=useState(false),[dependenciesChanged,setDependenciesChanged]=useState(false);
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 function updateComponents(value:typeof components){setComponents(value);setComponentsChanged(true);}
 async function save(){
  if(disabled||saving)return;
  if(!dependenciesChanged&&!componentsChanged){close();return;}
  setSaving(true);setError('');
  try{
   const next=structuredClone(base),item=next.steps.find(node=>node.id===step.id)!;
   if(dependenciesChanged)item.depends_on=dependencies;
   if(componentsChanged){item.components=components;delete item.runtime;delete item.runtime_labels;}
   validateRoadmap(next);
   await request('task.roadmap.edit',{taskId,stepId:step.id,base,...(dependenciesChanged?{depends_on:dependencies}:{}),...(componentsChanged?{components}:{})});
   await onSaved();close();
  }catch(error){setError((error as Error).message);}
  finally{setSaving(false);}
 }
 return <form className="roadmap-step-editor" aria-label={t('编辑步骤依赖与组件')} onSubmit={event=>{event.preventDefault();void save();}}>
  <fieldset disabled={disabled||saving}>
   <legend>{t('先决步骤')}</legend>
   {base.steps.filter(item=>item.id!==step.id).map(item=><label key={item.id}><input type="checkbox" checked={dependencies.includes(item.id)}
    onChange={event=>{const checked=event.target.checked;setDependencies(previous=>checked?[...previous,item.id]:previous.filter(id=>id!==item.id));setDependenciesChanged(true);}}/>{item.label}</label>)}
   {base.steps.length===1&&<p>{t('没有其他步骤。')}</p>}
  </fieldset>
  <fieldset disabled={disabled||saving}>
   <legend>{t('同次执行内调用')}</legend>
   {components.map((component,index)=><div className="roadmap-component-fields" key={index}>
    {(['id','role','label'] as const).map((key,i)=><label key={key}>{t(['组件标识','组件角色','组件名称'][i])}
     <input required={key!=='label'} maxLength={key==='label'?160:64} value={component[key]||''}
      onChange={event=>{
       const value=event.target.value,next={...component,[key]:value};
       if(key==='label'&&!value)delete next.label;
       updateComponents(components.map((entry,position)=>position===index?next:entry));
      }}/></label>)}
    <Button variant="secondary" size="sm" type="button" onClick={()=>updateComponents(components.filter((_,position)=>position!==index))}>{t('移除')}</Button>
   </div>)}
   <Button variant="secondary" size="sm" disabled={components.length>=16} type="button" onClick={()=>updateComponents([...components,{id:'',role:''}])}>{t('添加组件')}</Button>
  </fieldset>
  {error&&<Notice severity="error" compact>{error}</Notice>}
  <div className="roadmap-detail-actions"><Button variant="primary" type="submit" disabled={disabled||saving}>{t('保存步骤')}</Button>
   <Button type="button" disabled={saving} onClick={close}>{t('取消')}</Button></div>
 </form>;
}
