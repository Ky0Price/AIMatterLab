// Isolated real renderer and native browser keyboard checks; never connects to the desktop.
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createServer} from 'vite';import {chromium} from 'playwright';
const requestedOutput=process.env.STUDIO_COMPACT_TOOLS_OUTPUT;
await fs.mkdir(path.resolve(requestedOutput||'validation/local'),{recursive:true});
const out=requestedOutput?path.resolve(requestedOutput):await fs.mkdtemp(path.resolve('validation/local/compact-tools-'));
const relative=path.relative(process.cwd(),out).replaceAll('\\','/');
await fs.writeFile(path.join(out,'index.html'),`<div id="root"></div><script type="module">
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import '/frontend/app/style.css';import ConversationMessages from '/frontend/features/conversations/ConversationMessages.tsx';import '/frontend/features/conversations/agent.css';import '/frontend/features/workflows/task-flow.css';import {setLanguage} from '/frontend/ui/i18n.ts';import {createReadingPositions} from '/frontend/features/conversations/reading-position.mjs';
window.calls=[];window.reading=createReadingPositions(()=>localStorage);window.tool=(id,state='completed',extra={})=>({id,role:'tool',text:'read_project_input',toolName:'read_project_input',activity:{state,summary:'工具调用完成',details:'raw '+id,...extra}});
function Host(){
 const [messages,update]=useState([window.tool('one')]),[language,lang]=useState('zh-CN'),[disabled,lock]=useState(false),[toolGroupOpen,setToolGroupOpen]=useState({});
 window.update=update;window.lock=lock;window.lang=l=>{setLanguage(l);lang(l)};
 const actions=Object.fromEntries(['workflow','run','originalRun','cluster','compute'].map(name=>[name,id=>window.calls.push([name,id])]));
 const onToolGroupToggle=(key,open)=>setToolGroupOpen(previous=>({...previous,[key]:open}));
 return React.createElement('div',{id:'scroll',style:{height:180,overflow:'auto',width:320}},React.createElement(ConversationMessages,{messages,language,actions,disabled,canOriginalRun:true,canCluster:true,canCompute:true,toolGroupOpen,onToolGroupToggle}));
}
createRoot(document.getElementById('root')).render(React.createElement(Host));
</script>`);
const server=await createServer({root:process.cwd(),configFile:false,cacheDir:path.join(out,'cache'),optimizeDeps:{entries:[path.join(out,'index.html')],include:['react','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','lucide-react']},server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});await server.listen();const base='http://127.0.0.1:'+server.httpServer.address().port;let browser;const results=[];
async function test(name,fn){try{await fn();results.push({name,status:'passed'});}catch(e){results.push({name,status:'failed',error:String(e.stack||e)});}}
try{browser=await chromium.launch({channel:'msedge',headless:true});const p=await browser.newPage();p.setDefaultTimeout(6000);await p.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());await p.goto(base+'/'+relative+'/index.html');await p.waitForFunction(()=>window.update);const group=p.getByTestId('tool-group');
await test('single tool is one compact closed row with native Enter/Space disclosure',async()=>{assert.equal(await group.count(),1);assert.equal(await group.getAttribute('open'),null);assert.equal(await group.locator(':scope > summary > .aml-disclosure-arrow').count(),1);assert.ok((await group.boundingBox()).height<50);await group.locator(':scope > summary').press('Enter');assert.equal(await group.getAttribute('open'),'');await p.getByText('查看工具详情',{exact:true}).click();await p.getByText('raw one',{exact:true}).waitFor();await group.locator(':scope > summary').press('Space');assert.equal(await group.getAttribute('open'),null);});
await test('streamed append/update preserves open group, inner details and selected text',async()=>{await group.locator(':scope > summary').click();await p.evaluate(()=>{const node=document.querySelector('pre').firstChild;const range=document.createRange();range.selectNodeContents(node);getSelection().removeAllRanges();getSelection().addRange(range);window.update([window.tool('one'),window.tool('two','running')]);});await p.getByText('工具调用 · 2',{exact:true}).waitFor();assert.equal(await group.getAttribute('open'),'');assert.equal(await p.evaluate(()=>getSelection().toString()),'raw one');assert.equal(await p.locator('[data-message-id="one"] details').getAttribute('open'),'');await p.evaluate(()=>window.update([window.tool('one'),window.tool('two','failed')]));await group.locator(':scope > summary').filter({hasText:'失败 1'}).waitFor();});
await test('agent/user speech boundaries and history default closed',async()=>{await p.evaluate(()=>window.update([window.tool('a'),window.tool('b'),{id:'speech',role:'agent',text:'Explanation'},window.tool('c'),{id:'user',role:'user',text:'Next'},window.tool('d')]));assert.equal(await group.count(),3);assert.equal(await group.locator(':scope[open]').count(),0);assert.equal(await p.locator('[data-message-id="speech"]').count(),1);});
await test('seven shared terminal calls separated by blank replies share one closed row',async()=>{
 const tools=['list_shared_terminals','read_shared_terminal','write_shared_terminal','read_shared_terminal','write_shared_terminal','read_shared_terminal','write_shared_terminal'];
 await p.evaluate(names=>window.update(names.flatMap((name,i)=>[
  {id:'empty-'+i,role:'agent',text:i%2?'  ':'',diff:''},
  {...window.tool('terminal-'+i),toolName:name}
 ])),tools);
 await group.locator(':scope > summary').filter({hasText:'共享终端调用 · 7'}).waitFor();
 assert.equal(await group.count(),1);
 assert.equal(await group.getAttribute('open'),null);
 assert.equal(await p.locator('.message-role').count(),0);
 await group.locator(':scope > summary').press('Enter');
 assert.deepEqual(await group.locator('.activity-heading strong').allTextContents(),tools.map(name=>name.replaceAll('_',' ')));
 await group.locator('[data-message-id="terminal-2"] details summary').click();
 await group.getByText('raw terminal-2',{exact:true}).waitFor();
 await p.evaluate(()=>window.update(old=>old.map(m=>m.id==='empty-3'?{...m,diff:'+output'}:m)));
 await p.getByText('+output',{exact:true}).waitFor();assert.equal(await group.count(),2);
});
await test('all workflow/run/auth/update actions and disabled guards retained',async()=>{
 await p.evaluate(()=>window.update([window.tool('flow','completed',{artifact:{kind:'task-parameters',id:'wf'}}),window.tool('run','completed',{artifact:{engine:'pydyn.md',id:'run'}}),window.tool('auth','blocked',{details:JSON.stringify({kind:'authenticate_original_run',code:'needs_human_auth',runId:'original'})}),window.tool('ssh','blocked',{details:JSON.stringify({code:'needs_human_auth'})}),window.tool('worker','blocked',{details:JSON.stringify({code:'needs_worker_update'})})]));
 await p.locator('[data-testid="tool-group"][open]').waitFor();
 const summary=group.locator(':scope > summary');await summary.press('Space');
 const actions=p.getByTestId('tool-group-actions');
 for(const label of ['打开计算流程','打开模块草稿','打开原作业','打开集群连接','核对作业服务更新'])await actions.getByRole('button',{name:label,exact:true}).click();
 const calls=await p.evaluate(()=>window.calls.map(([name,id])=>[name,typeof id==='string'?id:null]));
 assert.deepEqual(calls,[['workflow','wf'],['run','run'],['originalRun','original'],['cluster',null],['compute',null]]);
 await p.evaluate(()=>window.lock(true));
 await actions.locator('[data-testid="tool-group-open-original-run"]:disabled').waitFor();
 for(const id of ['original-run','cluster','compute'])assert.equal(await actions.getByTestId('tool-group-open-'+id).isDisabled(),true);
 await summary.press('Enter');await actions.waitFor({state:'detached'});
 for(const id of ['original-run','cluster','compute'])assert.equal(await group.getByTestId('agent-open-'+id).isDisabled(),true);
});
await test('English aggregate status includes every state without invented outcomes',async()=>{await p.evaluate(()=>{window.lang('en');window.update(['running','failed','unknown','blocked','completed'].map((s,i)=>window.tool('en'+i,s)));});await group.locator(':scope > summary').filter({hasText:'Tool calls · 5'}).waitFor();for(const text of ['In progress','Failed','Unconfirmed','Succeeded'])assert.ok((await group.locator(':scope > summary').innerText()).includes(text),text);});
await test('reading anchors skip hidden rows and restore collapsed child to its summary',async()=>{await p.evaluate(()=>{window.update([window.tool('read1'),window.tool('read2'),{id:'after',role:'user',text:'after '.repeat(100)}]);});await p.waitForFunction(()=>document.querySelector('[data-message-id="after"]'));const value=await p.evaluate(()=>{const node=document.getElementById('scroll');node.scrollTop=0;const saved=window.reading.save('test',node,false);window.reading.restore('test',node);return saved;});assert.equal(value.anchor,'tool-group:read1');assert.ok(Number.isFinite(value.offset));const restored=await p.evaluate(()=>{const node=document.getElementById('scroll'),positions=window.reading;document.querySelector('.tool-group').open=true;node.scrollTop=0;const child=document.querySelector('[data-message-id="read2"]');const rect=child.getBoundingClientRect();localStorage.setItem('studio.reading.v1.child',JSON.stringify({top:80,follow:false,anchor:'read2',offset:0}));document.querySelector('.tool-group').open=false;positions.restore('child',node);return document.querySelector('.tool-group > summary').getBoundingClientRect().top-node.getBoundingClientRect().top;});assert.ok(Math.abs(restored)<1);});
await test('narrow viewport long unknown tool stays a single bounded row',async()=>{await p.evaluate(()=>window.update([{...window.tool('long'),toolName:'very_long_tool_name_'.repeat(35)}]));const box=await group.boundingBox();assert.ok(box.width<=320);assert.ok(box.height<50);});
}finally{await fs.writeFile(path.join(out,'results.json'),JSON.stringify({scope:'Headless Edge real React, mock callbacks; no foreground app, IPC, backend or science',results},null,2));await browser?.close();await server.close();}console.log(JSON.stringify({out,passed:results.filter(x=>x.status==='passed').length,failed:results.filter(x=>x.status==='failed').length,results}));if(results.some(x=>x.status==='failed'))process.exitCode=1;
