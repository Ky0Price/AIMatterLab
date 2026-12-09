import {analyzeRoadmap,resolveRoadmapInput,withRoadmapPrerequisites,type WorkflowRoadmap,type RoadmapPort,type RoadmapFinding} from '../../../contracts/workflows/roadmap.mjs';
import {t} from '../../ui/i18n';
import type {ToolGroupCompiled,ToolGroupRecord} from '../../../contracts/dto/tools';
import {caption,distinguish,type Caption} from './roadmap-caption';

export interface FrozenGroupView {taskId:string;workspaceId:string;historyScope?:string;nonce?:string;record:ToolGroupRecord}

// Old conversation drafts identify the active engine and its files, but have no
// producer/consumer ports or requested products. Only project that known portion.
export function legacyRoadmap(parameters:Record<string,unknown>):WorkflowRoadmap|null{
 const engine=parameters.engine;
 if(typeof engine!=='string'||!engine.trim())return null;
 const files=Array.isArray(parameters.files)?parameters.files:[];
 const resources=files.flatMap((file,index)=>typeof file==='string'&&file.trim()
  ?[{id:'file-'+index,label:file,field:'files.'+index}]:[]);
 if(!resources.length)resources.push({id:'files',label:t('科学输入文件'),field:'files'});
 return {schema_version:1,resources,inputs:resources.map(item=>item.id),outputs:[],
  steps:[{id:'current',tool:engine,label:engine,inputs:resources.map(item=>({port:item.id,resource:item.id})),outputs:[]}]};
}

const messages:Record<RoadmapFinding['code'],string>={
 no_outputs:'待定义目标产物',input_needed:'待提供',ambiguous_file:'有同名文件，需指定来源',confirm:'待确认',no_source:'缺少来源',unused_input:'未连到目标产物',unused_step:'未连到目标产物',unused_resource:'未关联到端口或目标',
};
export type GraphNode={
 offersPostprocessor?:boolean;
 evidence?:import('./roadmap-tool-evidence').ToolEvidence;
 key:string;kind:'input'|'step'|'output'|'missing'|'checkpoint';label:string;caption:Caption;subtitle:string;issues:string[];notes:string[];
 // A continuation is another drawing of the same resource, never another plan input or invocation.
 reference?:{resource:string;selectKey:string};
 x:number;y:number;width:number;height:number;column:number;row:number;direction:1|-1;inputs:RoadmapPort[];outputs:RoadmapPort[];
 field?:string;confirm?:boolean;requirements?:string[];outputPitch?:number;orderBand?:number;
 runtime?:Partial<Record<'top'|'bottom',{id:string;label:string;caption:Caption}>>;
 components?:{id:string;label:string;role:string;caption:Caption}[];
};
export type GraphEdge={from:string;to:string;start:string;sourceRow:number;targetRow:number;path:string}&({kind:'data';resource:string}|{kind:'order';label:string});
export interface RoadmapDrawing {
 nodes:GraphNode[];edges:GraphEdge[];handoffs:{resource:string;caption:Caption;from:string;x:number;y:number;checkpoint:boolean;stub?:string}[];width:number;height:number;
 checkpoints:Map<string,GraphNode>;labels:Map<string,string>;formats:Map<string,string>;requirements:Map<string,string[]>;findings:string[];goalCount:number;
}
const portPitch=18,orderPitch=14;
const labelClearance=4;
export function portY(node:GraphNode,side:'inputs'|'outputs',index:number){
 const count=node[side].length,pitch=side==='outputs'?node.outputPitch||portPitch:portPitch;
 const top=(node.orderBand||0)+pitch;
 return (top+node.height-9)/2+(index-(count-1)/2)*pitch;
}
export const companionHeight=(name?:Caption)=>name?12+name.lines.length*14+8:0;
export const handoffSize=(name:Caption)=>({width:name.width*.8+10,height:name.lines.length*14+4});
const blockHeight=(node:GraphNode)=>node.height+companionHeight(node.runtime?.top?.caption)+companionHeight(node.runtime?.bottom?.caption)
 +(node.components||[]).reduce((height,item)=>height+companionHeight(item.caption),0);

type Link={source:{node:GraphNode;index:number};origin?:GraphNode;node:GraphNode;index:number;resource?:string;key:string};
type Tracks=Map<string,number>;
const track=(tracks:Tracks,key:string)=>{if(!tracks.has(key))tracks.set(key,tracks.size);};
const pitch=9,pad=14,gapY=12;
const idealAspect=1.8;

type Span={start:number;end:number};
function extendSpan(ranges:Map<string,Span>,key:string,a:number,b:number){
 const prior=ranges.get(key);
 ranges.set(key,{start:Math.min(a,b,prior?.start??Infinity),end:Math.max(a,b,prior?.end??-Infinity)});
}
// Disjoint runs reuse a lane; the same resource takes one trunk even when it fans out.
function allocateLanes(ranges:Map<string,Span>,gap:number){
 const tracks:Tracks=new Map(),ends:number[]=[];
 for(const [key,{start,end}] of [...ranges].sort(([,a],[,b])=>a.start-b.start)){
  const free=ends.findIndex(finish=>finish+gap<=start),lane=free<0?ends.length:free;
  ends[lane]=end;tracks.set(key,lane);
 }
 return {tracks,count:ends.length};
}
type Layer={index:number;nodes:GraphNode[];width:number;height:number;names:number;out:Tracks;in:Tracks;left:number;band:Band};
type Band={direction:1|-1;index:number;layers:Layer[];top:Tracks;laneCount:number;x:number;y:number;width:number;height:number};

// A stable barycentric pass orders peers by their actual neighbors, not by an invented execution sequence.
function orderPeers(layers:Layer[],links:Link[]){
 const incoming=new Map<GraphNode,Link[]>(),outgoing=new Map<GraphNode,Link[]>();
 for(const link of links){
  const inLinks=incoming.get(link.node)||[];inLinks.push(link);incoming.set(link.node,inLinks);
  const outLinks=outgoing.get(link.source.node)||[];outLinks.push(link);outgoing.set(link.source.node,outLinks);
 }
 const position=new Map<GraphNode,{index:number;count:number}>();
 const remember=({nodes}:Layer)=>nodes.forEach((node,index)=>position.set(node,{index,count:nodes.length}));
 layers.forEach(remember);
 for(const forward of [true,false,true])for(const layer of forward?layers:[...layers].reverse()){
  const score=(node:GraphNode)=>{
   const edges=(forward?incoming:outgoing).get(node),own=position.get(node)!;
   if(!edges?.length)return (own.index+.5)/own.count;
   return edges.reduce((sum,edge)=>{
    const other=forward?edge.source.node:edge.node,otherPort=forward?edge.source.index:edge.index;
    const count=edge.resource?(forward?other.outputs.length:other.inputs.length):0;
    const {index,count:peers}=position.get(other)!;
    return sum+(index+(count?(otherPort+1)/(count+1):.5))/peers;
   },0)/edges.length;
  };
  const scores=new Map(layer.nodes.map(node=>[node,score(node)]));
  layer.nodes.sort((a,b)=>scores.get(a)!-scores.get(b)!);remember(layer);
 }
}

function wire(points:[number,number][]){
 let [x,y]=points[0],path=`M ${x} ${y}`;
 for(const [nextX,nextY] of points.slice(1)){
  if(nextX!==x)path+=' H '+nextX;
  if(nextY!==y)path+=' V '+nextY;
  x=nextX;y=nextY;
 }
 return path;
}

function partitionLayers(layers:Layer[],links:Link[],location:(n:GraphNode)=>Layer):Layer[][]{
 const n=layers.length;if(n<6)return [layers];
 const widths=layers.map(l=>l.width+l.names+32),straight=widths.reduce((a,b)=>a+b,0);
 const typical=layers.reduce((v,l)=>v+l.height+44,0)/n;
 const rows=Math.max(1,Math.min(Math.ceil(n/4),Math.round(Math.sqrt(straight/(idealAspect*typical)))));
 if(rows===1)return [layers];
 const cap=straight/rows+100,incoming=layers.map(()=>[] as Link[]);
 for(const l of links)incoming[location(l.node).index].push(l);
 const costs=Array.from({length:n},()=>Array<number>(n+1).fill(Infinity));
 for(let lo=0;lo<n;lo++){
  let width=0,height=0,order=0,entryHeight=-gapY,entryWidth=0;
  const imports=new Set<string>();
  for(let hi=lo;hi<n;hi++){
   width+=widths[hi];height=Math.max(height,layers[hi].height);
   for(const l of incoming[hi])if(location(l.source.node).index<lo){
    if(!l.resource){order++;continue;}
    if(imports.has(l.resource))continue;imports.add(l.resource);
    entryHeight+=30+gapY;entryWidth=Math.max(entryWidth,Math.min(160,l.source.node.width));
   }
   const rowWidth=width+(imports.size?entryWidth+24:0);
   costs[lo][hi+1]=Math.max(height,entryHeight)+((rowWidth-cap)**2)/cap*1.8+order*28+imports.size*4;
  }
 }
 const dp=Array.from({length:rows+1},()=>Array<number>(n+1).fill(Infinity));
 const cut=dp.map(row=>row.map(()=>0));dp[0][0]=0;
 for(let r=1;r<=rows;r++)for(let end=r;end<=n;end++)for(let start=r-1;start<end;start++){
  const cost=dp[r-1][start]+costs[start][end];if(cost<dp[r][end]){dp[r][end]=cost;cut[r][end]=start;}
 }
 const groups:Layer[][]=[];let end=n;
 for(let r=rows;r>0;r--){const start=cut[r][end];groups.unshift(layers.slice(start,end));end=start;}
 return groups;
}

function placeGraph(nodes:GraphNode[],links:Link[],names:Map<string,Caption>,labels:Map<string,string>,named:Set<string>){
 const layersByRank=new Map<number,Layer>(),layerByNode=new Map<GraphNode,Layer>();
 const makeLayer=():Layer=>({index:0,nodes:[],width:0,height:-gapY,names:0,out:new Map(),in:new Map(),left:0,band:null!});
 function addNode(node:GraphNode,layer:Layer){
  layer.nodes.push(node);layer.width=Math.max(layer.width,node.width);layer.height+=blockHeight(node)+gapY;
  layerByNode.set(node,layer);
 }
 for(const node of nodes){
  let layer=layersByRank.get(node.column);
  if(!layer){layer=makeLayer();layersByRank.set(node.column,layer);}
  addNode(node,layer);
 }
 const layers=[...layersByRank].sort(([a],[b])=>a-b).map(([,layer],index)=>{layer.index=index;return layer;});
 const location=(n:GraphNode)=>layerByNode.get(n)!;
 const usedBySteps=new Set(links.flatMap(l=>l.resource&&l.node.kind==='step'?[l.resource]:[]));
 const namedLinks=links.filter(l=>l.resource&&l.source.node.kind==='step'&&usedBySteps.has(l.resource));
 const namesAtSource=(link:Link)=>{const l=location(link.source.node);l.names=Math.max(l.names,handoffSize(names.get(link.resource!)!).width+14);};
 namedLinks.filter(l=>named.has(l.resource!)).forEach(namesAtSource);
 // Optimize row breaks in dependency order. Charge for required imports, width and order-only
 // crossings, not for a supposed execution stage; parallel tools always remain peers.
 const groups=partitionLayers(layers,links,location);
 const bands:Band[]=groups.map((group,index)=>({index,direction:1,layers:group,top:new Map(),laneCount:0,x:0,y:0,width:0,height:0}));
 for(const band of bands)for(const layer of band.layers)layer.band=band;
 // A delivery-only node is a leaf, not a row import. If a cut separates it from
 // its source, project it onto a terminal layer of the source row without changing its rank.
 const deliveryLayers=new Map<Band,Layer>(),trimmed=new Set<Layer>();
 for(const link of links){
  if(link.node.kind!=='output'||!link.resource||usedBySteps.has(link.resource))continue;
  const origin=location(link.source.node),target=location(link.node);
  if(origin.band===target.band)continue;
  let local=deliveryLayers.get(origin.band);
  if(!local){local=makeLayer();local.band=origin.band;origin.band.layers.push(local);deliveryLayers.set(origin.band,local);}
  target.nodes.splice(target.nodes.indexOf(link.node),1);trimmed.add(target);
  addNode(link.node,local);
 }
 for(const layer of trimmed){
  layer.width=Math.max(0,...layer.nodes.map(node=>node.width));
  layer.height=layer.nodes.reduce((height,node)=>height+blockHeight(node)+gapY,-gapY);
 }
 // A final band can become empty if it contained only the relocated leaves.
 const activeBands=bands.filter(band=>band.layers.some(layer=>layer.nodes.length));
 activeBands.forEach((band,index)=>{band.index=index;band.layers=band.layers.filter(layer=>layer.nodes.length);});
 const consumers=new Map<string,Set<string>>(),checkpoints=new Set<string>();
 for(const l of namedLinks){
  const id=l.resource!;
  if(l.node.kind==='step'){const set=consumers.get(id)||new Set<string>();set.add(l.node.key);consumers.set(id,set);}
  if(location(l.source.node).band!==location(l.node).band)checkpoints.add(id);
 }
 for(const [id,users] of consumers)if(users.size>=2&&named.has(id))checkpoints.add(id);
 for(const l of namedLinks)if(checkpoints.has(l.resource!))namesAtSource(l);
 // Each receiving row imports a resource once, even if several ports use it. Keep the
 // original producer on every edge. Order-only links never become resource checkpoints.
 const entries=new Map<Band,Map<string,GraphNode>>();
 const localLinks=links.map(l=>{
  const original=l.source.node,band=location(l.node).band,id=l.resource;
  if(!id||location(original).band===band)return l;
  let imports=entries.get(band);if(!imports){imports=new Map();entries.set(band,imports);}
  let ref=imports.get(id);
  if(!ref){
   const name=names.get(id)!,kind=original.kind==='step'?'checkpoint':original.kind;
   ref={key:`ref:${band.index}:${id}`,kind,label:labels.get(id)!,caption:name,subtitle:'',issues:[],notes:[],
    reference:{resource:id,selectKey:kind==='checkpoint'?'checkpoint:'+id:original.key},
    column:band.layers[0].nodes[0].column-.5,row:band.index,direction:1,x:0,y:0,width:Math.max(70,name.width*.8+32),height:Math.max(28,name.lines.length*14+10),inputs:[],outputs:[]};
   imports.set(id,ref);
  }
  return {...l,origin:original,source:{node:ref,index:0}};
 });
 const allLayers:Layer[]=[];
 for(const band of activeBands){
  const refs=entries.get(band);
  if(refs?.size){
   const entry=makeLayer();entry.band=band;
   refs.forEach(node=>addNode(node,entry));band.layers.unshift(entry);
  }
  band.height=Math.max(0,...band.layers.map(layer=>layer.height));allLayers.push(...band.layers);
 }
 allLayers.forEach((l,i)=>{l.index=i;});orderPeers(allLayers,localLinks);
 const railRanges=new Map<string,Span>();
 const routes=localLinks.map(link=>{
  const from=location(link.source.node),to=location(link.node);
  const outside=from.band!==to.band,adjacent=!outside&&to.index===from.index+1;
  track(from.out,link.key);
  if(!adjacent)track(to.in,link.key);
  // Only order dependencies can leave a row. Re-enter from above, never backwards through a node.
  if(outside)extendSpan(railRanges,link.key,from.band.index,to.band.index);
  return {link,from,to,adjacent,outside};
 });
 const rails=allocateLanes(railRanges,1);
 // Name strips, vertical tracks and skip lanes are separate from node blocks and from arrow tips.
 for(const band of activeBands){
  let u=0;
  for(const [index,layer] of band.layers.entries()){
   const inputGap=index>0||layer.in.size>0||band.index>0;
   u+=(inputGap?14:0)+layer.in.size*pitch;
   layer.left=u;
   u+=layer.width+layer.names+(layer.out.size?12+layer.out.size*pitch:0);
  }
  band.width=u;
 }
 const span=Math.max(0,...activeBands.map(band=>band.width)),left=pad,right=left+span;
 for(const band of activeBands)band.x=left;
 const at=(band:Band,u:number)=>band.x+(band.direction===1?u:band.width-u);
 const departure=(layer:Layer,key:string)=>at(layer.band,layer.left+layer.width+layer.names+11+(layer.out.get(key)||0)*pitch);
 const arrival=(layer:Layer,key:string)=>at(layer.band,layer.left-10-(layer.in.get(key)||0)*pitch);
 const railX=(key:string)=>right+(1+rails.tracks.get(key)!)*pitch;
 const skips=new Map<Band,Map<string,Span>>();
 function skip(band:Band,key:string,a:number,b:number){
  const tracks=skips.get(band)||new Map<string,Span>();skips.set(band,tracks);extendSpan(tracks,key,a,b);
 }
 for(const {link:{key},from,to,adjacent,outside} of routes){
  if(adjacent)continue;
  const a=departure(from,key),b=arrival(to,key);
  if(outside){const rail=railX(key);skip(from.band,key,a,rail);skip(to.band,key,b,rail);}
  else skip(from.band,key,a,b);
 }
 for(const [band,ranges] of skips){
  const {tracks,count}=allocateLanes(ranges,pitch);band.top=tracks;band.laneCount=count;
 }
 const topLane=(band:Band,key:string)=>band.y+band.top.get(key)!*pitch;
 let y=pad;
 for(const band of activeBands){
  band.y=y;
  const count=band.laneCount,blockTop=y+(count?count*pitch+10:0);
  for(const layer of band.layers){
   let rowY=blockTop+(band.height-layer.height)/2;
   for(const node of layer.nodes){
    node.width=layer.width;node.row=band.index;node.direction=band.direction;
    node.x=Math.min(at(band,layer.left),at(band,layer.left+node.width));
    node.y=rowY+companionHeight(node.runtime?.top?.caption);
    rowY+=blockHeight(node)+gapY;
   }
  }
  y=blockTop+band.height+(band.index===activeBands.length-1?0:26);
 }
 const handoffs:RoadmapDrawing['handoffs']=[],placed=new Set<string>();
 for(const {source:{node,index},resource} of namedLinks){
  const id=resource!,checkpoint=checkpoints.has(id);
  if(placed.has(id)||!(checkpoint||named.has(id)))continue;
  placed.add(id);
  const l=location(node),name=names.get(id)!,size=handoffSize(name),a=l.left+l.width;
  const x=at(l.band,a+l.names/2),port=node.y+portY(node,'outputs',index);
  const stub=checkpoint?wire([[at(l.band,a),port],[x,port],[x,port-labelClearance]]):undefined;
  handoffs.push({from:node.key,resource:id,caption:name,x,y:port-size.height/2-labelClearance,checkpoint,stub});
 }
 const edges:GraphEdge[]=routes.map(({link,from,to,adjacent,outside})=>{
  const {source:{node:producer,index:output},node:consumer,index:input,key,resource}=link;
  const a=from.left+from.width,b=to.left-4;
  const ax=at(from.band,a),bx=at(to.band,b);
  const ay=producer.y+(resource?(producer.kind==='step'?portY(producer,'outputs',output):producer.height/2):8+output*orderPitch);
  const by=consumer.y+(resource?(consumer.kind==='step'?portY(consumer,'inputs',input):consumer.height/2):8+input*orderPitch);
  const leave=departure(from,key),enter=arrival(to,key);
  const points:[number,number][]=[[ax,ay]];
  if(adjacent)points.push([leave,ay],[leave,by]);
  else{
   const aTop=topLane(from.band,key),bTop=topLane(to.band,key);
   points.push([leave,ay],[leave,aTop]);
   if(outside){const rail=railX(key);points.push([rail,aTop],[rail,bTop]);}
   points.push([enter,bTop],[enter,by]);
  }
  points.push([bx,by]);
  return {from:(link.origin||producer).key,to:consumer.key,start:producer.key,sourceRow:from.band.index,targetRow:to.band.index,path:wire(points),...(resource?{kind:'data',resource} as const:
   {kind:'order',label:t('先决步骤')+' · '+producer.label+' → '+consumer.label} as const)};
 });
 return {nodes:allLayers.flatMap(layer=>layer.nodes),edges,handoffs,width:Math.max(110,right+pad+rails.count*pitch),height:Math.max(68,y+pad)};
}

export function layoutRoadmap(plan:WorkflowRoadmap,parameters:Record<string,unknown>,source:'task'|'legacy'|'group'='task'):RoadmapDrawing{
 const {depths,goals,findings:allFindings}=analyzeRoadmap(plan,parameters);
 const findings=source==='group'?[]:source==='legacy'?allFindings.filter(item=>item.code==='no_outputs'||item.code==='input_needed'):allFindings;
 const labels=new Map(plan.resources.map(item=>[item.id,item.label]));
 const stepLabels=new Map(plan.steps.map(step=>[step.id,step.label]));
 const formats=new Map(plan.resources.map(item=>[item.id,item.format||'']));
 const requirements=new Map(plan.resources.map(item=>[item.id,item.requirements||[]]));
 const resourceById=new Map(plan.resources.map(item=>[item.id,item]));
 const resourceNames=new Map(plan.resources.map((r,i)=>[r.id,caption(r.label,r.short_label,r.id,t('资源')+' '+(i+1),true)]));
 distinguish([...resourceNames.values()]);
 const stepNames=plan.steps.map((s,i)=>caption(s.label,s.short_label,s.id,t('步骤')+' '+(i+1)));
 distinguish(stepNames);
 const nodes:GraphNode[]=[];
 const notesFor=(id:string,step=false)=>findings.filter(item=>(step?item.step:item.resource)===id).map(item=>t(messages[item.code]));
 const produced=new Map(plan.steps.flatMap(step=>step.outputs.map(port=>[port.resource,depths[step.id]] as const)));
 const consumed=new Set(plan.steps.flatMap(step=>step.inputs.map(port=>port.resource)));
 const initial=new Set(plan.inputs),final=new Set(plan.outputs);
 const dependents=new Map<string,number>();
 for(const step of plan.steps)for(const id of step.depends_on||[])dependents.set(id,(dependents.get(id)||0)+1);
 function boundary(id:string,kind:'input'|'missing'|'output',column:number){
  const resource=resourceById.get(id)!,notes=notesFor(id);
  const field=kind==='input'?resource.field:undefined;
  const value=field?resolveRoadmapInput(parameters,resource).value:undefined;
  const values=Array.isArray(value)?(value.every(entry=>typeof entry==='string')?value:value.length?[value.length+' '+t('项')]:[]):
   value==null||value===''?[]:[typeof value==='object'?t('已填写'):String(value)];
  const role=t(kind==='input'?'初始输入':kind==='output'?'目标产物':'缺少来源');
  const goal=kind==='output'?goals.find(item=>item.output===id):undefined;
  const required=goal?.inputs.map(input=>labels.get(input)).join('、');
  const name=resourceNames.get(id)!;
  nodes.push({key:kind+':'+id,kind,label:resource.label,caption:name,subtitle:role,issues:notes,requirements:resource.requirements,notes:[...values.filter(v=>v&&v!==resource.label),...(resource.format?[resource.format]:[]),...(resource.requirements||[]),...(required?[t('所需初始输入')+' · '+required]:[])],
   field,confirm:notes.includes(t('待确认')),column,row:0,direction:1,x:0,y:0,width:Math.max(82,name.width+53),height:Math.max(38,name.lines.length*19+13),inputs:[],outputs:[]});
 }
 plan.inputs.forEach(id=>boundary(id,'input',0));
 for(const id of new Set([...consumed,...plan.outputs])){
  if(!initial.has(id)&&!produced.has(id))boundary(id,'missing',0);
 }
 plan.steps.forEach((step,index)=>{
  const name=stepNames[index],runtime:NonNullable<GraphNode['runtime']>={};
  for(const side of ['top','bottom'] as const){
   const id=step.runtime?.[side];
   if(!id)continue;
   const display=step.runtime_labels?.[side],label=display?.label||id;
   runtime[side]={id,label,caption:caption(label,display?.short_label,id,t('运行组件'))};
  }
  const components=step.components?.map(item=>({...item,label:item.label||item.id,
   caption:caption(item.label||item.id,item.short_label,item.id,t('运行组件'))}));
  const modules=[...Object.values(runtime),...(components||[])];distinguish(modules.map(m=>m.caption));
  // Names are above their data wires; order-only arrows have a separate band above the ports.
  const outputPitch=Math.max(portPitch,...step.outputs.filter(p=>consumed.has(p.resource)).map(p=>handoffSize(resourceNames.get(p.resource)!).height+9));
  const orderOut=dependents.get(step.id)||0;
  const nameHead=outputPitch>portPitch?outputPitch-9+labelClearance:0;
  const orderBand=Math.max(step.depends_on?.length||0,orderOut)*orderPitch+nameHead;
  const portHeight=orderBand+Math.max(step.inputs.length*portPitch,step.outputs.length*outputPitch)+9;
  const prerequisites=step.depends_on?.map(id=>stepLabels.get(id)||id);
  nodes.push({key:'step:'+step.id,kind:'step',label:step.label,caption:name,subtitle:step.tool,issues:notesFor(step.id,true),
   notes:prerequisites?.length?[t('先决步骤')+' · '+prerequisites.join('、')]:[],
   x:0,y:0,width:Math.max(source==='task'?150:94,name.width+55,...modules.map(m=>m.caption.width*.8+28)),height:Math.max(44,name.lines.length*19+16+(source==='task'?18:0),portHeight),
   column:depths[step.id],row:0,direction:1,inputs:step.inputs,outputs:step.outputs,outputPitch,orderBand,runtime:Object.keys(runtime).length?runtime:undefined,components});
 });
 // A deliverable is adjacent to its own producer, not an unrelated terminal step.
 plan.outputs.forEach(id=>boundary(id,'output',(produced.get(id)||0)+1));
 const sources=new Map<string,{node:GraphNode;index:number}>();
 for(const node of nodes){
  if(node.kind==='step')node.outputs.forEach((port,index)=>sources.set(port.resource,{node,index}));
  else if(node.kind!=='output')sources.set(node.key.split(':')[1],{node,index:0});
 }
 const links:Link[]=nodes.flatMap(node=>{
  const ports=node.kind==='output'?[{resource:node.key.slice(7)}]:node.inputs;
  return ports.flatMap((port,index)=>{const source=sources.get(port.resource);return source?[{source,node,index,resource:port.resource,key:port.resource}]:[];});
 });
 const stepNodes=new Map(nodes.filter(node=>node.kind==='step').map(node=>[node.key.slice(5),node]));
 const orderIndex=new Map<string,number>();
 for(const step of plan.steps)for(const [index,id] of (step.depends_on||[]).entries()){
  const output=orderIndex.get(id)||0;orderIndex.set(id,output+1);
  links.push({source:{node:stepNodes.get(id)!,index:output},node:stepNodes.get(step.id)!,index,key:'order:'+id+':'+step.id});
 }
 const named=new Set([...consumed].filter(resource=>produced.has(resource)&&!final.has(resource)));
 const descriptions=findings.map(item=>[item.resource?labels.get(item.resource):item.step?stepLabels.get(item.step):'',t(messages[item.code])].filter(Boolean).join(' · '));
 const drawing=placeGraph(nodes,links,resourceNames,labels,named),checkpoints=new Map<string,GraphNode>();
 for(const mark of drawing.handoffs.filter(h=>h.checkpoint)){
  const id=mark.resource,producer=sources.get(id)!,port=producer.node.outputs[producer.index].port;
  const uses=links.filter(l=>l.resource===id&&l.node.kind==='step').map(l=>l.node.label+' · '+l.node.inputs[l.index].port);
  const key='checkpoint:'+id,notes=[t('生成步骤')+' · '+producer.node.label+' · '+port,...uses.map(use=>t('使用步骤')+' · '+use),formats.get(id)||'',...(requirements.get(id)||[])].filter(Boolean);
  checkpoints.set(key,{key,kind:'checkpoint',label:labels.get(id)!,caption:mark.caption,subtitle:t('产物检查点'),issues:[],notes,
   column:producer.node.column,row:producer.node.row,direction:1,x:mark.x,y:mark.y,...handoffSize(mark.caption),inputs:[],outputs:[]});
 }
 return {...drawing,checkpoints,labels,formats,requirements,findings:descriptions,goalCount:plan.outputs.length};
}

// A frozen group already has resolved bindings. Project those exact ports, keeping
// defaults, literals and ordering-only dependencies distinct from produced artifacts.
function groupPrerequisites(definitionText?:string):Map<string,string[]>{
 if(!definitionText)return new Map();
 const definition=JSON.parse(definitionText) as {steps:{id:string;depends_on?:string[]}[]};
 return new Map(definition.steps.map(step=>[step.id,step.depends_on||[]]));
}

export function withFrozenGroupPrerequisites(plan:WorkflowRoadmap,group?:ToolGroupRecord):WorkflowRoadmap{
 if(!group?.definition_text||plan.tool_group?.id!==group.id||plan.tool_group.version!==group.version)return plan;
 return withRoadmapPrerequisites(plan,group.definition.steps);
}

export function layoutFrozenGroup(group:ToolGroupCompiled,definitionText?:string):RoadmapDrawing{
 const plan:WorkflowRoadmap={schema_version:1,resources:[],inputs:[],steps:[],outputs:[]};
 const prerequisites=groupPrerequisites(definitionText);
 const notes=new Map<string,string[]>(),roles=new Map<string,string>();
 function resource(label:string,format?:string,short?:string){
  const id='r'+plan.resources.length;plan.resources.push({id,label,format,short_label:short&&short.length<=16?short:undefined});return id;
 }
 const initial=new Map(group.inputs.map(port=>[port.id,resource(port.description||port.id,port.format,port.id)]));
 plan.inputs.push(...initial.values());
 const outputPorts=new Map(group.steps.map(step=>[step.id,new Map(step.outputs.map(port=>[port.id,resource(port.description||port.id,port.format,port.id)]))]));
 for(const step of group.steps){
  const incoming=new Set<string>();
  const inputs=Object.entries(step.inputs).map(([port,value])=>{
   const binding=value as {kind:string;input_id:string;step_id:string;port_id:string;value?:unknown;behavior?:string};
   let id:string;
   if(binding.kind==='input')id=initial.get(binding.input_id)!;
   else if(binding.kind==='output'){id=outputPorts.get(binding.step_id)!.get(binding.port_id)!;incoming.add(binding.step_id);}
   else{
    id=resource(port);plan.inputs.push(id);roles.set(id,t(binding.kind==='default'?'默认输入':'固定输入'));
    notes.set('input:'+id,[binding.behavior||JSON.stringify(binding.value) || '']);
   }
   return {port,resource:id};
  });
  const depends_on=prerequisites.get(step.id)||step.depends_on.filter(id=>!incoming.has(id));
  notes.set('step:'+step.id,[step.package_version]);
  const tool=step.tool_id+' / '+step.function_id;
  plan.steps.push({id:step.id,tool,label:step.id+' · '+tool,short_label:step.id.length<=16?step.id:undefined,inputs,depends_on,
   outputs:[...outputPorts.get(step.id)!].map(([port,id])=>({port,resource:id}))});
 }
 const aliases=new Map<string,string[]>();
 for(const out of group.outputs){
  const id=outputPorts.get(out.step_id)!.get(out.port_id)!;
  const names=aliases.get(id)||[];names.push(out.id);aliases.set(id,names);
 }
 plan.outputs.push(...aliases.keys());
 for(const item of plan.resources)if(aliases.has(item.id)){
  const names=aliases.get(item.id)!;
  if(item.label!==names.join(' / '))notes.set('output:'+item.id,[item.label]);
  item.label=names.join(' / ');item.short_label=names.length===1&&names[0].length<=16?names[0]:undefined;
 }
 const drawing=layoutRoadmap(plan,{},'group');
 for(const node of drawing.nodes){
  node.notes.push(...(notes.get(node.key)||[]));
  const id=node.key.split(':')[1];
  if(node.kind==='input')node.subtitle=roles.get(id)||t('工具组输入');
  if(node.kind==='output')node.subtitle=t('工具组产物');
 }
 return drawing;
}
