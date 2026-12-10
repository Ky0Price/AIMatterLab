import {useId} from 'react';
import {Activity,CircleHelp,Cpu,Layers,LogIn,Package} from 'lucide-react';
import {t} from '../../ui/i18n';
import {evidenceLabel} from './roadmap-tool-evidence';
import {companionHeight,handoffSize,portY,type GraphNode,type RoadmapDrawing} from './roadmap-layout';
import type {Caption} from './roadmap-caption';

export const roleStyle={
 input:{icon:LogIn,label:'输入'},step:{icon:Cpu,label:'工具'},
 output:{icon:Package,label:'输出'},missing:{icon:CircleHelp,label:'缺少来源'},checkpoint:{icon:Layers,label:'产物检查点'},
};

function Name({name,x,y,small=false,center=false}:{name:Caption;x:number;y:number;small?:boolean;center?:boolean}){
 const spacing=small?14:19;
 return <text className={small?'roadmap-small-name':'node-label'} textAnchor={center?'middle':'start'}>
  {name.lines.map((line,i)=><tspan key={i} x={x} y={y+(i-(name.lines.length-1)/2)*spacing} dominantBaseline="central">{line}</tspan>)}
 </text>;
}

function Shape({node}:{node:GraphNode}){
 const {width:w,height:h,kind}=node;
 if(kind!=='output')return <rect className="roadmap-box" width={w} height={h} rx={kind==='step'?7:kind==='checkpoint'?4:Math.min(18,h/2)}/>;
 return <><path className="roadmap-box" d={`M6 0 H${w-12} L${w} 12 V${h-6} Q${w} ${h} ${w-6} ${h} H6 Q0 ${h} 0 ${h-6} V6 Q0 0 6 0 Z`}/>
  <path className="roadmap-fold" d={`M${w-12} 0 v9 q0 3 3 3 h9`}/></>;
}

export function RoadmapGraphic({graph,selected,detailId}:{graph:RoadmapDrawing;selected?:string;detailId?:string}){
 const arrow='roadmap-arrow-'+useId().replace(/[^a-zA-Z0-9_-]/g,'');
 const target=(name:string,key:string,role:string)=>({
  'data-full-name':name,'data-select-key':key,tabIndex:0,role:'button' as const,'aria-label':t(role)+' · '+name,'aria-expanded':selected===key,'aria-controls':selected===key?detailId:undefined,
 });
 return <>
  <defs><marker id={arrow} markerWidth="5" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0 L5 3 L0 6Z" fill="context-stroke"/></marker></defs>
  {graph.edges.map((edge,i)=><path key={i} d={edge.path} data-edge-kind={edge.kind} data-edge-from={edge.from} data-edge-to={edge.to}
   data-edge-start={edge.start} data-edge-source-row={edge.sourceRow} data-edge-target-row={edge.targetRow}
   data-full-name={edge.kind==='data'?graph.labels.get(edge.resource):edge.label}
   className={'roadmap-edge'+(edge.kind==='order'?' ordering':'')+(selected===edge.from||selected===edge.to||edge.kind==='data'&&(selected==='checkpoint:'+edge.resource||selected==='resource:'+edge.resource)?' highlighted':'')+(edge.from.startsWith('missing:')?' unresolved':'')} markerEnd={'url(#'+arrow+')'}/>)}
  {graph.handoffs.filter(h=>h.stub).map(h=><path key={h.resource} d={h.stub} className="roadmap-checkpoint-stub" aria-hidden="true"/>)}
  {graph.nodes.map(node=>{
   const {kind,width:w,height:h,direction,reference}=node,step=kind==='step',Icon=roleStyle[kind].icon;
   const key=reference?.selectKey||node.key,full=reference?graph.labels.get(reference.resource)!:node.label;
   return <g key={node.key} transform={`translate(${node.x} ${node.y})`}>
    <g data-node-key={node.key} data-node-rank={node.column} data-node-row={node.row} data-resource-key={reference?.resource||(kind==='input'||kind==='missing'?node.key.slice(node.key.indexOf(':')+1):undefined)}
     className={'roadmap-node '+kind+(reference?' roadmap-reference':'')+(kind==='checkpoint'?' roadmap-checkpoint':'')+(selected===key?' selected':'')}
     {...target(full,key,(reference?t('本行引用')+' · ':'')+t(roleStyle[kind].label))}>
     <Shape node={node}/>
     {step&&<rect className="roadmap-chip" x={10} y={h/2-13} width={26} height={26} rx={6}/>}
     <Icon className="roadmap-glyph" x={reference?7:step?14:12} y={h/2-(reference?7:9)} size={reference?14:18} strokeWidth={1.8}/>
     <Name small={!!reference} name={node.caption} x={reference?25:step?43:37} y={node.evidence?h/2-8:h/2}/>
     {node.evidence&&<text className={'roadmap-tool-status '+node.evidence.status} x={w/2} y={h-7} textAnchor="middle" data-testid={'tool-evidence-'+node.key.slice(5)}>{t(evidenceLabel(node.evidence))}</text>}
     {node.issues.length>0&&kind!=='missing'&&<g className="roadmap-issue" transform={`translate(${w-8} ${kind==='output'?h-2:2})`}>
      <circle r="5.5"/><path d="M0 -2.5v2.6 M0 2v.5"/></g>}
     {step&&(['inputs','outputs'] as const).map(side=>node[side].map((port,i)=><circle
      key={side+port.port} className={'roadmap-port '+side} cx={(side==='inputs')===(direction===1)?0:w} cy={portY(node,side,i)} r={2.6}
      {...target(port.port+' · '+graph.labels.get(port.resource),'resource:'+port.resource,side==='inputs'?'输入端口':'输出端口')}/>))}
    </g>
    {(['top','bottom'] as const).map(side=>{
     const module=node.runtime?.[side];
     if(!module)return null;
     const {caption:name,label:full}=module;
     const top=side==='top',y=top?0:h,height=companionHeight(name)-12,width=name.width*.8+26;
     const center=y+(top?-1:1)*(10+height/2);
     return <g key={side} className="roadmap-runtime" data-side={side} {...target(full,node.key,'同次执行内调用')}>
      <path className="runtime-link" d={`M${w/2} ${y}v${top?-10:10}`}/><circle cx={w/2} cy={y} r={2}/>
      <rect x={(w-width)/2} y={center-height/2} width={width} height={height} rx={height/2}/>
      <Activity x={(w-width)/2+5} y={center-6} size={12}/><Name small name={name} x={(w-width)/2+21} y={center}/>
     </g>;
    })}
    {node.components?.map((component,index,all)=>{
     const {caption:name,label:full}=component;
     const y=h+all.slice(0,index).reduce((offset,item)=>offset+companionHeight(item.caption),0);
     const height=companionHeight(name)-12,width=name.width*.8+26,center=y+10+height/2;
     return <g key={component.id} className="roadmap-runtime" data-component-role={component.role} {...target(full,node.key,'同次执行内调用')}>
      <path className="runtime-link" d={`M${w/2} ${y}v10`}/><circle cx={w/2} cy={y} r={2}/>
      <rect x={(w-width)/2} y={center-height/2} width={width} height={height} rx={height/2}/>
      <Activity x={(w-width)/2+5} y={center-6} size={12}/><Name small name={name} x={(w-width)/2+21} y={center}/>
     </g>;
    })}
   </g>;
  })}
  {graph.handoffs.map(({resource,x,y,caption:name,checkpoint})=>{
   const {width,height}=handoffSize(name),key=checkpoint?'checkpoint:'+resource:'resource:'+resource;
   return <g key={resource} className={'roadmap-handoff'+(checkpoint?' roadmap-checkpoint':'')+(selected===key?' selected':'')} data-resource-key={resource}
    transform={`translate(${x} ${y})`} {...target(graph.labels.get(resource)!,key,checkpoint?'产物检查点':'中间产物')}>
    <rect x={-width/2} y={-height/2} width={width} height={height} rx={4}/>
    <Name small center name={name} x={0} y={0}/>
   </g>;
  })}
 </>;
}
