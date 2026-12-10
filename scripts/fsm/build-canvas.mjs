// Run from any directory. Pass native run directories as arguments to include
// their successful, scenario-bound screenshots in the portable review canvas.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {operationBindings,operationTransitionKey,parseOperationReference} from '../../contracts/frontend/operation-diagnostics.mjs';
import {appVersion,canvasFile,guideFile,frontendModules,hash,operationFile,portableInputsDigest,readBaseline,readSource as read,sourceDigest} from './portable-canvas.mjs';
import {reviseCustomization} from './revise-customization.mjs';
import {reviseShell} from './revise-shell.mjs';
import {reviseTask} from './revise-task.mjs';
import {pruneRetiredLocalCompute,reviseResources} from './revise-resources.mjs';
import {reviseOriginalWorkerUpdate} from './revise-original-worker-update.mjs';
import {reviseMagus,resolveMagusOperationLabels} from './revise-magus.mjs';
import {reviseTerminalDock} from './revise-terminal-dock.mjs';
import {reviseHistoricalToolWorkflows} from './revise-historical-tool-workflows.mjs';
import {projectUserInterfaceGuide,serializeUserInterfaceGuide} from './user-interface-guide.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const base=readBaseline();
const graph=structuredClone(base);
const baseline=base.commit;
const args=process.argv.slice(2);
const portable=args.includes('--portable');
const check=args.includes('--check');
const requested=args.filter(arg=>arg!=='--portable'&&arg!=='--check');
assert(!requested.length||!portable,'Portable canvas does not include local evidence directories.');
assert(!check||portable,'Use --portable --check to verify the checked-in canvas.');
const git=(...args)=>execFileSync('git',['-c','safe.directory='+path.resolve(root).replaceAll('\\','/'),...args],{cwd:root,encoding:'utf8',maxBuffer:48*1024*1024});
const sourceFiles=new Map(),oldFiles=new Map(),hunks=new Map();
const lines=file=>{
  if(!sourceFiles.has(file))sourceFiles.set(file,read(file).split(/\r?\n/));
  return sourceFiles.get(file);
};
function oldLines(file) {
  if(!oldFiles.has(file))oldFiles.set(file,git('show',baseline+':'+file).split(/\r?\n/));
  return oldFiles.get(file);
}
// Compare ordered token triples within the same Git hunk. A unique strong
// match covers edits such as adding ARIA attributes to an otherwise intact
// control. Ambiguous and deleted controls keep their historical source image.
function triples(line){
  const words=line.match(/[\p{L}\p{N}_$]+|[^\s]/gu)||[];
  return new Set(words.slice(2).map((_,i)=>words.slice(i,i+3).join(' ')));
}
function similarity(a,b){
  const intersection=[...a].filter(x=>b.has(x)).length;
  return 2*intersection/(a.size+b.size||1);
}
let file='';
for(const line of git('diff','--no-ext-diff','--no-textconv','--no-renames','--no-color','--unified=0',baseline,'--','frontend','desktop','backend/main/compute/tool-configurations.mjs').split('\n')){
  if(line.startsWith('diff --git a/')){file=line.slice(13).split(' b/')[0];hunks.set(file,[]);}
  const m=line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
  if(m)hunks.get(file).push([Number(m[1]),Number(m[2]??1),Number(m[3]),Number(m[4]??1)]);
}
function remap(ref) {
  const [,file,number]=ref.match(/^(.+):(\d+)$/);
  const n=Number(number);
  let shift=0;
  for(const [oldStart,oldCount,start,count] of hunks.get(file)||[]){
    if(n<oldStart || (!oldCount&&n===oldStart))break;
    if(oldCount&&n<oldStart+oldCount){
      // Deleted controls have no checkout line (their whole component may be gone).
      // The revision passes below remove retired variants; keep only the historical
      // reference here instead of trying to open a file that no longer exists.
      if(count===0)return baseline+'@'+ref;
      const original=oldLines(file)[n-1]?.trim();
      const matches=lines(file).slice(start-1,start-1+count).flatMap((s,i)=>s.trim()===original?[start+i]:[]);
      if(matches.length===1)return file+':'+matches[0];
      const tokens=triples(original||'');
      if(tokens.size>=6){
        const ranked=lines(file).slice(start-1,start-1+count).map((s,i)=>({n:start+i,score:similarity(tokens,triples(s))})).sort((a,b)=>b.score-a.score);
        if(ranked[0]?.score>=.78 && ranked[0].score-(ranked[1]?.score||0)>=.09)return file+':'+ranked[0].n;
      }
      return baseline+'@'+ref;
    }
    shift+=count-oldCount;
  }
  return file+':'+(n+shift);
}
for(const s of graph.states){
  for(const record of [s,...s.variants,...s.edges.flatMap(e=>e.cases)])record.src=remap(record.src);
}
for(const region of graph.semantics.composition) if(region.source)region.source=remap(region.source);
reviseShell(graph);
reviseTask(graph);
reviseResources(graph);
reviseCustomization(graph);
reviseOriginalWorkerUpdate(graph);
reviseTerminalDock(graph);
reviseHistoricalToolWorkflows(graph);
pruneRetiredLocalCompute(graph);
reviseMagus(graph);
// A renamed action can coincide with an existing edge. Retain all distinct
// guards and source locations under the visible control.
for(const s of graph.states){
  const grouped=new Map();
  for(const e of s.edges){
    const key=JSON.stringify([e.kind,e.button,e.to]);
    if(!grouped.has(key))grouped.set(key,{...e,cases:[]});
    grouped.get(key).cases.push(...e.cases);
  }
  s.edges=[...grouped.values()];
  for(const e of s.edges){
    const distinct=new Map();
    for(const c of e.cases){
      const key=JSON.stringify([c.fromVariant,c.toVariant,c.when,c.gain]);
      const prior=distinct.get(key);
      if(!prior)distinct.set(key,c);
      else if(prior.src!==c.src)prior.otherSources=[...new Set([...(prior.otherSources||[]),c.src])];
    }
    e.cases=[...distinct.values()];
  }
}
graph.schemaVersion=3;
graph.variantToState={};
const owners=new Map(),states=new Map(),edgeIds=new Set(),caseIds=new Set(),byOperation=new Map();
let variants=0,transitions=0,cases=0,internal=0;
const kinds={},caseKinds={},regions={};
const inc=(counts,key)=>{counts[key]=(counts[key]||0)+1;};
graph.sourceSnapshots={};
function source(ref){
  if(graph.sourceSnapshots[ref])return;
  const [,origin,file,number]=ref.match(/^(?:(\w+)@)?([\w./-]+):(\d+)$/)||[];
  if(!file||file.includes('..'))throw Error('Invalid source '+ref);
  const rows=origin?oldLines(file):lines(file),n=Number(number);
  if(n<1||n>rows.length)throw Error('Source anchor outside file: '+ref);
  const start=Math.max(n-1,1);
  graph.sourceSnapshots[ref]={origin:origin||'checkout',file,line:n,text:rows.slice(start-1,n+1).map((s,i)=>String(i+start)+'  '+s).join('\n')};
}
for(const s of graph.states){
  assert(!states.has(s.id),'duplicate node '+s.id);states.set(s.id,s);
  const region=s.id.split('.')[0];
  assert(Object.hasOwn(graph.groups,region));
  const group=regions[region]??={original:0,current:0};
  group.current++;group.original+=s.variants.length;
  assert(s.variants.length&&s.label&&s.see&&s.can,s.id);source(s.src);
  for(const v of s.variants){
    assert(!owners.has(v.id),'duplicate variant '+v.id);owners.set(v.id,s);
    graph.variantToState[v.id]=s.id;v.order=variants++;source(v.src);
  }
}
const registeredOperations=operationBindings(resolveMagusOperationLabels(JSON.parse(read(operationFile))));
const operationsByTransition=new Map(registeredOperations.flatMap(([id,selectors])=>
  selectors.map(selector=>[operationTransitionKey(selector),id])));
const edgesByTransition=new Map();
for(const s of graph.states)for(const e of s.edges){
  assert(states.has(e.to)&&e.cases?.length&&e.button&&Object.hasOwn(graph.semantics.eventKinds,e.kind),'invalid transition '+s.id+' '+e.button);
  const key=operationTransitionKey({...e,from:s.id});
  e.id='e-'+hash(key).slice(0,18);
  const operationId=operationsByTransition.get(key);
  if(operationId){e.operationId=operationId;edgesByTransition.set(key,e);}
  assert(!edgeIds.has(e.id),'duplicate grouped transition '+s.id+' '+e.button);edgeIds.add(e.id);
  inc(kinds,e.kind);transitions++;
  for(const c of e.cases){
    assert(owners.get(c.fromVariant)===s && owners.get(c.toVariant)===states.get(e.to)&&c.gain?.trim(),'dangling case '+e.id+' '+JSON.stringify(c));
    source(c.src);
    for(const ref of c.otherSources||[])source(ref);
    c.id='c-'+hash(JSON.stringify([e.id,c.fromVariant,c.toVariant,c.when,c.gain])).slice(0,18);
    assert(!caseIds.has(c.id),'duplicate test condition '+c.id);caseIds.add(c.id);
    c.order=cases++;inc(caseKinds,e.kind);if(e.to===s.id)internal++;
    const key=JSON.stringify([c.fromVariant,c.toVariant,e.button]);
    if(!byOperation.has(key))byOperation.set(key,[]);
    byOperation.get(key).push({case:c,edge:e});
  }
}
const matchedOperations=new Map(registeredOperations.map(([id,selectors])=>[id,selectors.map(selector=>{
  const key=operationTransitionKey(selector),edge=edgesByTransition.get(key);
  assert(edge,'Frontend operation has no matching canvas transition: '+id+' '+key);
  return edge;
})]));
graph.operationToEdges=Object.fromEntries([...matchedOperations].map(([id,edges])=>[id,edges.map(edge=>edge.id)]));
for(const id of [graph.semantics.initial,graph.semantics.historyTarget,...graph.starts])assert(states.has(id),'missing start '+id);

const modules=frontendModules(),folds=[];
const operationSources=new Map();
for(const file of modules.filter(file=>!file.endsWith('.css'))){
  const ast=ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true);
  function visit(node){
    if(ts.isStringLiteral(node)){
      const parent=node.parent;
      const rpcMethod=ts.isCallExpression(parent)&&ts.isIdentifier(parent.expression)&&parent.expression.text==='invoke'&&parent.arguments[0]===node;
      if(matchedOperations.has(node.text)&&!rpcMethod){
        const line=ast.getLineAndCharacterOfPosition(node.getStart(ast)).line+1;
        const ref=file+':'+line;
        if(!operationSources.has(node.text))operationSources.set(node.text,new Set());
        operationSources.get(node.text).add(ref);
        source(ref);
      }
    }else if(ts.isJsxElement(node)||ts.isJsxSelfClosingElement(node)){
      const tag=ts.isJsxElement(node)?node.openingElement:node;
      if(tag.tagName.getText(ast)==='Disclosure'){
        const attr=tag.attributes.properties.find(a=>ts.isJsxAttribute(a)&&a.name.getText(ast)==='summary');
        const start=ast.getLineAndCharacterOfPosition(tag.getStart(ast)).line+1;
        folds.push({src:file+':'+start,end:ast.getLineAndCharacterOfPosition(node.end).line+1,label:attr?.initializer?.getText(ast)||''});
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(ast);
}
for(const [id,edges] of matchedOperations){
  const references=operationSources.get(id);
  assert(references?.size,'Frontend operation has no diagnostic reference in source: '+id);
  for(const edge of edges)edge.operationSources=[...references];
}
graph.folds=folds;
graph.baseCommit=git('rev-parse',baseline).trim();
graph.version=appVersion();
graph.sourceDigest=sourceDigest(graph.sourceSnapshots,modules);
graph.portableInputsDigest=portableInputsDigest(graph.sourceDigest,graph.version);
if(portable){delete graph.commit;delete graph.date;}
else graph.commit=git('rev-parse','HEAD').trim();
graph.revision=graph.version+'+'+graph.portableInputsDigest.slice(0,12);
graph.baseline={commit:baseline,nodes:base.stats.states,transitions:base.stats.transitions,variants:base.stats.originalStates,cases:base.stats.originalTransitions};
graph.stats={states:states.size,transitions,variants,cases,kinds,modules:modules.filter(f=>!f.endsWith('.css')).length,tsx:modules.filter(f=>f.endsWith('.tsx')).length,
  sourceAnchors:Object.keys(graph.sourceSnapshots).length,originalStates:variants,originalTransitions:cases,caseKinds,
  mergedGroups:graph.states.filter(s=>s.variants.length>1).length,retainedSingletons:graph.states.filter(s=>s.variants.length===1).length,
  internalCases:internal,byRegion:regions};

const guideText=portable?serializeUserInterfaceGuide(projectUserInterfaceGuide(graph,{canvasFile,read})):undefined;
if(portable)graph.userInterfaceGuideDigest=hash(guideText);

const evidence={states:{},nodeSamples:{},edges:{},images:{}};
const rawDir=path.join(root,'validation/local');
const output=path.join(rawDir,'fsm-review'),inputFile=path.join(output,'inputs.json');
const runs=portable?[]:requested.length?requested:fs.existsSync(inputFile)?JSON.parse(fs.readFileSync(inputFile,'utf8')).runs:[];
let receipts=0;
const scenarioHistory=new Map();
const examples=new Map();
function addState(id,image,description,scenario,explicit=false){
  const owner=owners.get(id);
  if(!owner)throw Error('Unknown state in screenshot receipt '+id);
  const rank=explicit?1:0;
  if((examples.get(id)??-1)<rank){
    examples.set(id,rank);evidence.states[id]={image,description,scenario,variant:id};
  }
}
const latestFirst=[...runs].sort((a,b)=>fs.statSync(path.resolve(root,b,'results.json')).mtimeMs-fs.statSync(path.resolve(root,a,'results.json')).mtimeMs);
for(const run of latestFirst){
  const dir=path.resolve(root,run);
  assert(dir.startsWith(rawDir+path.sep),'expected isolated validation directory');
  const report=JSON.parse(fs.readFileSync(path.join(dir,'results.json'),'utf8'));
  const passed=new Set(report.checks.filter(c=>c.status==='passed').map(c=>c.name));
  for(const c of report.checks){
    if(!scenarioHistory.has(c.name))scenarioHistory.set(c.name,[]);
    scenarioHistory.get(c.name).push({run,status:c.status,mode:report.mode});
  }
  const folder=path.join(dir,'captures');
  if(!fs.existsSync(folder))continue;
  function photo(filename){
    assert(/^[0-9a-f]{64}\.jpg$/.test(filename),'invalid screenshot filename');
    const key='captures/'+filename;
    if(!evidence.images[key]){
      const data=fs.readFileSync(path.join(folder,filename));
      assert.equal(hash(data)+'.jpg',filename);
      evidence.images[key]='data:image/jpeg;base64,'+data.toString('base64');
    }
    return key;
  }
  for(const name of fs.readdirSync(folder).filter(f=>f.endsWith('.json')).sort()){
    const receiptFile=path.join(folder,name);
    const {scenario,mode,entries,recordedAt}=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
    if(!passed.has(scenario))continue;
    const timestamp=recordedAt||fs.statSync(receiptFile).mtime.toISOString();
    const provenance=(mode==='electron-fixture'?'Electron 实拍':'浏览器实拍')+' · 隔离 IPC · '+scenario+' · '+timestamp+' · '+run+'/captures/'+name;
    for(const item of entries){
      const description=[item.description,provenance].filter(Boolean).join(' · ');
      if(item.variant){addState(item.variant,photo(item.image),description,scenario,true);continue;}
      const matches=byOperation.get(JSON.stringify([item.from,item.to,item.button]));
      if(!matches?.length)throw Error('Observed operation missing from model: '+JSON.stringify([item.from,item.to,item.button]));
      const before=photo(item.before),after=photo(item.after);
      const record={before,after,description,scenario,fromVariant:item.from,toVariant:item.to};
      const candidates=matches.filter(match=>
        (!item.conditionId||match.case.id===item.conditionId)&&
        (item.when===undefined||match.case.when===item.when));
      if(item.conditionId&&candidates.length!==1)throw Error('Condition receipt disagrees with the current model: '+item.conditionId);
      const edges=new Set(candidates.map(match=>match.edge.id));
      if(edges.size===1)evidence.edges[candidates[0].edge.id]??=record;
      if(candidates.length===1)evidence.edges[candidates[0].case.id]??=record;
      addState(item.from,before,description,scenario);addState(item.to,after,description,scenario);
      receipts++;
    }
  }
}
for(const s of graph.states){
  // Use the default variant if observed, otherwise the best identified sample.
  const sample=evidence.states[s.id]||s.variants.filter(v=>examples.has(v.id)).sort((a,b)=>examples.get(b.id)-examples.get(a.id)).map(v=>evidence.states[v.id])[0];
  if(sample)evidence.nodeSamples[s.id]=sample;
}
const visibleImages=new Set([...Object.values(evidence.states).map(v=>v.image),...Object.values(evidence.edges).flatMap(e=>[e.before,e.after])]);
for(const key of Object.keys(evidence.images))if(!visibleImages.has(key))delete evidence.images[key];
const summary={nodes:states.size,variants,edges:transitions,cases,observedNodes:Object.keys(evidence.nodeSamples).length,observedVariants:Object.keys(evidence.states).length,
 observedEdges:[...edgeIds].filter(id=>evidence.edges[id]).length,observedCases:[...caseIds].filter(id=>evidence.edges[id]).length,
 pictures:Object.keys(evidence.images).length,capturedOperations:receipts,diagnosticOperations:matchedOperations.size,sourceDigest:graph.sourceDigest};
summary.byGroup=Object.fromEntries(Object.keys(graph.groups).map(group=>{
  const members=graph.states.filter(s=>s.id.split('.')[0]===group),edges=members.flatMap(s=>s.edges);
  return [group,{nodes:members.length,observedNodes:members.filter(s=>evidence.nodeSamples[s.id]).length,edges:edges.length,observedEdges:edges.filter(e=>evidence.edges[e.id]).length}];
}));
summary.nativeScenarios=[...scenarioHistory.values()].filter(history=>history[0].mode==='native-electron'&&history[0].status==='passed').length;
summary.edgesWithBothPageExamples=graph.states.reduce((n,s)=>n+s.edges.filter(e=>evidence.nodeSamples[s.id]&&evidence.nodeSamples[e.to]).length,0);
summary.conditionsWithBothExactStateImages=graph.states.reduce((n,s)=>n+s.edges.flatMap(e=>e.cases).filter(c=>evidence.states[c.fromVariant]&&evidence.states[c.toVariant]).length,0);
graph.coverage=summary;
const template=read('scripts/fsm/canvas.html'),marker='/*__FSM_PAYLOAD__*/null',parserMarker='/*__FSM_OPERATION_REFERENCE__*/';
assert.equal(template.split(marker).length,2);
assert.equal(template.split(parserMarker).length,2);
const payload=JSON.stringify({graph,evidence}).replaceAll('<','\\u003c');
const html=template.replace(marker,()=>payload).replace(parserMarker,()=>parseOperationReference.toString());
if(portable){
  for(const [file,content,checkLabel] of [
    [canvasFile,html,'FRONTEND_FSM_CANVAS_OK'],
    [guideFile,guideText,'FRONTEND_FSM_USER_GUIDE_OK'],
  ]){
    const target=path.join(root,file);
    if(check){
      if(!fs.existsSync(target)||fs.readFileSync(target,'utf8')!==content){
        console.error(`${file} is stale. Run pnpm run build:frontend-fsm and include the regenerated outputs.`);
        process.exitCode=1;
      }else console.log(checkLabel+' '+graph.revision);
    }else fs.writeFileSync(target,content);
  }
  console.log(JSON.stringify(summary));
}else{
  fs.mkdirSync(output,{recursive:true});
  fs.writeFileSync(path.join(output,'state-machine.json'),JSON.stringify(graph,null,2)+'\n');
  fs.writeFileSync(path.join(output,'index.html'),html);
  fs.writeFileSync(path.join(output,'coverage.json'),JSON.stringify(summary,null,2)+'\n');
  fs.writeFileSync(inputFile,JSON.stringify({runs},null,2)+'\n');
  fs.writeFileSync(path.join(output,'native-checks.json'),JSON.stringify(Object.fromEntries(scenarioHistory),null,2)+'\n');
  console.log(JSON.stringify(summary));
}
