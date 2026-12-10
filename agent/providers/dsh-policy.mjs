import {managedComputeCapabilities,subagentReadOnlyTools,workflowDraftToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';
// Loaded only by the official DSH CLI in AIMatterLab's isolated profile.
import {createHash,randomUUID} from 'node:crypto';

function providerToolSchema(tool){const schema=structuredClone(tool.inputSchema);if(tool.name==='present_task'||tool.name===workflowDraftToolName){const items=schema.properties?.steps?.items,object=items?.anyOf?.find(v=>v.type==='object');if(object)schema.properties.steps.items=object;}return schema;}

export const name='studio-dsh-policy';
export const inject=['tools','systemPrompt','appReady','llm','agents','sessionPersistence'];
const READ=new Set(['lookup_user_interface_guide','search_software_docs','read_software_docs','search_scientific_literature','project_skill_catalog','read_project_skill','write_project_skill','describe_engine','inspect_compute_resource','compute_readiness','discover_local_environments','read_project_input','read_pygas_workflow','read_custom_cv','scientific_skill_catalog','read_scientific_skill','diagnose_tools','suggest_parameters','search_materials_project','list_source_projects','inspect_source_project','inspect_pygas_catalog','inspect_environment_api','collect_cluster_artifacts','read_cluster_input','read_cluster_result','read_cluster_skill','cluster_browse','list_clusters','probe_cluster','cluster_run_status','cluster_read_log','list_workflows','list_projects','list_environments','list_runs','probe_environment','read_runtime_guide','run_status','read_log','collect_artifacts','inspect_asset','read_run_input','read_artifact','list_shared_terminals','read_shared_terminal','write_shared_terminal','preview_roadmap','roadmap_status']);
const DRAFT=new Set(['copy_project_inputs','find_local_input_files','import_workflow_input','draft_local_environment','propose_custom_cv','import_materials_project','create_structure','render_pygas_workflow','present_task','draft_cluster_setup','prepare_cluster_run','create_workflow','prepare_run','resume_run','revise_run','write_project_input']);
const EXECUTE=new Set(['validate_run','submit_run','cancel_run','validate_cluster_run','submit_cluster_run','cancel_cluster_run','reconcile_run']);
const MANAGED=new Set(managedComputeCapabilities.dshVisible);
const prefix='mcp__gpusampling__';
export const DSH_QUESTION_TOOL=prefix+'ask_user_question';
export const DSH_CONTROL_METHOD='studio/dshControl';
export const DSH_SUBAGENT_TOOLS=Object.freeze(['subagent','list_agents','send_message','interrupt_agent']);
const DSH_SUBAGENT_TOOL_SET=new Set(DSH_SUBAGENT_TOOLS);
const SUBAGENT_READ_ONLY_SET=new Set(subagentReadOnlyTools);
const isSubagentAllowedTool=name=>name==='send_message'||(typeof name==='string'&&name.startsWith(prefix)&&SUBAGENT_READ_ONLY_SET.has(name.slice(prefix.length)));
export function dshToolCallId(sessionId,turn,step,callId){
 if(typeof sessionId!=='string'||!Number.isSafeInteger(turn)||!Number.isSafeInteger(step)||typeof callId!=='string'||!callId)return;
 return 'dsh-call-'+createHash('sha256').update(JSON.stringify([sessionId,turn,step,callId])).digest('hex');
}
const questionSchema={type:'object',additionalProperties:false,required:['question','options'],properties:{
 question:{type:'string',minLength:1,maxLength:1500,description:'Direct question in the user’s language.'},
 options:{type:'array',minItems:2,maxItems:20,items:{type:'object',additionalProperties:false,required:['label'],properties:{
  label:{type:'string',minLength:1,maxLength:160},description:{type:'string',maxLength:400}
 }}}
}};
const questionDescription='Ask the user to choose one option in the chat input area. Give distinct labels and optional short descriptions. A custom answer is also available. Wait for the submitted answer and continue the same task. Use when their choice is needed, not when the request already determines an option. Do not request credentials or use this tool to change authorization.';
export function dshToolAllowed(name,_workflow){return name===workflowDraftToolName&&!_workflow||READ.has(name)||MANAGED.has(name)||DRAFT.has(name)||EXECUTE.has(name)||['review_conversation_title','setup_base_workspace','read_frontend_customization','edit_frontend_customization'].includes(name);}
export function checkDshInventory(names,expected){if(!Array.isArray(names)||names.some(n=>typeof n!=='string'||!expected.has(n))||names.length!==expected.size||new Set(names).size!==expected.size)throw Error('DSH tool inventory differs from the verified AIMatterLab capability set');return names;}
function send(method,params){process.stdout.write(JSON.stringify({jsonrpc:'2.0',method,params})+'\n');}
const textResult=value=>({content:[{type:'text',text:JSON.stringify(value)}]});

function steerDshAgent(agent,text){
 if(typeof text!=='string'||!text.trim())throw Error('Steering requires text');
 agent.steer({id:randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text}]});
}

// Parent-only one-shot call on the same registered provider adapter. This does
// not create an Agent/session, assemble a system prompt, load tools or append a
// transcript. The pinned adapter owns credentials, routing and cancellation.
export async function streamRoadmapDirection(llm,{provider,model,effort,system,data,signal}){
 // Keep in sync with directionMaxTokens. This policy also ships standalone.
 const tokenLimit=1536;
 const prepared=await llm.prepareCall({provider,model,...effort?{reasoningEffort:effort}:{},maxTokens:tokenLimit},signal);
 if(prepared.config.provider!==provider||prepared.config.model!==model||prepared.config.maxTokens!==tokenLimit||
    effort!==undefined&&prepared.config.reasoningEffort!==effort)throw Error('Classifier route differs');
 signal.throwIfAborted();let answer='',chars=0,finished=false,usageSeen=false;
 for await(const chunk of prepared.stream({...prepared.config,system,messages:[{role:'user',content:[{type:'text',text:data}]}],signal})){
  if(finished)throw Error('Unexpected classifier stream');
  switch(chunk.type){
   case 'block-start':if(!['text','reasoning'].includes(chunk.blockType))throw Error('Unexpected classifier content');break;
   case 'block-end':if(!['text','reasoning'].includes(chunk.block?.type))throw Error('Unexpected classifier content');break;
   case 'text-delta':case 'reasoning-delta':
    if(typeof chunk.text!=='string'||(chars+=chunk.text.length)>4096)throw Error('Classifier output limit');
    if(chunk.type==='text-delta')answer+=chunk.text;break;
   case 'usage':if(!Number.isSafeInteger(chunk.usage?.outputTokens)||chunk.usage.outputTokens<0||chunk.usage.outputTokens>tokenLimit)throw Error('Classifier token limit');usageSeen=true;break;
   case 'finish':if(chunk.reason?.kind!=='stop')throw Error('Classifier did not complete');finished=true;break;
   default:throw Error('Unexpected classifier stream');
  }
 }
 if(!finished||!usageSeen||!answer)throw Error('Incomplete classifier response');
 signal.throwIfAborted();return answer;
}

function installTurnControl(ctx,steer,config){
 const directions=new Map();
 const openTurns=new WeakMap();
 ctx.on('session/event',(session,event)=>{
  if(event.type==='turn/start')openTurns.set(session,{turn:event.data.turn,stopping:false,calls:new Map()});
  const active=openTurns.get(session),data=event.data;
  if(active&&data?.turn===active.turn&&event.type==='tool/call')active.calls.set(data.callId,dshToolCallId(String(session.id),data.turn,data.step,data.callId));
  if(active&&event.type==='tool/result')active.calls.delete(data.message?.source?.callId);
  if(event.type==='turn/end'&&openTurns.get(session)?.turn===event.data.turn){openTurns.get(session).direction?.abort();openTurns.delete(session);}
 });
 if(typeof process.send!=='function')return openTurns;
 // This existing parent-only bridge handles live turn controls and the
 // bounded one-shot adapter call. Nothing here is registered as a tool.
 const receive=async request=>{
  if(request?.method!==DSH_CONTROL_METHOD||!Number.isSafeInteger(request.id))return;
  const {action,sessionId,turn,text}=request.params||{};
  const response={jsonrpc:'2.0',id:request.id};
  try{
   if(typeof sessionId!=='string')throw Error('Invalid session');
   if(action==='cancelRoadmapDirection'){
    const pending=directions.get(request.params.requestId);if(pending?.sessionId===sessionId)pending.controller.abort();
    response.result={cancelled:true};process.stdout.write(JSON.stringify(response)+'\n');return;}
   const agent=ctx.agents.roots().find(candidate=>String(candidate.session.id)===sessionId);
   if(action==='roadmapDirection'){
    const active=agent&&openTurns.get(agent.session),{model,effort,system,data}=request.params;
    if(config.subagentMode||!active||active.stopping||!Number.isSafeInteger(turn)||active.turn!==turn||active.direction||directions.has(request.id)||!config.models?.includes(model)||
       typeof system!=='string'||!system||system.length>4096||typeof data!=='string'||!data||Buffer.byteLength(data)>12288||
       effort!==undefined&&typeof effort!=='string')throw Error('Classifier scope changed');
    const controller=new AbortController();active.direction=controller;directions.set(request.id,{sessionId,controller});
    try{
     const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]);
     const text=await streamRoadmapDirection(ctx.llm,{provider:config.modelProvider||'deepseek-official',model,effort,system,data,signal});
     if(openTurns.get(agent.session)!==active||active.stopping)throw Error('Classifier scope changed');
     response.result={text};
    }finally{directions.delete(request.id);}
    process.stdout.write(JSON.stringify(response)+'\n');return;
   }
   if(action==='toolReceipts'&&agent){
    const ids=request.params.toolCallIds;
    if(!Array.isArray(ids)||ids.length>128||ids.some(id=>!/^dsh-call-[a-f0-9]{64}$/.test(id)))throw Error('Invalid recovery selection');
    const wanted=new Set(ids),receipts=[];
    // Resume has already committed the official SDK's interrupted-turn closers.
    const handle=await ctx.sessionPersistence.open(agent.session.id,'read');
    try{
     const {events}=await handle.read(0);
     for(const {type,data,surfaceOp} of events){
      if(type!=='tool/result'||surfaceOp!=='append')continue;
      const id=dshToolCallId(sessionId,data.turn,data.step,data.message?.source?.callId);
      if(!wanted.delete(id))continue;
      const code=data.error?.code;
      receipts.push({toolCallId:id,status:data.message.isError?'failed':'completed',...['TOOL_NOT_STARTED','TOOL_OUTCOME_UNKNOWN'].includes(code)?{code}:{}});
     }
    }finally{await handle.close();}
    response.result={receipts};
    process.stdout.write(JSON.stringify(response)+'\n');return;
   }
   if(!['interrupt','steer'].includes(action)||!Number.isSafeInteger(turn))throw Error('Invalid turn control');
   const active=agent&&openTurns.get(agent.session);
   const applied=active?.turn===turn&&(action!=='steer'||!active.stopping);
   if(applied){
    if(action==='interrupt'){agent.cancel({kind:'user'});active.stopping=true;active.direction?.abort();}
    else{active.direction?.abort();steer(agent,text);}
   }
   response.result={applied};
  }catch{
   response.error={code:-32000,message:'DeepSeek Harness could not apply the requested turn control'};
  }
  process.stdout.write(JSON.stringify(response)+'\n');
 };
 ctx.effect(()=>{
  process.on('message',receive);
  return ()=>{process.off('message',receive);for(const {controller} of directions.values())controller.abort();};
 },'studio-dsh.turn-control');
 return openTurns;
}

async function ask(ctx,exec,question){
 if(!exec.agent)throw Error('A live DeepSeek conversation is required to ask the user');
 return (await ctx.userQuestions.ask({agent:exec.agent,signal:exec.signal,questions:[question]})).answers[0];
}

export async function apply(ctx,config){
 try{
  await installPolicy(ctx,config);
 }catch(error){
  // Cordis can keep serving initialize after a plugin fails to activate.
  // Report the failure before rethrowing, without forwarding private diagnostics.
  const status=error?.httpStatus;
  send('studio/dshIsolation',{status:'failed',stage:'tool_setup',...Number.isInteger(status)?{httpStatus:status}:{}});
  throw error;
 }
}

async function installPolicy(ctx,config){
 const expected=new Set(),openTurns=installTurnControl(ctx,steerDshAgent,config);let next=0;
 let delegationDepthOf=null;
 if(config.subagents){
  for(const toolName of DSH_SUBAGENT_TOOLS)expected.add(toolName);
  if(typeof config.subagentModule!=='string'||!config.subagentModule)throw Error('DSH subagent runtime module is required when subagents are enabled');
  ({delegationDepthOf}=await import(config.subagentModule));
  if(typeof delegationDepthOf!=='function')throw Error('Invalid DSH subagent runtime module');
 }
 const rpc=async(method,params,signal)=>{
  if(!config.workerUrl)throw Error('Scientific tools are unavailable');
  const id=++next;
  const response=await fetch(config.workerUrl,{method:'POST',headers:{Authorization:'Bearer '+process.env.GSS_MCP_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(240000)]):AbortSignal.timeout(20000),redirect:'error'});
  if(!response.ok)throw Object.assign(Error('AIMatterLab tool service HTTP '+response.status),{httpStatus:response.status});
  const value=await response.json();if(value.jsonrpc!=='2.0'||value.id!==id||value.error)throw Error('AIMatterLab tool service rejected the request');return value.result;
 };
 if(config.workerUrl||config.interactiveQuestions){
  const [{createMcpToolDefinition},{validateJsonSchemaValue}]=await Promise.all([import(config.mcpModule),import(config.toolsModule)]);
  if(config.interactiveQuestions){
   expected.add(DSH_QUESTION_TOOL);
   ctx.tools.register(createMcpToolDefinition(ctx,{name:DSH_QUESTION_TOOL,rawName:'ask_user_question',description:questionDescription,inputSchema:questionSchema,call:async(args,exec)=>{
    const violations=validateJsonSchemaValue(questionSchema,args,'arguments');if(violations.length)throw Error(violations.join('; '));
    const options=args.options.map(({label,description})=>({label:label.trim(),description}));
    if(!args.question.trim()||options.some(option=>!option.label)||new Set(options.map(option=>option.label)).size!==options.length)throw Error('Provide a question with distinct, nonempty option labels');
    const answer=await ask(ctx,exec,{id:'answer',question:args.question.trim(),options});
    return textResult({answer:answer.selected[0]??answer.custom});
   }}));
  }
  const result=config.workerUrl?await rpc('tools/list',{}):{tools:[]};
  if(!Array.isArray(result?.tools))throw Error('AIMatterLab tool inventory is unavailable');
  for(const tool of result.tools){
   if(!dshToolAllowed(tool.name,config.workflow))continue;
   if(!/^[a-z_][a-z0-9_]*$/.test(tool.name)||expected.has(prefix+tool.name))throw Error('Ambiguous AIMatterLab tool identity');
   const schema=providerToolSchema(tool),publicName=prefix+tool.name;expected.add(publicName);
   ctx.tools.register(createMcpToolDefinition(ctx,{name:publicName,rawName:tool.name,description:tool.description||tool.name,inputSchema:schema,call:async(args,exec)=>{
    const violations=validateJsonSchemaValue(schema,args,'arguments');if(violations.length)throw Error(violations.join('; '));
    if(!dshToolAllowed(tool.name,config.workflow))throw Error('This operation is unavailable in the current AIMatterLab conversation');
    if(tool.name==='present_task'&&args.task_id!==config.taskId)throw Error('The proposal belongs to another workflow');
    const toolCallId=openTurns.get(exec.agent?.session)?.calls?.get(exec.callId);
    const submission=['submit_compute_run','submit_cluster_run','submit_run'].includes(tool.name);
    const outcome=state=>{if(submission&&toolCallId)send('studio/dshToolOutcome',{sessionId:String(exec.agent.session.id),toolCallId,state});};
    let result;
    try{result=await rpc('tools/call',{name:tool.name,arguments:args,...toolCallId?{_meta:{studioToolCallId:toolCallId}}:{}},exec.signal);}
    catch(error){outcome('unknown');throw error;}
    if(submission&&result?.isError===true&&result.content?.length===1){
     const block=result.content[0];
     if(block?.type==='text'&&typeof block.text==='string'&&block.text.length<=256*1024){
      let error;try{error=JSON.parse(block.text);}catch{}
      if(error?.automatic_retry===false&&error.operation_state==='not_started')outcome('notStarted');
      else if(error?.operation_state==='unconfirmed')outcome('unknown');
     }
    }
    return result;
   }}));
  }
 }
  const inventory=(scope,toolSet)=>checkDshInventory(ctx.tools.schemas(scope,toolSet).map(t=>t.name),expected);
 const staticSubagent=Boolean(config.subagentMode);
 const isChildSubagent=agent=>staticSubagent||(config.subagents&&delegationDepthOf&&agent&&delegationDepthOf(agent)>0);
 ctx.tools.guard(exec=>{
  const toolName=exec.name??exec.tool?.name;
  if(!expected.has(toolName))return 'Only the verified AIMatterLab tools are available';
  if(isChildSubagent(exec.agent)){
   if(toolName===DSH_QUESTION_TOOL||toolName===prefix+'delegate_subagent'||(toolName!=='send_message'&&DSH_SUBAGENT_TOOL_SET.has(toolName)))return 'Read-only subagent cannot invoke mutating or recursive tools';
   if(staticSubagent&&toolName==='send_message')return 'Read-only subagent cannot invoke mutating or recursive tools';
   if(!isSubagentAllowedTool(toolName))return 'Read-only subagent cannot invoke mutating or recursive tools';
  }
  return undefined;
 });
 const instructions=config.interactiveQuestions?config.instructions+'\n\nUse '+DSH_QUESTION_TOOL+' for a choice between plausible queues, approaches, or other next steps when the user’s preference is needed. For an ambiguous hosted compute resource, call acquire_compute_resource. AIMatterLab opens the resource picker while the tool waits. A submitted option explicitly choosing a listed resource in a general question also identifies the target. Continue the original acquisition using target_selected.retry. Use a custom answer to guide the next action.':config.instructions;
 ctx.systemPrompt.section({name:'studio:instructions',order:0,text:instructions,interpolate:false,complete:true});
 if(staticSubagent||(config.subagents&&delegationDepthOf)){
  ctx.systemPrompt.context({
   name:'studio:subagent-readonly',
   order:1,
   text:context=>isChildSubagent(context.agent)
    ?'You are a read-only AIMatterLab subagent (depth 1). Only call read-only inspection, documentation, skill, and diagnostic tools, and report concise factual findings. Mutating, write, execution, approval, and recursive subagent tools are blocked.':''
  });
 }
 ctx.on('system-prompt/assemble',async(assembly,context,next)=>{
  if(isChildSubagent(context.agent)){
   const names=ctx.tools.schemas(context.scope,context.toolSet).map(t=>t.name);
   if(names.some(n=>typeof n!=='string'||!expected.has(n)))throw Error('DSH subagent tool inventory violates policy');
   return next();
  }
  inventory(context.scope,context.toolSet);return next();
 });
 ctx.on('agent/assistant-stream',({agent,frame})=>{
  const active=openTurns.get(agent.session);
  if(active&&frame.type==='chunk'&&frame.chunk?.type==='text-delta')send('studio/dshText',{sessionId:String(agent.session.id),turn:active.turn,attemptId:frame.attemptId,text:frame.chunk.text});
 });
 ctx.effect(()=>ctx.appReady.onReady(async()=>{try{const tools=inventory(),verifiedSubagentTools=tools.filter(n=>DSH_SUBAGENT_TOOL_SET.has(n)),models=await Promise.all((config.models||[]).map(id=>ctx.llm.resolveModelInfo(config.modelProvider||'deepseek-official',id)));send('studio/dshIsolation',{status:'verified',tools,nativeTools:verifiedSubagentTools.length,verifiedSubagentTools,subagentMode:staticSubagent,models});}catch(error){send('studio/dshIsolation',{status:'failed',...(config.modelProvider?{message:String(error.message).replaceAll(process.env.STUDIO_MODEL_API_KEY||'\0','[REDACTED]').slice(0,500)}:{})});}}),'studio-dsh.readiness');
}
