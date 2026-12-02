import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {createFrontendErrorRecorder} from '../../desktop/platform/frontend-error-log.mjs';
import operationEdges from '../../contracts/frontend/operation-edges.json' with {type:'json'};

const edgeId=Object.keys(operationEdges)[0];
const request={edgeId,message:'Original operation failed'};
const appVersion='0.2.17-rc.12';
const timestamp='2026-12-02T01:02:03.004Z';
const reference=appVersion+'@'+edgeId;

function profile(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimatterlab-frontend-errors-'));
 const directory=path.join(root,'diagnostics');
 const current=path.join(directory,'frontend-errors.jsonl');
 const previous=path.join(directory,'frontend-errors.previous.jsonl');
 t.after(()=>{
  if(fs.existsSync(directory)){
   for(const file of [current,previous]){
    if(!fs.existsSync(file))continue;
    if(fs.lstatSync(file).isDirectory())fs.rmdirSync(file);
    else fs.unlinkSync(file);
   }
   fs.rmdirSync(directory);
  }
  fs.rmdirSync(root);
 });
 return {root,directory,current,previous,read:()=>fs.readFileSync(current,'utf8').trimEnd().split('\n').map(line=>JSON.parse(line))};
}

test('records the actual app version and stable edge with a bounded private message',t=>{
 const location=profile(t);
 const record=createFrontendErrorRecorder({profileDirectory:location.root,appVersion,now:()=>new Date(timestamp)});
 const details=[
  'provider URL https://alice:do-not-store@server.invalid/setup?token=PRIVATE_QUERY',
  'token="PRIVATE QUOTED TOKEN" passphrase=PRIVATE_PASSPHRASE Bearer PRIVATE_BEARER',
  'auth Basic QUJDREVGR0g=',
  'ssh: connect to host private-machine port 22',
  'ssh account private-user@private-machine',
  'open "C:\\Users\\Private User\\dataset.txt" or /home/private-user/config',
  '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET_BODY\n-----END OPENSSH PRIVATE KEY-----'
 ].join('\r\n');
 assert.deepEqual(record({...request,message:request.message+'\n'+details}),{reference,recorded:true});
 assert.deepEqual(record({...request,message:'x'.repeat(2000)}),{reference,recorded:true});
 const [failure,long]=location.read();
 assert.deepEqual(Object.keys(failure).sort(),['appVersion','edgeId','message','reference','timestamp']);
 assert.equal(failure.timestamp,timestamp);
 assert.equal(failure.appVersion,appVersion);
 assert.equal(failure.edgeId,edgeId);
 assert.equal(failure.reference,reference);
 assert.match(failure.message,/^Original operation failed provider URL \[location\]/);
 assert.match(failure.message,/\[path\]/);
 assert.doesNotMatch(failure.message,/PRIVATE|private-user|private-machine|do-not-store|server\.invalid|Private User|QUJDREVGR0g|\r|\n/);
 assert.equal(long.message.length,1200);
});

test('ignores a log write failure, rotates full journals, and rejects unregistered edges',t=>{
 const location=profile(t);
 const record=createFrontendErrorRecorder({profileDirectory:location.root,appVersion});
 for(const value of [null,[],{...request,appVersion:'999.0.0'},{...request,path:'other.jsonl'},
  {...request,edgeId:'does-not-exist'},{...request,edgeId:'__proto__'},{...request,message:'x'.repeat(16385)}]){
  assert.throws(()=>record(value),/Invalid frontend error diagnostic/);
 }
 assert.equal(fs.existsSync(location.directory),false);
 fs.mkdirSync(location.directory);
 fs.mkdirSync(location.current);
 assert.deepEqual(record(request),{reference,recorded:false});
 fs.rmdirSync(location.current);
 fs.writeFileSync(location.current,'x'.repeat(1024*1024));
 fs.writeFileSync(location.previous,'old');
 assert.deepEqual(record(request),{reference,recorded:true});
 assert.equal(fs.statSync(location.previous).size,1024*1024);
 assert.equal(location.read()[0].message,request.message);
});

test('the main-process route validates the sender and preload exposes only the named diagnostic',async t=>{
 const location=profile(t);
 const main=fs.readFileSync(new URL('../../desktop/main.mjs',import.meta.url),'utf8');
 const tree=ts.createSourceFile('main.mjs',main,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 const registration=tree.statements.find(node=>ts.isExpressionStatement(node)&&
  ts.isCallExpression(node.expression)&&node.expression.expression.getText(tree)==='handle'&&
  node.expression.arguments[0]?.text==='diagnostics.frontendError');
 assert(registration);
 const declarations=tree.statements.filter(node=>ts.isFunctionDeclaration(node)&&['trusted','handle'].includes(node.name?.text));
 assert.equal(declarations.length,2);
 const handlers=new Map();
 const url='file:///studio/index.html';
 vm.runInNewContext([...declarations,registration].map(node=>node.getText(tree)).join('\n'),{
  createFrontendErrorRecorder,app:{getPath:key=>{assert.equal(key,'userData');return location.root;},getVersion:()=>appVersion},
  ipcMain:{handle:(name,handler)=>handlers.set(name,handler)},shuttingDown:false,
  window:{isDestroyed:()=>false,webContents:{id:1,isDestroyed:()=>false,getURL:()=>url}}
 });
 const invoke=handlers.get('studio:diagnostics.frontendError');
 assert(invoke);
 const event={sender:{id:1,isDestroyed:()=>false},senderFrame:{parent:null,url}};
 for(const wrong of [{sender:{...event.sender,id:2}},
  {senderFrame:{parent:{},url}},{senderFrame:{parent:null,url:'https://wrong.invalid/'}}]){
  await assert.rejects(invoke({...event,...wrong},request),/Untrusted IPC sender/);
 }
 assert.equal(fs.existsSync(location.directory),false);
 let bridge;
 vm.runInNewContext(fs.readFileSync(new URL('../../desktop/preload.cjs',import.meta.url),'utf8'),{
  require:name=>{
   assert.equal(name,'electron');
   return {contextBridge:{exposeInMainWorld:(name,value)=>{assert.equal(name,'studio');bridge=value;}},
    ipcRenderer:{invoke:(channel,data)=>handlers.get(channel)(event,data)}};
  }
 });
 await assert.rejects(bridge.invoke('diagnostics.readFrontendErrors',{}),/Unsupported method/);
 assert.deepEqual(await bridge.invoke('diagnostics.frontendError',request),{reference,recorded:true});
 assert.equal(location.read().length,1);
});
