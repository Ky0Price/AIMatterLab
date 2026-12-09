import Button from '../../ui/Button';
import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {ChevronDown,ChevronUp,CircleAlert,Maximize,Minus,Plus,X} from 'lucide-react';
import type {RoadmapDisplayGroupView,WorkflowRoadmap as Roadmap} from '../../../contracts/workflows/roadmap.mjs';
import type {ToolGroupRecord} from '../../../contracts/dto/tools';
import {getLanguage,languageText,t} from '../../ui/i18n';
import {readPreference,writePreference} from '../../ui/preference-storage';
import Tooltip from '../../ui/Tooltip';
import {layoutFrozenGroup,layoutRoadmap,legacyRoadmap,withFrozenGroupPrerequisites,type GraphNode,type RoadmapDrawing} from './roadmap-layout';
import {RoadmapGraphic,roleStyle} from './RoadmapGraphic';
import RoadmapStepEditor from './RoadmapStepEditor';
import './workflow-roadmap.css';

import {evidenceLabel,evidenceReason,offersPostprocessor,unchecked,type ToolEvidence} from './roadmap-tool-evidence';
type SetupTool=(stepId:string,tool:string,temporary:boolean)=>void;
export type RoadmapInvocationSelection={kind:'step'|'group';id:string;trigger:Element};
type Camera={scale:number;x:number;y:number};
type Hint={text:string;x:number;top:number;bottom:number};
type Size={width:number;height:number;font:number};
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(value,max));
type HeightBounds={min:number;max:number;initial:number;compact:number};
const minimumFlowTail=44,resizeHandleHeight=12;
// Use flow-pane CSS pixels rather than the full desktop window or device pixels.
export function roadmapHeightBounds(pane:number,heading:number,bar:number,handle:number):HeightBounds{
 const usable=Math.max(0,pane-heading),reserve=clamp(Math.floor(pane*.16),minimumFlowTail,100);
 const chrome=bar+handle+2,max=Math.max(chrome+72,usable-reserve);
 const compactBar=bar+2,compactCanvas=clamp(usable-compactBar-minimumFlowTail,72,clamp(Math.round(pane*.25),160,236));
 const compact=compactBar+compactCanvas;
 const min=Math.min(max,chrome+96);
 return {min,max,initial:clamp(Math.max(Math.ceil(pane*.62),compact+handle),min,max),compact};
}

function visibleAxis(offset:number,nodeSize:number,viewport:number){
 if(nodeSize>viewport-12)return clamp(offset,viewport-nodeSize-6,6);
 return clamp(offset,6,viewport-nodeSize-6);
}

function RoadmapResize({sectionId,value,min,max,onChange,onReset}:{sectionId:string;value:number;min:number;max:number;onChange:(height:number)=>void;onReset:()=>void}){
 const drag=useRef<{id:number;y:number;value:number;previous:number}|null>(null);
 const label=languageText(getLanguage()==='en','调整流程图高度','Resize workflow diagram');
 return <div className="roadmap-resize" data-testid="roadmap-resize" role="separator" tabIndex={0}
  aria-orientation="horizontal" aria-label={label} aria-controls={sectionId} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
  aria-description={t('方向键调整32像素；Shift+方向键精调1像素；Home/End移至边界。')+' '+
   languageText(getLanguage()==='en','双击恢复初始高度。','Double-click to restore the initial height.')}
  onPointerDown={event=>{
   if(drag.current||event.button!==0||!event.isPrimary)return;
   drag.current={id:event.pointerId,y:event.clientY,value,previous:value};
   event.currentTarget.focus({preventScroll:true});event.preventDefault();event.currentTarget.setPointerCapture(event.pointerId);
  }}
  onPointerMove={event=>{
   const start=drag.current;if(!start||start.id!==event.pointerId)return;
   const next=clamp(Math.round(start.value+event.clientY-start.y),min,max);
   if(next!==start.previous){start.previous=next;onChange(next);}
  }}
  onPointerUp={event=>{
   if(drag.current?.id!==event.pointerId)return;
   drag.current=null;
   if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }}
  onLostPointerCapture={()=>{drag.current=null;}}
  onPointerCancel={()=>{drag.current=null;}}
  onDoubleClick={onReset}
  onKeyDown={event=>{
   const {key,shiftKey}=event;
   if(!['ArrowUp','ArrowDown','Home','End'].includes(key))return;
   event.preventDefault();
   onChange(key==='Home'?min:key==='End'?max:clamp(value+(key==='ArrowDown'?1:-1)*(shiftKey?1:32),min,max));
  }}/>
}

function NameHint({hint,size,id}:{hint:Hint;size:Size;id:string}){
 const ref=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const tip=ref.current!;
  tip.style.left=clamp(hint.x-tip.offsetWidth/2,4,size.width-tip.offsetWidth-4)+'px';
  const above=hint.top-tip.offsetHeight-7,below=hint.bottom+7;
  tip.style.top=clamp(above>=4?above:below,4,size.height-tip.offsetHeight-4)+'px';
 },[hint,size]);
 return <div ref={ref} id={id} className="roadmap-name-hint" role="tooltip">{hint.text}</div>;
}

type DetailNode=Pick<GraphNode,'key'|'kind'|'label'|'subtitle'|'evidence'|'offersPostprocessor'|'issues'|'notes'|'inputs'|'outputs'|'runtime'|'components'|'confirm'|'requirements'>;
function NodeDetail({id,node,graph,onDiscuss,close,edit,onSetup}:{id:string;onSetup?:SetupTool;node:DetailNode;graph:RoadmapDrawing;onDiscuss?:(text:string)=>void;close:()=>void;edit?:(id:string)=>void}){
 const {icon:Icon,label:role}=roleStyle[node.kind];
 const ports=(side:'inputs'|'outputs')=>node[side].map(({port,resource})=><li key={port}>
  <code>{port}</code><span>{[graph.labels.get(resource),graph.formats.get(resource),...(graph.requirements.get(resource)||[])].filter(Boolean).join(' · ')}</span></li>);
 return <aside id={id} className={'roadmap-node-detail'+(node.kind==='step'?' roadmap-step-detail':'')} aria-label={t('节点详情')}>
  <div className="roadmap-detail-heading"><Icon size={17}/><strong>{node.label}</strong>
   <Tooltip asChild content={t('关闭节点详情')}><Button variant="icon" size="sm" tooltip={false} type="button" className="roadmap-icon" aria-label={t('关闭节点详情')} onClick={close}><X size={16}/></Button></Tooltip></div>
  <div className="roadmap-detail-body">
   <p>{[node.kind==='step'?t(role):'',node.subtitle,node.key.slice(node.key.indexOf(':')+1)].filter(Boolean).join(' · ')}</p>
   {node.evidence&&<div className="roadmap-node-evidence"><strong>{t(evidenceLabel(node.evidence))}</strong>
    {node.evidence.status==='ready'&&<p>{t(node.evidence.activation?'原目标已通过登记时的最小测试。本次作业仍需通过启动检查。':'已核对适配器、程序与输入。目标节点将在启动时检查实际运行环境。')}</p>}
    {node.evidence.activation&&<p>{t('工具激活凭据')} · <code>{node.evidence.activation}</code></p>}
    {node.evidence.receipt&&<p>{t('执行条件核对凭据')} · <code>{node.evidence.receipt}</code></p>}
    {node.evidence.reason&&<p>{t(evidenceReason(node.evidence.reason))}</p>}
    {['needs_setup','unsupported'].includes(node.evidence.status)&&(onDiscuss||onSetup)&&<div className="button-row">
     <Button disabled={!onDiscuss} onClick={()=>onDiscuss?.([node.label,node.subtitle,t(node.evidence?.reason==='unsupported_in_process_components'?'请核对这个同进程组件组合的原生适配器、版本和目标环境联合测试。先说明可选方案，等我选择后再配置。':'请核对此工具在原计算目标上的配置和可用操作。先列出方案和测试范围，等我选择后再配置。')].join(' · '))}>{t('询问 Agent 可选方案')}</Button>
     {onSetup&&node.evidence.status==='needs_setup'&&node.subtitle.startsWith('private.')&&<Button onClick={()=>onSetup(node.key.slice(5),node.subtitle,false)}>{t('配置已有工具')}</Button>}
     {onSetup&&node.offersPostprocessor&&<Button onClick={()=>onSetup(node.key.slice(5),node.subtitle,true)}>{t('登记临时后处理工具')}</Button>}
     {!onSetup&&node.evidence.reason==='unsupported_graph_tool'&&<p>{t('临时资源工具通过已授权的托管 SSH 队列登记并测试。')}</p>}
    </div>}
   </div>}
   {!!node.issues.length&&<p className="roadmap-detail-issues">{node.issues.join(' · ')}</p>}
   {node.notes.map((note,i)=><p key={i}>{note}</p>)}
   {(['inputs','outputs'] as const).map(side=>node[side].length>0&&<div className="roadmap-detail-ports" key={side}>
    <strong>{t(side==='inputs'?'输入端口':'输出端口')}</strong><ul>{ports(side)}</ul></div>)}
   {node.runtime&&<p>{[t('同次执行内调用'),...Object.values(node.runtime).map(m=>m.id===m.label?m.label:m.label+' ('+m.id+')')].join(' · ')}</p>}
   {!!node.components?.length&&<p>{[t('同次执行内调用'),...node.components.map(item=>item.label+' ('+item.role+')')].join(' · ')}</p>}
  </div>
  {(node.confirm&&onDiscuss||edit&&node.kind==='step')&&<div className="roadmap-detail-actions">
   {edit&&node.kind==='step'&&<Button type="button" onClick={()=>edit(node.key.slice(5))}>{t('编辑步骤依赖与组件')}</Button>}
   {node.confirm&&onDiscuss&&<Button type="button" onClick={()=>onDiscuss([t(node.kind==='output'?'我确认把以下产物列入当前计算流程的交付目标':'我确认当前计算流程需要以下初始输入'),node.label+' ('+node.key+')',...(node.requirements||[])].join(' · '))}>{t('在对话中确认')}</Button>}
  </div>}
 </aside>;
}

function RoadmapCanvas({graph,id,onDiscuss,edit,onSetup,obscured,onInvocation,onSource,clearResource,selectedInvocationId,returnDetails,invocationPanelId}:{
 id:string;onSetup?:SetupTool;graph:RoadmapDrawing;onDiscuss?:(text:string)=>void;edit?:(id:string)=>void;obscured:boolean;
 onInvocation?:(selection:RoadmapInvocationSelection)=>void;onSource:()=>void;clearResource:boolean;selectedInvocationId?:string;returnDetails?:string;invocationPanelId?:string;
}){
 const svg=useRef<SVGSVGElement>(null),hintId=useId(),detailId=useId();
 const [size,setSize]=useState<Size>({width:640,height:184,font:18});
 const [view,setView]=useState<Camera|'fit'|null>(null),[active,setActive]=useState(false),[selection,select]=useState('');
 const [hint,setHint]=useState<Hint|null>(null);
 const trigger=useRef<SVGElement|null>(null);
 const drag=useRef<{id:number;x:number;y:number;moved:boolean;item:SVGElement|null;camera:Camera}|null>(null);
 useLayoutEffect(()=>{
  const element=svg.current!;
  const update=()=>{
   const {width,height}=element.getBoundingClientRect(),font=parseFloat(getComputedStyle(element).fontSize);
   if(width&&height)setSize(old=>old.width===width&&old.height===height&&old.font===font?old:{width,height,font});
  };
  update();const observer=new ResizeObserver(update);observer.observe(element);window.addEventListener('studio:appearance',update);
  return ()=>{observer.disconnect();window.removeEventListener('studio:appearance',update);};
 },[]);
 const fit=clamp(Math.min((size.width-12)/graph.width,(size.height-12)/graph.height),.001,1.8);
 // Open short plans as an overview and deep plans at readable scale. Fit is always available.
 const deep=graph.nodes.some(node=>node.column>=6);
 const readable=clamp(size.font/22,.8,1.35);
 const scale=view==='fit'||!deep?fit:Math.max(fit,readable);
 const limits=(offset:number,span:number,viewport:number)=>{const visible=Math.min(24,viewport/4,span/2);return clamp(offset,visible-span,viewport-visible);};
 function bounded(next:Camera):Camera{
  return {...next,x:limits(next.x,graph.width*next.scale,size.width),y:limits(next.y,graph.height*next.scale,size.height)};
 }
 const camera=typeof view==='object'&&view?bounded(view):{
  scale,x:Math.max(6,(size.width-graph.width*scale)/2),y:Math.max(6,(size.height-graph.height*scale)/2),
 };
 const latest=useRef({camera,fit,bounded});latest.current={camera,fit,bounded};
 function zoom(x:number,y:number,multiplier:number){
  setHint(null);
  setView(previous=>{
   const old=previous&&previous!=='fit'?latest.current.bounded(previous):latest.current.camera;
   const next=clamp(old.scale*multiplier,Math.min(.5,latest.current.fit),4),ratio=next/old.scale;
   return latest.current.bounded({scale:next,x:x-(x-old.x)*ratio,y:y-(y-old.y)*ratio});
  });
 }
 useEffect(()=>{
  const element=svg.current;if(!element||!active)return;
  const wheel=(e:WheelEvent)=>{
   e.preventDefault();const rect=element.getBoundingClientRect();
   const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?rect.height:1);
   zoom(e.clientX-rect.left,e.clientY-rect.top,Math.exp(-clamp(delta,-360,360)*.0025));
  };
  element.addEventListener('wheel',wheel,{passive:false});return ()=>element.removeEventListener('wheel',wheel);
 },[active]);
 function focusName(target:Element,pointer?:{x:number;y:number},showHint=true){
  const item=target.closest<SVGGraphicsElement>('[data-full-name]'),box=svg.current!.getBoundingClientRect();
  if(!item||drag.current){setHint(null);return;}
  const bounds=item.getBoundingClientRect();
  let x=bounds.x-box.x,y=bounds.y-box.y;
  if(!pointer){
   // Keyboard traversal also brings off-screen nodes into the readable viewport.
   const dx=visibleAxis(x,bounds.width,size.width)-x,dy=visibleAxis(y,bounds.height,size.height)-y;
   if(dx||dy){
    const next=bounded({...camera,x:camera.x+dx,y:camera.y+dy});
    setView(next);x+=next.x-camera.x;y+=next.y-camera.y;
   }
  }
  if(!showHint)return;
  setHint({text:item.dataset.fullName!,x:pointer?pointer.x-box.x:x+bounds.width/2,
   top:pointer?pointer.y-box.y:y,bottom:pointer?pointer.y-box.y+6:y+bounds.height});
 }
 function choose(key:string,element?:SVGElement|null){
  trigger.current=element||null;setHint(null);
  const node=graph.nodes.find(item=>item.key===key);
  if(node?.kind==='step'&&element&&onInvocation){
   select('');onInvocation({kind:'step',id:node.key.slice('step:'.length),trigger:element});return;
  }
  if(key){onSource();select(old=>old===key?'':key);}else select('');
 }
 useEffect(()=>{if(clearResource)select('');},[clearResource]);
 function fitAll(){setHint(null);setView('fit');}
 const invocationKey=selectedInvocationId?'step:'+selectedInvocationId:returnDetails?'step:'+returnDetails:'';
 const resourceId=selection.startsWith('resource:')?selection.slice('resource:'.length):undefined;
 const resourceNode:Partial<GraphNode>|undefined=resourceId&&graph.labels.has(resourceId)?{
  ...graph.nodes.find(node=>node.key==='input:'+resourceId||node.key==='output:'+resourceId||node.key==='missing:'+resourceId),
  ...graph.checkpoints.get('checkpoint:'+resourceId),
 }:undefined;
 const selected:DetailNode|undefined=resourceNode&&resourceId?{
  ...resourceNode,key:selection,kind:resourceNode.kind??'checkpoint',label:graph.labels.get(resourceId)!,
  subtitle:resourceNode.subtitle??'',issues:resourceNode.issues??[],notes:resourceNode.notes??[
   ...new Set(graph.nodes.flatMap(node=>[
    ...node.outputs.filter(port=>port.resource===resourceId).map(port=>t('生成步骤')+' · '+node.label+' · '+port.port),
    ...node.inputs.filter(port=>port.resource===resourceId).map(port=>t('使用步骤')+' · '+node.label+' · '+port.port),
   ])),graph.formats.get(resourceId)??'',...(graph.requirements.get(resourceId)??[]),
  ].filter(Boolean),inputs:[],outputs:[],confirm:false,
 }:graph.checkpoints.get(selection)||graph.nodes.find(node=>node.key===selection||node.key===invocationKey);

 useLayoutEffect(()=>{
  const focused=document.activeElement;
  if(focused!==svg.current&&focused?.hasAttribute('data-select-key')&&svg.current?.contains(focused)){
   focusName(focused,undefined,!!hint);
  }else setHint(null);
 },[size.width,size.height,graph.width,graph.height]);
 return <div className="roadmap-interaction" inert={obscured||undefined}><div className="roadmap-view-tools" role="group" aria-label={languageText(getLanguage()==='en','流程图视图工具','Diagram view controls')}>
  {([[Minus,'缩小流程图',()=>zoom(size.width/2,size.height/2,.78)],[Plus,'放大流程图',()=>zoom(size.width/2,size.height/2,1.28)],[Maximize,'适应全图',fitAll]] as const).map(([Icon,label,click])=>
   <Tooltip key={label} asChild content={t(label)}><Button variant="icon" size="sm" tooltip={false} type="button" aria-label={t(label)} onClick={click}><Icon size={15}/></Button></Tooltip>)}
 </div>
 <div className="roadmap-surface">
  <svg id={id} ref={svg} data-testid="roadmap-canvas" className={'roadmap-canvas'+(active?' active':'')} tabIndex={0}
   role="group" aria-label={t('计算流程图，点击后可拖动和滚轮缩放')} aria-describedby={hint?hintId:undefined}
    aria-description={languageText(getLanguage()==='en','方向键平移；加减键缩放；Home 适应全图；Tab 定位节点。','Arrows pan; plus and minus zoom; Home fits; Tab moves to nodes.')}
   onFocus={e=>{setActive(true);if(e.target!==e.currentTarget)focusName(e.target as Element);}}
   onBlur={e=>{setHint(null);if(!e.currentTarget.contains(e.relatedTarget as Node|null))setActive(false);}}
   onPointerOver={e=>{if(e.pointerType!=='touch')focusName(e.target as Element,{x:e.clientX,y:e.clientY});}}
   onPointerLeave={()=>setHint(null)}
   onPointerDown={e=>{
    if(e.button!==0||!e.isPrimary||drag.current)return;
    // Keep mouse focus on the canvas, without losing the hit-tested node to pointer capture.
    const item=(e.target as Element).closest<SVGElement>('[data-select-key]');
    e.preventDefault();e.currentTarget.focus({preventScroll:true});setActive(true);setHint(null);
    drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false,item,camera};
    e.currentTarget.setPointerCapture(e.pointerId);
   }}
   onPointerMove={e=>{
    const start=drag.current;if(!start||start.id!==e.pointerId)return;
    const dx=e.clientX-start.x,dy=e.clientY-start.y;if(!start.moved&&Math.hypot(dx,dy)<4)return;
    start.moved=true;setView(bounded({...start.camera,x:start.camera.x+dx,y:start.camera.y+dy}));
   }}
   onPointerUp={e=>{
    const start=drag.current;if(!start||start.id!==e.pointerId)return;drag.current=null;
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
    if(!start.moved)choose(start.item?.dataset.selectKey||'',start.item);
   }}
   onLostPointerCapture={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}
   onClick={e=>{
    // Assistive technology can activate the SVG button without firing pointer events.
    if(e.detail!==0)return;
    const item=(e.target as Element).closest<SVGElement>('[data-select-key]');
    if(item?.dataset.selectKey)choose(item.dataset.selectKey,item);
   }}
   onKeyDown={e=>{
    const item=(e.target as Element).closest<SVGElement>('[data-select-key]'),key=item?.dataset.selectKey;
    const moves:Record<string,[number,number]>={ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,40],ArrowDown:[0,-40]};
    if(key&&(e.key==='Enter'||e.key===' ')){e.preventDefault();choose(key,item);}
    else if(Object.hasOwn(moves,e.key)){e.preventDefault();setHint(null);const [x,y]=moves[e.key];setView(bounded({...camera,x:camera.x+x,y:camera.y+y}));}
    else if(['+','=','-','Home','Escape'].includes(e.key)){
     e.preventDefault();if(e.key==='Escape'){onSource();select('');setHint(null);if(trigger.current?.isConnected)trigger.current.focus({preventScroll:true});else{setActive(false);(e.target as SVGElement).blur();}}
     else if(e.key==='Home')fitAll();else zoom(size.width/2,size.height/2,e.key==='-'?.78:1.28);
    }
   }}>
   <g className="roadmap-graph" data-testid="roadmap-transform" transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}><RoadmapGraphic graph={graph} selected={selection||invocationKey} detailId={selection||returnDetails&&!selectedInvocationId?detailId:invocationPanelId}/></g>
  </svg>
  {hint&&<NameHint hint={hint} size={size} id={hintId}/>}
 </div>
 {selected&&<NodeDetail id={detailId} node={selected} graph={graph} onDiscuss={onDiscuss} onSetup={onSetup} edit={edit}
  close={()=>{onSource();select('');const fallback=returnDetails?svg.current?.querySelector<SVGElement>('[data-node-key="'+CSS.escape('step:'+returnDetails)+'"]'):svg.current;
    (trigger.current?.isConnected&&(!returnDetails||trigger.current.dataset.selectKey==='step:'+returnDetails)?trigger.current:fallback)?.focus({preventScroll:true});setHint(null);}}/>}
 </div>;
}

export default function WorkflowRoadmap({taskId,name,roadmap,parameters,evidence,onSetup,group,boundGroup,displayGroups=[],invocation,invocationPanelId,onInvocation,onClearInvocation,onPlan,onDiscuss,onSaved,onStepEditorOpen,editDisabled=false}:{evidence?:Record<string,ToolEvidence>;onSetup?:SetupTool;taskId:string;name:string;roadmap?:Roadmap;parameters:Record<string,unknown>;group?:ToolGroupRecord;boundGroup?:ToolGroupRecord;displayGroups?:readonly Pick<RoadmapDisplayGroupView,'id'|'label'|'members'>[];invocation?:Pick<RoadmapInvocationSelection,'kind'|'id'>;invocationPanelId?:string;onInvocation?:(selection:RoadmapInvocationSelection)=>void;onClearInvocation:()=>void;onPlan:()=>void;onDiscuss:(text:string)=>void;onSaved?:()=>void|Promise<void>;onStepEditorOpen?:(open:boolean)=>void;editDisabled?:boolean}){
 const [compactChoice,setCompactChoice]=useState<boolean|null>(()=>{
  const saved=readPreference('studio.roadmap.collapsed.'+taskId,true);
  return saved==='1'?true:saved==='0'?false:null;
 });
 const [preferredHeight,setPreferredHeight]=useState<number|null>(null);
 const [metrics,setMetrics]=useState({pane:640,heading:48,bar:44});
 const [showFindings,setShowFindings]=useState(false);
 const [source,setSource]=useState('');
 const [editing,setEditing]=useState(''),[returnDetails,setReturnDetails]=useState('');
 const editorHost=useRef<HTMLDivElement>(null);
 const groupKey=group?.version?group.id+'@'+group.version:'',showGroup=!!groupKey&&source===groupKey;
 const drawing=useMemo(()=>{
  if(showGroup&&group)return layoutFrozenGroup(group.compiled,group.definition_text??undefined);
  if(roadmap&&(boundGroup||group))try{return layoutRoadmap(withFrozenGroupPrerequisites(roadmap,boundGroup||group),parameters);}catch(error){
   const drawing=layoutRoadmap(roadmap,parameters);drawing.findings.push((error as Error).message);return drawing;
  }
  const plan=roadmap||legacyRoadmap(parameters);return plan?layoutRoadmap(plan,parameters,roadmap?'task':'legacy'):null;
 },[showGroup,group,boundGroup,roadmap,parameters]);
 const graph=useMemo(()=>{
  if(!drawing||showGroup||!roadmap)return drawing;
  const choices=new Set(roadmap.steps.filter(step=>offersPostprocessor(roadmap,step)).map(step=>step.id));
  return {...drawing,nodes:drawing.nodes.map(node=>{
   if(node.kind!=='step')return node;
   const id=node.key.slice(5);
   return {...node,evidence:evidence?.[id]||unchecked,offersPostprocessor:choices.has(id)};
  })};
 },[drawing,showGroup,roadmap,evidence]);
 const header=useRef<HTMLElement>(null),barRef=useRef<HTMLDivElement>(null),section=useRef<HTMLElement>(null);
 const sectionId=useId(),canvasId=useId(),findingsId=useId();
 const hasGraph=!!graph?.nodes.length,compact=compactChoice??(metrics.pane<460);
 const bounds=roadmapHeightBounds(metrics.pane,metrics.heading,metrics.bar,resizeHandleHeight);
 const expandedHeight=clamp(preferredHeight??bounds.initial,bounds.min,bounds.max);
 const height=compact?bounds.compact:expandedHeight;
 useLayoutEffect(()=>{
  const element=header.current,parent=element?.parentElement,bar=barRef.current;
  if(!element||!parent||!bar)return;
  const pane=element.closest<HTMLElement>('.workspace-content');
  const update=()=>{
   const paneHeight=pane?.clientHeight||document.documentElement.clientHeight;
   if(!paneHeight||!element.offsetHeight)return;
   const chrome=element.offsetHeight-(section.current?.offsetHeight??0);
   const next={pane:paneHeight,heading:chrome,bar:bar.offsetHeight};
   setMetrics(old=>old.pane===next.pane&&old.heading===next.heading&&old.bar===next.bar?old:next);
   parent.style.setProperty('--workflow-header-height',element.offsetHeight+'px');
  };
  update();const observer=new ResizeObserver(update);
  observer.observe(element);observer.observe(bar);if(pane)observer.observe(pane);
  window.addEventListener('resize',update);window.addEventListener('studio:appearance',update);
  return ()=>{observer.disconnect();window.removeEventListener('resize',update);window.removeEventListener('studio:appearance',update);parent.style.removeProperty('--workflow-header-height');};
 },[]);
 function toggle(){
  setCompactChoice(!compact);writePreference('studio.roadmap.collapsed.'+taskId,compact?'0':'1',true);
 }
 const editedStep=editing&&!showGroup?roadmap?.steps.find(step=>step.id===editing):undefined;
 useLayoutEffect(()=>{
  onStepEditorOpen?.(!!editedStep);
  if(editedStep)editorHost.current?.focus({preventScroll:true});
  else if(editing)setEditing('');
 },[editing,editedStep?.id]);
 function clearSelection(){setReturnDetails('');onClearInvocation();}
 function selectInvocation(value:RoadmapInvocationSelection){setReturnDetails('');onInvocation?.(value);}
 function closeEditor(){
  setReturnDetails(editing);setEditing('');
  requestAnimationFrame(()=>section.current?.querySelector<SVGElement>('[data-node-key="'+CSS.escape('step:'+editing)+'"]')?.focus({preventScroll:true}));
 }
 const bar=<><h2>{t('计算流程图')}</h2>
  {graph&&graph.nodes.length>0&&<ul className="roadmap-legend" aria-label={t('节点类型')}>
   {(['input','step','checkpoint','output'] as const).filter(kind=>kind==='checkpoint'?graph.checkpoints.size>0:graph.nodes.some(node=>node.kind===kind||(kind==='input'&&node.kind==='missing'))).map(kind=>{
    const {icon:Icon,label}=roleStyle[kind];return <li className={kind} key={kind}><Icon size={14}/>{t(label)}</li>;
   })}
  </ul>}
  {groupKey&&group&&<select aria-label={t('流程图范围')} value={showGroup?groupKey:''} onChange={e=>{clearSelection();setSource(e.target.value);setShowFindings(false);setEditing('');}}>
   <option value="">{t('整个计算流程')}</option><option value={groupKey}>{t('冻结工具组')} · {group.name}</option></select>}
  {graph&&graph.findings.length>0&&<button data-control="disclosure" type="button" className="roadmap-findings-toggle" aria-controls={showFindings?findingsId:undefined} aria-expanded={showFindings} onClick={()=>setShowFindings(!showFindings)}><CircleAlert size={14}/>{t('待明确')} {graph.findings.length}</button>}
  {!roadmap&&!showGroup&&<button data-control="secondary" type="button" className="roadmap-plan" onClick={onPlan}>{t('在对话中规划')}</button>}</>;
 const toggleLabel=t(compact?'展开计算流程图':'收起计算流程图');
 const viewMode=compact?'compact':'expanded';
 const unpin=metrics.pane<280||metrics.heading+(hasGraph?height:metrics.bar+72)>metrics.pane-minimumFlowTail;
 return <header ref={header} className="workflow-pinned-heading" data-testid="workflow-pinned-heading" data-roadmap-size={hasGraph?viewMode:undefined}
  data-roadmap-scroll={unpin?'natural':undefined}>
  <div className="roadmap-title-row"><h1 title={name}>{name}</h1></div>
  <section ref={section} id={sectionId} className="workflow-roadmap" aria-label={t('计算流程图')} data-testid="workflow-roadmap" data-roadmap-size={hasGraph?viewMode:undefined}
   style={{'--roadmap-toolbar-height':metrics.bar+'px','--roadmap-resize-height':resizeHandleHeight+'px',...(hasGraph?{'--roadmap-section-height':height+'px'}:{})} as CSSProperties}>
   <div ref={barRef} className="roadmap-bar">{bar}
    {hasGraph&&<Tooltip asChild content={toggleLabel}><Button variant="icon" size="sm" tooltip={false} type="button" className="roadmap-collapse"
     data-testid="roadmap-size-toggle" aria-controls={sectionId} aria-expanded={!compact} aria-label={toggleLabel} onClick={toggle}>
     {compact?<ChevronDown size={16}/>:<ChevronUp size={16}/>}</Button></Tooltip>}
   </div>
   {hasGraph&&graph?<div className="roadmap-body">
     {!showGroup&&displayGroups.length>0&&<div className="roadmap-display-groups" inert={!!editedStep||undefined} role="group" data-testid="roadmap-display-groups" aria-label={languageText(getLanguage()==='en','流程图语义组','Diagram display groups')}>
      {displayGroups.map(display=>{
       const selected=invocation?.kind==='group'&&invocation.id===display.id;
       return <Button type="button" size="sm" key={display.id} data-roadmap-group={display.id} aria-expanded={selected} aria-controls={selected?invocationPanelId:undefined}
        onClick={event=>selectInvocation({kind:'group',id:display.id,trigger:event.currentTarget})}>
        <strong>{display.label}</strong><span>{display.members.map(id=>{const member=roadmap?.steps.find(step=>step.id===id);return member?member.label+' ('+id+')':id;}).join(' · ')}</span>
       </Button>;
      })}
     </div>}
    <RoadmapCanvas id={canvasId} onSetup={showGroup?undefined:onSetup} key={showGroup?groupKey:'task'} graph={graph} onDiscuss={showGroup?undefined:onDiscuss}
      onInvocation={showGroup?undefined:selectInvocation} onSource={clearSelection} returnDetails={returnDetails} clearResource={invocation?.kind==='group'} selectedInvocationId={!showGroup&&invocation?.kind==='step'?invocation.id:undefined} invocationPanelId={invocationPanelId}
     edit={onSaved&&roadmap&&!showGroup&&!editDisabled?id=>{clearSelection();setEditing(id);}:undefined} obscured={!!editedStep&&!!onSaved}/>
    {editedStep&&roadmap&&onSaved&&<div ref={editorHost} className="roadmap-editor-overlay" tabIndex={-1}>
      <RoadmapStepEditor key={editedStep.id} taskId={taskId} plan={roadmap} step={editedStep} close={closeEditor} onSaved={onSaved} disabled={editDisabled}/>
     </div>}
   </div>:<p className="roadmap-empty">{t('待定义初始输入、工具执行和目标产物。')}</p>}
   {showFindings&&graph&&<div id={findingsId} className="roadmap-findings" role="region" aria-label={t('待明确')}><ul>{graph.findings.map((message,index)=><li key={index}>{message}</li>)}</ul></div>}
   {hasGraph&&!compact&&<RoadmapResize sectionId={sectionId} min={bounds.min} max={bounds.max} value={expandedHeight} onChange={setPreferredHeight} onReset={()=>setPreferredHeight(null)}/>}
  </section>
 </header>;
}
