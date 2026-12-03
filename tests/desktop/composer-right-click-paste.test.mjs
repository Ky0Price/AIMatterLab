import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import vm from 'node:vm';

const preload=fs.readFileSync(new URL('../../desktop/preload.cjs',import.meta.url),'utf8');
const main=fs.readFileSync(new URL('../../desktop/main.mjs',import.meta.url),'utf8');

function target(props={}){
 const listeners=new Map();
 return {...props,listeners,addEventListener:(type,handler)=>listeners.set(type,handler),
  removeEventListener:(type,handler)=>{if(listeners.get(type)===handler)listeners.delete(type);}};
}

function fixture(){
 const commands=[],observer={records:[]},timers=new Set();
 const document={activeElement:null,focused:true,hasFocus(){return this.focused;}};
 const input=target({dataset:{composerPaste:'draft-a'},isConnected:true,value:'before selected after',selectionStart:7,selectionEnd:15,
  focus:()=>{document.activeElement=input;}});
 input.closest=selector=>selector==='textarea[data-composer-paste]'?input:null;
 const window=target();window.top=window;
 let exposed;
 const ipcRenderer={invoke:(channel,...args)=>{
  assert.equal(channel,'composer:paste');assert.deepEqual(args,[]);
  return new Promise(resolve=>commands.push(resolve));
 }};
 class MutationObserver{
  constructor(handler){observer.changed=handler;}
  observe(node,options){assert.equal(node,input);assert.equal(options.attributeFilter[0],'data-composer-paste');}
  takeRecords(){return observer.records.splice(0);}
  disconnect(){}
 }
 vm.runInNewContext(preload,{window,document,MutationObserver,setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn),
  require:()=>({ipcRenderer,contextBridge:{exposeInMainWorld:(_,api)=>{exposed=api;}}})});
 function click(options={}){
  const event={isTrusted:true,button:2,pointerType:'mouse',target:input,preventDefault(){this.prevented=true;},...options};
  return {event,pending:window.listeners.get('contextmenu')(event)};
 }
 function deliver(recipient=input,isTrusted=true){
  const event={isTrusted,target:recipient,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};
  window.listeners.get('paste')?.(event);
  return event;
 }
 return {input,document,window,commands,observer,exposed,click,deliver,timers,expire:()=>{for(const callback of timers)callback();}};
}

test('only a physical right-click in the composer requests a private native paste',async()=>{
 const f=fixture();
 for(const other of [{isTrusted:false},{button:0},{pointerType:'touch'},{target:{closest:()=>null}}]){
  await f.click(other).pending;
 }
 f.input.readOnly=true;await f.click().pending;f.input.readOnly=false;
 assert.equal(f.commands.length,0);
 await assert.rejects(f.exposed.invoke('composer:paste'),/Unsupported method/);
 const {event,pending}=f.click();
 assert.equal(event.prevented,true);assert.equal(f.document.activeElement,f.input);
 assert.deepEqual([f.input.selectionStart,f.input.selectionEnd],[7,15]);
 f.commands[0](true);await pending;
 assert.equal(f.deliver(f.input,false).prevented,undefined);
 assert.equal(f.timers.size,1);
 assert.equal(f.deliver().prevented,undefined);
 assert.equal(f.timers.size,0);
});

test('a pending native paste cannot cross a changed focus, draft or editing position',async()=>{
 for(const change of [
  f=>f.input.listeners.get('blur')(),f=>f.window.listeners.get('blur')(),f=>{f.document.focused=false;},
  f=>{f.document.activeElement={};return f.document.activeElement;},f=>{f.input.isConnected=false;},
  f=>{f.input.dataset.composerPaste='draft-b';},f=>{f.observer.records.push({oldValue:'draft-b'});},
  f=>{f.input.selectionEnd=8;},f=>{f.input.value='edited';},
 ]){
  const f=fixture(),{pending}=f.click();
  const recipient=change(f)||f.input;
  f.commands[0](true);await pending;
  const delivered=f.deliver(recipient);
  assert.equal(delivered.prevented,true);assert.equal(delivered.stopped,true);
  assert.equal(f.timers.size,0);
 }
});

test('4de96034: composer context-menu paste preserves selection and accepts only the still-owned editing surface',()=>checkGenerated(async ({integer,pick,index})=>{
 const f=fixture(),start=integer(0,8),end=integer(start,15);
 f.input.selectionStart=start;f.input.selectionEnd=end;f.input.dataset.composerPaste=`draft-${index}`;
 const {event,pending}=f.click();
 assert.equal(event.prevented,true);assert.deepEqual([f.input.selectionStart,f.input.selectionEnd],[start,end]);
 const change=pick(['none','scope','selection','text','blur']);
 if(change==='scope')f.input.dataset.composerPaste=`replaced-${index}`;
 if(change==='selection')f.input.selectionEnd=end+1;
 if(change==='text')f.input.value+=`changed ${index}`;
 if(change==='blur')f.input.listeners.get('blur')();
 f.commands[0](true);await pending;
 assert.equal(f.deliver().prevented,change==='none'?undefined:true);
 assert.equal(f.timers.size,0);assert.equal(f.commands.length,1);
}));

test('an explicit keyboard paste works while the previous composer target is invalid',async()=>{
 const f=fixture(),{pending}=f.click(),other={};
 f.input.listeners.get('blur')();f.document.activeElement=other;
 f.window.listeners.get('keydown')({isTrusted:true,ctrlKey:true,key:'v',target:other});
 assert.equal(f.deliver(other).prevented,undefined);
 f.commands[0](true);await pending;
 assert.equal(f.deliver(other).prevented,true);
});

test('a native no-op releases the composer and a later paste cannot repeat into a replaced draft',async()=>{
 const f=fixture(),previous=f.click();
 f.commands[0](true);await previous.pending;
 f.expire();
 f.input.dataset.composerPaste='draft-b';
 assert.equal(f.deliver().prevented,true);
 const resumed=f.click();
 f.commands[1](true);await resumed.pending;
 assert.equal(f.deliver().prevented,undefined);
 const noOpCount=8;
 for(let index=0;index<noOpCount;index++){
  const noOp=f.click();f.commands.at(-1)(true);await noOp.pending;f.expire();
  assert.equal(f.timers.size,0);
 }
 const retry=f.click();f.commands.at(-1)(true);await retry.pending;
 assert.equal(f.deliver().prevented,undefined);
 f.input.dataset.composerPaste='draft-c';
 for(let index=0;index<noOpCount;index++)assert.equal(f.deliver().prevented,true);
 assert.equal(f.deliver().prevented,undefined);
});

test('main issues the native command only to its own focused top frame',()=>{
 const routes=new Map(),calls=[];
 const frame={url:'file:///workbench',frameToken:'top',parent:null};
 const sender={id:1,focusedFrame:frame,isDestroyed:()=>false,isFocused:()=>true,getURL:()=>frame.url,paste:()=>{calls.push('paste');}};
 const window={webContents:sender,isFocused:()=>true,isDestroyed:()=>false};
 const context={window,shuttingDown:false,ipcMain:{handle:(name,handler)=>routes.set(name,handler)}};
 vm.runInNewContext(main.slice(main.indexOf('function trusted(event)'),main.indexOf('function handle(name, fn)')),context);
 const route=routes.get('composer:paste');
 assert.throws(()=>route({sender:{id:2},senderFrame:frame}),/Untrusted IPC sender/);
 assert.throws(()=>route({sender,senderFrame:{...frame,parent:frame}}),/Untrusted IPC sender/);
 assert.equal(route({sender,senderFrame:{...frame,frameToken:'stale'}}),false);
 window.isFocused=()=>false;
 assert.equal(route({sender,senderFrame:frame}),false);
 assert.deepEqual(calls,[]);
 window.isFocused=()=>true;
 assert.equal(route({sender,senderFrame:frame}),true);
 assert.deepEqual(calls,['paste']);
});
