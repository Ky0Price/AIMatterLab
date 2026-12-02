// Official CLI integration against local model/MCP fixtures; this is not model-access evidence.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {AcpBridge} from "../agent/providers/acp.mjs";
import {prepareProfile} from '../desktop/platform/provider-runtime.mjs';
import {Catalog} from '../backend/main/workspace/catalog.mjs';
import {ConversationAgentHub} from '../agent/providers/conversation-agent-hub.mjs';
import {TaskRecords} from '../agent/sessions/task-records.mjs';
import {createConversationHistory} from '../agent/sessions/conversation-history.mjs';
let active,attempt=0;const calls=[],models=[],requests=[];
const server=http.createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;const value=body?JSON.parse(body):{};
 requests.push({provider:active,url:req.url,method:value.method});
 const json=data=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
 if(req.url==='/mcp'){
  if(value.id===undefined){res.writeHead(202);res.end();return;}
  let result={};
  if(value.method==='initialize')result={protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'studio-fixture',version:'1'}};
  if(value.method==='tools/list')result={tools:[{name:'inspect_assets',description:'Read the infrastructure fixture marker.',inputSchema:{type:'object',properties:{},additionalProperties:false}}]};
  if(value.method==='tools/call'){calls.push({provider:active,name:value.params.name});result={content:[{type:'text',text:'STUDIO_MCP_FIXTURE_OK'}]};}
  json({jsonrpc:'2.0',id:value.id,result});return;
 }
 if(req.method==='GET'){json({object:'list',data:[{id:'studio-fixture',object:'model',owned_by:'local-fixture'}]});return;}
 const tool=(value.tools||[]).find(t=>t.function?.name?.endsWith('inspect_assets'));
 models.push({provider:active,url:req.url,tools:(value.tools||[]).map(t=>t.function?.name).filter(Boolean)});
 const done=value.messages?.some(m=>m.role==='tool'),delta=done?{content:'STUDIO_ACP_TOOL_OK'}:tool?{tool_calls:[{index:0,id:'fixture-call-'+(++attempt),type:'function',function:{name:tool.function.name,arguments:'{}'}}]}:{content:'MCP_TOOL_UNAVAILABLE'};
 const finish=delta.tool_calls?'tool_calls':'stop';
 if(value.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});for(const choice of [{delta,finish_reason:null},{delta:{},finish_reason:finish}])res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',model:'studio-fixture',choices:[{index:0,...choice}]})+'\n\n');res.end('data: [DONE]\n\n');}
 else json({id:'fixture',object:'chat.completion',model:'studio-fixture',choices:[{index:0,message:{role:'assistant',...delta},finish_reason:finish}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const report={scope:'Official CLI + local synthetic model/MCP fixture only. No account/model-access verification or scientific jobs.',checks:{},modelPayloads:models,toolCalls:calls,requests};
const prompt='Call inspect_assets then print its marker.';
function openKimiDesktop(root,cli,worker){
 const catalog=new Catalog(path.join(root,'desktop-index'));
 const records=new TaskRecords(catalog,()=>{});
 const unexpected=()=>{throw Error('Unrelated provider requested by Kimi test');};
 const hub=new ConversationAgentHub({catalog,root,initialProvider:'kimi',authCodex:{close(){}},createCodex:unexpected,
  settings:()=>({kimiPath:cli}),worker:()=>worker,resolveCli:()=>cli,vault:{get:unexpected}});
 const history=createConversationHistory({catalog,records,agents:hub,nativeRequest:unexpected});
 return {hub,records,history,close(){hub.close();catalog.db.close();}};
}
function historyFacts(turns){
 const items=turns.flatMap(turn=>turn.items||[]);
 const userItems=items.filter(item=>item.type==='userMessage');
 const texts=userItems.flatMap(item=>item.content||[]).map(part=>part.text).filter(text=>typeof text==='string');
 return {turns:turns.length,userMessages:userItems.length,
  user:texts.some(text=>text.includes(prompt)),exactUserPrompt:texts.includes(prompt),
  assistant:items.some(item=>item.type==='agentMessage'&&item.text?.includes('STUDIO_ACP_TOOL_OK')),
  tool:items.some(item=>item.type==='mcpToolCall'&&item.tool==='inspect_assets'),
  toolResult:items.some(item=>item.type==='mcpToolCall'&&item.tool==='inspect_assets'&&JSON.stringify(item.result??null).includes('STUDIO_MCP_FIXTURE_OK'))};
}
try{
 for(const provider of ['kimi','qwen']){
  active=provider;
  const output=path.resolve(process.env.STUDIO_PROVIDER_FIXTURE_OUT||'.studio/validation/providers-fixture.json');
  fs.mkdirSync(path.dirname(output),{recursive:true});
  const home=fs.mkdtempSync(path.join(path.dirname(output),'provider-fixture-')),profile=prepareProfile(home,provider,provider==='qwen'?{model:'studio-fixture',baseUrl:base+'/v1',apiKey:'sk-studio-local-fixture'}:null);
  if(provider==='kimi')fs.writeFileSync(path.join(profile.home,'config.toml'),'default_model = "studio-fixture"\n[providers.fixture]\ntype = "openai"\napi_key = "sk-studio-local-fixture"\nbase_url = "'+base+'/v1"\n[models.studio-fixture]\nprovider = "fixture"\nmodel = "studio-fixture"\nmax_context_size = 65536\n'+fs.readFileSync(path.join(profile.home,'config.toml'),'utf8'));
  const cli=path.resolve(provider==='kimi'?'node_modules/@moonshot-ai/kimi-code/dist/main.mjs':'node_modules/@qwen-code/qwen-code/cli-entry.js');
  const worker={url:base,tokens:{mcp:'fixture-only-token'}},bridge=new AcpBridge(provider),events=[];
  let desktop=provider==='kimi'?openKimiDesktop(home,cli,worker):null;
  const emitter=desktop?.hub||bridge,request=(method,params={})=>desktop?desktop.hub.rpc(provider,method,params):bridge.request(method,params);
  emitter.on('event',event=>events.push(event));bridge.on('diagnostic',text=>process.stderr.write(provider+': '+text.slice(-500)));
  try{
   if(desktop)await desktop.hub.connect(provider);
   else await bridge.start(cli,profile,worker);
   const {thread}=await request('thread/start');
   const owner=desktop?.records.remember({provider,threadId:thread.id,name:'Synthetic Kimi conversation'});
   await request('turn/start',{threadId:thread.id,input:[{type:'text',text:prompt}]});
   for(let i=0;i<180;i++){if(events.some(e=>e.method==='turn/completed'))break;await new Promise(r=>setTimeout(r,250));}
   const complete=events.find(e=>e.method==='turn/completed');
   const output=events.filter(e=>e.method==='item/agentMessage/delta').map(e=>e.params.delta).join('');
   const used=calls.some(c=>c.provider===provider);
   const toolEvent=events.find(e=>e.method==='item/completed'&&e.params.item.tool==='inspect_assets');
   const allowed=new Set(['mcp__gpusampling__inspect_assets','inspect_assets','AskUserQuestion',...(provider==='kimi'?['SearchWeb','WebSearch','FetchURL']:[])]);
   const safe=models.filter(m=>m.provider===provider).every(m=>m.tools.every(t=>allowed.has(t)));
   report.checks[provider]={turnStatus:complete?.params.turn.status,toolExecuted:used,onlyConfiguredTools:safe,normalizedToolResult:!!toolEvent&&JSON.stringify(toolEvent.params.item.result).includes('STUDIO_MCP_FIXTURE_OK'),outputMarker:output.includes('STUDIO_ACP_TOOL_OK')};
   if(complete?.params.turn.status!=='completed'||!used||!safe||!toolEvent||!JSON.stringify(toolEvent.params.item.result).includes('STUDIO_MCP_FIXTURE_OK')||!output.includes('STUDIO_ACP_TOOL_OK'))throw Error(provider+' fixture tool integration failed');
   if(desktop){
    desktop.close();desktop=openKimiDesktop(home,cli,worker);
    if(desktop.hub.bridge(provider,thread.id))throw Error('Expected a cold desktop history read');
    const stored=await desktop.hub.readLocalConversationHistory(provider,thread.id);
    const page=await desktop.history.page({conversationId:owner.id});
    const restored=historyFacts(page.turns),record=historyFacts(stored.turns);
    const turn=page.turns.find(row=>row.items.some(item=>item.type==='mcpToolCall'&&item.tool==='inspect_assets'));
    const item=turn?.items.find(item=>item.type==='mcpToolCall'&&item.tool==='inspect_assets');
    const detail=item&&await desktop.history.detail({conversationId:owner.id,turnId:turn.id,itemId:item.id});
    const markerInDetail=!!detail&&detail.id===item.id&&JSON.stringify(detail.result??null).includes('STUDIO_MCP_FIXTURE_OK');
    report.checks[provider].productHistory={source:'reopened desktop SQLite',record,firstPage:restored,markerInDetail};
    if(stored.id!==thread.id||!record.user||!record.assistant||!record.toolResult||!restored.user||!restored.assistant||!restored.tool||!markerInDetail)
     throw Error('Kimi desktop history did not restore the user, assistant and tool receipt');
   }else bridge.close();
   await bridge.start(cli,profile,worker);
   const resumed=await bridge.request('thread/resume',{threadId:thread.id});
   if(resumed.thread?.id!==thread.id)throw Error(provider+' resumed a different session');
   const native=historyFacts(resumed.thread.turns||[]);
   report.checks[provider].nativeResume={acknowledged:true,...native};
   if(provider==='qwen'&&!native.assistant)throw Error('Qwen native session did not replay the assistant message');
   report.checks[provider].status='passed';
  }catch(error){report.checks[provider]={...report.checks[provider],status:'failed',error:error.message};process.exitCode=1;}
  finally{desktop?.close();bridge.close();}

 }
}finally{server.closeAllConnections();server.close();const output=process.env.STUDIO_PROVIDER_FIXTURE_OUT||'.studio/validation/providers-fixture.json';fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify(report.checks,null,2));}
