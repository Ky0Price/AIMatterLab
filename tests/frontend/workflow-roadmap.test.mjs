import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowExperienceEnvironment} from '../helpers/workflow-experience-components.mjs';
import {compileToolGroup} from '../../contracts/tools/tool-group.mjs';
import {toolDefinition,groupDefinition,packageVersion} from '../helpers/tool-definitions.mjs';
import {groupRecord,toolWorkflowsHarness} from '../helpers/tool-workflows-components.mjs';
import fixture from '../fixtures/workflow-roadmap.json' with {type:'json'};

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
test('explicit selection offers exactly the inspected frozen group and disconnect clears the preview',async()=>{
 const views=[],h=toolWorkflowsHarness({properties:{onFrozenGroup:value=>views.push(value)}});
 await h.flush();assert.equal(views.at(-1),null);
 h.change('工具组定义','cpu-sequence');await h.flush();
 assert.deepEqual(views.at(-1).record.compiled,groupRecord().compiled);assert.equal(views.at(-1).taskId,'task-A');
 h.update({worker:false});await h.flush();assert.equal(views.at(-1),null);h.unmount();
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
  const [move,sx,sy,...segments]=edge.path.split(' '),from=byKey.get(edge.from),to=byKey.get(edge.to);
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
