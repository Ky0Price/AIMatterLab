import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {lookupUserInterfaceGuide} from '../../agent/context/user-interface-guide.mjs';
import {formatOperationReference,operationBindings,operationTransitionKey,parseOperationReference} from '../../contracts/frontend/operation-diagnostics.mjs';
import operationEdges from '../../contracts/frontend/operation-edges.json' with {type:'json'};
import {resolveMagusOperationLabels} from '../../scripts/fsm/revise-magus.mjs';
import {createFrontendErrorRecorder} from '../../desktop/platform/frontend-error-log.mjs';
import packageMetadata from '../../package.json' with {type:'json'};
import {loadOperationDiagnostics} from '../helpers/frontend-component-loader.mjs';

const canvas = 'developer/frontend-state-machine.html';
const guide = 'agent/context/user-interface-guide.json';
const read = file => fs.readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const version = packageMetadata.version;
const updateOperation = 'compute.check-desktop-update';

function readGraph() {
 const prefix = 'const {graph,evidence={}}=';
 const payload = read(canvas).split('\n').find(line=>line.startsWith(prefix));
 assert(payload,'Generated state machine payload missing');
 return JSON.parse(payload.trimEnd().slice(prefix.length,-1)).graph;
}

test('the archived canvas still exports the original analysis JSON byte for byte',()=>{
 const exporter=fileURLToPath(new URL('../../scripts/fsm/portable-canvas.mjs',import.meta.url));
 const output=execFileSync(process.execPath,[exporter,'--export-baseline'],{cwd:os.tmpdir(),maxBuffer:4*1024*1024});
 assert.equal(createHash('sha256').update(output).digest('hex'),'fed8b5d21f5969bc2f6075d1da6d0e1679b167048d3204a5fe92ba9d9602446a');
});

test('operation references round-trip through the visible copy formats',()=>{
 const operationId = 'deployment.execute';
 const appVersion = '0.2.17-rc.12+win.x64';
 const reference = formatOperationReference(appVersion,operationId);
 for (const copy of [reference,` V${reference} `,`提交失败 [${reference}]`,`操作编号 ${reference}`,
  `报错编号：${reference}`,`Operation reference: ${reference}`]) {
  assert.deepEqual(parseOperationReference(copy),{operationId,version:appVersion},copy);
 }
 assert.deepEqual(parseOperationReference(operationId),{operationId});
 for (const invalid of [null,{},'__proto__','0.2@deployment.execute','0.2.17@e-012345','0.2.17@deployment.execute@extra','View deployment.execute']) {
  assert.equal(parseOperationReference(invalid),undefined,String(invalid));
 }
});

test('transition selectors have one owning operation and retain the declared order',()=>{
 const first = {from:'a',kind:'nav',button:'Open results',to:'b'};
 const second = {...first,to:'c'};
 assert.equal(operationTransitionKey(first),operationTransitionKey({to:'b',...first}));
 assert.deepEqual(operationBindings({'run.open':[first,second]}),[['run.open',[first,second]]]);
 assert.throws(()=>operationBindings({'run.open':first,'run.reconcile':first}),/selector shared.*run.open.*run.reconcile/);
 assert.throws(()=>operationBindings({'run.open':[first,first]}),/selector shared/);
 assert.throws(()=>operationBindings({'run.open':[]}),/no selectors/);
 assert.throws(()=>operationBindings({'run.open':{...first,from:''}}),/Invalid transition selector/);
 assert.throws(()=>operationBindings({'0.2.17@run.open':first}),/Invalid frontend operation ID/);
});

test('an emitted renderer diagnostic resolves to every owning canvas and agent route',t=>{
 const temporary = fs.mkdtempDisposableSync(path.join(os.tmpdir(),'aimatterlab-operation-'));
 t.after(()=>temporary.remove());
 const record = createFrontendErrorRecorder({profileDirectory:temporary.path,appVersion:version});
 const receipts = [];
 const diagnostics = loadOperationDiagnostics(async(method,request)=>{
  assert.equal(method,'diagnostics.frontendError');
  receipts.push(record(request));
 });
 const sharedFailure = Error('Fixture local desktop update failure');
 const first = diagnostics.markOperationError(updateOperation,sharedFailure);
 const copied = diagnostics.operationErrorMessage(updateOperation,first,'检查更新失败');
 const second = diagnostics.markOperationError('settings.save',sharedFailure);
 const reference = diagnostics.operationErrorReference(first);
 assert.equal(reference,formatOperationReference(version,updateOperation));
 assert.notEqual(diagnostics.operationErrorReference(second),reference);
 assert.deepEqual(receipts,[{reference,recorded:true},{reference:diagnostics.operationErrorReference(second),recorded:true}]);
 const journal = fs.readFileSync(path.join(temporary.path,'diagnostics/frontend-errors.jsonl'),'utf8').trimEnd()
  .split('\n').map(line=>JSON.parse(line));
 assert.deepEqual(journal.map(row=>[row.edgeId,row.reference]),[[updateOperation,reference],['settings.save',diagnostics.operationErrorReference(second)]]);
 const result = lookupUserInterfaceGuide({operation_id:copied,limit:6});
 assert.equal(result.status,'passed');
 assert.equal(result.source.app_version,version);
 assert.equal(result.lookup.requested_version,version);
 assert.equal(result.match_count,3);
 assert.deepEqual(result.results.map(row=>row.state.id).sort(),['app.runs','ops.chooser.service','term.ssh.hosted']);
 const graph = readGraph();
 assert.deepEqual(new Set(result.results.map(row=>row.action.id)),new Set(graph.operationToEdges[updateOperation]));
 for (const {state,action} of result.results) {
  const edge = graph.states.find(node=>node.id===state.id).edges.find(candidate=>candidate.id===action.id);
  assert.equal(edge.operationId,updateOperation);
  assert.equal(action.operation_reference,reference);
  assert.equal(action.canvas_anchor,`${canvas}#edge/${edge.id}`);
  assert.deepEqual(action.cases.map(entry=>entry.id),edge.cases.map(entry=>entry.id));
 }
});

test('original workflow diagnostics lead to the exact read-only route without a worker',()=>{
 const graph=readGraph();
 const owning='run.open-owning-workflow',originalJob='run.open-original-roadmap-job';
 const lookup=id=>lookupUserInterfaceGuide({operation_id:`无法核对原作业记录。 [${formatOperationReference(version,id)}]`,limit:6});
 for(const id of [owning,originalJob]){
  const receipt=lookup(id);
  assert.equal(receipt.status,'passed',id);
  assert.equal(receipt.lookup.version_status,'current',id);
  assert.equal(receipt.match_count,graph.operationToEdges[id].length,id);
  assert(receipt.results.length,id);
  assert(receipt.results.every(row=>row.action.kind==='nav'&&row.action.operation_id===id&&
   row.action.operation_reference===formatOperationReference(version,id)&&graph.operationToEdges[id].includes(row.action.id)),id);
 }
 const projected=JSON.parse(read(guide));
 const paths=operation=>projected.states.flatMap(state=>state.actions.filter(action=>action.operationId===operation).map(action=>({...action,from:state.id})));
 const returns=paths(owning);
 for(const from of ['work.run','work.task_run_observation','ops.clusterRun','work.roadmap_receipt']){
  const success=returns.find(action=>action.from===from&&action.label==='返回计算流程'&&action.to==='work.roadmap_receipt');
  assert(success,from);
  assert(success.cases.some(entry=>entry.toVariant==='work.roadmap_receipt'&&entry.outcome.includes('聚焦原节点')),from);
  const refused=returns.find(action=>action.from===from&&action.label==='返回计算流程'&&action.to===from);
  assert(refused?.cases.some(entry=>entry.fromVariant===entry.toVariant&&entry.outcome.includes('不打开其他记录或流程')),from);
 }
 for(const from of ['work.run','work.task_run_observation']){
  const legacy=returns.find(action=>action.from===from&&action.label==='返回所属工具组步骤'&&action.to==='work.group');
  assert(legacy?.cases.some(entry=>entry.toVariant==='work.group'&&entry.outcome.includes('只读取指定原执行')),from);
  assert(legacy.cases.some(entry=>entry.toVariant==='work.group.readFailed'),from);
  const refused=returns.find(action=>action.from===from&&action.label==='返回所属工具组步骤'&&action.to===from);
  assert(refused?.cases.some(entry=>entry.fromVariant===entry.toVariant&&entry.outcome.includes('不查询替代服务')),from);
 }
 const [open,...extra]=paths(originalJob);
 assert.equal(extra.length,0);
 assert.deepEqual([open.from,open.label,open.to],['work.roadmap_receipt','作业 ID','work.roadmap_receipt']);
 assert(open.cases.some(entry=>entry.toVariant==='work.roadmap_receipt.originalRun'&&entry.outcome.includes('只读摘要')));
 assert(open.cases.some(entry=>entry.fromVariant===entry.toVariant&&entry.outcome.includes('不改查当前服务')));
 const roadmap=projected.states.find(state=>state.id==='work.roadmap_receipt');
 assert(!roadmap.actions.some(action=>action.kind==='nav'&&['work.run','work.review','ops.clusterRun'].includes(action.to)),
  'an original roadmap job may only open the read-only receipt summary');
 assert(roadmap.actions.some(action=>action.cases.some(entry=>entry.fromVariant==='work.roadmap_receipt.originalRun'&&
  entry.toVariant==='work.roadmap_receipt.originalRunUnavailable')), 'the summary disappears when its owner changes');
});

test('all registered diagnostic route owners and guarded cases agree across the generated outputs',()=>{
 const graph = readGraph();
 const projection = JSON.parse(read(guide));
 assert.equal(graph.version,version);
 assert.equal(projection.appVersion,version);
 assert.equal(projection.revision,graph.revision);
 const canvasEdges = new Map(graph.states.flatMap(state=>state.edges.map(edge=>[edge.id,{...edge,from:state.id}])));
 const guideEdges = new Map(projection.states.flatMap(state=>state.actions.map(action=>[action.id,{...action,from:state.id}])));
 const checkout = ref=>graph.sourceSnapshots[ref]?.origin==='checkout';
 const currentVariants = new Set(graph.states.flatMap(state=>state.variants.filter(variant=>checkout(variant.src)).map(variant=>variant.id)));
 const plain = value=>(value??'').replace(/\s+/g,' ').trim();
 const registry = operationBindings(resolveMagusOperationLabels(operationEdges));
 assert.deepEqual(Object.keys(graph.operationToEdges),registry.map(([id])=>id));
 for (const [id,selectors] of registry) {
  const ids = graph.operationToEdges[id];
  assert.deepEqual(ids.map(edgeId=>operationTransitionKey(canvasEdges.get(edgeId))),selectors.map(operationTransitionKey),id);
  const taggedCanvasEdges = [...canvasEdges.values()].filter(edge=>edge.operationId===id);
  const taggedGuideEdges = [...guideEdges.values()].filter(edge=>edge.operationId===id);
  assert.deepEqual(new Set(taggedCanvasEdges.map(edge=>edge.id)),new Set(ids),id);
  assert.deepEqual(new Set(taggedGuideEdges.map(edge=>edge.id)),new Set(ids),id);
  for (const edgeId of ids) {
   const edge = canvasEdges.get(edgeId);
   const action = guideEdges.get(edgeId);
   assert.deepEqual([action.from,action.kind,action.label,action.to],[edge.from,edge.kind,edge.button,edge.to],id);
   assert.equal(action.canvasAnchor,`${canvas}#edge/${edgeId}`,id);
   assert(edge.operationSources.length,`${id} must have a renderer reporting site`);
   assert(edge.operationSources.every(checkout),id);
   const currentCases = edge.cases.filter(entry=>currentVariants.has(entry.fromVariant)&&currentVariants.has(entry.toVariant)
    &&[entry.src,...(entry.otherSources??[])].some(checkout));
   assert(currentCases.length,`${id} must have a reachable case`);
   assert.deepEqual(action.cases,currentCases.map(entry=>({id:entry.id,fromVariant:entry.fromVariant,
    toVariant:entry.toVariant,when:plain(entry.when),outcome:plain(entry.gain)})),id);
  }
 }
});
