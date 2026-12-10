import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createServer} from 'node:http';
import {ApiModelBridge} from '../../agent/providers/api-model-bridge.mjs';import {ModelProfileStore} from '../../agent/providers/model-profile-store.mjs';import {dshRuntime} from '../../desktop/platform/dsh-runtime.mjs';import {apiModelKey} from '../../contracts/agent/model-profiles.mjs';
import {EventEmitter} from 'node:events';
import {ConversationAgentHub} from '../../agent/providers/conversation-agent-hub.mjs';
import {testProfileConnection} from '../../desktop/platform/model-profile-routes.mjs';
import {DSH_QUESTION_TOOL,DSH_SUBAGENT_TOOLS} from '../../agent/providers/dsh-policy.mjs';
import {workspaceAgentInstructions} from '../../agent/context/agent-settings.mjs';
import {providerAccountState} from '../../frontend/features/conversations/provider-account.mjs';
import {createRequire} from 'node:module';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createChatAttachments} from '../../agent/sessions/chat-attachments.mjs';
import {chatAttachmentRefs} from '../../contracts/agent/chat-attachments.mjs';
import {directionData,roadmapDirectionInstructions,readRoadmapDirection} from '../../agent/sessions/roadmap-direction.mjs';

test('reading interrupted API history resolves orphaned tool indicators without dispatching a turn',async t=>{
 const {bridge,catalog,calls}=await fixture(t);
 await bridge.start();const before=calls.length;
 const {thread}=await bridge.request('thread/start',{model:apiModelKey('fixture-a','model-a')});
 const row=catalog.get('api-dsh-history',thread.id);
 row.turns=[{id:'original',status:'inProgress',items:[{id:'tool',type:'mcpToolCall',status:'inProgress'}]}];
 catalog.put('api-dsh-history',thread.id,row);bridge.sessions.clear();
 const restored=(await bridge.request('thread/read',{threadId:thread.id})).thread.turns[0];
 assert.equal(restored.status,'failed');assert.equal(restored.items[0].status,'unknown');
 assert.equal(restored.items[0].result,undefined);
 assert.equal(catalog.get('api-dsh-history',thread.id).turns[0].items[0].status,'inProgress');assert(!bridge.sessions.has(thread.id));
 await bridge.request('thread/resume',{threadId:thread.id});
 assert.equal(catalog.get('api-dsh-history',thread.id).turns[0].items[0].status,'unknown');assert.equal(calls.length,before);
});

test('real DSH one-shot wire uses the active profile, no tool schema, no history and no session prompt',{timeout:60000},async t=>{
 const first=Promise.withResolvers(),original='  Submit this existing graph, using its saved settings.  ',data=directionData(original,true);
 const json=JSON.stringify({direction:'submit_original_existing_graph',allocation_evidence:[]});
 let mainResponse;
 const end=(res,model,text)=>{
  const chunk=(delta,reason)=>'data: '+JSON.stringify({id:'direction-fixture',object:'chat.completion.chunk',created:0,model,
   choices:[{index:0,delta,finish_reason:reason}],...reason?{usage:{prompt_tokens:20,completion_tokens:20,total_tokens:40}}:{}})+'\n\n';
  res.writeHead(200,{'content-type':'text/event-stream'});res.end(chunk({role:'assistant',content:text},null)+chunk({},'stop')+'data: [DONE]\n\n');
 };
 const f=await fixture(t,{provider:'compatible',wireHandler(req,res,body){
  if(req.url!=='/v1/chat/completions')return false;
  if(body.messages.some(message=>message.content===roadmapDirectionInstructions)){end(res,body.model,json);return true;}
  if(mainResponse){res.writeHead(500);res.end('{}');return true;}
  mainResponse=()=>end(res,body.model,'Main conversation fixture');first.resolve();return true;
 }});
 const b=f.bridge,key=apiModelKey('fixture-a','model-a');await b.start();
 const {thread}=await b.request('thread/start',{model:key});
 const activeTurn=completion(b);activeTurn.catch(()=>{});
 const delivered=b.request('turn/start',{threadId:thread.id,model:key,effort:'high',input:[{type:'text',text:'PRIVATE MAIN CONTEXT'}, {type:'text',text:'PRIVATE ADDITIONAL BLOCK'}]});delivered.catch(()=>{});
 await Promise.race([first.promise,delivered.then(()=>first.promise)]);
 try{
  const active=b.activeTurns.get(thread.id),route=b.captureRoadmapDirection(thread.id,active.turn.id,()=>{});assert(route);
  const output=await route.run(data,{signal:AbortSignal.timeout(10000),assertCurrent:route.assertCurrent});
  assert.equal(readRoadmapDirection(output,original,true).state,'interpreted');
  const [normal,independent]=f.calls;assert.equal(f.calls.length,2);assert.equal(independent.url,normal.url);
  assert.equal(independent.authorization,normal.authorization);assert.equal(independent.body.model,'model-a');
  assert.equal(independent.body.reasoning_effort,'high');assert.equal(independent.body.max_tokens??independent.body.max_completion_tokens,1536);
  assert.equal(independent.body.tools,undefined);assert.equal(independent.body.tool_choice,undefined);
  assert.equal(independent.body.messages.length,2);
  assert(['system','developer'].includes(independent.body.messages[0].role));
  assert.equal(independent.body.messages[0].content,roadmapDirectionInstructions);
  assert.deepEqual(independent.body.messages[1],{role:'user',content:data});
 }finally{mainResponse?.();}
 await delivered;assert.equal((await activeTurn).status,'completed');
 const {thread:history}=await b.request('thread/read',{threadId:thread.id});assert.equal(history.turns.length,1);
 assert(!JSON.stringify(history).includes(json));assert(!JSON.stringify(history).includes(original));
});

test('keyless loopback API completes a real DSH turn without storing a fabricated credential',{timeout:60000},async t=>{
 const f=await fixture(t,{provider:'compatible',apiKey:'',models:[{id:'model-a',reasoningEfforts:false}]}),profiles=f.store.list('compatible');
 assert.equal(profiles[0].credentialStored,false);assert.equal(profiles[0].requiresApiKey,false);
 assert.equal(providerAccountState('compatible',{profiles}),'configured');assert.equal(f.store.credential(profiles[0].id).apiKey,'');
 await f.bridge.start();const {thread}=await f.bridge.request('thread/start'),done=completion(f.bridge);done.catch(()=>{});
 await f.bridge.request('turn/start',{threadId:thread.id,input:[{type:'text',text:'Keyless loopback fixture only'}]});
 assert.equal((await done).status,'completed');assert.equal(f.calls.length,1);assert.equal(f.calls[0].authorization,'Bearer aimatterlab-local-no-auth');
 assert.equal(f.store.credential(profiles[0].id).apiKey,'');
});
test('pinned DSH sends actual normalized image bytes to a vision API and reloads the same native attachment after restart',{timeout:60000},async t=>{
 const f=await fixture(t,{provider:'compatible',models:[{id:'model-a',input:['text','image'],reasoningEfforts:false},{id:'model-b',input:['text'],reasoningEfforts:false}]}),bridge=f.bridge;
 const rows=() => bridge.request('model/list').then(result=>result.data.map(model=>model.inputModalities));
 assert.deepEqual(await rows(),[['text','image'],['text']]);
 bridge.sessionProfileId='fixture-vision-process-a';
 await bridge.start();
 assert.deepEqual(await rows(),[['text','image'],['text']]);
 const {thread}=await bridge.request('thread/start');
 const runtime=dshRuntime.resolve(),require=createRequire(runtime.args[1]);
 const sharp=createRequire(require.resolve('@deepseek-ai/dsh-attachment-local'))('sharp');
 const png=await sharp({create:{width:2,height:3,channels:3,background:{r:190,g:36,b:79}}}).png().toBuffer();
 const catalog=new Catalog(f.root),attachments=createChatAttachments({catalog}),owner={provider:'compatible',threadId:thread.id};
 let file,metadata,image;
 try{
  [file]=attachments.stage({...owner,files:[{name:'local-color.png',mimeType:'image/png',size:png.length,bytes:png}]});
  [metadata,image]=attachments.inputs(owner,[file.id]);
 }finally{catalog.db.close();}
 const text={type:'text',text:'Identify this synthetic figure.'};
 await assert.rejects(bridge.request('turn/start',{threadId:thread.id,input:[text,{...image}]}),/选取的图片/);
 await assert.rejects(bridge.request('turn/start',{threadId:thread.id,model:apiModelKey('fixture-a','model-b'),input:[text,metadata,image]}),/只接受文字/);
 assert.equal(f.calls.length,0);
 const prompt=async input=>{
  const pending=completion(bridge);pending.catch(()=>{});
  await bridge.request('turn/start',{threadId:thread.id,input});
  assert.equal((await pending).status,'completed');
 };
 await prompt([text,metadata,image]);
 const read=async()=>{
  const histories=(await bridge.request('thread/read',{threadId:thread.id})).thread.turns;
  assert.deepEqual(chatAttachmentRefs(histories[0].items[0].content),[file]);
  assert.equal(JSON.stringify(histories).includes(png.toString('base64')),false);
 };
 async function verifyWire(call){
  assert.equal(call.url,'/v1/chat/completions');
  const blocks=call.body.messages.filter(message=>message.role==='user').flatMap(message=>message.content);
  const wire=blocks.find(block=>block.type==='image_url');
  assert(wire,'actual provider input must contain an image, not only a text marker');
  assert(blocks.some(block=>block.type==='text'&&block.text===text.text));
  const matches=/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(wire.image_url.url);
  assert(matches,'unexpected normalized vision wire format');
  const decoded=Buffer.from(matches[2],'base64');
  const {data,info}=await sharp(decoded).removeAlpha().raw().toBuffer({resolveWithObject:true});
  assert.deepEqual([info.width,info.height,info.channels],[2,3,3]);
  for(let pixel=0;pixel<data.length;pixel++)assert(Math.abs(data[pixel]-[190,36,79][pixel%3])<=8,'decoded image pixels must match the selected figure');
  return decoded;
 }
 const wire=await verifyWire(f.calls[0]);
 await read();
 const originalSession=bridge.session(thread.id).nativeId;
 bridge.close();
 bridge.sessions.clear();
 bridge.sessionProfileId='fixture-vision-process-b';
 await bridge.start();
 await bridge.request('thread/resume',{threadId:thread.id});
 assert.equal(bridge.session(thread.id).nativeId,originalSession);
 assert.equal(f.calls.length,1,'restoration cannot rerun an earlier prompt');
 await prompt([{type:'text',text:'Consider the same figure from the first turn.'}]);
 assert.deepEqual(await verifyWire(f.calls[1]),wire);
 await read();
});
for(const provider of ['qwen','compatible'])test(provider+' sends the current personal library with a newly opened API conversation', {timeout:60000}, async t=>{
 const f=await fixture(t,{provider});
 for(const folder of ['factory default','changed 缓存']){
  const personal=path.join(f.root,folder,'user');
  f.bridge.instructions=workspaceAgentInstructions(null,personal);
  await f.bridge.start();
  const {thread}=await f.bridge.request('thread/start');
  const done=completion(f.bridge);done.catch(()=>{});
  await f.bridge.request('turn/start',{threadId:thread.id,input:[{type:'text',text:'Locate the skill library.'}]});
  assert.equal((await done).status,'completed');
  const messages=f.calls.at(-1).body.messages;
  assert.ok(messages.some(m=>['system','developer'].includes(m.role)&&String(m.content).includes(JSON.stringify(personal))));
 }
});
function completion(bridge){return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{bridge.off('event',listener);reject(Error('Model fixture did not complete'));},25000),listener=event=>{if(event.method==='turn/completed'){clearTimeout(timer);bridge.off('event',listener);resolve(event.params.turn);}};bridge.on('event',listener);});}
async function fixture(t,{api='openai-completions',models,tool=false,ask=false,provider='qwen',apiKey='synthetic-api-key',wireHandler}={}){const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-api-model-')),records=new Map(),keys=new Map(),calls=[],children=[];const catalog={get:(k,id)=>records.get(k+':'+id)||null,put:(k,id,v)=>{records.set(k+':'+id,structuredClone(v));return v;},list:k=>[...records].filter(([id])=>id.startsWith(k+':')).map(([,v])=>v),remove:(k,id)=>records.delete(k+':'+id)},vault={get:id=>keys.get(id),put:(id,v)=>keys.set(id,v),remove:id=>keys.delete(id)},store=new ModelProfileStore({catalog,vault});const server=createServer(async(req,res)=>{let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw||'{}');calls.push({url:req.url,body,authorization:req.headers.authorization});if(wireHandler?.(req,res,body))return;
if(req.url==='/providers/qwen/mcp'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:body.method==='tools/list'?{tools:[{name:'run_status',description:'Read fixture status',inputSchema:{type:'object',properties:{id:{type:'string'}}}},{name:'submit_run',inputSchema:{type:'object'}}]}:{content:[{type:'text',text:'{"status":"fixture-only"}'}]}}));return;}
if(req.url==='/v1/messages?beta=true'){const message={id:'fixture-message',type:'message',role:'assistant',model:body.model,content:[],stop_reason:null,usage:{input_tokens:10,output_tokens:0}},events=[{type:'message_start',message},{type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Verified messages protocol'}},{type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:3}},{type:'message_stop'}];res.writeHead(200,{'content-type':'text/event-stream'});res.end(events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join(''));return;}
if(req.url==='/v1/responses'){const item={id:'fixture-message',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Verified responses protocol',annotations:[]}]},response={id:'fixture-response',object:'response',model:body.model,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:3,total_tokens:13}},events=[{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress',content:[]}},{type:'response.content_part.added',output_index:0,content_index:0,item_id:item.id,part:{type:'output_text',text:'',annotations:[]}},{type:'response.output_text.delta',output_index:0,content_index:0,item_id:item.id,delta:'Verified responses protocol'},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response}];res.writeHead(200,{'content-type':'text/event-stream'});res.end(events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join(''));return;}
if(ask&&req.url==='/v1/chat/completions'&&!body.messages.some(message=>message.role==='tool')){
 const question={question:'Which result should we review?',options:[{label:'Trajectory'},{label:'Log'}]};
 const chunk=(delta,finish_reason)=>'data: '+JSON.stringify({id:'ask',object:'chat.completion.chunk',created:0,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n';
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end(chunk({role:'assistant',tool_calls:[{index:0,id:'choice-tool',type:'function',function:{name:DSH_QUESTION_TOOL,arguments:JSON.stringify(question)}}]},null)+chunk({},'tool_calls')+'data: [DONE]\n\n');
 return;
}
if(req.url==='/v1/chat/completions'){res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:0,model:body.model,choices:[{index:0,delta:{role:'assistant',content:'Verified '+body.model},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:0,model:body.model,choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:3,total_tokens:13}})+'\n\ndata: [DONE]\n\n');return;}res.writeHead(404);res.end('{}');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const baseUrl='http://127.0.0.1:'+server.address().port+'/v1';store.save({profile:{id:'fixture-a',provider,name:'Fixture API',baseUrl,api,models:models||[{id:'model-a',reasoningEfforts:{off:null,high:'high'}},{id:'model-b',reasoningEfforts:false}],defaultModel:'model-a'},apiKey});let bridge;bridge=new ApiModelBridge({provider,profiles:store,root,catalog,credential:()=>store.resolve(provider,bridge.model).credential,worker:()=>tool?{url:baseUrl.replace('/v1','')+'/providers/qwen',tokens:{mcp:'synthetic-scoped-token'},context:{}}:null,host:{...dshRuntime,spawn:(...args)=>{const child=dshRuntime.spawn(...args);children.push(child);child.stderr.on('data',data=>fs.appendFileSync(path.join(root,'private-stderr.log'),data));return child;}}});bridge.on('diagnostic',text=>{if(text.startsWith('Invalid DSH')||text.startsWith('API turn'))console.error(text);});t.after(async()=>{bridge.close();await Promise.all(children.map(child=>child.exitCode!==null||child.signalCode!==null?Promise.resolve():new Promise(resolve=>child.once('close',resolve))));server.closeAllConnections();await new Promise(resolve=>server.close(resolve));for(let i=0;i<25;i++){try{fs.rmSync(root,{recursive:true,force:true});break;}catch(error){if(i===24&&(error.code==='EPERM'||error.code==='EBUSY'))break;if(i===24)throw error;await new Promise(resolve=>setTimeout(resolve,150));}}});return {bridge,store,calls,root,catalog};}
test('real DSH API adapter supports multiple models and reasoning without Codex/Qwen CLI or ambient tools',{timeout:90000},async t=>{const f=await fixture(t),key=apiModelKey('fixture-a','model-a');await f.bridge.start();assert.equal(f.bridge.info.agentInfo.version,'0.2.2-rc.1');assert.deepEqual([...f.bridge.info.studioIsolation.tools].sort(),[...DSH_SUBAGENT_TOOLS,'mcp__gpusampling__ask_user_question'].sort());const catalog=await f.bridge.request('model/list');assert.equal(catalog.data.length,2);assert.deepEqual(catalog.data[0].supportedReasoningEfforts.map(v=>v.reasoningEffort),['off','high']);const thread=await f.bridge.request('thread/start',{model:key});let done=completion(f.bridge);done.catch(()=>{});await f.bridge.request('turn/start',{threadId:thread.thread.id,model:key,effort:'high',input:[{type:'text',text:'Local fixture question'}]});assert.equal((await done).status,'completed');assert.equal(f.calls[0].body.model,'model-a');assert.equal(f.calls[0].body.reasoning_effort,'high');assert.equal(f.calls[0].authorization,'Bearer synthetic-api-key');assert.deepEqual(f.calls[0].body.tools.map(tool=>tool.function.name).sort(),[...DSH_SUBAGENT_TOOLS,'mcp__gpusampling__ask_user_question'].sort());const changed=apiModelKey('fixture-a','model-b');done=completion(f.bridge);await f.bridge.request('turn/start',{threadId:thread.thread.id,model:changed,input:[{type:'text',text:'Continue with second model'}]});assert.equal((await done).status,'completed');assert.equal(f.calls[1].body.model,'model-b');assert.equal(f.calls[1].body.reasoning_effort,undefined);assert.equal(f.calls.length,2);const history=await f.bridge.request('thread/read',{threadId:thread.thread.id});assert.equal(history.thread.turns.length,2);f.bridge.close();await f.bridge.start();const resumed=await f.bridge.request('thread/resume',{threadId:thread.thread.id});assert.equal(resumed.thread.id,thread.thread.id);assert.equal(f.calls.length,2,'resume must not call model');});
test('existing API conversation cannot leak to a different profile or changed endpoint',{timeout:60000},async t=>{const f=await fixture(t);await f.bridge.start();const {thread}=await f.bridge.request('thread/start');const current=f.store.list('qwen')[0];f.store.save({profile:{...current,id:'fixture-b',name:'Second service'},apiKey:'synthetic-second-key'});await assert.rejects(f.bridge.request('turn/start',{threadId:thread.id,model:apiModelKey('fixture-b','model-a'),input:[{type:'text',text:'Do not send'}]}),/不能.*切换/);f.store.save({profile:{...current,baseUrl:'https://other.invalid/v1'},apiKey:'synthetic-replacement',expectedRevision:1});await assert.rejects(f.bridge.request('thread/resume',{threadId:thread.id}),/地址或协议已变化/);assert.equal(f.calls.length,0);});
for(const api of ['openai-responses','anthropic-messages'])test('official DSH generic adapter completes '+api+' streaming replies',{timeout:60000},async t=>{const f=await fixture(t,{api,models:[{id:'model-a',reasoningEfforts:false}]});await f.bridge.start();const {thread}=await f.bridge.request('thread/start'),done=completion(f.bridge);done.catch(()=>{});await f.bridge.request('turn/start',{threadId:thread.id,input:[{type:'text',text:'Protocol fixture only'}]});const turn=await done;assert.equal(turn.status,'completed',JSON.stringify({turn,calls:f.calls.map(v=>v.url)}));assert.equal(f.calls.length,1);assert.equal(f.calls[0].url,api==='openai-responses'?'/v1/responses':'/v1/messages?beta=true');});
test('Qwen thinking toggle and wire effort mapping are forwarded by the official adapter',{timeout:60000},async t=>{const f=await fixture(t,{models:[{id:'model-a',thinkingFormat:'qwen',supportsReasoningEffort:true,reasoningEfforts:{off:null,high:'xhigh'}}]});await f.bridge.start();const {thread}=await f.bridge.request('thread/start');for(const effort of ['off','high']){const done=completion(f.bridge);done.catch(()=>{});await f.bridge.request('turn/start',{threadId:thread.id,effort,input:[{type:'text',text:'Thinking fixture '+effort}]});assert.equal((await done).status,'completed');}assert.equal(f.calls[0].body.enable_thinking,false);assert.equal(f.calls[0].body.reasoning_effort,undefined);assert.equal(f.calls[1].body.enable_thinking,true);assert.equal(f.calls[1].body.reasoning_effort,'xhigh');});
test('legacy compatible history migration is inert, endpoint-bound and never replays tools',{timeout:60000},async t=>{const f=await fixture(t,{provider:'compatible'}),config=f.store.list('compatible')[0],original={schemaVersion:1,id:'old-chat',apiEndpoint:config.baseUrl,model:'model-a',nativeId:'old-codex-native',legacyTurns:[],nativeTurns:[{id:'old-turn',status:'completed',items:[{id:'u',type:'userMessage',text:'Old user question'},{id:'a',type:'agentMessage',text:'Old answer'},{id:'tool',type:'mcpToolCall',name:'submit_run',arguments:{id:'never-replay'}}]}]};f.catalog.put('compatible-codex-thread',original.id,original);await f.bridge.start();const restored=await f.bridge.request('thread/resume',{threadId:original.id});assert.equal(restored.thread.id,original.id);assert.equal(f.calls.length,0);const done=completion(f.bridge);done.catch(()=>{});await f.bridge.request('turn/start',{threadId:original.id,input:[{type:'text',text:'New user question'}]});assert.equal((await done).status,'completed');assert.equal(f.calls.length,1);assert.match(JSON.stringify(f.calls[0].body.messages),/Old answer/);assert(!JSON.stringify(f.calls[0].body).includes('never-replay'));assert.deepEqual(f.catalog.get('compatible-codex-thread',original.id),original);});
test('trusted turn model selection pins exact profile and rejects later changes before dispatch',{timeout:60000},async t=>{const f=await fixture(t);await f.bridge.start();const {thread}=await f.bridge.request('thread/start');const assertCurrent=f.bridge.prepareTurnModel({threadId:thread.id,model:apiModelKey('fixture-a','model-b')});assert.equal(f.bridge.selection.model.id,'model-b');assertCurrent();const profile=f.store.list('qwen')[0];f.store.save({profile:{...profile,name:'Changed while assembling context'},expectedRevision:profile.revision});assert.throws(assertCurrent,/配置已变化/);assert.equal(f.calls.length,0);});
test('Qwen API mount retains provider-scoped tools cleanly via TerminalMcp',{timeout:60000},async t=>{const f=await fixture(t,{tool:true});await f.bridge.start();assert.deepEqual([...f.bridge.info.studioIsolation.tools].sort(),[...DSH_SUBAGENT_TOOLS,'mcp__gpusampling__ask_user_question','mcp__gpusampling__run_status','mcp__gpusampling__submit_run'].sort());assert(f.calls.every(v=>v.authorization==='Bearer synthetic-scoped-token'));assert(!JSON.stringify(fs.readFileSync(path.join(f.root,'model-providers/fixture-a/profiles/studio/cordis.patch.yml'),'utf8')).includes('synthetic-scoped-token'));});

test('a detached saved-profile connection check sends one tool-free completion', {timeout:45000},async t=>{
 const f=await fixture(t),profile=f.store.list('qwen')[0];
 const agents={root:f.root,modelProfiles:f.store,createApiBridge:(provider,options)=>new ApiModelBridge({...options,provider,
  credential:()=>f.store.credential(profile.id),host:f.bridge.host})};
 const receipt=await testProfileConnection({agents,profile,model:'model-a'});
 assert.equal(receipt.status,'passed');assert.equal(f.calls.length,1);
 assert.deepEqual(f.calls[0].body.tools??[],[]);
});

for(const provider of ['qwen','compatible'])test(provider+' restores the pending DSH choice in its original chat and resumes once with the submitted answer',{timeout:45000},async t=>{
 const f=await fixture(t,{provider,ask:true}),authCodex=new EventEmitter();
 authCodex.close=()=>{};
 const agents=new ConversationAgentHub({catalog:f.catalog,root:f.root,authCodex,createCodex:()=>authCodex,initialProvider:provider,
  vault:{get:()=>null},settings:()=>({}),worker:()=>null,apiBridgeFactories:{[provider]:()=>f.bridge}});
 t.after(()=>agents.close());
 await agents.connect(provider);
 const {thread}=await agents.rpc(provider,'thread/start',{});
 const finish=completion(f.bridge);finish.catch(()=>{});
 const question=new Promise(resolve=>{
  const listener=event=>{if(event.method==='item/tool/requestUserInput'){agents.off('event',listener);resolve(event);}};
  agents.on('event',listener);
 });
 const {turn}=await agents.rpc(provider,'turn/start',{threadId:thread.id,input:[{type:'text',text:'Ask which result to review.'}]});
 const shown=await question;
 assert.equal(shown.provider,provider);assert.equal(shown.params.turnId,turn.id);
 assert.equal(shown.params.threadId,thread.id);assert(shown.id);
 agents.selectForeground(provider,null);
 agents.selectForeground(provider,thread.id);
 const restored=await agents.rpc(provider,'thread/read',{threadId:thread.id,includeTurns:true});
 assert.deepEqual(restored.studioSession.requests,[shown]);
 const answer=provider==='qwen'?'Trajectory':'My separate result';
 agents.respond(provider,thread.id,shown.id,{answers:{answer:{answers:[answer]}}});
 assert.throws(()=>agents.respond(provider,thread.id,shown.id,{answers:{answer:{answers:[answer]}}}),/no longer belongs/);
 assert.equal((await finish).status,'completed');
 assert.deepEqual(agents.historySession(provider,thread.id).requests,[]);
 assert.equal(f.calls.length,2);
 assert(f.calls[1].body.messages.some(message=>message.role==='tool'&&JSON.stringify(message.content).includes(answer)));
 agents.close();
 assert.equal(agents.historySession(provider,thread.id),null);
 assert((await agents.readLocalConversationHistory(provider,thread.id)).turns.some(row=>row.id===turn.id));
 assert.throws(()=>agents.respond(provider,thread.id,shown.id,{}),/no longer belongs/);
 assert.equal(f.calls.length,2);
});
