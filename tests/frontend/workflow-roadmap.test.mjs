import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';
import {readFileSync} from 'node:fs';
import {compileToolGroup} from '../../contracts/tools/tool-group.mjs';
import {toolDefinition,groupDefinition,packageVersion} from '../helpers/tool-definitions.mjs';
import {groupRecord,toolWorkflowsHarness,historyFocus} from '../helpers/tool-workflows-components.mjs';
import fixture from '../fixtures/workflow-roadmap.json' with {type:'json'};
import checkpoints from '../fixtures/checkpoint-roadmap.mjs';

const env=workflowExperienceEnvironment();
const {layoutRoadmap,layoutFrozenGroup,legacyRoadmap,companionHeight,handoffSize,portY}=env.load('frontend/features/workflows/roadmap-layout.ts');
test('expanded sizing uses the workflow pane height and keeps keyboard bounds valid in short panes',()=>{
 const {roadmapHeightBounds}=env.load('frontend/features/workflows/WorkflowRoadmap.tsx');
 for(const [pane,heading,bar] of [[850,52,43],[540,65,64],[420,77,88]]){
  const bounds=roadmapHeightBounds(pane,heading,bar,12);
  assert(bounds.initial>=Math.ceil(pane*.6));
  assert(bounds.max+heading<pane);
  assert(bounds.min<=bounds.initial&&bounds.initial<=bounds.max);
  assert(bounds.compact>=bar+72&&bounds.compact<bounds.initial);
 }
 const short=roadmapHeightBounds(225,57,82,12);
 assert(short.min<=short.initial&&short.initial<=short.max);
 assert(short.initial-82-12-2>=72&&short.compact-82-2>=72);
});

test('resource selection remains a source detail; step selection opens the adjacent invocation form without removing the dependency editor',()=>{
 const workflow=readFileSync(new URL('../../frontend/features/workflows/WorkflowRoadmap.tsx',import.meta.url),'utf8');
 const graphic=readFileSync(new URL('../../frontend/features/workflows/RoadmapGraphic.tsx',import.meta.url),'utf8');
 assert.match(workflow,/node\?\.kind==='step'&&element&&onInvocation/);
 assert.match(workflow,/onInvocation\(\{kind:'step',id:node.key.slice\('step:'.length\),trigger:element\}\)/);
 assert.match(graphic,/checkpoint\?'checkpoint:'\+resource:'resource:'\+resource/);
 assert.match(workflow,/编辑步骤依赖与组件/);
 assert.doesNotMatch(workflow,/定位参数/);
});

test('tool evidence distinguishes registered activation, native readiness and an observed failure of the same snapshot',()=>{
 const {stepEvidence,evidenceLabel}=workflowExperienceEnvironment().load('frontend/features/workflows/roadmap-tool-evidence.ts');
 const digest='a'.repeat(64),preview={snapshot_sha256:digest,snapshot:{task_id:'task',steps:[
  {id:'native',entry:{kind:'native_adapter'}},{id:'tested',entry:{kind:'resource_tool',activation_id:'activation',tested_here:true}},
  {id:'otherQueue',entry:{kind:'resource_tool',activation_id:'activation',tested_here:false}}]}};
 const failed={id:'run',task_id:'task',snapshot_sha256:digest,nodes:{native:{status:'failed',reason:'loader unavailable'}}};
 const independent=stepEvidence(preview,[{...failed,snapshot_sha256:'b'.repeat(64)}]);
 assert.equal(evidenceLabel(independent.native),'可派发 · 待检查');assert.equal(evidenceLabel(independent.tested),'已实测 · 可派发');
 assert.equal(evidenceLabel(independent.otherQueue),'可派发 · 待检查');
 const actual=stepEvidence(preview,[failed]);assert.equal(actual.native.status,'unchecked');assert.equal(actual.native.reason,'loader unavailable');
 assert.equal(actual.tested.activation,'activation');
 assert.deepEqual(stepEvidence({task_id:'task',missing_tools:[],verified_steps:[{step_id:'invalid',verification_sha256:'unverified'}]}),{});
});
test('frozen group bindings use compiled ports and final product aliases',()=>{
 const group=compileToolGroup(groupDefinition(),()=>({version:packageVersion,manifest:toolDefinition()}));
 const drawing=layoutFrozenGroup(group),second=drawing.nodes.find(node=>node.key==='step:second');
 assert.deepEqual(drawing.edges.map(({from,to})=>[from,to]),[['input:r0','step:first'],['step:first','step:second'],['step:second','output:r2']]);
 assert(second.notes.includes(packageVersion));assert.equal(drawing.nodes.find(node=>node.kind==='output').label,'final');
 assert.deepEqual(drawing.findings,[]);assertClearRoutes(drawing);
});
test('ordering-only frozen CPU reference edges have a distinct connection and prerequisite note',()=>{
 const graph=layoutFrozenGroup(groupRecord().compiled);
 assert.equal(graph.nodes.filter(node=>node.kind==='step').length,2);
 assert.deepEqual(graph.edges.map(({from,to,kind})=>[from,to,kind]),[
  ['step:step-2','output:r1','data'],['step:step-1','step:step-2','order']]);
 assert(graph.nodes.find(node=>node.key==='step:step-2').notes.some(note=>note.includes('step-1')));assertClearRoutes(graph);
});

test('component roles do not affect precedence or create resource handoffs',()=>{
 const plan=structuredClone(fixture),md=plan.steps.find(step=>step.id==='md');
 delete md.runtime;delete md.runtime_labels;
 md.components=[{id:'nep',role:'potential',label:'NEP model'}];
 plan.steps.push({id:'precheck',tool:'example.check',label:'Precheck',inputs:[],outputs:[]});
 md.depends_on=['precheck'];
 const graph=layoutRoadmap(plan,{}),node=graph.nodes.find(item=>item.key==='step:md');
 assert.equal(node.column,2);assert.equal(node.components[0].role,'potential');
 assert(graph.edges.some(edge=>edge.kind==='order'&&edge.from==='step:precheck'&&edge.to===node.key));
 assert(!graph.handoffs.some(handoff=>handoff.from==='step:precheck'));
});
test('explicit historical location offers exactly its frozen group and disconnect clears the graph preview',async t=>{
 const views=[],h=toolWorkflowsHarness({withWorkflow:true,properties:{onFrozenGroup:value=>views.push(value)}});t.after(h.unmount);
 await h.flush();assert.equal(views.at(-1),null);
 h.update({toolWorkflowFocus:historyFocus()});await h.flush();
 assert.deepEqual(views.at(-1).record.compiled,groupRecord().compiled);assert.equal(views.at(-1).taskId,'task-A');
 h.update({worker:false});await h.flush();assert.equal(views.at(-1),null);
});
test('resource edges keep individual port coordinates and legacy projections stay partial',()=>{
 const graph=layoutRoadmap(fixture,{});
 assert.equal(graph.edges.length,10);
 const md=graph.nodes.find(node=>node.key==='step:md');
 assert(md.runtime.top&&md.runtime.bottom);
 assert.equal(new Set(graph.edges.filter(edge=>edge.to===md.key).map(edge=>edge.path)).size,3);
 assert(graph.nodes.find(node=>node.key==='output:report').notes.some(note=>note.includes('初始结构')));
 assert.equal(legacyRoadmap({}),null);
 const legacy=legacyRoadmap({engine:'gpumd.md',files:['folder/model.xyz']});
 assert.deepEqual(legacy.outputs,[]);assert.equal(legacy.resources[0].label,'folder/model.xyz');
 const projected=layoutRoadmap(legacy,{},'legacy');
 assert.deepEqual(projected.nodes[0].caption.lines,['model.xyz']);assertClearRoutes(projected);
});

test('short labels stay separate from full names and each intermediate is named once at its producer',()=>{
 const graph=layoutRoadmap(fixture,{});
 assert.equal(graph.nodes.find(n=>n.key==='output:thermo').label,'温度与总能量的热力学时间序列');
 assert.deepEqual(graph.nodes.find(n=>n.key==='output:thermo').caption.lines,['热力学']);
 assert.deepEqual(graph.nodes.find(n=>n.key==='step:md').runtime.top.caption.lines,['NEP']);
 assert.equal(graph.nodes.find(n=>n.key==='step:md').runtime.top.id,'potential');
 assert.deepEqual(new Set(graph.handoffs.map(h=>h.resource)),new Set(['msd','rdf']));
 const branched=structuredClone(fixture);
 branched.steps.find(s=>s.id==='rdf').inputs.push({port:'extra',resource:'msd'});
 assert.equal(layoutRoadmap(branched,{}).handoffs.filter(h=>h.resource==='msd').length,1);
});

test('older paths, repeated names, long explicit aliases and a missing goal source remain distinguishable',()=>{
 const plan=legacyRoadmap({engine:'gpumd.md',files:['left/model.xyz','right/model.xyz']});
 const graph=layoutRoadmap(plan,{},'legacy'),files=graph.nodes.filter(n=>n.kind==='input');
 assert.deepEqual(files.map(n=>n.caption.lines.join(' ')),['model.xyz · 1','model.xyz · 2']);
 assert.deepEqual(files.map(n=>n.label),['left/model.xyz','right/model.xyz']);
 const partial={schema_version:1,resources:[{id:'orphan',label:'待补齐的结果',short_label:'WWWWWWWWWWWWWWWW',basis:'user'}],
  inputs:[],steps:[],outputs:['orphan']};
 const pending=layoutRoadmap(partial,{});
 assert.equal(pending.nodes.find(n=>n.kind==='output').caption.lines.join(''),'WWWWWWWWWWWWWWWW');
 assert.deepEqual(pending.edges.map(e=>[e.from,e.to]),[['missing:orphan','output:orphan']]);
});

function chain(count){
 return {schema_version:1,resources:Array.from({length:count+1},(_,index)=>({id:'r'+index,label:'Artifact '+index,basis:'user'})),
  inputs:['r0'],outputs:['r'+count],steps:Array.from({length:count},(_,index)=>({id:'s'+index,tool:'test.transform',label:'Step '+index,
   inputs:[{port:'in',resource:'r'+index}],outputs:[{port:'out',resource:'r'+(index+1)}]})).reverse()};
}

const occupied=node=>({key:node.key,x:node.x,y:node.y-companionHeight(node.runtime?.top?.caption),width:node.width,
 height:node.height+companionHeight(node.runtime?.top?.caption)+companionHeight(node.runtime?.bottom?.caption)+
 (node.components||[]).reduce((sum,component)=>sum+companionHeight(component.caption),0)});
const labelBox=handoff=>{
 const {width,height}=handoffSize(handoff.caption);
 return {key:'label:'+handoff.resource,x:handoff.x-width/2,y:handoff.y-height/2,width,height};
};
const overlap=(a,b)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
function assertClearRoutes(graph){
 const boxes=[...graph.nodes.map(occupied),...graph.handoffs.map(labelBox)];
 for(const [index,a] of boxes.entries()){
  assert(a.x>=0&&a.y>=0&&a.x+a.width<=graph.width&&a.y+a.height<=graph.height,a.key+' is in the drawing bounds');
  for(const b of boxes.slice(index+1))assert(!overlap(a,b),a.key+' overlaps '+b.key);
 }
 const byKey=new Map(graph.nodes.map(node=>[node.key,node])),ends=new Map();
 for(const edge of graph.edges){
  const [move,sx,sy,...segments]=edge.path.split(' '),from=byKey.get(edge.start),to=byKey.get(edge.to);
   assert(byKey.get(edge.from).column<to.column,'canonical dependency advances in the plan');
   assert.equal(edge.sourceRow,from.row);assert.equal(edge.targetRow,to.row);
  assert.equal(move,'M');let x=Number(sx),y=Number(sy);
  assert(Math.abs(x-(from.x+(from.direction===1?from.width:0)))<1e-8,'path starts at the source edge');
  for(let i=0;i<segments.length;i+=2){
   const [axis,value]=segments.slice(i,i+2),n=Number(value);
   assert(['H','V'].includes(axis));assert(Number.isFinite(n));
   const nx=axis==='H'?n:x,ny=axis==='V'?n:y;
   assert(nx>=0&&nx<=graph.width&&ny>=0&&ny<=graph.height);
   for(const b of boxes){
    const eps=1e-8;
    const crosses=axis==='H'?y>b.y+eps&&y<b.y+b.height-eps&&Math.min(x,nx)<b.x+b.width-eps&&Math.max(x,nx)>b.x+eps:
     x>b.x+eps&&x<b.x+b.width-eps&&Math.min(y,ny)<b.y+b.height-eps&&Math.max(y,ny)>b.y+eps;
    assert(!crosses,`${edge.from} → ${edge.to} crosses ${b.key}`);
   }
   x=nx;y=ny;
  }
  const entry=to.x+(to.direction===1?0:to.width);
  assert(Math.abs(x-(entry-4*to.direction))<1e-8,'arrow tip meets the destination port');assert.equal(segments.at(-2),'H');
  assert(from.column<to.column,`${edge.from} → ${edge.to} must advance in logical rank`);
  const used=ends.get(to.key)||new Set();ends.set(to.key,used);
  assert(!used.has(y),to.key+' has overlapping arrowheads');used.add(y);
 }
 return ends;
}

test('actual dependencies form ranks, parallel peers, a fork, a merge, and early outputs beside their producer',()=>{
 const graph=layoutRoadmap(fixture,{}),node=key=>graph.nodes.find(item=>item.key===key),rank=key=>node(key).column;
 assert.equal(rank('step:md'),1);
 assert.equal(rank('step:msd'),2);assert.equal(rank('step:rdf'),2);
 assert.equal(node('step:msd').x,node('step:rdf').x);assert.notEqual(node('step:msd').y,node('step:rdf').y);
 assert.equal(rank('step:report'),3);assert.equal(rank('output:thermo'),2);assert.equal(rank('output:report'),4);
 assert.deepEqual(graph.edges.filter(edge=>edge.from==='step:md'&&edge.to.startsWith('step:')).map(edge=>[edge.to,edge.resource]).sort(),[
  ['step:msd','frames'],['step:rdf','frames']]);
 assert.deepEqual(graph.edges.filter(edge=>edge.to==='step:report').map(edge=>[edge.from,edge.resource]).sort(),[
  ['step:msd','msd'],['step:rdf','rdf']]);
 assertClearRoutes(graph);
});

test('one-step plan is compact and a reversed 32-step chain folds without adding dependencies',()=>{
 const single=layoutRoadmap(chain(1),{});
 assert.equal(single.nodes.length,3);assert.equal(single.edges.length,2);
 assert.equal(new Set(single.nodes.map(node=>node.row)).size,1);assertClearRoutes(single);
 const graph=layoutRoadmap(chain(32),{}),steps=graph.nodes.filter(node=>node.kind==='step');
 assert.deepEqual(steps.map(node=>node.column),Array.from({length:32},(_,index)=>index+1));
 assert(graph.width/graph.height<3,'chain should use both axes instead of a horizontal ribbon');
 assert(new Set(steps.map(node=>node.row)).size>=3);
 assert.equal(graph.edges.length,33);assert(graph.edges.every(edge=>edge.kind==='data'));
 for(let index=0;index<=32;index++){
  const from=index?'step:s'+(index-1):'input:r0',to=index===32?'output:r32':'step:s'+index;
  assert(graph.edges.some(edge=>edge.from===from&&edge.to===to&&edge.resource==='r'+index));
 }
 assert.equal(graph.handoffs.length,31);assertClearRoutes(graph);
});

test('checkpoint rows preserve every producer and port and only import the resources this row uses',()=>{
 const before=JSON.stringify(checkpoints),graph=layoutRoadmap(checkpoints,{}),byKey=new Map(graph.nodes.map(n=>[n.key,n]));
 const steps=graph.nodes.filter(n=>n.kind==='step'),refs=graph.nodes.filter(n=>n.reference);
 assert.equal(new Set(steps.map(n=>n.row)).size,2);assert(steps.every(n=>n.direction===1&&n.width>=150));
 assert.equal(steps.length,checkpoints.steps.length);assert.equal(JSON.stringify(checkpoints),before);
 assert(graph.height<1000&&graph.width<1550,'reduce the earlier 1,210-unit height without an unbounded horizontal strip');
 assert.equal(graph.edges.length,41);assert(graph.edges.filter(e=>e.kind==='data').every(e=>e.sourceRow===e.targetRow));
 assert.equal(new Set(refs.map(n=>n.row+':'+n.reference.resource)).size,refs.length);
 for(const n of refs){
  const {resource,selectKey}=n.reference,uses=graph.edges.filter(e=>e.start===n.key);
  assert(uses.length>0&&uses.every(e=>e.kind==='data'&&e.resource===resource&&e.targetRow===n.row));
  assert(graph.nodes.filter(p=>p.kind==='step'&&p.row===n.row).every(p=>p.x>=n.x+n.width));
  assert.equal(n.label,checkpoints.resources.find(r=>r.id===resource).label);
  if(n.kind==='checkpoint'){
   assert.equal(selectKey,'checkpoint:'+resource);assert(graph.checkpoints.has(selectKey));
   assert.equal(graph.handoffs.filter(h=>h.checkpoint&&h.resource===resource&&h.from===uses[0].from).length,1);
  }else {assert.equal(n.kind,'input');assert.equal(selectKey,uses[0].from);}
 }
 for(const step of checkpoints.steps){
  const edges=graph.edges.filter(e=>e.kind==='data'&&e.to==='step:'+step.id);
  assert.deepEqual(edges.map(e=>e.resource),step.inputs.map(p=>p.resource));
  for(const e of edges){const source=checkpoints.steps.find(s=>s.outputs.some(p=>p.resource===e.resource));
   assert.equal(e.from,source?'step:'+source.id:'input:'+e.resource);assert(byKey.has(e.start));}
 }
 assert(graph.checkpoints.get('checkpoint:potential').notes.some(s=>s.includes('二分收敛')));
 assertClearRoutes(graph);
});

test('a delivered artifact remains one output when later rows reference it as an intermediate',()=>{
 const plan=structuredClone(checkpoints),resource='potential',producerKey='step:train',outputKey='output:'+resource;
 plan.outputs.push(resource);
 // Distinguish actual port names from the resource ID in the traceability assertions.
 plan.steps.find(step=>step.id==='train').outputs[0].port='saved-model';
 plan.steps.find(step=>step.id==='converge').inputs.find(port=>port.resource===resource).port='analysis-model';
 const graph=layoutRoadmap(plan,{}),byKey=new Map(graph.nodes.map(node=>[node.key,node]));
 const outputs=graph.nodes.filter(node=>node.kind==='output');
 assert.equal(graph.goalCount,plan.outputs.length);
 assert.deepEqual(outputs.map(node=>node.key).sort(),plan.outputs.map(id=>'output:'+id).sort());
 assert.equal(byKey.get(outputKey).reference,undefined);
 assert.deepEqual(graph.nodes.filter(node=>node.kind==='input'&&!node.reference).map(node=>node.key).sort(),plan.inputs.map(id=>'input:'+id).sort());
 assert.deepEqual(graph.nodes.filter(node=>node.kind==='step').map(node=>node.key).sort(),plan.steps.map(step=>'step:'+step.id).sort());

 const logicalEdge=edge=>JSON.stringify([edge.kind,edge.from,edge.to,edge.resource]);
 const baseline=layoutRoadmap(checkpoints,{}).edges.map(logicalEdge);
 assert.equal(baseline.length,41);
 assert.deepEqual(graph.edges.map(logicalEdge).sort(),[...baseline,logicalEdge({kind:'data',from:producerKey,to:outputKey,resource})].sort());
 const producer=byKey.get(producerKey),consumer=byKey.get('step:converge');
 assert(producer.row<consumer.row,'the chosen consumer must be across a row break');
 const refs=graph.nodes.filter(node=>node.reference?.resource===resource);
 assert.deepEqual(refs.map(node=>node.row),[consumer.row]);
 const [ref]=refs,selectKey='checkpoint:'+resource;
 assert.equal(ref.kind,'checkpoint');
 assert.equal(ref.reference.selectKey,selectKey);
 assert.deepEqual([ref.inputs,ref.outputs,ref.evidence],[[],[],undefined]);
 const rowConsumers=graph.edges.filter(edge=>edge.kind==='data'&&edge.resource===resource&&edge.targetRow===ref.row&&byKey.get(edge.to).kind==='step');
 const uses=graph.edges.filter(edge=>edge.start===ref.key);
 assert(rowConsumers.some(edge=>edge.to===consumer.key));
 assert.deepEqual(uses,rowConsumers);
 assert(uses.every(edge=>edge.from===producerKey&&edge.sourceRow===ref.row));
 const marks=graph.handoffs.filter(mark=>mark.resource===resource);
 assert.deepEqual(marks.map(mark=>[mark.from,mark.checkpoint]),[[producerKey,true]]);
 const detail=graph.checkpoints.get(selectKey);
 assert.equal(detail.row,producer.row);
 assert.deepEqual(detail.notes,[
  '生成步骤 · NEP 势训练 · saved-model','使用步骤 · 独立评估 · potential','使用步骤 · 冰相平衡 · potential','使用步骤 · 水相平衡 · potential',
  '使用步骤 · 248 K 采样 · potential','使用步骤 · 253 K 采样 · potential','使用步骤 · 258 K 采样 · potential','使用步骤 · 263 K 采样 · potential',
  '使用步骤 · 二分收敛 · analysis-model',
 ]);
 assertClearRoutes(graph);
});

test('early and terminal delivery-only outputs keep their producer ports in compact checkpoint rows',()=>{
 const count=16,plan=chain(count);
 const deliveries=[
  ['s12','delivery-a','saved-a','WWWWWWWWWWWWWWWW'],
  ['s12','delivery-b','saved-b','MMMMMMMMMMMMMMMM'],
  ['s15','delivery-c','saved-c','NNNNNNNNNNNNNNNN'],
 ];
 for(const [stepId,id,port,short_label] of deliveries){
  plan.resources.push({id,label:'Long deliverable '+id,short_label,basis:'user'});
  plan.outputs.push(id);
  plan.steps.find(step=>step.id===stepId).outputs.push({port,resource:id});
 }
 const graph=layoutRoadmap(plan,{}),byKey=new Map(graph.nodes.map(node=>[node.key,node]));
 const rows=[...new Set(graph.nodes.map(node=>node.row))].sort((a,b)=>a-b);
 assert(rows.length>=3,'deliverables must not prevent the long graph from folding');
 assert.deepEqual(rows,rows.map((_,index)=>index),'row numbers are consecutive from zero');
 assert(rows.every(row=>graph.nodes.some(node=>node.row===row&&node.kind==='step')),'each row contains a step');
 const imports=Array.from({length:count-1},(_,index)=>index+1)
  .filter(index=>byKey.get('step:s'+(index-1)).row!==byKey.get('step:s'+index).row)
  .map(index=>'r'+index).sort();
 assert(imports.length>0,'the chain must include a consumed cross-row artifact');
 assert.deepEqual(graph.nodes.filter(node=>node.kind==='checkpoint').map(node=>node.reference?.resource).sort(),imports);
 assert.deepEqual(graph.handoffs.filter(mark=>mark.checkpoint).map(mark=>mark.resource).sort(),imports);
 assert.deepEqual([...graph.checkpoints.keys()].sort(),imports.map(id=>'checkpoint:'+id));
 assert.equal(graph.goalCount,plan.outputs.length);
 assert.equal(graph.edges.length,count+1+deliveries.length);
 assert.deepEqual(graph.nodes.filter(node=>node.kind==='output').map(node=>node.key).sort(),plan.outputs.map(id=>'output:'+id).sort());
 for(const [stepId,id,port,shortLabel] of [...deliveries,['s15','r16','out']]){
  const producerKey='step:'+stepId,producer=byKey.get(producerKey),outputKey='output:'+id,output=byKey.get(outputKey);
  assert.equal(output.row,producer.row,`${id} stays beside its producer`);
  assert.equal(output.column,producer.column+1);
  if(shortLabel){
   assert.equal(output.caption.lines.length,2);
   assert.equal(output.caption.lines.join(''),shortLabel);
  }
  assert(!graph.nodes.some(node=>node.reference?.resource===id));
  assert(!graph.handoffs.some(mark=>mark.resource===id));
  const edges=graph.edges.filter(edge=>edge.kind==='data'&&edge.resource===id);
  assert.deepEqual(edges.map(edge=>[edge.from,edge.start,edge.to]),[[producerKey,producerKey,outputKey]]);
  const portIndex=producer.outputs.findIndex(binding=>binding.port===port);
  assert.deepEqual(producer.outputs[portIndex],{port,resource:id});
  assert.equal(Number(edges[0].path.split(' ')[2]),producer.y+portY(producer,'outputs',portIndex));
 }
 assertClearRoutes(graph);
});

test('a pure prerequisite chain can wrap without drawing an artifact checkpoint or crossing nodes',()=>{
 const steps=Array.from({length:16},(_,i)=>({id:'s'+i,label:'Review '+i,tool:'example.review',inputs:[],outputs:[],depends_on:i?['s'+(i-1)]:[]}));
 const graph=layoutRoadmap({schema_version:1,resources:[],inputs:[],outputs:[],steps},{});
 assert.equal(graph.handoffs.length,0);assert.equal(graph.checkpoints.size,0);assert.equal(graph.edges.length,15);
 assert(graph.edges.some(e=>e.sourceRow!==e.targetRow));assert(graph.edges.every(e=>e.kind==='order'&&e.from===e.start));assertClearRoutes(graph);
});

test('late fan-out and order dependencies keep their skip routes and annotation boxes clear across rows',()=>{
 const plan=chain(12),step=id=>plan.steps.find(item=>item.id===id);
 const product=plan.resources.find(item=>item.id==='r1');product.label='A very long full label';product.short_label='WWWWWWWWWWWWWWWW';
 step('s4').inputs.push({port:'early',resource:'r1'});
 step('s10').inputs.push({port:'early-a',resource:'r1'},{port:'early-b',resource:'r1'});
 step('s10').depends_on=['s0','s4','s9'];
 step('s3').components=[{id:'inline',role:'component',label:'Runtime name',short_label:'MMMMMMMMMMMMMMMM'}];
 step('s6').runtime={top:'upper',bottom:'lower'};
 const graph=layoutRoadmap(plan,{}),node=graph.nodes.find(item=>item.key==='step:s10');
 assert(graph.nodes.find(item=>item.key==='step:s0').row<node.row);
 assert.deepEqual(graph.edges.filter(edge=>edge.to===node.key&&edge.kind==='order').map(edge=>edge.from),['step:s0','step:s4','step:s9']);
 const endpoints=assertClearRoutes(graph).get(node.key);
 for(const [index,port] of node.inputs.entries())assert(endpoints.has(node.y+portY(node,'inputs',index)),port.port);
 assert.equal(graph.handoffs.filter(item=>item.resource==='r1').length,1);
});
