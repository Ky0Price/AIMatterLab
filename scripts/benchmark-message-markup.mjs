import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as candidate from '../frontend/features/conversations/message-markup.mjs';

const baselineRevision=process.argv[2]||'eb365da8fb17158ef97e64cc9b848bb98f40f909';
assert(/^[0-9a-f]{7,40}$/.test(baselineRevision),'Pass a baseline commit hash');
const source=execFileSync('git',['show',`${baselineRevision}:frontend/features/conversations/message-markup.mjs`],{
 cwd:fileURLToPath(new URL('..',import.meta.url)),
});
const baseline=await import('data:text/javascript;base64,'+source.toString('base64'));

function renderTokens(parser,text){
 return parser.messageMarkup(text).map(block=>block.type==='code'?block:parser.inlineMarkup(block.text));
}

const phrase='模拟报告包含晶体结构和能量数据。 The energy and force records agree within the stated tolerance. ';
const workloads=[
 ['short-plain',phrase.repeat(8)],
 ['long-plain-bilingual',phrase.repeat(1800)],
 ['long-with-formatting',('**能量** and `data.xyz` '+phrase.repeat(12)).repeat(180)],
];
let state=1729359;
function random(limit){state=(Math.imul(state,1664525)+1013904223)>>>0;return Math.floor(state/2**32*limit);}
const pieces=['**','_','__','`','``','```','~','\\','\\*','\\`','中','😀','a','\x00','\u2028','\r','\n','|','| x | y |','| --- | --- |','3. item','# title',' '];
const generated=5000;
for(let trial=0;trial<generated;trial++){
 let text='';
 const length=random(64);
 for(let i=0;i<length;i++)text+=pieces[random(pieces.length)];
 for(const depth of [0,1,2])assert.deepEqual(candidate.inlineMarkup(text,depth),baseline.inlineMarkup(text,depth),`inline trial ${trial}, depth ${depth}`);
 assert.deepEqual(candidate.messageMarkup(text),baseline.messageMarkup(text),`block trial ${trial}`);
}

function percentile(sorted,p){return sorted[Math.ceil(sorted.length*p)-1];}
function summarize(samples){
 const sorted=samples.toSorted((a,b)=>a-b);
 return {samples:samples.length,p50Ms:percentile(sorted,.5),p95Ms:percentile(sorted,.95)};
}

const results=[];
for(const [name,text] of workloads){
 assert.deepEqual(renderTokens(candidate,text),renderTokens(baseline,text),name);
 for(let i=0;i<20;i++){renderTokens(baseline,text);renderTokens(candidate,text);}
 const samples={baseline:[],candidate:[]};
 const parsers={baseline,candidate};
 for(let run=0;run<100;run++)for(const side of run%2?['candidate','baseline']:['baseline','candidate']){
  const start=performance.now();
  renderTokens(parsers[side],text);
  samples[side].push(performance.now()-start);
 }
 const before=summarize(samples.baseline),after=summarize(samples.candidate);
 results.push({name,bytes:Buffer.byteLength(text),baseline:before,candidate:after,p50Speedup:before.p50Ms/after.p50Ms,p95Speedup:before.p95Ms/after.p95Ms});
}
console.log(JSON.stringify({baselineRevision,node:process.version,platform:process.platform,scope:'Tokenization of an assistant reply paragraph; excludes React, paint, and provider latency',parity:{seed:1729359,generated,inlineDepths:[0,1,2]},results},null,2));
