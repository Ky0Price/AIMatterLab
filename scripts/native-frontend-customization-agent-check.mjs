// Hidden production Electron/React/preload/main, official DSH and a deterministic local model endpoint.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {_electron} from 'playwright';
import {desktopRoot,requireLaunchContext,resolveDesktopBinary} from './desktop-launch.mjs';
import {frontendFsmToolNames} from '../agent/tools/frontend-fsm.mjs';
import {Catalog} from '../backend/main/workspace/catalog.mjs';

requireLaunchContext();
const upgrade=process.argv[2]==='--upgrade';
assert.deepEqual(process.argv.slice(2),upgrade?['--upgrade']:[],'Use --upgrade to test a saved older user layer');
const directory=path.join(desktopRoot,'.studio','validation');
await fs.mkdir(directory,{recursive:true});
const output=await fs.mkdtemp(path.join(directory,upgrade?'frontend-customization-agent-upgrade-':'frontend-customization-agent-'));
const profile=path.join(output,'profile'),home=path.join(output,'home'),temporary=path.join(output,'tmp');
const session=path.join(output,'chromium'),appData=path.join(home,'AppData','Roaming'),localData=path.join(home,'AppData','Local');
await Promise.all([profile,session,temporary,appData,localData,path.join(home,'Documents')].map(folder=>fs.mkdir(folder,{recursive:true})));
const entry=path.join(output,'hidden-entry.mjs');
const main=pathToFileURL(path.join(desktopRoot,'desktop','main.mjs')).href;
await fs.writeFile(entry,`import {app,dialog,Notification} from 'electron';
import {registerHooks} from 'node:module';
const main=${JSON.stringify(main)};
const guards=globalThis.hiddenFixture={created:0,startupShowSuppressed:0,focusSuppressed:0,systemModalsSuppressed:0};
app.setPath('appData',${JSON.stringify(appData)});app.setPath('userData',${JSON.stringify(profile)});app.setPath('sessionData',${JSON.stringify(session)});
app.on('browser-window-created',(_event,window)=>{
 guards.created++;
 if(window.isVisible()||window.isFocused())throw Error('Unexpected visible fixture window at creation');
 window.show=()=>{guards.startupShowSuppressed++;};
 window.showInactive=window.focus=window.restore=()=>{guards.focusSuppressed++;};
});
app.focus=()=>{guards.focusSuppressed++;};
for(const name of ['showMessageBox','showMessageBoxSync','showOpenDialog','showOpenDialogSync','showSaveDialog','showSaveDialogSync','showErrorBox']){
 dialog[name]=()=>{guards.systemModalsSuppressed++;throw Error('Fixture refused native dialog '+name);};
}
Notification.prototype.show=()=>{throw Error('Fixture refused a system notification');};
registerHooks({resolve(specifier,context,next){
 if(context.parentURL===main&&specifier==='./platform/managed-tray.mjs'){
  return {shortCircuit:true,url:'data:text/javascript,export function installManagedTray() { return { menu() {} }; }'};
 }
 return next(specifier,context);
}});
await import(main);`);

const model='local-frontend-customization';
const requestText='Add a workspace header button labeled Task inbox that opens my custom Task inbox node. Add a connection inside it labeled Draft review that drafts my request to summarize a local experiment for review, without sending it.';
const mergeRequest='Merge my custom interface settings into the current application version and repair broken buttons and connections.';
const prompt='Summarize my local experiment for review. Leave the message as a draft.';
const existingDraft='This unsent message must remain available.';
const buttonId='user.fixture-task-button',nodeId='user.fixture-task-inbox',edgeId='user.fixture-task-review';
const finalText=upgrade?'Repaired the run records connection, kept your other settings, and acknowledged the current version.':
 'Saved the Task inbox button, its node, and the Draft review connection.';
const changes=[
 {kind:'put-node',node:{id:nodeId,label:'Task inbox',description:'Review my own experiments.'}},
 {kind:'put-edge',edge:{id:edgeId,from:nodeId,to:'chat.composer.draft',label:'Draft review',draft:prompt}},
 {kind:'put-button',button:{id:buttonId,label:'Task inbox',placement:'workspace-header',action:{kind:'navigate',target:nodeId}}},
];
const retiredTarget='app.archived-runs';
const retainedEdge={id:'user.fixture-existing-home',from:nodeId,to:'app.home',label:'Return to workspace'};
const oldProfile={schemaVersion:1,revision:7,baseRevision:'ui-0123456789ab',nodes:[{...changes[0].node,position:{x:13,y:21}}],
 edges:[{id:edgeId,from:nodeId,to:retiredTarget,label:'Open run records'},retainedEdge],buttons:[changes[2].button]};
const concurrentDescription='I updated this description during the merge.';
const updatedNode={...oldProfile.nodes[0],description:concurrentDescription};
const repairedEdge={...oldProfile.edges[0],to:'app.runs'};
const upgradeRead=Promise.withResolvers(),concurrentSaved=Promise.withResolvers();
if(upgrade){
 const catalog=new Catalog(path.join(profile,'studio'));
 try{
  catalog.put('settings','main',{language:'en',agentProvider:'compatible'});
  catalog.put('frontend-fsm-overlay','profile',oldProfile);
 }finally{catalog.db.close();}
}

function deadline(work,label,timeout=25000){
 let timer;
 return Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timed out while '+label)),timeout);})])
  .finally(()=>clearTimeout(timer));
}
const wire=[],toolReplies=[],pageErrors=[],failures=[];
function resultObject(value){
 if(typeof value==='string'){try{return resultObject(JSON.parse(value));}catch{return null;}}
 if(Array.isArray(value))return value.map(resultObject).find(Boolean)??null;
 if(value?.type==='text')return resultObject(value.text);
 if(value?.content)return resultObject(value.content);
 return value&&typeof value==='object'?value:null;
}

async function upgradeResponse(step,result,call){
 const changesFor=baseRevision=>[{kind:'put-edge',edge:repairedEdge},{kind:'review-base',baseRevision}];
 const issue={kind:'edge',id:edgeId,reference:retiredTarget,reason:'missing-target'};
 if(step===1){
  assert.equal(result.revision,7);
  assert.equal(result.previousBaseRevision,oldProfile.baseRevision);
  assert.deepEqual(result.edges,oldProfile.edges);
  assert.deepEqual(result.issues,[issue]);
  assert(result.catalog.nodes.some(node=>node.id===repairedEdge.to));
  upgradeRead.resolve(result);
  await deadline(concurrentSaved.promise,'waiting for the concurrent Settings edit');
  return call('edit',{expectedRevision:result.revision,changes:changesFor(result.baseRevision)});
 }
 if(step===2){
  assert.equal(result.status,'conflict');
  assert.equal(result.snapshot.revision,8);
  assert.equal(result.snapshot.previousBaseRevision,oldProfile.baseRevision);
  assert.deepEqual(result.snapshot.issues,[issue]);
  assert.deepEqual(result.snapshot.nodes,[updatedNode]);
  return call('read',{});
 }
 if(step===3){
  assert.equal(result.revision,8);
  assert.deepEqual(result.nodes,[updatedNode]);
  return call('edit',{expectedRevision:result.revision,changes:changesFor(result.baseRevision)});
 }
 assert.equal(step,4);
 assert.equal(result.status,'saved');
 assert.equal(result.snapshot.revision,9);
 assert.equal(result.snapshot.previousBaseRevision,null);
 assert.deepEqual(result.snapshot.issues,[]);
 assert.deepEqual(result.snapshot.nodes,[updatedNode]);
 assert.deepEqual(result.snapshot.buttons,oldProfile.buttons);
 assert.deepEqual(result.snapshot.edges,[repairedEdge,retainedEdge]);
 return {content:finalText};
}

const server=createServer(async(req,res)=>{
 if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404);res.end();return;}
 try{
  const parts=[];for await(const chunk of req)parts.push(chunk);
  const value=JSON.parse(Buffer.concat(parts).toString());
  assert.equal(value.model,model);
  assert(value.messages.some(message=>message.role==='user'&&JSON.stringify(message.content).includes(upgrade?mergeRequest:requestText)),'Expected the actual composer request');
  const n=wire.length,names=value.tools?.map(tool=>tool.function?.name)??[];
  const tools=value.messages.filter(message=>message.role==='tool');
  wire.push({step:n,tools:names,toolMessages:tools.length});
  const call=(kind,args)=>{
   const name='mcp__gpusampling__'+frontendFsmToolNames[kind];
   assert(names.includes(name),'Missing actual DSH tool '+name);
   return {tool_calls:[{index:0,id:'frontend-fixture-'+n,type:'function',function:{name,arguments:JSON.stringify(args)}}]};
  };
  let delta;
  if(n===0){assert.equal(tools.length,0);delta=call('read',{});}
  else{
   assert.equal(tools.length,n);
   const receipt=resultObject(tools.at(-1).content);
   toolReplies.push(receipt);
   if(upgrade)delta=await upgradeResponse(n,receipt,call);
   else if(n===1){
    assert.equal(receipt?.revision,0);
    assert.equal(receipt.catalog.draft.target,'chat.composer.draft');
    assert(receipt.catalog.buttons.some(button=>button.id==='builtin.sidebar.tools'));
    delta=call('edit',{expectedRevision:receipt.revision,changes});
   }else{
    assert.equal(n,2,'Draft activation must not send a new turn');
    assert.equal(receipt?.status,'saved');
    assert.equal(receipt.snapshot.revision,1);
    delta={content:finalText};
   }
  }
  const finish=delta.tool_calls?'tool_calls':'stop';
  res.writeHead(200,{'content-type':'text/event-stream'});
  const chunk=(delta,finish_reason)=>'data: '+JSON.stringify({id:'frontend-fixture-'+n,object:'chat.completion.chunk',created:n,model,choices:[{index:0,delta,finish_reason}]})+'\n\n';
  res.end(chunk({role:'assistant',...delta},null)+chunk({},finish)+'data: [DONE]\n\n');
 }catch(error){failures.push(String(error.stack??error));res.writeHead(422);res.end('Unmatched frontend customization fixture');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const inherited=new Set(['systemroot','windir','systemdrive','comspec','pathext','os','number_of_processors','processor_architecture','programfiles','programfiles(x86)','programw6432']);
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>inherited.has(key.toLowerCase())));
const system=env.SystemRoot||env.SYSTEMROOT||process.env.SystemRoot;
Object.assign(env,{PATH:system?[path.join(system,'System32'),system].join(path.delimiter):'/usr/bin:/bin',HTTP_PROXY:origin,HTTPS_PROXY:origin,NO_PROXY:'127.0.0.1,localhost,::1',
 STUDIO_PROFILE_DIR:profile,APPDATA:appData,LOCALAPPDATA:localData,USERPROFILE:home,HOME:home,TEMP:temporary,TMP:temporary,TMPDIR:temporary,
 ...(system?{HOMEDRIVE:path.parse(home).root.slice(0,-1),HOMEPATH:home.slice(path.parse(home).root.length-1)}:{})});

let app,page,phase='launch';
const receipt={scope:'hidden production Electron, React, preload and main; official DSH with a deterministic loopback model; isolated profile, no worker',case:upgrade?'upgrade':'create',output,checks:[]};
async function click(locator){
 await locator.waitFor({state:'visible'});
 assert.equal(await locator.count(),1,'Expected one actual UI control');
 await locator.evaluate(button=>{
  if(button.matches(':disabled,[aria-disabled=true]')||!button.getClientRects().length)throw Error('Fixture control is unavailable');
  button.click();
 });
}
const shown=async()=>app.evaluate(({BrowserWindow})=>{
 const window=BrowserWindow.getAllWindows()[0];
 const {sandbox,contextIsolation,nodeIntegration}=window.webContents.getLastWebPreferences();
 return {...globalThis.hiddenFixture,visible:window.isVisible(),focused:window.isFocused(),sandbox,contextIsolation,nodeIntegration};
});
async function launch(){
 app=await _electron.launch({executablePath:await resolveDesktopBinary(),cwd:desktopRoot,args:[entry],env,timeout:30000});
 page=await app.firstWindow({timeout:25000});page.setDefaultTimeout(18000);
 page.on('pageerror',error=>pageErrors.push(error.message));
 const composer=page.locator('.composer textarea');
 await composer.waitFor();
 const guards=await shown();
 assert.deepEqual([guards.created,guards.visible,guards.focused,guards.sandbox,guards.contextIsolation,guards.nodeIntegration],[1,false,false,true,true,false]);
 return composer;
}
const settingsButton=()=>page.getByRole('button',{name:/^(?:设置|Settings)$/i});
const upgradeModal=()=>page.getByTestId('custom-fsm-upgrade');
const compatibilityNotice=()=>page.getByTestId('custom-fsm-compatibility');
async function openCustomSettings(){
 await click(settingsButton());
 await click(page.getByTestId('settings-custom-buttons'));
}
async function closeDialog(){
 await click(page.getByRole('dialog').getByRole('button',{name:/^(?:关闭|Close)$/i}));
}
async function checkGuard(){
 const guards=await shown();
 assert.equal(guards.visible,false);assert.equal(guards.focused,false);
 assert.equal(guards.systemModalsSuppressed,0);assert.equal(guards.focusSuppressed,0);
 return guards;
}
try{
 const composer=await launch();
 phase='isolated ordinary chat';
 if(!upgrade)await click(page.getByRole('button',{name:/^(?:跳过引导|Skip setup(?: guide)?)$/i}));
 const starting=await page.evaluate(async ({baseUrl,id})=>{
  window.fixtureFsmUpdates=[];
  window.studio.onEvent(event=>{if(event.method==='studio/frontendFsmChanged')window.fixtureFsmUpdates.push(event.params.revision);});
  await window.studio.invoke('models.profiles.save',{profile:{id:'frontend-custom-check',provider:'compatible',name:'Local frontend customization',baseUrl,api:'openai-completions',models:[{id,input:['text'],reasoningEfforts:false}],defaultModel:id},apiKey:''});
  return {worker:(await window.studio.invoke('worker.status')).status,profileRevision:(await window.studio.invoke('frontendFsm.read',{})).revision,
   conversationCount:(await window.studio.invoke('conversation.list')).length};
 },{baseUrl:origin+'/v1',id:model});
 assert.deepEqual(starting,{worker:'disconnected',profileRevision:upgrade?7:0,conversationCount:0});
 if(upgrade){
  phase='official upgrade prompt opens a merge draft';
  await upgradeModal().waitFor();
  await click(page.getByTestId('custom-fsm-upgrade-agent'));
  await page.waitForFunction(prefix=>document.querySelector('.composer textarea')?.value.startsWith(prefix),mergeRequest);
  assert.equal(wire.length,0,'Choosing Agent must leave the upgrade request as an unsent draft');
 }
 await click(page.getByTestId('agent-options'));
 if(upgrade)assert.equal(await page.getByTestId('agent-provider').inputValue(),'compatible');
 else await page.getByTestId('agent-provider').selectOption('compatible');
 await click(page.getByTestId('agent-connect'));
 await page.getByTestId('agent-connect').waitFor({state:'hidden',timeout:45000});
 if(await page.getByTestId('agent-options').getAttribute('aria-expanded')==='true')await click(page.getByTestId('agent-options'));
 phase='ordinary user request and actual DSH tools';
 if(!upgrade)await composer.fill(requestText);
 else assert((await composer.inputValue()).startsWith(mergeRequest));
 await click(page.locator('.composer .send'));
 if(upgrade){
  phase='live first read and concurrent Settings edit';
  const before=await deadline(upgradeRead.promise,'reading the original user customization through DSH');
  const shortcut=page.getByTestId('custom-fsm-button-'+buttonId);
  await click(shortcut);
  await page.getByTestId('custom-fsm-surface').waitFor();
  await page.getByTestId('custom-fsm-edge-'+retainedEdge.id).waitFor();
  assert.equal(await page.getByTestId('custom-fsm-edge-'+edgeId).count(),0,'Incompatible link should not be active');
  await closeDialog();
  await openCustomSettings();
  await compatibilityNotice().waitFor();
  await click(page.getByTestId('custom-fsm-edit-'+nodeId));
  await page.getByTestId('custom-fsm-description').fill(concurrentDescription);
  await click(page.getByTestId('custom-fsm-save'));
  await page.getByTestId('custom-fsm-config-'+nodeId).getByText(concurrentDescription,{exact:true}).waitFor();
  await closeDialog();
  assert.equal(before.revision,7);
  concurrentSaved.resolve();
  phase='DSH observes the conflict and saves an atomic repair and acknowledgement';
 }
 await page.getByText(finalText,{exact:true}).waitFor({timeout:30000});
 assert.equal(wire.length,upgrade?5:3);assert.deepEqual(failures,[]);
 const shortcut=page.getByTestId('custom-fsm-button-'+buttonId);
 await shortcut.waitFor();
 const updates=await page.evaluate(()=>window.fixtureFsmUpdates);
 assert.deepEqual(updates,upgrade?[8,9]:[1]);
 const toolStatuses=toolReplies.map(result=>result.status??result.revision);
 receipt.checks.push({name:'native ordinary chat read/edit and live renderer publication',toolStatuses,updates});
 if(upgrade){
  phase='repaired link is live';
  await click(shortcut);
  await page.getByTestId('custom-fsm-edge-'+retainedEdge.id).waitFor();
  await click(page.getByTestId('custom-fsm-edge-'+edgeId));
  await page.waitForFunction(()=>localStorage.getItem('studio.section')==='runs');
  receipt.checks.push({name:'live repaired link reaches published run records while the compatible link remains'});
 }else{
  phase='custom draft click and preservation';
  await composer.fill(existingDraft);
  await click(shortcut);
  const surface=page.getByTestId('custom-fsm-surface');
  await surface.waitFor();
  assert.equal(await surface.getAttribute('data-fsm-node'),nodeId);
  await click(page.getByTestId('custom-fsm-edge-'+edgeId));
  const preview=page.getByTestId('agent-prompt-preview');
  await preview.waitFor();
  assert((await preview.textContent()).includes(prompt));
  assert.equal(await composer.inputValue(),existingDraft);
  await click(page.getByTestId('agent-prompt-cancel'));
  assert.equal(await composer.inputValue(),existingDraft);
  assert.equal(wire.length,3);
  receipt.checks.push({name:'custom node and edge opened an unsent draft and kept the original draft'});
 }
 phase='matching Settings view';
 await openCustomSettings();
 for(const id of [buttonId,nodeId,edgeId])await page.getByTestId('custom-fsm-config-'+id).waitFor();
 if(upgrade)await compatibilityNotice().waitFor({state:'hidden'});
 assert.deepEqual(pageErrors,[]);
 receipt.guards=await checkGuard();
 await app.close();app=null;
 phase='persisted desktop user profile';
 const db=new DatabaseSync(path.join(profile,'studio','catalog.sqlite'),{readOnly:true});
 try{
  const saved=JSON.parse(db.prepare('SELECT data FROM records WHERE kind=? AND id=?').get('frontend-fsm-overlay','profile').data);
  assert.equal(saved.revision,upgrade?9:1);
  for(const [name,id] of [['buttons',buttonId],['nodes',nodeId],['edges',edgeId]])assert.equal(saved[name][0].id,id);
  if(upgrade){
   assert.equal(saved.baseRevision,toolReplies.at(-1).snapshot.baseRevision);
   assert.deepEqual(saved.buttons,oldProfile.buttons);
   assert.deepEqual(saved.nodes,[updatedNode]);
   assert.deepEqual(saved.edges,[repairedEdge,retainedEdge]);
  }
  receipt.checks.push({name:'settings and SQLite use the same persisted user layer',revision:saved.revision,baseRevision:saved.baseRevision});
 }finally{db.close();}
 if(upgrade){
  phase='restart and confirm upgrade acknowledgement persists';
  await launch();
  await page.getByTestId('custom-fsm-button-'+buttonId).waitFor();
  assert.equal(await upgradeModal().count(),0);
  await openCustomSettings();
  for(const id of [buttonId,nodeId,edgeId,retainedEdge.id])await page.getByTestId('custom-fsm-config-'+id).waitFor();
  await compatibilityNotice().waitFor({state:'hidden'});
  assert.equal(await upgradeModal().count(),0);
  assert.equal(wire.length,5,'Restart must not replay the merge');
  receipt.restartGuards=await checkGuard();
  receipt.checks.push({name:'restarted without upgrade prompt or merge replay; old compatible items and concurrent Settings edit retained'});
 }
 receipt.status='passed';
}catch(error){
 receipt.status='failed';receipt.phase=phase;receipt.error=String(error.stack??error);process.exitCode=1;
 if(page)await page.screenshot({path:path.join(output,'failed.png'),timeout:4000}).catch(()=>{});
}finally{
 concurrentSaved.resolve();
 await app?.close().catch(()=>{});
 server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 Object.assign(receipt,{wire,toolReplies,pageErrors,failures});
 await fs.writeFile(path.join(output,'result.json'),JSON.stringify(receipt,null,2)+'\n');
 console.log(JSON.stringify({status:receipt.status,phase:receipt.phase,error:receipt.error,output}));
}
