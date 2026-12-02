import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const preload=fs.readFileSync(new URL('../../desktop/preload.cjs',import.meta.url),'utf8');

function fixture(){
  const reads=[],pastes=[],listeners=new Map();
  const input={isConnected:true,addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k),
    dispatchEvent:e=>pastes.push(e.clipboardData.getData('text/plain'))};
  const host={dataset:{terminalPaste:'local:1'},querySelector:()=>input};
  const document={activeElement:input,hasFocus:()=>true};
  const window={addEventListener:(k,f)=>listeners.set(k,f)};window.top=window;
  let exposed;
  const ipcRenderer={invoke:channel=>{assert.equal(channel,'terminal:pasteText');return new Promise(resolve=>reads.push(resolve));}};
  class DataTransfer extends Map{setData(k,v){this.set(k,v);}getData(k){return this.get(k);}}
  class ClipboardEvent{constructor(type,options){Object.assign(this,options);this.type=type;}}
  vm.runInNewContext(preload,{window,document,DataTransfer,ClipboardEvent,require:()=>({ipcRenderer,contextBridge:{exposeInMainWorld:(_,api)=>{exposed=api;}}})});
  const click=(target=host,options={})=>listeners.get('contextmenu')({isTrusted:true,button:2,target:{closest:()=>target},preventDefault(){},...options});
  return {input,host,document,reads,pastes,listeners,exposed,click};
}

test('a physical right-click passes only plain text into the same focused terminal',async()=>{
  const f=fixture();
  await f.click(null);await f.click(f.host,{button:0});await f.click(f.host,{isTrusted:false});
  assert.equal(f.reads.length,0);
  await assert.rejects(f.exposed.invoke('terminal:pasteText'),/Unsupported method/);
  const pending=f.click();f.reads[0]('line one\nline two');await pending;
  assert.deepEqual(f.pastes,['line one\nline two']);
});

test('a delayed clipboard reply cannot paste into a refocused, replaced or reassigned terminal',async()=>{
  for(const changed of [f=>f.listeners.get('blur')(),f=>{f.document.activeElement={};},f=>{f.input.isConnected=false;},
    f=>{f.host.dataset.terminalPaste='local:2';},f=>{delete f.host.dataset.terminalPaste;}]){
    const f=fixture();const pending=f.click();changed(f);f.reads[0]('sample');await pending;
    assert.deepEqual(f.pastes,[]);
  }
});
