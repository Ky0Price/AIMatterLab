import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {appendMessageDeltas} from '../frontend/features/conversations/message-mapping.mjs';

const baselineRevision=process.argv[2]||'e21137c1';
assert(/^[0-9a-f]{7,40}$/.test(baselineRevision),'Pass a baseline commit hash');
const agentPath='frontend/features/conversations/Agent.tsx';
const code=execFileSync('git',['show',`${baselineRevision}:${agentPath}`],{
 cwd:fileURLToPath(new URL('..',import.meta.url)),encoding:'utf8',
});
const tree=ts.createSourceFile(agentPath,code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let reducer;
function find(node){
 if(ts.isFunctionDeclaration(node)&&node.name?.text==='flushPendingDeltas'){
  const setter=node.body.statements.find(statement=>ts.isExpressionStatement(statement)&&ts.isCallExpression(statement.expression)&&statement.expression.expression.getText(tree)==='setMessages');
  reducer=setter?.expression.arguments[0]?.getText(tree);
 }
 ts.forEachChild(node,find);
}
find(tree);
assert(reducer,'Could not locate the baseline transcript updater');
const original=new Function('previous','batch',`return (${reducer})(previous);`);
const next=appendMessageDeltas;

const workloads=[
 {name:'one streaming item',messageCount:250,deltaCount:1},
 {name:'initial burst',messageCount:0,deltaCount:250},
 {name:'loaded history and mixed burst',messageCount:2000,deltaCount:250},
 {name:'long history and mixed burst',messageCount:12000,deltaCount:600},
];
const results=[];
for(const {name,messageCount,deltaCount} of workloads){
 const messages=Array.from({length:messageCount},(_,i)=>({id:`item-${i}`,turnId:`turn-${i}`,role:'agent',text:`Completed ${i} 已完成`}));
 const batch=Array.from({length:deltaCount},(_,i)=>{
  const target=messageCount&&i%2===0?messageCount-1-i:i+messageCount;
  return {id:`item-${target}`,turnId:`turn-${target}`,delta:` +${i}`};
 });
 assert.deepEqual(next(messages,batch),original(messages,batch),name);
 const samples=[[],[]],variants=[original,next];
 for(let iteration=-10;iteration<80;iteration++)for(const index of iteration%2?[1,0]:[0,1]){
  const start=performance.now();
  variants[index](messages,batch);
  const elapsed=performance.now()-start;
  if(iteration>=0)samples[index].push(elapsed);
 }
 const percentiles=samples.map(values=>{
  values.sort((a,b)=>a-b);
  return {p50Ms:values[Math.ceil(values.length*.5)-1],p95Ms:values[Math.ceil(values.length*.95)-1]};
 });
 results.push({name,messageCount,deltaCount,samplesPerVersion:80,baseline:percentiles[0],candidate:percentiles[1],p50Speedup:percentiles[0].p50Ms/percentiles[1].p50Ms});
}
console.log(JSON.stringify({baselineRevision,node:process.version,platform:process.platform,scope:'Agent React state updater only, without browser layout or model streaming time',results},null,2));
