import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import catalog from '../../frontend/ui/locales/magus.json' with {type:'json'};
import {tasks,tools} from '../../frontend/features/workflows/workflow-catalog.mjs';

const root=new URL('../../',import.meta.url);
const read=file=>fs.readFileSync(new URL(file,root),'utf8');
const tokens=text=>Array.from(text.matchAll(/\{(\w+)\}/g),m=>m[1]).sort();

test('MAGUS catalog has complete bilingual messages and balanced substitutions',()=>{
 assert.equal(catalog.schemaVersion,1);
 for(const [id,entry] of Object.entries({...catalog.messages,...catalog.recipes})){
  assert(entry.zh?.trim()&&entry.en?.trim(),id);
  assert(!/\p{Unified_Ideograph}/u.test(entry.en),id);
  assert.deepEqual(tokens(entry.zh),tokens(entry.en),id);
  if(Object.hasOwn(catalog.messages,id))assert(entry.context?.trim(),id);
 }
 for(const engine of tools.find(tool=>tool.id==='magus').engines)assert(Object.hasOwn(catalog.messages,'operation.'+engine.slice(6)),engine);
 for(const step of tasks.find(task=>task.id==='magus-structures').steps){
  if(step.description)assert(Object.hasOwn(catalog.messages,'workflow.'+step.id+'.help'),step.id);
 }
});

test('all statically referenced MAGUS message keys resolve',()=>{
 const frontend=new URL('frontend/',root);
 const files=fs.readdirSync(frontend,{recursive:true}).filter(file=>/\.(?:tsx?|mjs)$/.test(file));
 let checked=0;
 for(const file of files){
  const src=fs.readFileSync(new URL(file.replaceAll('\\','/'),frontend),'utf8');
  for(const [,id] of src.matchAll(/\bmagusText\(['"]([\w.-]+)['"]\s*[,)]/g)){
   assert(Object.hasOwn(catalog.messages,id),`${file}: ${id}`);checked++;
  }
 }
 assert(checked>100);
 for(const [,id] of read('contracts/frontend/operation-edges.json').matchAll(/"magus-text:([\w.-]+)"/g))assert(Object.hasOwn(catalog.messages,id),id);
});

test('MAGUS SSH recipe labels cover the built-in methods without changing their IDs',()=>{
 for(const id of ['magus-doctor','magus-generate-workers-pool','magus-calculate-dftb','magus-search-vasp','magus-native-search-cuda','magus-summary-phase']){
  assert(Object.hasOwn(catalog.recipes,id),id);
 }
 for(const operation of ['generate','calculate','search']){
  for(const key of ['operation.','overview.'])assert(Object.hasOwn(catalog.messages,key+operation),key+operation);
  assert(Object.hasOwn(catalog.recipes,'magus-'+operation),operation);
 }
});
