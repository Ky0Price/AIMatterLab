import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// The old guide is gone. Exercise the renderer-facing allowlist and the actual
// registrations so an unreloaded renderer cannot start a historical local worker.
const retired=['worker.connect','compute.connection.plan','compute.connection.status',
 'compute.connection.connect','compute.connection.cancel','compute.console.attachLocal','compute.console.detachLocal'];
const mainPath=new URL('../../desktop/main.mjs',import.meta.url);
const workbenchPath=new URL('../../desktop/platform/managed-workbench.mjs',import.meta.url);
function registrations(file){
 const parsed=ts.createSourceFile(file.pathname,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 const routes=new Set();
 const visit=node=>{
  if(ts.isCallExpression(node)&&node.expression.getText(parsed)==='handle'&&ts.isStringLiteral(node.arguments[0]))
   routes.add(node.arguments[0].text);
  node.forEachChild(visit);
 };
 parsed.forEachChild(visit);return routes;
}

test('desktop and preload no longer expose local startup or attachment; SSH and typed observation remain',async()=>{
 const routes=new Set([...registrations(mainPath),...registrations(workbenchPath)]),exposed={},calls=[];
 const require=()=>({contextBridge:{exposeInMainWorld:(key,value)=>exposed[key]=value},ipcRenderer:{invoke:async(channel,data)=>calls.push({channel,data})}});
 vm.runInNewContext(fs.readFileSync(new URL('../../desktop/preload.cjs',import.meta.url),'utf8'),{require});
 for(const method of retired){
  assert(!routes.has(method));await assert.rejects(exposed.studio.invoke(method,{}),/Unsupported/);
 }
 assert.deepEqual(calls,[]);
 for(const method of ['worker.restore','compute.profiles.inventory','ssh.auth.plan','compute.console.refresh']){
  assert(routes.has(method));await exposed.studio.invoke(method,{});
  assert.equal(calls.at(-1).channel,'studio:'+method);
 }
});
